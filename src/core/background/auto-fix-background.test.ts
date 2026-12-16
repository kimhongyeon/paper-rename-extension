// @vitest-environment node
// 6.9(PLAN.md 12.5): 자동 보정의 서비스 워커 배선. 이름 정하기 뒤 맡기(저장 폴더로·session에 적기), 끝나면 고치고 기록하기,
// 워커가 다시 떠도(session만 남음) 이어서 하기, 중단·꺼짐·오래된 것.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createAutoFixBackground, type AutoFixBackgroundDeps } from './auto-fix-background';
import type { NamingConfig } from '../library/analyze';
import {
  AUTO_FIX_LOG_KEY,
  AUTO_FIX_PENDING_KEY,
  AUTO_FIX_PENDING_TTL_MS,
  AUTO_FIX_STORAGE_KEY,
} from '../library/auto-fix';
import type { StoredFolder } from '../library/folder-store';
import { createRenameJournal } from '../library/rename-journal';
import type { PdfReadResult } from '../pdf/reader';
import { createFakeFs } from '../../../tests/helpers/fake-fs';

const NAMING: NamingConfig = {
  preset: {
    id: 'test',
    name: 'test',
    locale: 'ko',
    byType: { default: [{ kind: 'field', field: 'title', options: { wrap: 'none' } }] },
  },
  maxFilenameLength: 180,
  limits: { maxChars: 180, maxBytes: 235 },
};

function area(initial: Record<string, unknown> = {}) {
  const items: Record<string, unknown> = { ...initial };
  return {
    items,
    get: async (key: string) => (key in items ? { [key]: items[key] } : {}),
    set: async (next: Record<string, unknown>) => void Object.assign(items, next),
  };
}

const TEXT_READ: PdfReadResult = {
  ok: true,
  info: {} as never,
  numPages: 1,
  pages: ['Shell Middens of the West Coast'],
  doi: '10.5555/shell',
  doiCandidates: [{ doi: '10.5555/shell', source: 'text', page: 1, labelled: true } as never],
  textStatus: 'text',
};

function setup(
  options: { enabled?: boolean; downloadFolder?: string; useCrossref?: boolean; clock?: () => number } = {},
) {
  const fake = createFakeFs();
  const folder: StoredFolder = { handle: fake.root, name: '논문', pickedAt: 4 };
  const local = area({ [AUTO_FIX_STORAGE_KEY]: { enabled: options.enabled ?? true } });
  const session = area();
  const downloads = new Map<number, { filename?: string; fileSize?: number }>();
  const pdf = {
    read: vi.fn(async () => TEXT_READ as never),
    render: vi.fn(async () => null),
    release: vi.fn(async () => undefined),
  };
  const crossref = vi.fn(async () => ({
    ok: true as const,
    payload: { message: { title: ['Shell Middens of the West Coast'], type: 'journal-article' } },
  }));
  const deps: AutoFixBackgroundDeps = {
    local,
    session,
    searchDownload: async (id) => downloads.get(id),
    loadFolder: async () => folder,
    settings: async () => ({
      downloadFolder: options.downloadFolder ?? 'papers/논문',
      useCrossref: options.useCrossref ?? true,
    }),
    naming: async () => NAMING,
    journal: createRenameJournal(new IDBFactory()),
    keepRuns: 20,
    pdf,
    canReadImage: async () => false,
    offerDownload: vi.fn(),
    runTask: vi.fn(async () => ({ ok: false as const, reason: 'unavailable' })),
    crossref,
    now: options.clock ?? (() => 1000),
  };
  return { fake, local, session, downloads, pdf, crossref, deps, fix: createAutoFixBackground(deps) };
}

const ITEM = { id: 5, url: 'https://www.riss.kr/download/x', filename: 'download.pdf', mime: 'application/pdf' };

describe('route', () => {
  it('두 쪽이 이름을 정하지 못한 등록 사이트 PDF를 저장 폴더로 보내고 맡은 것을 적는다', async () => {
    const { fix, session } = setup();
    expect(await fix.route(ITEM, undefined)).toEqual({
      filename: 'papers/논문/download.pdf',
      conflictAction: 'uniquify',
    });
    expect(session.items[AUTO_FIX_PENDING_KEY]).toEqual({ 5: 1000 });
  });

  it('이미 이름을 정했으면 그대로 두고 맡지 않는다', async () => {
    const { fix, session } = setup();
    const named = { filename: 'papers/논문/A.pdf', conflictAction: 'uniquify' as const };
    expect(await fix.route(ITEM, named)).toBe(named);
    expect(session.items[AUTO_FIX_PENDING_KEY]).toBeUndefined();
  });

  it('꺼짐·저장 폴더가 다름·모르는 사이트면 지금처럼(맡지 않음)', async () => {
    expect(await setup({ enabled: false }).fix.route(ITEM, undefined)).toBeUndefined();
    expect(await setup({ downloadFolder: 'papers' }).fix.route(ITEM, undefined)).toBeUndefined();
    expect(await setup().fix.route({ ...ITEM, url: 'https://example.org/x.pdf' }, undefined)).toBeUndefined();
  });

  it('저장 폴더에 상위 폴더 조각이 있으면 크롬에 넘기지 않는다(마지막 검사, 6.10)', async () => {
    const { fix, session } = setup({ downloadFolder: '../논문' });
    expect(await fix.route(ITEM, undefined)).toBeUndefined();
    expect(session.items[AUTO_FIX_PENDING_KEY]).toBeUndefined();
  });

  it('오래 끝나지 않은 맡은 것은 잊는다', async () => {
    let now = 1000;
    const { fix, session } = setup({ clock: () => now });
    await fix.route(ITEM, undefined);
    now += AUTO_FIX_PENDING_TTL_MS + 1;
    await fix.route({ ...ITEM, id: 6 }, undefined);
    expect(session.items[AUTO_FIX_PENDING_KEY]).toEqual({ 6: now });
  });
});

describe('onChanged', () => {
  it.each(['needs-download', 'downloading', 'unsupported'])('PDF 자동 보정 중 %s', async (reason) => {
    const { fix, fake, downloads, deps } = setup({ useCrossref: false });
    deps.runTask = async () => ({ ok: false, reason });
    await fix.route(ITEM, undefined);
    fake.put('download.pdf', 'PDF!');
    downloads.set(5, { filename: '/d/download.pdf', fileSize: 4 });
    await fix.onChanged({ id: 5, state: { current: 'complete' } });
    if (reason !== 'unsupported')
      expect(deps.offerDownload).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scan: false }));
    else expect(deps.offerDownload).not.toHaveBeenCalled();
    expect(fake.list()).toEqual(['download.pdf']);
  });

  it('이미지를 읽을 수 없으면 스캔본은 이미지 생성 없이 외부 모델 필요로 남긴다', async () => {
    const { fix, fake, downloads, local, pdf, deps } = setup({ useCrossref: false });
    pdf.read.mockResolvedValueOnce({ ...TEXT_READ, textStatus: 'scanned', pages: [''] } as never);
    await fix.route(ITEM, undefined);
    fake.put('download.pdf', 'PDF!');
    downloads.set(5, { filename: '/d/download.pdf', fileSize: 4 });
    await fix.onChanged({ id: 5, state: { current: 'complete' } });
    expect(deps.offerDownload).toHaveBeenCalledWith(expect.objectContaining({ scan: true }));
    expect(pdf.render).not.toHaveBeenCalled();
    expect(deps.runTask).not.toHaveBeenCalled();
    expect(local.items[AUTO_FIX_LOG_KEY]).toEqual([
      expect.objectContaining({ reason: 'needs-user', detail: 'needs-external-model' }),
    ]);
  });

  it('맡은 다운로드가 끝나면 서지로 이름을 바꾸고 기록하고, 줄이 비면 PDF를 놓는다', async () => {
    const { fix, fake, downloads, local, session, pdf, crossref } = setup();
    await fix.route(ITEM, undefined);
    fake.put('download.pdf', 'PDF!');
    downloads.set(5, { filename: '/Users/me/Downloads/papers/논문/download.pdf', fileSize: 4 });
    await fix.onChanged({ id: 5, state: { current: 'complete' } });
    expect(fake.list()).toEqual(['Shell Middens of the West Coast.pdf']);
    expect(crossref).toHaveBeenCalledWith('10.5555/shell', undefined);
    expect(local.items[AUTO_FIX_LOG_KEY]).toEqual([
      { at: 1000, downloadId: 5, file: 'download.pdf', status: 'renamed', to: 'Shell Middens of the West Coast.pdf' },
    ]);
    expect(session.items[AUTO_FIX_PENDING_KEY]).toEqual({});
    expect(pdf.release).toHaveBeenCalledTimes(1);
  });

  it('워커가 다시 떠도(session만 남음) 이어서 고친다', async () => {
    const first = setup();
    await first.fix.route(ITEM, undefined);
    first.fake.put('download.pdf', 'PDF!');
    first.downloads.set(5, { filename: '/d/papers/논문/download.pdf', fileSize: 4 });
    const restarted = createAutoFixBackground(first.deps);
    await restarted.onChanged({ id: 5, state: { current: 'complete' } });
    expect(first.fake.list()).toEqual(['Shell Middens of the West Coast.pdf']);
  });

  it('맡지 않은 다운로드·끝나지 않은 변화는 무시한다', async () => {
    const { fix, fake, downloads, local } = setup();
    fake.put('download.pdf', 'PDF!');
    downloads.set(5, { filename: '/d/download.pdf', fileSize: 4 });
    await fix.onChanged({ id: 5, state: { current: 'complete' } });
    await fix.route(ITEM, undefined);
    await fix.onChanged({ id: 5, state: { current: 'in_progress' } });
    await fix.onChanged({ id: 5 });
    expect(fake.list()).toEqual(['download.pdf']);
    expect(local.items[AUTO_FIX_LOG_KEY]).toBeUndefined();
  });

  it('중단되면 맡은 것을 지우고 아무것도 하지 않는다', async () => {
    const { fix, fake, downloads, session } = setup();
    await fix.route(ITEM, undefined);
    fake.put('download.pdf', 'PDF!');
    downloads.set(5, { filename: '/d/download.pdf', fileSize: 4 });
    await fix.onChanged({ id: 5, state: { current: 'interrupted' } });
    expect(session.items[AUTO_FIX_PENDING_KEY]).toEqual({});
    expect(fake.list()).toEqual(['download.pdf']);
  });

  it('Crossref가 꺼져 있으면 묻지 않고 모델로 넘어간다(백그라운드는 물을 수 없다)', async () => {
    const { fix, fake, downloads, local, crossref, deps } = setup({ useCrossref: false });
    await fix.route(ITEM, undefined);
    fake.put('download.pdf', 'PDF!');
    downloads.set(5, { filename: '/d/download.pdf', fileSize: 4 });
    await fix.onChanged({ id: 5, state: { current: 'complete' } });
    expect(crossref).not.toHaveBeenCalled();
    expect(deps.runTask).toHaveBeenCalledWith('pdf-bib', expect.anything(), undefined);
    expect(local.items[AUTO_FIX_LOG_KEY]).toEqual([
      expect.objectContaining({ status: 'skipped', reason: 'unresolved' }),
    ]);
    expect(fake.list()).toEqual(['download.pdf']);
  });

  it('offscreen이 파일을 못 찾으면 읽기 실패로 적는다', async () => {
    const { fix, fake, downloads, local, pdf } = setup();
    pdf.read.mockResolvedValueOnce({ ok: false, reason: 'no-file' } as never);
    await fix.route(ITEM, undefined);
    fake.put('download.pdf', 'PDF!');
    downloads.set(5, { filename: '/d/download.pdf', fileSize: 4 });
    await fix.onChanged({ id: 5, state: { current: 'complete' } });
    expect(local.items[AUTO_FIX_LOG_KEY]).toEqual([
      expect.objectContaining({ reason: 'unresolved', detail: 'read-failed' }),
    ]);
  });

  it('둘이 함께 끝나도 차례로(동시에 하나) 고친다', async () => {
    const { fix, fake, downloads, pdf } = setup();
    let active = 0;
    let most = 0;
    pdf.read.mockImplementation(async () => {
      active++;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return TEXT_READ as never;
    });
    await fix.route(ITEM, undefined);
    await fix.route({ ...ITEM, id: 6, filename: 'b.pdf' }, undefined);
    fake.put('download.pdf', 'PDF!');
    fake.put('b.pdf', 'PDF?');
    downloads.set(5, { filename: '/d/download.pdf', fileSize: 4 });
    downloads.set(6, { filename: '/d/b.pdf', fileSize: 4 });
    await Promise.all([
      fix.onChanged({ id: 5, state: { current: 'complete' } }),
      fix.onChanged({ id: 6, state: { current: 'complete' } }),
    ]);
    expect(most).toBe(1);
    expect(fake.list()).toEqual(['Shell Middens of the West Coast (2).pdf', 'Shell Middens of the West Coast.pdf']);
  });
});

it.each([false, true])('모델 준비 후 같은 파일만 재분석한다 (같은 크기로 교체 %s)', async (changed) => {
  const { fix, fake, downloads, deps, pdf } = setup({ useCrossref: false });
  deps.runTask = async () => ({ ok: false, reason: 'downloading' });
  deps.resumeTask = vi.fn(async () => ({
    ok: true as const,
    value: { title: 'Recovered', authors: [], ungrounded: [] },
    provider: 'chrome-builtin' as const,
  }));
  await fix.route(ITEM, undefined);
  fake.put('download.pdf', 'PDF!');
  const download = { filename: '/d/download.pdf', fileSize: 4, state: 'complete' };
  downloads.set(5, download);
  await fix.onChanged({ id: 5, state: { current: 'complete' } });
  const [job] = vi.mocked(deps.offerDownload!).mock.calls[0]!;
  if (changed) fake.put('download.pdf', 'NEW!');
  await fix.resume(job);
  expect(pdf.read).toHaveBeenCalledTimes(changed ? 1 : 2);
  expect(deps.resumeTask).toHaveBeenCalledTimes(changed ? 0 : 1);
  expect(fake.list()).toEqual([changed ? 'download.pdf' : 'Recovered.pdf']);
});

it('저장소 오류 후에도 다음 다운로드를 맡을 수 있다', async () => {
  const { deps, session } = setup();
  const fix = createAutoFixBackground({ ...deps, now: undefined });
  vi.spyOn(session, 'set').mockRejectedValueOnce(new Error());
  expect(await fix.route(ITEM, undefined)).toBeUndefined();
  expect(await fix.route(ITEM, undefined)).toMatchObject({ filename: 'papers/논문/download.pdf' });
  vi.spyOn(session, 'get').mockRejectedValueOnce(new Error());
  await expect(fix.onChanged({ id: 5, state: { current: 'complete' } })).resolves.toBeUndefined();
});
it('사라지거나 변경된 다운로드를 재개하지 않고 정리 실패 뒤에도 큐를 계속 처리한다', async () => {
  const { fix, deps, pdf } = setup();
  const job = {
    kind: 'pdf',
    id: 5,
    filename: '/d/download.pdf',
    fileSize: 4,
    pickedAt: 4,
    lastModified: 10,
    scan: false,
  } as const;
  const valid = { filename: job.filename, fileSize: 4, state: 'complete' };
  const search = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ filename: 'x' })
    .mockResolvedValueOnce({ ...valid, fileSize: -1 })
    .mockResolvedValueOnce(valid)
    .mockResolvedValueOnce({ ...valid, state: 'interrupted' })
    .mockResolvedValueOnce({ ...valid, filename: 'other' })
    .mockResolvedValueOnce({ ...valid, fileSize: 2 });
  deps.searchDownload = search;
  pdf.release.mockRejectedValueOnce(new Error());
  for (let i = 0; i < 5; i++) await fix.resume(job);
  deps.resumeTask = vi.fn();
  for (let i = 0; i < 3; i++) await fix.resume(job);
  expect(pdf.release).toHaveBeenCalledTimes(8);
  expect(pdf.read).not.toHaveBeenCalled();
});
it.each([true, false])('이미지 지원 확인이 실패하면 렌더링을 건너뛴다 (지원 %s)', async (supported) => {
  const { fake, fix, downloads, pdf, deps, local } = setup({ useCrossref: false });
  deps.canReadImage = supported
    ? async () => true
    : async () => {
        throw new Error();
      };
  pdf.read.mockResolvedValueOnce({ ...TEXT_READ, textStatus: 'scanned', pages: [] } as never);
  await fix.route(ITEM, undefined);
  fake.put('download.pdf', 'PDF!');
  downloads.set(5, { filename: '/d/download.pdf', fileSize: 4 });
  vi.spyOn(local, 'set').mockRejectedValueOnce(new Error());
  await fix.onChanged({ id: 5, state: { current: 'complete' } });
  expect(pdf.render).toHaveBeenCalledTimes(supported ? 1 : 0);
  expect(pdf.release).toHaveBeenCalledOnce();
});
