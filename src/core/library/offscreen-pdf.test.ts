// @vitest-environment node
// 6.9(PLAN.md 12.5, V32 (가)): offscreen이 고른 폴더에서 이름으로 파일을 열어 읽는다(바이트를 메시지로 보내지 않는다).
import { describe, expect, it, vi } from 'vitest';
import type { StoredFolder } from './folder-store';
import {
  createOffscreenPdfClient,
  createOffscreenPdfHandler,
  isOffscreenPdfRequest,
  OFFSCREEN_PDF_MESSAGE,
  type OffscreenReader,
} from './offscreen-pdf';
import { createFakeFs, type FakeFsHooks } from '../../../tests/helpers/fake-fs';

function setup(hooks: FakeFsHooks = {}) {
  const fake = createFakeFs(hooks);
  const folder: StoredFolder = { handle: fake.root, name: '논문', pickedAt: 1 };
  const seen: string[] = [];
  const reader: OffscreenReader = {
    read: vi.fn(async (bytes: Uint8Array) => {
      seen.push(new TextDecoder().decode(bytes));
      return { ok: false as const, reason: 'invalid' as const };
    }),
    renderFirstPage: vi.fn(async (bytes: Uint8Array) => {
      seen.push(`render:${new TextDecoder().decode(bytes)}`);
      return new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    }),
    dispose: vi.fn(),
  };
  const createReader = vi.fn(async () => reader);
  const handle = createOffscreenPdfHandler({ loadFolder: async () => folder, createReader });
  return { fake, handle, reader, createReader, seen };
}

const read = (name: string) => ({ type: OFFSCREEN_PDF_MESSAGE, op: 'read', name }) as const;
const render = (name: string) => ({ type: OFFSCREEN_PDF_MESSAGE, op: 'render', name }) as const;

describe('isOffscreenPdfRequest', () => {
  it('이 종류·모양만 받는다', () => {
    expect(isOffscreenPdfRequest(read('a.pdf'))).toBe(true);
    expect(isOffscreenPdfRequest({ type: OFFSCREEN_PDF_MESSAGE, op: 'release' })).toBe(true);
    expect(isOffscreenPdfRequest({ type: OFFSCREEN_PDF_MESSAGE, op: 'read' })).toBe(false);
    expect(isOffscreenPdfRequest({ type: OFFSCREEN_PDF_MESSAGE, op: 'delete', name: 'a' })).toBe(false);
    expect(isOffscreenPdfRequest({ type: 'paper-rename-llm-run', op: 'read', name: 'a' })).toBe(false);
    expect(isOffscreenPdfRequest(null)).toBe(false);
  });
});

describe('createOffscreenPdfHandler', () => {
  it('고른 폴더 맨 위의 그 이름 파일을 읽고, 그림은 같은 바이트로 그린다', async () => {
    const { fake, handle, reader, seen, createReader } = setup();
    fake.put('a.pdf', 'AAA');
    fake.put('sub/b.pdf', 'BBB');
    expect(await handle(read('a.pdf'))).toEqual({ ok: false, reason: 'invalid' });
    expect(seen).toEqual(['AAA']);
    // 그림은 읽은 바이트로(그 사이 디스크가 바뀌어도 다시 열지 않는다)
    fake.put('a.pdf', 'CHANGED');
    expect(await handle(render('a.pdf'))).toEqual({ mediaType: 'image/jpeg', base64: 'AQID' });
    expect(seen).toEqual(['AAA', 'render:AAA']);
    expect(reader.renderFirstPage).toHaveBeenCalledTimes(1);
    expect(createReader).toHaveBeenCalledTimes(1);
    expect(await handle(read('b.pdf'))).toEqual({ ok: false, reason: 'no-file' });
  });

  it('대소문자만 같은 이름은 열지 않는다', async () => {
    const { fake, handle } = setup();
    fake.put('A.pdf', 'AAA');
    expect(await handle(read('a.pdf'))).toEqual({ ok: false, reason: 'no-file' });
    expect(await handle(render('a.pdf'))).toBeNull();
  });

  it('권한이 없으면 읽지 않는다', async () => {
    const { fake, handle, seen } = setup({ permission: 'prompt' });
    fake.put('a.pdf', 'AAA');
    expect(await handle(read('a.pdf'))).toEqual({ ok: false, reason: 'permission' });
    expect(seen).toEqual([]);
  });

  it('놓으면 기억한 바이트와 읽기 도구를 버린다', async () => {
    const { fake, handle, reader, createReader, seen } = setup();
    fake.put('a.pdf', 'AAA');
    await handle(read('a.pdf'));
    expect(await handle({ type: OFFSCREEN_PDF_MESSAGE, op: 'release' })).toBe(true);
    expect(reader.dispose).toHaveBeenCalledTimes(1);
    fake.put('a.pdf', 'NEW');
    await handle(read('a.pdf'));
    expect(createReader).toHaveBeenCalledTimes(2);
    expect(seen).toEqual(['AAA', 'NEW']);
  });
});

describe('createOffscreenPdfClient', () => {
  it('보내기 전에 문서를 띄우고, 모양이 틀린 답은 실패로 본다', async () => {
    const order: string[] = [];
    const send = vi.fn(async (message: { op: string }) => {
      order.push(`send:${message.op}`);
      return message.op === 'read' ? 'junk' : { nope: 1 };
    });
    const client = createOffscreenPdfClient({ send, ensure: async () => void order.push('ensure') });
    expect(await client.read('a.pdf')).toEqual({ ok: false, reason: 'error' });
    expect(await client.render('a.pdf')).toBeNull();
    expect(order).toEqual(['ensure', 'send:read', 'ensure', 'send:render']);
  });

  it('보내기가 실패해도 던지지 않는다', async () => {
    const client = createOffscreenPdfClient({
      send: async () => Promise.reject(new Error('no receiver')),
      ensure: async () => undefined,
    });
    expect(await client.read('a.pdf')).toEqual({ ok: false, reason: 'error' });
    await expect(client.release()).resolves.toBeUndefined();
  });
});

it('저장된 폴더를 불러올 수 없으면 파일 없음으로 처리한다', async () => {
  const createReader = vi.fn();
  const handle = createOffscreenPdfHandler({
    loadFolder: async () => {
      throw new Error('database unavailable');
    },
    createReader,
  });
  expect(await handle(read('a.pdf'))).toEqual({ ok: false, reason: 'no-file' });
  expect(await handle(render('a.pdf'))).toBeNull();
  expect(await handle({ type: OFFSCREEN_PDF_MESSAGE, op: 'release' })).toBe(true);
  expect(createReader).not.toHaveBeenCalled();
});

it('파일 접근 도중 오류가 나면 권한 문제로 처리한다', async () => {
  const folder = {
    handle: {
      queryPermission: async () => {
        throw new Error('permission unavailable');
      },
    },
    name: '논문',
    pickedAt: 1,
  } as unknown as StoredFolder;
  const handle = createOffscreenPdfHandler({ loadFolder: async () => folder, createReader: vi.fn() });
  expect(await handle(read('a.pdf'))).toEqual({ ok: false, reason: 'permission' });
  expect(await handle(render('a.pdf'))).toBeNull();
});

it('그림을 생성할 수 없으면 빈 결과를 반환한다', async () => {
  const { fake, reader } = setup();
  fake.put('a.pdf', 'AAA');
  vi.mocked(reader.renderFirstPage).mockResolvedValue(null);
  const folder: StoredFolder = { handle: fake.root, name: '논문', pickedAt: 1 };
  const handle = createOffscreenPdfHandler({ loadFolder: async () => folder, createReader: async () => reader });
  expect(await handle(render('a.pdf'))).toBeNull();
});

it('워커 쪽에서 정상 응답을 전달하고 렌더 요청 실패는 빈 결과로 처리한다', async () => {
  const send = vi.fn(async (message: { op: string }) => {
    if (message.op === 'render') throw new Error('disconnected');
    return { ok: false, reason: 'invalid' };
  });
  const client = createOffscreenPdfClient({ send, ensure: async () => undefined });
  expect(await client.read('a.pdf')).toEqual({ ok: false, reason: 'invalid' });
  expect(await client.render('a.pdf')).toBeNull();
});

it('워커가 이미지 응답을 받으면 그대로 전달한다', async () => {
  const image = { mediaType: 'image/jpeg', base64: 'AQID' };
  const client = createOffscreenPdfClient({ send: async () => image, ensure: async () => undefined });
  expect(await client.render('a.pdf')).toEqual(image);
});
