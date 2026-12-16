// @vitest-environment node
// 6.5(PLAN.md 12.4): 폴더 스캔(하위 폴더 깊이 4, 숨김 항목 빼기), 분석(차례로·취소·결과 기억), 새 이름 짓기(다운로드와 같은 프리셋).
import { describe, expect, it, vi } from 'vitest';
import { BUILTIN_PAPER_PRESETS, DEFAULT_PRESET_IDS } from '../format/presets';
import type { Template } from '../format/template';
import { analyzeFiles, proposeName, type NamingConfig } from './analyze';
import type { DirLike } from './fs-handles';
import { scanFolder } from './scan';
import type { ResolveOutcome } from '../pdf/resolve-bib';
import { createFakeFs } from '../../../tests/helpers/fake-fs';

const preset = BUILTIN_PAPER_PRESETS.find((p) => p.id === DEFAULT_PRESET_IDS.paper) as Template;
const NAMING: NamingConfig = { preset, maxFilenameLength: 180, limits: { maxChars: 180, maxBytes: 235 } };

describe('scanFolder', () => {
  it('하위 폴더 깊이 4까지의 PDF(대소문자 무시), 숨김·다른 파일은 빼고, 폴더마다 모든 이름', async () => {
    const fake = createFakeFs();
    fake.put('b.pdf');
    fake.put('A.PDF');
    fake.put('note.txt');
    fake.put('.hidden.pdf');
    fake.put('x.pdf.crswap');
    fake.put('.git/c.pdf');
    fake.put('1/2/3/4/deep.pdf');
    fake.put('1/2/3/4/5/too-deep.pdf');
    const result = await scanFolder(fake.root as unknown as DirLike);
    // 폴더의 파일 다음에 하위 폴더
    expect(result.files.map((f) => f.id)).toEqual(['A.PDF', 'b.pdf', '1/2/3/4/deep.pdf']);
    expect(result.files[2]).toMatchObject({ dirPath: ['1', '2', '3', '4'], name: 'deep.pdf' });
    expect(result.names.get('')).toEqual(['.git', '.hidden.pdf', '1', 'A.PDF', 'b.pdf', 'note.txt', 'x.pdf.crswap']);
    expect(result.names.has('.git')).toBe(false);
    expect(result.names.has('1/2/3/4/5')).toBe(false);
    expect(result.truncated).toBe(false);
    // 폴더 구조(6.6): 고른 폴더와 읽은 하위 폴더(숨김·너무 깊은 곳 빼고), PDF 표본
    expect(result.folders.map((f) => [f.key, f.dirPath, f.samples])).toEqual([
      ['', [], ['A.PDF', 'b.pdf']],
      ['1', ['1'], []],
      ['1/2', ['1', '2'], []],
      ['1/2/3', ['1', '2', '3'], []],
      ['1/2/3/4', ['1', '2', '3', '4'], ['deep.pdf']],
    ]);
    expect(result.folders[0]?.handle).toBe(fake.root);
  });

  it('폴더 표본은 앞에서 5개까지', async () => {
    const fake = createFakeFs();
    for (const n of [1, 2, 3, 4, 5, 6]) fake.put(`y/${n}.pdf`);
    const result = await scanFolder(fake.root as unknown as DirLike);
    expect(result.folders.find((f) => f.key === 'y')?.samples).toEqual(['1.pdf', '2.pdf', '3.pdf', '4.pdf', '5.pdf']);
  });

  it('상한을 넘으면 앞의 것만, truncated', async () => {
    const fake = createFakeFs();
    for (const n of [1, 2, 3]) fake.put(`${n}.pdf`);
    const result = await scanFolder(fake.root as unknown as DirLike, { maxFiles: 2 });
    expect(result.files.map((f) => f.name)).toEqual(['1.pdf', '2.pdf']);
    expect(result.truncated).toBe(true);
  });

  it('읽지 못한 하위 폴더는 세고 넘어간다(고른 폴더 자체가 안 읽히면 던진다)', async () => {
    const fake = createFakeFs();
    fake.put('a.pdf');
    fake.put('sub/b.pdf');
    const root = fake.root as unknown as DirLike;
    const broken: DirLike = {
      ...root,
      async *entries() {
        for await (const [name, handle] of root.entries())
          yield [
            name,
            handle.kind === 'directory'
              ? {
                  ...handle,
                  // eslint-disable-next-line require-yield
                  async *entries() {
                    throw new Error('gone');
                  },
                }
              : handle,
          ] as [string, typeof handle];
      },
    };
    expect(await scanFolder(broken)).toMatchObject({ unreadable: 1, files: [{ name: 'a.pdf' }] });
    await expect(
      scanFolder({
        ...root,
        // eslint-disable-next-line require-yield
        async *entries() {
          throw new Error('gone');
        },
      }),
    ).rejects.toThrow('gone');
  });
});

const RESOLVED: ResolveOutcome = {
  status: 'resolved',
  source: 'llm',
  via: 'text',
  checked: true,
  fields: { titleMain: '제목' },
};

describe('analyzeFiles', () => {
  async function files(...names: string[]) {
    const fake = createFakeFs();
    for (const name of names) fake.put(name, `%PDF ${name}`);
    return (await scanFolder(fake.root as unknown as DirLike)).files;
  }

  it('차례로 분석하고 진행을 알린다. 넘기는 바이트는 사본이다', async () => {
    const list = await files('a.pdf', 'b.pdf');
    const seen: Uint8Array[] = [];
    const resolve = vi.fn(async (bytes: Uint8Array) => {
      seen.push(bytes);
      bytes.fill(0);
      return RESOLVED;
    });
    const progress: string[] = [];
    const results = await analyzeFiles(list, {
      resolve,
      onProgress: (done, total, file) => progress.push(`${done}/${total} ${file.name}`),
    });
    expect([...results.keys()]).toEqual(['a.pdf', 'b.pdf']);
    expect(progress).toEqual(['1/2 a.pdf', '2/2 b.pdf']);
    expect(seen).toHaveLength(2);
  });

  it('같은 파일(크기·시각·앞부분)은 기억한 결과를 쓴다. 허락·잠금 같은 상태는 기억하지 않는다', async () => {
    const list = await files('a.pdf', 'b.pdf');
    const cache = new Map<string, ResolveOutcome>();
    const outcomes: ResolveOutcome[] = [RESOLVED, { status: 'locked' }];
    const resolve = vi.fn(async () => outcomes.shift() ?? RESOLVED);
    await analyzeFiles(list, { resolve, cache });
    expect(resolve).toHaveBeenCalledTimes(2);
    const again = await analyzeFiles(list, { resolve, cache });
    expect(resolve).toHaveBeenCalledTimes(3);
    expect(again.get('a.pdf')).toBe(RESOLVED);
  });

  it('취소하면 거기서 멈춘다(중단된 파일은 결과에 넣지 않는다)', async () => {
    const list = await files('a.pdf', 'b.pdf', 'c.pdf');
    const controller = new AbortController();
    const resolve = vi.fn(async (): Promise<ResolveOutcome> => {
      if (resolve.mock.calls.length === 2) {
        controller.abort();
        return { status: 'unresolved', reason: 'aborted' };
      }
      return RESOLVED;
    });
    const results = await analyzeFiles(list, { resolve, signal: controller.signal });
    expect([...results.keys()]).toEqual(['a.pdf']);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('100MB를 넘는 파일은 읽지 않는다', async () => {
    const list = await files('a.pdf');
    const big = {
      ...list[0]!,
      handle: { ...list[0]!.handle, getFile: async () => ({ size: 101 * 1024 * 1024 }) as File },
    };
    const resolve = vi.fn();
    const results = await analyzeFiles([big], { resolve });
    expect(results.get('a.pdf')).toEqual({ status: 'unresolved', reason: 'read-failed', detail: 'too-large' });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('파일 핸들이나 내용을 읽지 못하면 분석하지 않고 읽기 실패를 기록한다', async () => {
    const [file] = await files('a.pdf');
    const unreadable = {
      ...file!,
      handle: {
        ...file!.handle,
        getFile: async () => {
          throw new Error('gone');
        },
      },
    };
    const brokenBuffer = {
      ...file!,
      handle: {
        ...file!.handle,
        getFile: async () =>
          ({
            size: 1,
            arrayBuffer: async () => {
              throw new Error('read');
            },
          }) as unknown as File,
      },
    };
    const resolve = vi.fn();
    for (const input of [unreadable, brokenBuffer]) {
      expect((await analyzeFiles([input], { resolve })).get('a.pdf')).toEqual({
        status: 'unresolved',
        reason: 'read-failed',
        detail: 'unreadable',
      });
    }
    expect(resolve).not.toHaveBeenCalled();
  });

  it('이미 취소된 신호는 첫 파일도 읽거나 분석하지 않는다', async () => {
    const list = await files('a.pdf');
    const controller = new AbortController();
    controller.abort();
    const resolve = vi.fn(async () => RESOLVED);
    const progress = vi.fn();
    expect((await analyzeFiles(list, { resolve, signal: controller.signal, onProgress: progress })).size).toBe(0);
    expect(resolve).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalled();
  });

  it('해결기가 중단 결과를 반환하면 다음 파일을 분석하지 않는다', async () => {
    const list = await files('a.pdf', 'b.pdf');
    const resolve = vi.fn(async (): Promise<ResolveOutcome> => ({ status: 'unresolved', reason: 'aborted' }));
    expect((await analyzeFiles(list, { resolve })).size).toBe(0);
    expect(resolve).toHaveBeenCalledOnce();
  });
});

describe('proposeName', () => {
  it('다운로드와 같은 프리셋으로 짓고 폴더 접두사·구분자가 없다', () => {
    const name = proposeName(
      { authors: ['홍길동', '김철수'], year: '2024', titleMain: '서해안의 퇴적물 이동', titleSub: '현장 자료' },
      'scan001.pdf',
      NAMING,
    ) as string;
    expect(name).toMatch(/\.pdf$/);
    expect(name).toContain('서해안의 퇴적물 이동');
    expect(name).toContain('2024');
    expect(name).not.toMatch(/[/\\]/);
  });

  it('서지가 비면 지금 이름 그대로', () => {
    expect(proposeName({}, 'scan001.pdf', NAMING)).toBe('scan001.pdf');
  });

  it('제목의 금지 문자·구분자는 정리된다(이름 안의 ".."은 경로 조각이 아니다)', () => {
    const name = proposeName({ titleMain: '../../a/b: c', year: '2020', authors: ['X'] }, 'x.pdf', NAMING) as string;
    expect(name).not.toMatch(/[/\\:]/);
    expect(name.startsWith('.')).toBe(false);
  });
});
