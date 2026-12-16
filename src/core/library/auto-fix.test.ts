// @vitest-environment node
// 6.9(PLAN.md 12.5): 다운로드 후 자동 보정. 켤 수 있는지(저장 폴더 = 고른 폴더), 맡을 다운로드(등록·허용 사이트의 PDF),
// 끝난 뒤 고른 폴더에서 이름·크기가 맞는 파일만 고치기, 권한·서지·기록 실패 때 건드리지 않기.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import type { NamingConfig } from './analyze';
import {
  appendAutoFixLog,
  AUTO_FIX_LOG_MAX,
  autoFixAlert,
  autoFixDownload,
  autoFixReadiness,
  baseName,
  isPdfDownload,
  parseAutoFixLog,
  parseAutoFixSettings,
  routedFilename,
  type AutoFixDeps,
  type AutoFixLogEntry,
} from './auto-fix';
import type { StoredFolder } from './folder-store';
import { createRenameJournal } from './rename-journal';
import type { ResolveOutcome } from '../pdf/resolve-bib';
import { createFakeFs, type FakeFsHooks } from '../../../tests/helpers/fake-fs';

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

const resolved = (title: string): ResolveOutcome => ({
  status: 'resolved',
  source: 'crossref',
  via: 'doi',
  checked: true,
  fields: { titleMain: title },
});

describe('autoFixReadiness', () => {
  const folder = { name: '논문' };
  it('저장 폴더의 마지막 이름이 고른 폴더 이름과 같을 때만(NFC·대소문자 무시)', () => {
    expect(autoFixReadiness('papers/논문', folder)).toBe('ready');
    expect(autoFixReadiness(' 논문/ ', folder)).toBe('ready');
    expect(autoFixReadiness('논문'.normalize('NFD'), folder)).toBe('ready');
    expect(autoFixReadiness('Papers', { name: 'papers' })).toBe('ready');
    expect(autoFixReadiness('논문/2024', folder)).toBe('mismatch');
    expect(autoFixReadiness('', folder)).toBe('no-download-folder');
    expect(autoFixReadiness('논문/{year}', folder)).toBe('year-folder');
    expect(autoFixReadiness('논문', null)).toBe('no-folder');
  });

  it('설정은 enabled가 true일 때만 켜짐', () => {
    expect(parseAutoFixSettings({ enabled: true })).toEqual({ enabled: true });
    expect(parseAutoFixSettings({ enabled: 'yes' })).toEqual({ enabled: false });
    expect(parseAutoFixSettings(undefined)).toEqual({ enabled: false });
  });
});

describe('routedFilename', () => {
  const pdf = { url: 'https://www.riss.kr/files/x', filename: 'download.pdf', mime: 'application/pdf' };
  it('등록 사이트의 PDF는 저장 폴더 안 원래 이름으로', () => {
    expect(routedFilename('papers/논문', pdf)).toBe('papers/논문/download.pdf');
    expect(routedFilename(' a\\b ', { ...pdf, filename: '/Users/x/Downloads/v.pdf' })).toBe('a/b/v.pdf');
  });

  it('크롬이 정한 이름에서 마지막 조각만 쓴다(폴더 탈출 없음, 6.10)', () => {
    expect(routedFilename('논문', { ...pdf, filename: '../../x.pdf' })).toBe('논문/x.pdf');
    expect(routedFilename('논문', { ...pdf, filename: 'C:\\Users\\a\\..\\y.pdf' })).toBe('논문/y.pdf');
    expect(routedFilename('논문', { ...pdf, filename: '/d/..' })).toBeNull();
  });

  it('리퍼러가 등록 사이트여도 맡는다', () => {
    expect(
      routedFilename('논문', {
        url: 'https://cdn.example.org/f',
        referrer: 'https://www.riss.kr/d',
        filename: 'f.pdf',
      }),
    ).toBe('논문/f.pdf');
  });

  it('모르는 사이트·PDF가 아닌 것·빈 이름은 맡지 않는다', () => {
    expect(routedFilename('논문', { ...pdf, url: 'https://example.org/x.pdf' })).toBeNull();
    expect(routedFilename('논문', { ...pdf, mime: 'text/html', filename: 'page.html' })).toBeNull();
    expect(routedFilename('논문', { ...pdf, filename: '' })).toBeNull();
  });

  it('PDF 판정: MIME, 이름, 주소 경로', () => {
    expect(isPdfDownload({ mime: 'application/pdf' })).toBe(true);
    expect(isPdfDownload({ filename: 'A.PDF' })).toBe(true);
    expect(isPdfDownload({ url: 'https://x.org/a.pdf?x=1' })).toBe(true);
    expect(isPdfDownload({ url: 'https://x.org/a', filename: 'a.zip' })).toBe(false);
  });
});

describe('기록 목록', () => {
  it('앞에 넣고 상한을 지킨다, 모양이 틀린 것은 버린다', () => {
    let log: AutoFixLogEntry[] = [];
    for (let i = 0; i < AUTO_FIX_LOG_MAX + 3; i++)
      log = appendAutoFixLog(log, { at: i, downloadId: i, file: `${i}.pdf`, status: 'renamed' });
    expect(log).toHaveLength(AUTO_FIX_LOG_MAX);
    expect(log[0]?.at).toBe(AUTO_FIX_LOG_MAX + 2);
    expect(parseAutoFixLog([{ at: 1, file: 'a', status: 'renamed' }, { at: 'x' }, null])).toHaveLength(1);
    expect(parseAutoFixLog('x')).toEqual([]);
  });
});

describe('autoFixDownload', () => {
  function setup(options: { hooks?: FakeFsHooks; outcome?: ResolveOutcome; readiness?: 'ready' | 'disabled' } = {}) {
    const fake = createFakeFs(options.hooks);
    const folder: StoredFolder = { handle: fake.root, name: '논문', pickedAt: 9 };
    const journal = createRenameJournal(new IDBFactory());
    const resolve = vi.fn(async () => options.outcome ?? resolved('A Study of Shells'));
    const deps: AutoFixDeps = {
      loadFolder: async () => folder,
      readiness: async () => options.readiness ?? 'ready',
      resolve,
      naming: async () => NAMING,
      journal,
      keepRuns: 20,
      now: () => 100,
    };
    return { fake, deps, journal, resolve };
  }
  const download = (filename = '/Users/me/Downloads/논문/download.pdf', fileSize = 8) => ({
    id: 7,
    filename,
    fileSize,
  });

  it('시계를 주입하지 않으면 시스템 시각으로 결과를 기록한다', async () => {
    const { deps } = setup();
    const before = Date.now();
    const result = await autoFixDownload(download(), { ...deps, now: undefined, loadFolder: async () => null });
    expect(result).toMatchObject({ status: 'skipped', reason: 'off' });
    expect(result.at).toBeGreaterThanOrEqual(before);
    expect(result.at).toBeLessThanOrEqual(Date.now());
  });

  it('고른 폴더의 같은 이름·크기 파일을 서지로 바꾸고 기록한다', async () => {
    const { fake, deps, journal, resolve } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    expect(await autoFixDownload(download(), deps)).toEqual({
      at: 100,
      downloadId: 7,
      file: 'download.pdf',
      status: 'renamed',
      to: 'A Study of Shells.pdf',
    });
    expect(resolve).toHaveBeenCalledWith(
      'download.pdf',
      undefined,
      expect.objectContaining({ pickedAt: expect.any(Number), lastModified: expect.any(Number) }),
    );
    expect(fake.list()).toEqual(['A Study of Shells.pdf']);
    expect((await journal.records()).map((r) => r.entry)).toEqual([
      {
        runId: 'auto-7-100',
        pickedAt: 9,
        dir: [],
        from: 'download.pdf',
        to: 'A Study of Shells.pdf',
        at: 100,
        state: 'done',
      },
    ]);
  });

  it('백그라운드에서 목적지 핸들이 필요한 경우에도 같은 폴더에서 고친다', async () => {
    const { fake, deps } = setup({ hooks: { requireMoveDirectory: true } });
    fake.put('download.pdf', 'PDFBYTES');
    expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'renamed' });
    expect(fake.read('A Study of Shells.pdf')).toBe('PDFBYTES');
  });

  it('분석 중 같은 크기의 다른 파일로 교체되면 이름을 바꾸지 않는다', async () => {
    const { fake, deps, resolve } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    resolve.mockImplementationOnce(async () => {
      fake.put('download.pdf', 'REPLACED');
      return resolved('Wrong');
    });
    expect(await autoFixDownload(download(), deps)).toMatchObject({ reason: 'not-in-folder' });
    expect(fake.read('download.pdf')).toBe('REPLACED');
  });

  it('분석 중 선택 폴더가 바뀌거나 다시 읽지 못하면 이름을 바꾸지 않는다', async () => {
    for (const change of ['different', 'error'] as const) {
      const { fake, deps } = setup();
      fake.put('download.pdf', 'PDFBYTES');
      const original = await deps.loadFolder();
      deps.loadFolder = vi.fn().mockResolvedValueOnce(original);
      if (change === 'different') vi.mocked(deps.loadFolder).mockResolvedValueOnce({ ...original!, pickedAt: 10 });
      else vi.mocked(deps.loadFolder).mockRejectedValueOnce(new Error('storage'));
      expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'skipped', reason: 'off' });
      expect(fake.read('download.pdf')).toBe('PDFBYTES');
      expect(fake.list()).toEqual(['download.pdf']);
    }
  });

  it('분석 중 폴더 쓰기 권한을 잃으면 원본을 유지한다', async () => {
    const { fake, deps } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    const folder = (await deps.loadFolder())!;
    folder.handle.queryPermission = vi.fn().mockResolvedValueOnce('granted').mockRejectedValueOnce(new Error('denied'));
    expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'skipped', reason: 'permission' });
    expect(fake.read('download.pdf')).toBe('PDFBYTES');
  });

  it('분석 뒤 파일에 다시 접근할 수 없으면 다른 파일을 만들지 않는다', async () => {
    const { fake, deps, resolve } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    resolve.mockImplementationOnce(async () => {
      await fake.root.removeEntry('download.pdf');
      return resolved('제목');
    });
    expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'skipped', reason: 'not-in-folder' });
    expect(fake.list()).toEqual([]);
  });

  it('같은 이름이 있으면 덮어쓰지 않고 (2)', async () => {
    const { fake, deps } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    fake.put('a study of shells.pdf', 'KEEP');
    expect(await autoFixDownload(download(), deps)).toMatchObject({
      status: 'renamed',
      to: 'A Study of Shells (2).pdf',
    });
    expect(fake.read('a study of shells.pdf')).toBe('KEEP');
  });

  it('자동 보정 완료 기록에 실패해도 임시 기록은 충돌 번호가 붙은 파일을 가리킨다', async () => {
    const { fake, deps, journal } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    fake.put('A Study of Shells.pdf', 'KEEP');
    vi.spyOn(journal, 'finish').mockRejectedValueOnce(new Error('db'));
    const result = await autoFixDownload(download(), deps);
    expect(result.to).toBe('A Study of Shells (2).pdf');
    expect((await journal.records())[0]?.entry).toMatchObject({ state: 'pending', to: result.to });
  });

  it('크기가 다르면(같은 이름의 다른 파일) 건드리지 않는다', async () => {
    const { fake, deps, resolve } = setup();
    fake.put('download.pdf', 'OTHER');
    expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'skipped', reason: 'not-in-folder' });
    expect(resolve).not.toHaveBeenCalled();
    expect(fake.list()).toEqual(['download.pdf']);
  });

  it('하위 폴더나 대소문자만 같은 이름은 찾지 않는다', async () => {
    const { fake, deps } = setup();
    fake.put('sub/download.pdf', 'PDFBYTES');
    fake.put('Download.pdf', 'PDFBYTES');
    expect(await autoFixDownload(download(), deps)).toMatchObject({ reason: 'not-in-folder' });
  });

  it('권한이 granted가 아니면 건너뛴다', async () => {
    const { fake, deps, resolve } = setup({ hooks: { permission: 'prompt' } });
    fake.put('download.pdf', 'PDFBYTES');
    expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'skipped', reason: 'permission' });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('폴더 조회나 권한 확인이 실패하면 분석을 시작하지 않는다', async () => {
    const failedLoad = setup();
    failedLoad.deps.loadFolder = async () => {
      throw new Error('storage');
    };
    expect(await autoFixDownload(download(), failedLoad.deps)).toMatchObject({ reason: 'off' });
    expect(failedLoad.resolve).not.toHaveBeenCalled();
    const failedPermission = setup();
    failedPermission.fake.root.queryPermission = async () => {
      throw new Error('permission');
    };
    expect(await autoFixDownload(download(), failedPermission.deps)).toMatchObject({ reason: 'permission' });
    expect(failedPermission.resolve).not.toHaveBeenCalled();
    const failedList = setup();
    failedList.fake.root.entries = async function* () {
      yield* [];
      throw new Error('directory unavailable');
    };
    expect(await autoFixDownload(download(), failedList.deps)).toMatchObject({ reason: 'permission' });
    expect(failedList.resolve).not.toHaveBeenCalled();
  });

  it('오래된 작업 기록 정리에 실패해도 완료한 파일 이름 변경은 유지한다', async () => {
    const { fake, deps, journal } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    vi.spyOn(journal, 'trimRuns').mockRejectedValueOnce(new Error('storage'));
    expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'renamed', to: 'A Study of Shells.pdf' });
    expect(fake.read('A Study of Shells.pdf')).toBe('PDFBYTES');
    expect((await journal.records())[0]?.entry).toMatchObject({ state: 'done', to: 'A Study of Shells.pdf' });
  });

  it('맡은 뒤 꺼졌으면(또는 저장 폴더가 바뀌었으면) 하지 않는다', async () => {
    const { fake, deps } = setup({ readiness: 'disabled' });
    fake.put('download.pdf', 'PDFBYTES');
    expect(await autoFixDownload(download(), deps)).toMatchObject({ reason: 'off' });
    expect(fake.list()).toEqual(['download.pdf']);
  });

  it('고른 폴더가 없으면 하지 않는다', async () => {
    const { deps } = setup();
    expect(await autoFixDownload(download(), { ...deps, loadFolder: async () => null })).toMatchObject({
      reason: 'off',
    });
  });

  it('서지를 못 얻거나 잠김·외부 모델 필요면 그대로 두고 이유를 적는다', async () => {
    for (const [outcome, reason, detail] of [
      [{ status: 'unresolved', reason: 'no-result' }, 'unresolved', 'no-result'],
      [{ status: 'locked' }, 'needs-user', 'locked'],
      [{ status: 'needs-external-model', reason: 'unsupported' }, 'needs-user', 'needs-external-model'],
      [{ status: 'needs-crossref-consent', doi: '10.1/x' }, 'unresolved', 'crossref-off'],
    ] as const) {
      const { fake, deps } = setup({ outcome: outcome as ResolveOutcome });
      fake.put('download.pdf', 'PDFBYTES');
      expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'skipped', reason, detail });
      expect(fake.list()).toEqual(['download.pdf']);
    }
  });

  it('지은 이름이 지금 이름과 같으면 바꾸지 않는다', async () => {
    const { fake, deps } = setup({ outcome: resolved('Download') });
    fake.put('download.pdf', 'PDFBYTES');
    expect(await autoFixDownload(download(), deps)).toMatchObject({ status: 'unchanged' });
    expect(fake.list()).toEqual(['download.pdf']);
  });

  it('이미 충돌 번호가 붙은 PDF는 자동 보정 실패로 표시하지 않는다', async () => {
    const { fake, deps } = setup({ hooks: { noMove: true } });
    const name = 'A Study of Shells (2).pdf';
    fake.put('A Study of Shells.pdf', 'KEEP');
    fake.put(name, 'PDFBYTES');
    const result = await autoFixDownload(download('/Users/me/Downloads/논문/' + name), deps);
    expect(fake.read(name)).toBe('PDFBYTES');
    expect(result.status).toBe('unchanged');
  });

  it('기록을 못 적으면 바꾸지 않는다', async () => {
    const { fake, deps } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    const journal = {
      ...deps.journal,
      begin: async () => {
        throw new Error('db');
      },
    };
    expect(await autoFixDownload(download(), { ...deps, journal })).toMatchObject({ reason: 'journal' });
    expect(fake.list()).toEqual(['download.pdf']);
  });

  it('바꾸지 못하면 기록을 지우고 이유를 적는다', async () => {
    const { fake, deps, journal } = setup({
      hooks: { moveError: () => Object.assign(new Error('x'), { name: 'NoModificationAllowedError' }) },
    });
    fake.put('download.pdf', 'PDFBYTES');
    expect(await autoFixDownload(download(), deps)).toMatchObject({ reason: 'rename-failed', detail: 'busy' });
    expect(await journal.records()).toEqual([]);
  });

  it('윈도우 경로에서도 이름을 읽는다', async () => {
    const { fake, deps } = setup();
    fake.put('download.pdf', 'PDFBYTES');
    expect(await autoFixDownload(download('C:\\Users\\me\\Downloads\\논문\\download.pdf'), deps)).toMatchObject({
      status: 'renamed',
    });
  });

  it('실행 뒤 오래된 실행 기록을 정리한다', async () => {
    const { fake, deps } = setup();
    const trimRuns = vi.spyOn(deps.journal, 'trimRuns');
    fake.put('download.pdf', 'PDFBYTES');
    await autoFixDownload(download(), deps);
    expect(trimRuns).toHaveBeenCalledWith(20);
  });
});

describe('autoFixAlert(D18)', () => {
  const skip = (reason: AutoFixLogEntry['reason'], at: number): AutoFixLogEntry => ({
    at,
    downloadId: at,
    file: `${at}.pdf`,
    status: 'skipped',
    reason,
  });
  const log = [skip('permission', 3), skip('permission', 2), skip('unresolved', 1), skip('permission', 0)];

  it('켜져 있고 폴더가 있는데 권한이 없을 때만, 최근부터 이어진 권한 건너뜀을 센다', () => {
    expect(autoFixAlert({ enabled: true, hasFolder: true, access: 'prompt', log })).toEqual({ skipped: 2 });
    expect(autoFixAlert({ enabled: true, hasFolder: true, access: 'error', log: [] })).toEqual({ skipped: 0 });
    expect(autoFixAlert({ enabled: true, hasFolder: true, access: 'granted', log })).toBeNull();
    expect(autoFixAlert({ enabled: false, hasFolder: true, access: 'prompt', log })).toBeNull();
    expect(autoFixAlert({ enabled: true, hasFolder: false, access: 'prompt', log })).toBeNull();
  });
});

it('경로의 마지막 조각은 빈 경로와 맥·윈도우 구분자에서도 그대로 판정한다', () => {
  expect(baseName('')).toBe('');
  expect(baseName('논문.pdf')).toBe('논문.pdf');
  expect(baseName('/tmp/논문.pdf')).toBe('논문.pdf');
  expect(baseName('C:\\Downloads\\논문.pdf')).toBe('논문.pdf');
  expect(baseName('/tmp/')).toBe('');
});
