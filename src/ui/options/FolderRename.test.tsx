// 6.5(PLAN.md 12.4): 폴더 정리 탭의 이름 바꾸기. 가짜 폴더(APFS처럼 덮어쓰는 가짜)와 가짜 서지 결정으로
// 찾기 → 분석(진행·취소) → 한 번만 묻기(Crossref·잠금·외부 모델) → 미리보기(고치기·빼기·번호) → 실행(권한 요청이 먼저) → 결과.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NamingConfig } from '../../core/library/analyze';
import * as folderScan from '../../core/library/scan';
import * as renamePlan from '../../core/library/rename-plan';
import * as folderRules from '../../core/library/classify-rules';
import type { StoredFolder } from '../../core/library/folder-store';
import type { JournalEntry } from '../../core/library/rename-journal';
import type { CrossrefConsent, ResolveOutcome, TaskResponse } from '../../core/pdf/resolve-bib';
import { FolderRename } from './FolderRename';
import type { AiResult } from './ai-api';
import type { RenameApi } from './rename-api';
import { createFakeFs, type FakeFsHooks } from '../../../tests/helpers/fake-fs';
import type { VaultProvider } from '../../core/vault/vault';
import type { UsageStatus } from '../../core/llm/usage/ledger';
import { DEFAULT_USAGE_SETTINGS } from '../../core/llm/usage/limits';
import { formatTime } from '../llm/usage';
import { TOPIC_MAX_FOLDERS } from '../../core/llm/tasks/classify-topic';
import { t } from '../i18n';

afterEach(cleanup);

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

const resolved = (
  title: string,
  extra: Partial<Extract<ResolveOutcome, { status: 'resolved' }>> = {},
): ResolveOutcome => ({
  status: 'resolved',
  source: 'llm',
  via: 'text',
  checked: true,
  fields: { titleMain: title },
  ...extra,
});

type Decide = (path: string, consent: CrossrefConsent) => ResolveOutcome | Promise<ResolveOutcome>;

function setup(options: {
  files: string[];
  decide: Decide;
  hooks?: FakeFsHooks;
  external?: VaultProvider | null;
  vaultLocked?: boolean;
  missingOrigin?: string;
  usage?: UsageStatus | null;
  runTask?: (task: string, input: unknown) => Promise<TaskResponse>;
  aiState?: RenameApi['aiState'];
  /** 이미 있는 실행 기록(열쇠 1부터) */
  seed?: JournalEntry[];
}) {
  const fake = createFakeFs(options.hooks);
  for (const path of options.files) fake.put(path);
  const folder: StoredFolder = { handle: fake.root, name: 'root', pickedAt: 42 };
  const calls: { path: string; consent: CrossrefConsent }[] = [];
  const begun: unknown[] = [];
  const stored = new Map<number, JournalEntry>();
  options.seed?.forEach((entry, i) => stored.set(i + 1, entry));
  let nextId = stored.size + 1;
  const journal: RenameApi['journal'] = {
    begin: vi.fn(async (entry) => {
      begun.push(entry);
      stored.set(nextId, { ...entry, state: 'pending' });
      return nextId++;
    }),
    finish: vi.fn(async (id, entry) => {
      stored.set(id, { ...entry, state: 'done' });
    }),
    drop: vi.fn(async (id) => {
      stored.delete(id);
    }),
    records: async () => [...stored.entries()].map(([id, entry]) => ({ id, entry })),
    trimRuns: vi.fn(async () => 0),
  };
  const api: RenameApi = {
    naming: async () => NAMING,
    crossrefConsent: async () => 'unknown',
    aiState:
      options.aiState ??
      (async () =>
        ({
          vault: { exists: true, unlocked: !options.vaultLocked, items: {} },
          config: { activeExternal: options.external ?? null },
          permission: options.missingOrigin ? { origin: options.missingOrigin, granted: false } : undefined,
        }) as never),
    requestPermission: vi.fn(async () => true),
    unlock: vi.fn(async (password: string): Promise<AiResult> =>
      password === 'pw' ? { ok: true } : { ok: false, reason: 'wrong' },
    ),
    usageStatus: vi.fn(async () => options.usage ?? null),
    runTask: vi.fn(async (task: string, input: unknown) =>
      options.runTask ? options.runTask(task, input) : ({ ok: false, reason: 'error' } as const),
    ),
    session: async () => ({
      async resolve(consent, bytes) {
        const path = new TextDecoder().decode(bytes);
        calls.push({ path, consent });
        return options.decide(path, consent);
      },
      dispose: vi.fn(),
    }),
    journal,
    newRunId: () => 'run-1',
  };
  render(<FolderRename folder={folder} api={api} />);
  return { fake, api, calls, journal, begun, folder, stored };
}

const row = (id: string) => document.querySelector(`[data-row="${CSS.escape(id)}"]`) as HTMLElement;

describe('폴더 정리: 이름 바꾸기(6.5)', () => {
  it('스캔 파일 수가 제한되면 미리보기에서 처리 범위를 알린다', async () => {
    const originalScan = folderScan.scanFolder;
    const scan = vi.spyOn(folderScan, 'scanFolder').mockImplementation(async (...args) => ({
      ...(await originalScan(...args)),
      truncated: true,
    }));
    try {
      setup({ files: ['limit.pdf'], decide: () => resolved('백제 토기') });
      await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
      expect(await screen.findByText('파일이 많아 앞의 1개만 다룹니다.')).toBeTruthy();
      expect(scan).toHaveBeenCalledOnce();
    } finally {
      scan.mockRestore();
    }
  });

  it('스캔본 첫 쪽에서 읽은 서지임을 표시하고 적용 전에는 파일을 바꾸지 않는다', async () => {
    const { fake } = setup({ files: ['scan.pdf'], decide: () => resolved('고고학 보고서', { via: 'ocr' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await within(row('scan.pdf')).findByText('AI 읽기(첫 쪽 그림)')).toBeTruthy();
    expect(fake.list()).toEqual(['scan.pdf']);
  });

  it('폴더 읽기에 실패하면 안내하고 다시 시작할 수 있다', async () => {
    const { fake } = setup({ files: ['read-failure.pdf'], decide: () => resolved('제목') });
    const entries = fake.root.entries.bind(fake.root);
    fake.root.entries = async function* () {
      yield* [];
      throw new Error('permission revoked');
    };
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByText(/폴더를 읽지 못했습니다/)).toBeTruthy();
    fake.root.entries = entries;
    await userEvent.click(screen.getByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByRole('button', { name: '고른 1개 바꾸기' })).toBeTruthy();
  });

  it('분석 세션을 열지 못하면 오류를 표시하고 파일을 바꾸지 않는다', async () => {
    const { fake, api } = setup({ files: ['session-failure.pdf'], decide: () => resolved('제목') });
    api.session = async () => {
      throw new Error('unavailable');
    };
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByText('분석을 시작하지 못했습니다.')).toBeTruthy();
    expect(fake.list()).toEqual(['session-failure.pdf']);
  });

  it.each(['naming', 'crossrefConsent', 'aiState'] as const)(
    '분석 설정 %s를 읽지 못하면 파일을 건드리지 않고 다시 시도할 수 있다',
    async (field) => {
      const { fake, api } = setup({ files: ['settings-failure.pdf'], decide: () => resolved('제목') });
      await screen.findByText(/내장 AI는 앞 두 쪽/);
      vi.spyOn(api, field).mockRejectedValueOnce(new Error('settings unavailable'));
      await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
      expect(await screen.findByText('분석을 시작하지 못했습니다.')).toBeTruthy();
      expect(fake.list()).toEqual(['settings-failure.pdf']);
      await userEvent.click(screen.getByRole('button', { name: 'PDF 찾고 분석하기' }));
      expect(await screen.findByRole('button', { name: '고른 1개 바꾸기' })).toBeTruthy();
      expect(fake.list()).toEqual(['settings-failure.pdf']);
    },
  );

  it('화면을 닫은 뒤 AI 상태가 도착해도 파일을 분석하거나 변경하지 않는다', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<RenameApi['aiState']>>>();
    const { fake, api, calls } = setup({
      files: ['later.pdf'],
      decide: () => resolved('제목'),
      aiState: () => pending.promise,
    });
    cleanup();
    await act(async () => pending.resolve(null));
    expect(calls).toEqual([]);
    expect(api.runTask).not.toHaveBeenCalled();
    expect(fake.list()).toEqual(['later.pdf']);
  });

  it('Crossref 사용을 거절하면 동의가 필요한 파일을 거절 상태로 다시 분석한다', async () => {
    const { calls } = setup({
      files: ['consent-denied.pdf'],
      decide: (_path, consent) =>
        consent === 'unknown'
          ? { status: 'needs-crossref-consent', doi: '10.1234/example' }
          : { status: 'unresolved', reason: 'no-result' },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '쓰지 않기' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls.map((item) => item.consent)).toEqual(['unknown', 'denied']);
  });

  it('이름 설정이 누락된 상태에서는 동의 응답으로 재분석을 시작하지 않는다', async () => {
    const { fake, api, calls } = setup({
      files: ['missing-naming.pdf'],
      decide: () => ({ status: 'needs-crossref-consent', doi: '10.1234/example' }),
    });
    api.naming = async () => null as unknown as NamingConfig;
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '쓰지 않기' }));
    expect(calls).toHaveLength(1);
    expect(fake.list()).toEqual(['missing-naming.pdf']);
  });

  it('외부 제공자 권한을 거절하면 오류를 표시하고 파일을 다시 보내지 않는다', async () => {
    const { api, calls } = setup({
      files: ['permission-denied.pdf'],
      external: 'openai',
      missingOrigin: 'https://api.openai.com',
      decide: () => ({ status: 'needs-external-model', reason: 'no-permission' }),
    });
    vi.mocked(api.requestPermission).mockResolvedValue(false);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '접근 허용하고 계속' }));
    expect(await screen.findByText('제공자 주소에 접근할 권한을 받지 못했습니다.')).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(api.unlock).not.toHaveBeenCalled();
  });

  it('분석 전에 무엇이 어디로 가는지 알린다(내장·외부)', async () => {
    setup({ files: [], decide: () => resolved('x') });
    expect(await screen.findByText(/내장 AI는 앞 두 쪽의 글을 읽고/)).toBeTruthy();
    cleanup();
    setup({ files: [], decide: () => resolved('x'), external: 'anthropic' });
    expect(await screen.findByText(/스캔본 첫 쪽 이미지를 Anthropic에 보냅니다/)).toBeTruthy();
  });

  it('분석할 때마다 AI 설정을 다시 읽어 알림을 맞춘다', async () => {
    const { api } = setup({ files: ['a.pdf'], decide: () => resolved('x') });
    expect(await screen.findByText(/내장 AI는 앞 두 쪽/)).toBeTruthy();
    api.aiState = async () =>
      ({ vault: { exists: true, unlocked: true, items: {} }, config: { activeExternal: 'google' } }) as never;
    await userEvent.click(screen.getByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByText(/스캔본 첫 쪽 이미지를 Google에 보냅니다/)).toBeTruthy();
  });

  it('하위 폴더까지 찾아 분석하고, 겹치는 이름은 (2), "확인 안 됨"을 보인다', async () => {
    const { calls } = setup({
      files: ['a.pdf', 'Target Paper.pdf', 'sub/b.pdf'],
      decide: (path) =>
        path === 'a.pdf'
          ? resolved('target paper')
          : path === 'sub/b.pdf'
            ? resolved('Crossref Title', { source: 'crossref', via: 'doi', checked: false })
            : { status: 'unresolved', reason: 'no-result' },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: '고른 2개 바꾸기' });
    expect(calls.map((c) => c.path).sort()).toEqual(['Target Paper.pdf', 'a.pdf', 'sub/b.pdf']);
    expect(within(row('a.pdf')).getByText(/→ target paper \(2\)\.pdf/)).toBeTruthy();
    expect(within(row('a.pdf')).getByText(/같은 이름이 있어 번호를 붙임/)).toBeTruthy();
    expect(within(row('sub/b.pdf')).getByText('sub/')).toBeTruthy();
    expect(within(row('sub/b.pdf')).getByText('Crossref(DOI)')).toBeTruthy();
    expect(within(row('sub/b.pdf')).getByText('확인 안 됨')).toBeTruthy();
    expect(within(row('Target Paper.pdf')).getByText('서지를 찾지 못함')).toBeTruthy();
    expect((within(row('Target Paper.pdf')).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  });

  it('실행: 클릭에서 권한 요청을 먼저 부르고, 바꾸기 전에 기록하고, 결과를 요약한다(덮어쓰지 않음)', async () => {
    const { fake, begun, folder } = setup({
      files: ['a.pdf', 'Target Paper.pdf'],
      decide: (path) => (path === 'a.pdf' ? resolved('target paper') : { status: 'unresolved', reason: 'no-result' }),
    });
    const request = vi.spyOn(folder.handle, 'requestPermission');
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const execute = await screen.findByRole('button', { name: '고른 1개 바꾸기' });
    fireEvent.click(execute);
    expect(request).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('1개를 바꿨습니다(그중 옮긴 것 0개, 번호를 붙인 것 1개). 실패 0개.')).toBeTruthy();
    expect(fake.list()).toEqual(['Target Paper.pdf', 'target paper (2).pdf']);
    expect(fake.read('Target Paper.pdf')).toBe('Target Paper.pdf');
    expect(begun).toEqual([
      // 실행 직전에 폴더를 다시 읽어 번호까지 정한 이름(다른 파일의 이름을 가리키지 않는다)
      { runId: 'run-1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'target paper (2).pdf', at: expect.any(Number) },
    ]);
    expect(within(row('a.pdf')).getByText('바꿈 → target paper (2).pdf')).toBeTruthy();
  });

  it('권한을 받지 못하면 바꾸지 않는다', async () => {
    const { fake } = setup({ files: ['a.pdf'], decide: () => resolved('New'), hooks: { permission: 'prompt' } });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await screen.findByText('폴더 권한을 받지 못해 바꾸지 않았습니다.')).toBeTruthy();
    expect(fake.list()).toEqual(['a.pdf']);
  });

  it('사용 중인 파일은 실패 사유를 표시하고 원본을 보존한다', async () => {
    const { fake } = setup({
      files: ['busy.pdf'],
      decide: () => resolved('새 이름'),
      hooks: { moveError: () => Object.assign(new Error('busy'), { name: 'NoModificationAllowedError' }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await within(row('busy.pdf')).findByText('다른 프로그램이 쓰는 중(원본 그대로)')).toBeTruthy();
    expect(fake.read('busy.pdf')).toBe('busy.pdf');
    expect(fake.read('새 이름.pdf')).toBeNull();
  });

  it('실행 기록을 쓰는 동안 진행 상황을 보이고 중복 실행을 막는다', async () => {
    const { fake, journal } = setup({ files: ['a.pdf'], decide: () => resolved('New') });
    const gate = Promise.withResolvers<void>();
    const begin = vi.mocked(journal.begin);
    const original = begin.getMockImplementation()!;
    begin.mockImplementationOnce(async (entry) => {
      await gate.promise;
      return original(entry);
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await screen.findByText('이름 바꾸는 중… 0 / 1')).toBeTruthy();
    const execute = screen.getByRole('button', { name: '고른 1개 바꾸기' });
    expect(execute).toHaveProperty('disabled', true);
    await userEvent.click(execute);
    expect(fake.list()).toEqual(['a.pdf']);
    expect(begin).toHaveBeenCalledOnce();
    gate.resolve();
    expect(await screen.findByText('바꿈 → New.pdf')).toBeTruthy();
    expect(fake.list()).toEqual(['New.pdf']);
    expect(begin).toHaveBeenCalledOnce();
  });

  it('권한 응답을 기다리는 동안 중복 실행을 막고 거절하면 다시 시도할 수 있다', async () => {
    const { fake, folder, journal } = setup({ files: ['a.pdf'], decide: () => resolved('New') });
    const permission = Promise.withResolvers<PermissionState>();
    const request = vi.spyOn(folder.handle, 'requestPermission').mockReturnValueOnce(permission.promise);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const button = await screen.findByRole('button', { name: '고른 1개 바꾸기' });
    await userEvent.click(button);
    expect(button).toHaveProperty('disabled', true);
    await userEvent.click(button);
    expect(request).toHaveBeenCalledOnce();
    expect(journal.begin).not.toHaveBeenCalled();
    permission.resolve('denied');
    expect(await screen.findByText('폴더 권한을 받지 못해 바꾸지 않았습니다.')).toBeTruthy();
    expect(button).toHaveProperty('disabled', false);
    expect(fake.list()).toEqual(['a.pdf']);
    await userEvent.click(button);
    await screen.findByText('바꿈 → New.pdf');
    expect(fake.list()).toEqual(['New.pdf']);
  });

  it('화면이 갱신되기 전 실행을 연속 클릭해도 폴더 권한을 한 번만 요청한다', async () => {
    const { fake, folder, journal } = setup({ files: ['a.pdf'], decide: () => resolved('New') });
    const permission = Promise.withResolvers<PermissionState>();
    const request = vi.spyOn(folder.handle, 'requestPermission').mockReturnValue(permission.promise);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const button = await screen.findByRole('button', { name: '고른 1개 바꾸기' });
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(request).toHaveBeenCalledOnce();
    await act(async () => permission.resolve('granted'));
    expect(await screen.findByText('바꿈 → New.pdf')).toBeTruthy();
    expect(fake.list()).toEqual(['New.pdf']);
    expect(journal.begin).toHaveBeenCalledOnce();
  });

  it('권한을 기다리다 화면을 닫으면 나중에 허용돼도 이전 폴더를 변경하지 않는다', async () => {
    const { fake, folder, journal } = setup({ files: ['a.pdf'], decide: () => resolved('New') });
    const permission = Promise.withResolvers<PermissionState>();
    vi.spyOn(folder.handle, 'requestPermission').mockReturnValue(permission.promise);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    cleanup();
    permission.resolve('granted');
    await permission.promise;
    expect(fake.list()).toEqual(['a.pdf']);
    expect(journal.begin).not.toHaveBeenCalled();
  });

  it('권한 요청이 예외로 끝나도 파일은 그대로 두고 안내한다', async () => {
    const { fake } = setup({ files: ['permission-reject.pdf'], decide: () => resolved('New') });
    fake.root.requestPermission = async () => {
      throw new Error('permission unavailable');
    };
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await screen.findByText('폴더 권한을 받지 못해 바꾸지 않았습니다.')).toBeTruthy();
    expect(fake.list()).toEqual(['permission-reject.pdf']);
  });

  it('권한 요청이 즉시 예외를 내도 파일을 보존하고 다시 시도할 수 있다', async () => {
    const { fake, folder } = setup({ files: ['permission-throw.pdf'], decide: () => resolved('New') });
    vi.spyOn(folder.handle, 'requestPermission').mockImplementationOnce(() => {
      throw new Error('permission unavailable');
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await screen.findByText('폴더 권한을 받지 못해 바꾸지 않았습니다.')).toBeTruthy();
    expect(fake.list()).toEqual(['permission-throw.pdf']);
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await screen.findByText('바꿈 → New.pdf')).toBeTruthy();
    expect(fake.list()).toEqual(['New.pdf']);
  });

  it('실행 준비가 예외로 끝나면 파일은 그대로 두고 다시 분석할 수 있다', async () => {
    const { fake, api, journal } = setup({ files: ['run-error.pdf'], decide: () => resolved('제목') });
    api.newRunId = () => {
      throw new Error('run identifier unavailable');
    };
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await screen.findByText('작업을 마치지 못했습니다. 실행 기록과 파일을 확인해 주세요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '다시 찾고 분석하기' })).not.toHaveProperty('disabled', true);
    expect(fake.list()).toEqual(['run-error.pdf']);
    expect(journal.begin).not.toHaveBeenCalled();
  });

  it('오래된 기록 정리가 실패해도 실행 결과와 변경된 파일을 유지한다', async () => {
    const { fake, journal } = setup({ files: ['trim-error.pdf'], decide: () => resolved('완료 제목') });
    vi.mocked(journal.trimRuns).mockRejectedValueOnce(new Error('storage'));
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await screen.findByText(/바꿈 → 완료 제목.pdf/)).toBeTruthy();
    expect(fake.list()).toEqual(['완료 제목.pdf']);
  });

  it('두 번째 실행 기록을 만들지 못하면 첫 파일의 기록을 남기고 나머지 원본은 보존한다', async () => {
    const { fake, journal, stored } = setup({
      files: ['partial-a.pdf', 'partial-b.pdf'],
      decide: (path) => resolved(path === 'partial-a.pdf' ? '첫 번째 논문' : '두 번째 논문'),
    });
    const begin = vi.mocked(journal.begin);
    const original = begin.getMockImplementation()!;
    begin.mockImplementationOnce(original).mockRejectedValueOnce(new Error('journal unavailable'));
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 2개 바꾸기' }));
    expect(await screen.findByText('바꾼 기록을 남기지 못해 멈췄습니다.')).toBeTruthy();
    expect(fake.list()).toEqual(['partial-b.pdf', '첫 번째 논문.pdf']);
    expect(fake.read('partial-b.pdf')).toBe('partial-b.pdf');
    expect([...stored.values()]).toMatchObject([{ from: 'partial-a.pdf', to: '첫 번째 논문.pdf', state: 'done' }]);
    await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
    await waitFor(() => expect(fake.list()).toEqual(['partial-a.pdf', 'partial-b.pdf']));
    expect(fake.read('partial-a.pdf')).toBe('partial-a.pdf');
  });

  it('줄마다 고치기·빼기: 고친 이름은 정리되고, 쓸 수 없는 이름은 알린다', async () => {
    const { fake } = setup({ files: ['a.pdf', 'b.pdf'], decide: (path) => resolved(`T ${path}`) });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: '고른 2개 바꾸기' });
    const edit = screen.getByRole('textbox', { name: 'a.pdf의 새 이름' });
    fireEvent.change(edit, { target: { value: '내 제목: 부제' } });
    expect(within(row('a.pdf')).getByText('→ 내 제목 부제.pdf')).toBeTruthy();
    fireEvent.change(edit, { target: { value: '..' } });
    expect(within(row('a.pdf')).getByText('쓸 수 없는 이름입니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '고른 1개 바꾸기' })).toBeTruthy();
    fireEvent.change(edit, { target: { value: '내 제목' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'b.pdf 고르기' }));
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText(/1개를 바꿨습니다/);
    expect(fake.list()).toEqual(['b.pdf', '내 제목.pdf']);
  });

  it('모두 고르기는 이름이 있는 줄만 켜고 끈다', async () => {
    setup({
      files: ['a.pdf', 'b.pdf', 'c.pdf'],
      decide: (path) => (path === 'c.pdf' ? { status: 'unresolved', reason: 'no-result' } : resolved(`T ${path}`)),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const all = (await screen.findByRole('checkbox', { name: '모두 고르기' })) as HTMLInputElement;
    await screen.findByRole('button', { name: '고른 2개 바꾸기' });
    expect(all.checked).toBe(true);
    fireEvent.click(all);
    expect(screen.getByRole('button', { name: '고른 0개 바꾸기' })).toBeTruthy();
    fireEvent.click(all);
    expect(screen.getByRole('button', { name: '고른 2개 바꾸기' })).toBeTruthy();
  });

  it('Crossref 허락은 묶음에서 한 번 묻고, 답하면 그 파일들만 다시 분석한다', async () => {
    const { calls } = setup({
      files: ['a.pdf', 'b.pdf', 'c.pdf', 'scan.pdf'],
      decide: (path, consent) =>
        path === 'c.pdf'
          ? resolved('Cee')
          : path === 'scan.pdf'
            ? { status: 'needs-external-model', reason: 'not-configured' }
            : consent === 'unknown'
              ? { status: 'needs-crossref-consent', doi: `10.1234/${path}` }
              : resolved(`From ${consent} ${path}`, { source: 'crossref', via: 'doi' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByText(/DOI가 있는 파일이 2개 있습니다/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Crossref 쓰기' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Crossref 쓰기' }));
    await screen.findByRole('button', { name: '고른 3개 바꾸기' });
    // 외부 모델이 필요한 파일은 다시 분석하지 않는다(그 답이 아니다)
    expect(calls.slice(4)).toEqual([
      { path: 'a.pdf', consent: 'granted' },
      { path: 'b.pdf', consent: 'granted' },
    ]);
    expect(screen.queryByText(/DOI가 있는 파일이/)).toBeNull();
  });

  it('대소문자만 다른 새 이름은 "바뀌지 않음"이고 고르지 않는다', async () => {
    setup({ files: ['paper.pdf'], decide: () => resolved('PAPER') });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await within(await waitFor(() => row('paper.pdf'))).findByText('바뀌지 않음')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'paper.pdf 고르기' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('button', { name: '고른 0개 바꾸기' })).toBeTruthy();
  });

  it('제공자 접근 허용 후 차단된 파일만 다시 분석한다', async () => {
    let granted = false;
    const { api, calls } = setup({
      files: ['a.pdf', 'b.pdf'],
      external: 'openai',
      missingOrigin: 'https://api.openai.com',
      decide: (path) =>
        path === 'a.pdf' && !granted
          ? { status: 'needs-external-model', reason: 'no-permission' }
          : resolved('T ' + path),
    });
    vi.mocked(api.requestPermission).mockImplementation(async () => {
      granted = true;
      return true;
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '접근 허용하고 계속' }));
    await screen.findByRole('button', { name: '고른 2개 바꾸기' });
    expect(api.requestPermission).toHaveBeenCalledWith('https://api.openai.com');
    expect(api.unlock).not.toHaveBeenCalled();
    expect(calls.map((c) => c.path)).toEqual(['a.pdf', 'b.pdf', 'a.pdf']);
  });

  it('제공자 권한과 보관소 잠금이 모두 필요하면 권한을 받은 뒤 암호를 확인한다', async () => {
    let unlocked = false;
    const { api, calls } = setup({
      files: ['both.pdf'],
      external: 'openai',
      vaultLocked: true,
      missingOrigin: 'https://api.openai.com',
      decide: () => (unlocked ? resolved('복원한 제목') : { status: 'locked' }),
    });
    vi.mocked(api.unlock).mockImplementation(async (password) => {
      unlocked = password === 'pw';
      return unlocked ? { ok: true } : { ok: false, reason: 'wrong' };
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '접근 허용하고 계속' }));
    expect(api.requestPermission).toHaveBeenCalledWith('https://api.openai.com');
    expect(api.unlock).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    const input = await screen.findByLabelText(/키 보관소가 잠겨/);
    await userEvent.type(input, 'pw{Enter}');
    await screen.findByRole('button', { name: '고른 1개 바꾸기' });
    expect(api.unlock).toHaveBeenCalledWith('pw');
    expect(calls).toHaveLength(2);
  });

  it('제공자 권한 요청이 실패해도 안내하고 다시 요청할 수 있다', async () => {
    const { api, calls } = setup({
      files: ['a.pdf'],
      external: 'openai',
      missingOrigin: 'https://api.openai.com',
      decide: () => ({ status: 'needs-external-model', reason: 'no-permission' }),
    });
    vi.mocked(api.requestPermission).mockRejectedValueOnce(new Error('permission service unavailable'));
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '접근 허용하고 계속' }));
    expect(await screen.findByText('제공자 주소에 접근할 권한을 받지 못했습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '접근 허용하고 계속' })).not.toHaveProperty('disabled', true);
    expect(calls).toHaveLength(1);
  });

  it('제공자 접근 안내를 닫은 뒤 다시 열어 권한을 요청할 수 있다', async () => {
    const { api, calls } = setup({
      files: ['permission-dismiss.pdf'],
      external: 'openai',
      missingOrigin: 'https://api.openai.com',
      decide: (_path, _consent) => ({ status: 'needs-external-model', reason: 'no-permission' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.requestPermission).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '외부 AI 접근 허용' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '접근 허용하고 계속' }));
    await waitFor(() => expect(api.requestPermission).toHaveBeenCalledWith('https://api.openai.com'));
    await waitFor(() => expect(calls).toHaveLength(2));
  });

  it('잠금 해제를 기다리는 동안 다시 제출해도 중복 요청하지 않는다', async () => {
    const pending = Promise.withResolvers<AiResult>();
    const { api, calls } = setup({ files: ['locked.pdf'], decide: () => ({ status: 'locked' }) });
    vi.mocked(api.unlock).mockReturnValue(pending.promise);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const input = await screen.findByLabelText(/키 보관소가 잠겨/);
    await userEvent.type(input, 'pw{Enter}');
    expect(api.unlock).toHaveBeenCalledOnce();
    const form = input.closest('form');
    if (!form) throw new Error('unlock form missing');
    fireEvent.submit(form);
    expect(api.unlock).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(1);
    await act(async () => pending.resolve({ ok: false, reason: 'wrong' }));
    expect(await screen.findByText('잠금을 풀지 못했습니다. 암호를 확인하세요.')).toBeTruthy();
  });

  it('잠금 해제 요청이 실패해도 암호를 지우고 다시 시도할 수 있다', async () => {
    const { api, calls } = setup({ files: ['a.pdf'], decide: () => ({ status: 'locked' }) });
    vi.mocked(api.unlock).mockRejectedValueOnce(new Error('worker unavailable'));
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const input = await screen.findByLabelText(/키 보관소가 잠겨/);
    await userEvent.type(input, 'pw{Enter}');
    expect(await screen.findByText('잠금을 풀지 못했습니다. 암호를 확인하세요.')).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe('');
    await userEvent.type(input, 'retry');
    expect(screen.getByRole('button', { name: '잠금 풀고 다시 분석' })).not.toHaveProperty('disabled', true);
    expect(calls).toHaveLength(1);
  });

  it('잠금은 한 번 묻고, 풀면 잠겨서 못 읽은 파일만 다시 분석한다', async () => {
    let unlocked = false;
    const { calls, api } = setup({
      files: ['a.pdf', 'b.pdf'],
      decide: (path) => (path === 'a.pdf' && !unlocked ? { status: 'locked' } : resolved(`T ${path}`)),
    });
    vi.mocked(api.unlock).mockImplementation(async (password) => {
      unlocked = password === 'pw';
      return unlocked ? { ok: true } : { ok: false, reason: 'wrong' };
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const input = await screen.findByLabelText(/키 보관소가 잠겨.*파일 1개만 다시 분석/);
    await userEvent.type(input, 'nope');
    await userEvent.click(screen.getByRole('button', { name: '잠금 풀고 다시 분석' }));
    expect(await screen.findByText('잠금을 풀지 못했습니다. 암호를 확인하세요.')).toBeTruthy();
    await userEvent.type(input, 'pw');
    await userEvent.click(screen.getByRole('button', { name: '잠금 풀고 다시 분석' }));
    await screen.findByRole('button', { name: '고른 2개 바꾸기' });
    expect(calls.map((c) => c.path)).toEqual(['a.pdf', 'b.pdf', 'a.pdf']);
  });

  it('잠금 해제 안내를 닫으면 암호를 지우고 나중에 다시 열 수 있다', async () => {
    setup({
      files: ['dismiss-vault.pdf'],
      external: 'openai',
      vaultLocked: true,
      decide: () => ({ status: 'locked' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const dialog = await screen.findByRole('dialog');
    const password = within(dialog).getByLabelText(/키 보관소/);
    await userEvent.type(password, 'temporary');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '키 보관소 잠금 풀기' }));
    expect((within(screen.getByRole('dialog')).getByLabelText(/키 보관소/) as HTMLInputElement).value).toBe('');
  });

  it('내장 모델을 내려받기 전과 내려받는 중에는 파일별로 다음 조치를 안내한다', async () => {
    setup({
      files: ['a.pdf', 'b.pdf'],
      decide: (path) => ({
        status: 'unresolved',
        reason: 'llm-failed',
        detail: path === 'a.pdf' ? 'needs-download' : 'downloading',
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByText(/내장 AI 모델을 먼저 내려받아야/)).toBeTruthy();
    expect((await screen.findByRole('link', { name: '내장 모델 다운로드 설정 열기' })).getAttribute('href')).toBe(
      'options.html#ai',
    );
    expect(await screen.findByText(/내장 AI 모델을 내려받는 중/)).toBeTruthy();
  });

  it('외부 모델이 필요하면 한 번 알리고, 연결한 뒤 돌아와 다시 분석하라고 한다(탭을 옮기면 표가 사라진다)', async () => {
    setup({
      files: ['a.pdf', 'scan.pdf'],
      decide: (path) =>
        path === 'scan.pdf' ? { status: 'needs-external-model', reason: 'not-configured' } : resolved('A'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByText(/1개는 외부 AI 모델이 있어야 읽을 수 있습니다.*'다시 찾고 분석하기'/)).toBeTruthy();
    expect(screen.queryByLabelText(/키 보관소가 잠겨/)).toBeNull();
  });

  it('외부 모델이 잠겨 있으면 "외부 모델 필요"·"AI 오류"도 잠금 풀기로 묻고, 풀면 그 파일들만 다시 분석한다', async () => {
    let unlocked = false;
    const { calls, api } = setup({
      files: ['ko.pdf', 'err.pdf', 'ok.pdf'],
      external: 'openai',
      vaultLocked: true,
      decide: (path) =>
        unlocked || path === 'ok.pdf'
          ? resolved(`T ${path}`)
          : path === 'ko.pdf'
            ? { status: 'needs-external-model', reason: 'unsupported-language' }
            : { status: 'unresolved', reason: 'llm-failed', detail: 'downloadable' },
    });
    vi.mocked(api.unlock).mockImplementation(async () => {
      unlocked = true;
      return { ok: true };
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const input = await screen.findByLabelText(/키 보관소가 잠겨.*파일 2개만 다시 분석/);
    expect(screen.queryByText(/외부 AI 모델이 있어야 읽을 수 있습니다/)).toBeNull();
    await userEvent.type(input, 'pw');
    await userEvent.click(screen.getByRole('button', { name: '잠금 풀고 다시 분석' }));
    await screen.findByRole('button', { name: '고른 3개 바꾸기' });
    expect(calls.map((c) => c.path)).toEqual(['err.pdf', 'ko.pdf', 'ok.pdf', 'err.pdf', 'ko.pdf']);
  });

  it('분석 중 멈추면 거기까지만 보이고 남은 파일은 기다림', async () => {
    let release: (value: ResolveOutcome) => void = () => undefined;
    setup({
      files: ['a.pdf', 'b.pdf'],
      decide: (path) =>
        path === 'a.pdf' ? resolved('A') : new Promise<ResolveOutcome>((resolve) => (release = resolve)),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '멈추기' }));
    release({ status: 'unresolved', reason: 'aborted' });
    expect(await screen.findByText('분석을 멈췄습니다. 끝난 파일까지만 보입니다.')).toBeTruthy();
    expect(within(row('b.pdf')).getByText('기다리는 중')).toBeTruthy();
  });

  it('PDF가 없으면 알린다', async () => {
    setup({ files: ['note.txt'], decide: () => resolved('x') });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByText('이 폴더에는 PDF가 없습니다.')).toBeTruthy();
  });
});

describe('폴더 정리: 사용 한도(6.6b)', () => {
  const ZERO = { calls: 0, input: 0, output: 0, cache: 0 };
  const status = (block: UsageStatus['block']): UsageStatus => ({
    settings: DEFAULT_USAGE_SETTINGS,
    totals: { hour: { ...ZERO }, day: { ...ZERO } },
    byProvider: {},
    block,
  });
  const quota: ResolveOutcome = { status: 'unresolved', reason: 'quota' };

  it('한도에 걸린 파일은 "사용 한도에 걸림"이고, 배너 하나에 언제 다시 쓸 수 있는지 보인다(DOI로 찾은 파일은 그대로)', async () => {
    const retryAt = Date.UTC(2026, 11, 6, 3, 30);
    const { api } = setup({
      files: ['q-doi.pdf', 'q-a.pdf', 'q-b.pdf'],
      decide: (path) => (path === 'q-doi.pdf' ? resolved('By DOI', { source: 'crossref', via: 'doi' }) : quota),
      usage: status({ metric: 'calls', window: 'hour', limit: 60, used: 60, retryAt }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const banner = await waitFor(() => {
      const found = document.querySelector('[data-ask="quota"]');
      if (!found) throw new Error('no banner');
      return found as HTMLElement;
    });
    expect(banner.textContent).toContain('사용 한도에 도달해 파일 2개를 보내지 않았습니다');
    expect(banner.textContent).toContain(
      `최근 1시간 호출 수 60 / 60). ${formatTime(retryAt)}부터 다시 쓸 수 있습니다.`,
    );
    expect(banner.textContent).toContain('AI 탭');
    expect(within(row('q-a.pdf')).getByText('사용 한도에 걸림')).toBeTruthy();
    expect(within(row('q-doi.pdf')).queryByText('사용 한도에 걸림')).toBeNull();
    expect(screen.getByRole('button', { name: '고른 1개 바꾸기' })).toBeTruthy();
    expect(api.usageStatus).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/AI 오류/)).toBeNull();
  });

  it('지금은 풀렸으면 다시 분석하라고 하고, 한도에 걸린 파일이 없으면 묻지도 보이지도 않는다', async () => {
    const { api } = setup({ files: ['q-now.pdf'], decide: () => quota, usage: status(null) });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    expect(await screen.findByText(/지금은 다시 쓸 수 있습니다/)).toBeTruthy();
    cleanup();
    const other = setup({ files: ['q-ok.pdf'], decide: () => resolved('Q OK') });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: '고른 1개 바꾸기' });
    expect(document.querySelector('[data-ask="quota"]')).toBeNull();
    expect(other.api.usageStatus).not.toHaveBeenCalled();
    expect(api.usageStatus).toHaveBeenCalledTimes(1);
  });
  it('한도 상태를 읽지 못하면 "지금은 쓸 수 있다"고 하지 않는다', async () => {
    setup({ files: ['q-fail.pdf'], decide: () => quota, usage: null });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const banner = await waitFor(() => {
      const found = document.querySelector('[data-ask="quota"]');
      if (!found) throw new Error('no banner');
      return found as HTMLElement;
    });
    expect(banner.textContent).toContain('사용 한도에 도달해 파일 1개를 보내지 않았습니다');
    expect(banner.textContent).not.toContain('지금은 다시 쓸 수 있습니다');
    expect(banner.textContent).toContain('AI 탭');
  });

  it('한도 조회가 예외로 실패해도 제한이 풀렸다고 표시하지 않고 파일을 건드리지 않는다', async () => {
    const { api, fake } = setup({ files: ['q-error.pdf'], decide: () => quota });
    vi.mocked(api.usageStatus).mockRejectedValue(new Error('usage unavailable'));
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const banner = await waitFor(() => {
      const found = document.querySelector('[data-ask="quota"]');
      if (!found) throw new Error('no banner');
      return found as HTMLElement;
    });
    expect(banner.textContent).toContain('사용 한도에 도달해 파일 1개를 보내지 않았습니다');
    expect(banner.textContent).not.toContain('지금은 다시 쓸 수 있습니다');
    expect(fake.read('q-error.pdf')).toBeDefined();
  });

  it('일부만 다시 분석해도(Crossref 허락) 한도에 걸린 줄이 남아 있으면 배너가 남는다', async () => {
    const retryAt = Date.UTC(2026, 11, 6, 5, 0);
    const { api } = setup({
      files: ['q-quota.pdf', 'q-doi2.pdf'],
      decide: (path, consent) =>
        path === 'q-quota.pdf'
          ? quota
          : consent === 'unknown'
            ? { status: 'needs-crossref-consent', doi: '10.1234/q' }
            : resolved('Q Doi', { source: 'crossref', via: 'doi' }),
      usage: status({ metric: 'input', window: 'day', limit: 1000, used: 1000, retryAt }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Crossref 쓰기' }));
    await screen.findByRole('button', { name: '고른 1개 바꾸기' });
    const banner = await waitFor(() => {
      const found = document.querySelector('[data-ask="quota"]');
      if (!found) throw new Error('no banner');
      return found as HTMLElement;
    });
    expect(banner.textContent).toContain(`${formatTime(retryAt)}부터 다시 쓸 수 있습니다`);
    expect(api.usageStatus).toHaveBeenCalledTimes(2);
  });
});

describe('폴더 정리: 옮기기(6.6)', () => {
  const select = (id: string) => within(row(id)).getByRole('combobox', { name: '옮길 폴더' }) as HTMLSelectElement;
  const checkbox = (id: string) => within(row(id)).getByRole('checkbox') as HTMLInputElement;

  it('연도·유형 폴더로 옮기기를 제안하고 근거를 보인다. 옮길 폴더의 같은 이름은 (2), 주제 폴더의 파일은 제안만', async () => {
    const { fake, begun } = setup({
      files: ['a.pdf', '논문/2024/Alpha.pdf', '2023/old.pdf', '고고학/z.pdf'],
      decide: (path) =>
        path === 'a.pdf'
          ? resolved('alpha', {
              source: 'crossref',
              via: 'doi',
              fields: { titleMain: 'alpha', year: '2024' },
              kind: 'article',
            })
          : path === '고고학/z.pdf'
            ? resolved('Zed', { fields: { titleMain: 'Zed', year: '2024' }, kind: 'article' })
            : resolved(path.split('/').pop()!.replace('.pdf', '')),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: '고른 2개 바꾸기' });
    expect(select('a.pdf').value).toBe('f:논문/2024');
    expect(within(row('a.pdf')).getByText('→ alpha (2).pdf (같은 이름이 있어 번호를 붙임)')).toBeTruthy();
    expect(within(row('a.pdf')).getByText('연도 2024 · 논문(Crossref)')).toBeTruthy();
    // 주제 폴더: 이름은 바꾸되 옮기지 않는다(제안만)
    expect(select('고고학/z.pdf').value).toBe('');
    expect(
      within(row('고고학/z.pdf')).getByText('제안: 논문/2024/ (주제 폴더에 있는 파일이라 고르지 않음)'),
    ).toBeTruthy();
    expect(within(row('고고학/z.pdf')).getByText('연도 2024 · 논문(AI 추정)')).toBeTruthy();
    // 고를 수 있는 곳은 스캔한 폴더와 그대로(지금 폴더는 빼고)
    expect([...select('a.pdf').options].map((o) => o.textContent)).toEqual([
      '그대로',
      '2023/',
      '고고학/',
      '논문/',
      '논문/2024/',
    ]);
    fake.put('논문/2024/ALPHA (2).pdf', 'KEEP');
    await userEvent.click(screen.getByRole('button', { name: '고른 2개 바꾸기' }));
    expect(await screen.findByText('2개를 바꿨습니다(그중 옮긴 것 1개, 번호를 붙인 것 1개). 실패 0개.')).toBeTruthy();
    expect(within(row('a.pdf')).getByText('옮김 → 논문/2024/alpha (3).pdf')).toBeTruthy();
    expect(fake.list('논문/2024')).toEqual(['ALPHA (2).pdf', 'Alpha.pdf', 'alpha (3).pdf']);
    expect(fake.read('논문/2024/ALPHA (2).pdf')).toBe('KEEP');
    expect(fake.list('고고학')).toEqual(['Zed.pdf']);
    expect(begun).toContainEqual(expect.objectContaining({ dir: [], toDir: ['논문', '2024'], from: 'a.pdf' }));
  });

  it('새 연도 폴더는 체크했을 때만 제안하고, 실행하면 기록하고 만든다', async () => {
    const { fake, begun } = setup({
      files: ['b.pdf', 'c.pdf', '2022/x.pdf', '2023/y.pdf'],
      decide: (path) =>
        path === 'b.pdf' || path === 'c.pdf'
          ? resolved(path === 'b.pdf' ? 'b' : 'c', { fields: { titleMain: path[0]!, year: '2024' } })
          : resolved(path.split('/').pop()!.replace('.pdf', '')),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: '고른 0개 바꾸기' });
    expect(select('b.pdf').value).toBe('');
    expect(checkbox('b.pdf').checked).toBe(false);
    // 사용자가 건드린 줄(c)은 새 폴더 체크를 바꿔도 고름을 다시 정하지 않는다
    await userEvent.click(checkbox('c.pdf'));
    await userEvent.click(checkbox('c.pdf'));
    await userEvent.click(screen.getByRole('checkbox', { name: /이번에만 누락된 연도 폴더 만들기/ }));
    expect(select('b.pdf').value).toBe('n:2024');
    expect(checkbox('b.pdf').checked).toBe(true);
    expect(select('c.pdf').value).toBe('n:2024');
    expect(checkbox('c.pdf').checked).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText('1개를 바꿨습니다(그중 옮긴 것 1개, 번호를 붙인 것 0개). 실패 0개.');
    expect(fake.list()).toEqual(['2022', '2023', '2024', 'c.pdf']);
    expect(fake.list('2024')).toEqual(['b.pdf']);
    expect(begun).toEqual([
      expect.objectContaining({ op: 'mkdir', dir: [], from: '2024' }),
      expect.objectContaining({ toDir: ['2024'], from: 'b.pdf', to: 'b.pdf' }),
    ]);
  });

  it('기존 논문 폴더 아래 새 연도 폴더를 제안하고 확인 후 만든다', async () => {
    const { fake, begun } = setup({
      files: ['논문/a.pdf', '논문/2022/old.pdf'],
      decide: (path) =>
        path === '논문/a.pdf'
          ? resolved('새 논문', { fields: { titleMain: '새 논문', year: '2024' }, kind: 'article' })
          : resolved('old'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: /이번에만 누락된 연도 폴더 만들기/ }));
    expect(select('논문/a.pdf').value).toBe('n:논문/2024');
    expect(fake.list('논문')).toContain('a.pdf');
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText(/1개를 바꿨습니다/);
    expect(fake.list('논문/2024')).toEqual(['새 논문.pdf']);
    expect(begun).toContainEqual(expect.objectContaining({ op: 'mkdir', dir: ['논문'], from: '2024' }));
  });

  it('주제 폴더 안의 파일은 새 연도 폴더를 제안만 하고 사용자가 고를 때 옮긴다', async () => {
    const { fake } = setup({
      files: ['고고학/a.pdf', '논문/2022/old.pdf'],
      decide: (path) =>
        path === '고고학/a.pdf'
          ? resolved('새 논문', { fields: { titleMain: '새 논문', year: '2024' }, kind: 'article' })
          : resolved('old'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: /이번에만 누락된 연도 폴더 만들기/ }));
    expect(
      within(row('고고학/a.pdf')).getByText('제안: 논문/2024/ (주제 폴더에 있는 파일이라 고르지 않음)'),
    ).toBeTruthy();
    expect(select('고고학/a.pdf').value).toBe('');
    expect(fake.list('고고학')).toEqual(['a.pdf']);
    await userEvent.selectOptions(select('고고학/a.pdf'), 'n:논문/2024');
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText(/1개를 바꿨습니다/);
    expect(fake.list('논문/2024')).toEqual(['새 논문.pdf']);
  });

  it('새 연도 폴더 선택은 첫 분석에만 쓰고 다시 찾을 때 초기화한다', async () => {
    setup({
      files: ['b.pdf', '2023/y.pdf'],
      decide: (path) =>
        path === 'b.pdf' ? resolved('b', { fields: { titleMain: 'b', year: '2024' } }) : resolved('y'),
    });
    const create = await screen.findByRole('checkbox', { name: /이번에만 누락된 연도 폴더 만들기/ });
    await userEvent.click(create);
    await userEvent.click(screen.getByRole('button', { name: 'PDF 찾고 분석하기' }));
    await waitFor(() => expect(select('b.pdf').value).toBe('n:2024'));
    await userEvent.click(screen.getByRole('button', { name: '다시 찾고 분석하기' }));
    await waitFor(() => expect(select('b.pdf').value).toBe(''));
    expect((create as HTMLInputElement).checked).toBe(false);
    expect(checkbox('b.pdf').checked).toBe(false);
  });

  it('체크를 끄면 건드리지 않은 줄의 새 폴더 제안과 고름이 사라진다', async () => {
    setup({
      files: ['b.pdf', '2023/y.pdf'],
      decide: (path) =>
        path === 'b.pdf' ? resolved('b', { fields: { titleMain: 'b', year: '2024' } }) : resolved('y'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    const create = await screen.findByRole('checkbox', { name: /이번에만 누락된 연도 폴더 만들기/ });
    await userEvent.click(create);
    expect(select('b.pdf').value).toBe('n:2024');
    await userEvent.click(create);
    expect(select('b.pdf').value).toBe('');
    expect(checkbox('b.pdf').checked).toBe(false);
    expect([...select('b.pdf').options].some((o) => o.value.startsWith('n:'))).toBe(false);
  });

  it('새 폴더를 만들 상위 폴더를 확인할 수 없으면 파일을 옮기지 않는다', async () => {
    const classify = vi.spyOn(folderRules, 'classifyByRules').mockReturnValue({
      status: 'create',
      parentKey: 'missing-parent',
      name: '2024',
      preselect: true,
    });
    try {
      const { fake, begun } = setup({ files: ['missing-parent.pdf'], decide: () => resolved('새 이름') });
      await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
      expect(await screen.findByRole('button', { name: '고른 0개 바꾸기' })).toHaveProperty('disabled', true);
      expect(fake.list()).toEqual(['missing-parent.pdf']);
      expect(begun).toEqual([]);
    } finally {
      classify.mockRestore();
    }
  });

  it('미리보기의 목적지 폴더를 확인할 수 없으면 파일을 옮기지 않는다', async () => {
    const originalPlan = renamePlan.planNames;
    const plan = vi
      .spyOn(renamePlan, 'planNames')
      .mockImplementation((...args) =>
        originalPlan(...args).map((item) =>
          item.id === 'missing-target.pdf' && item.status === 'rename' ? { ...item, toKey: 'missing-folder' } : item,
        ),
      );
    try {
      const { fake, begun } = setup({ files: ['missing-target.pdf'], decide: () => resolved('새 이름') });
      await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
      expect(await screen.findByRole('button', { name: '고른 0개 바꾸기' })).toHaveProperty('disabled', true);
      expect(fake.list()).toEqual(['missing-target.pdf']);
      expect(begun).toEqual([]);
    } finally {
      plan.mockRestore();
    }
  });

  it('제안이 없어도 직접 고르면 옮긴다(이름이 같아도)', async () => {
    const { fake } = setup({
      files: ['Same.pdf', 'archive/old.pdf'],
      decide: (path) => resolved(path === 'Same.pdf' ? 'Same' : 'old'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: '고른 0개 바꾸기' });
    expect(within(row('Same.pdf')).getByText('바뀌지 않음')).toBeTruthy();
    await userEvent.selectOptions(select('Same.pdf'), 'f:archive');
    expect(within(row('Same.pdf')).queryByText('바뀌지 않음')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText('옮김 → archive/Same.pdf');
    expect(fake.list('archive')).toEqual(['Same.pdf', 'old.pdf']);
  });

  it('연도와 유형에 맞는 폴더가 여럿이면 자동으로 고르지 않고 사용자가 선택한 곳으로 옮긴다', async () => {
    const { fake } = setup({
      files: ['a.pdf', '2023/old.pdf', '보고서/old.pdf'],
      decide: (path) =>
        path === 'a.pdf'
          ? resolved('a', { fields: { titleMain: 'a', year: '2023' }, kind: 'report' })
          : resolved('old'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: '고른 0개 바꾸기' });
    expect(select('a.pdf').value).toBe('');
    expect(within(row('a.pdf')).getByText('맞는 폴더가 여럿입니다: 2023/, 보고서/')).toBeTruthy();
    expect(fake.list()).toContain('a.pdf');
    await userEvent.selectOptions(select('a.pdf'), 'f:보고서');
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText('옮김 → 보고서/a.pdf');
    expect(fake.list('보고서')).toEqual(['a.pdf', 'old.pdf']);
  });
});

describe('폴더 정리: 주제 폴더 분류(6.7)', () => {
  const select = (id: string) => within(row(id)).getByRole('combobox', { name: '옮길 폴더' }) as HTMLSelectElement;
  const reply = (items: { file: string; folder: string; reason?: string }[]): TaskResponse => ({
    ok: true,
    provider: 'openai',
    value: { items: items.map((item) => ({ reason: '', ...item })) },
  });
  const analyzeAll = async (count: number) => {
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: `고른 ${count}개 바꾸기` });
  };

  it('분류를 누르기 전 대상 제목이 사라지면 AI 요청과 파일 변경을 하지 않는다', async () => {
    const outcome = resolved('백제 토기');
    if (outcome.status !== 'resolved') throw new Error('expected resolved outcome');
    const runTask = vi.fn(async (): Promise<TaskResponse> => reply([]));
    const { fake } = setup({
      files: ['topic-changing.pdf', '역사/existing.pdf'],
      decide: (path) => (path === 'topic-changing.pdf' ? outcome : resolved('기존 자료')),
      runTask,
    });
    await analyzeAll(2);
    const button = screen.getByRole('button', { name: '주제 폴더로 분류(AI)' });
    outcome.fields.titleMain = '';
    await userEvent.click(button);
    expect(runTask).not.toHaveBeenCalled();
    expect(fake.list()).toContain('topic-changing.pdf');
  });

  it('단추 앞에 전송 알림, 주제 폴더 밖 파일만 묻고, 제안은 근거와 함께 미리 고른다', async () => {
    const runTask = vi.fn(async (_task: string, input: unknown) => {
      const files = (input as { files: { id: string; title: string }[] }).files;
      return reply(
        files.map((f) => ({ file: f.id, folder: f.title.includes('백제') ? 'd1' : 'none', reason: '백제 유적' })),
      );
    });
    setup({
      files: ['t-bj.pdf', 't-sl.pdf', '백제유적/t-old.pdf'],
      decide: (path) => resolved(path === 't-bj.pdf' ? '백제 토기' : path === 't-sl.pdf' ? '신라 금관' : '백제 옛글'),
      external: 'openai',
      runTask,
    });
    await analyzeAll(3);
    const notice = document.querySelector('[data-notice="topic"]') as HTMLElement;
    expect(notice.textContent).toContain('PDF 이름 몇 개와 논문 제목·학술지·연도가 외부 AI 모델(OpenAI)로 전송');
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText(/1개 파일에 주제 폴더를 제안했습니다/)).toBeTruthy();
    expect(runTask).toHaveBeenCalledTimes(1);
    const input = runTask.mock.calls[0]?.[1] as {
      folders: { path: string; samples: string[] }[];
      files: { title: string }[];
    };
    expect(input.folders).toEqual([{ id: 'd1', path: '백제유적', samples: ['t-old.pdf'] }]);
    expect(input.files.map((f) => f.title)).toEqual(['백제 토기', '신라 금관']);
    expect(within(row('t-bj.pdf')).getByText('주제 폴더 제안(AI): 백제유적/ — 백제 유적')).toBeTruthy();
    // 규칙 힌트("주제 폴더에 있는 파일이라…")는 보이지 않는다
    expect(row('t-bj.pdf').querySelector('[data-hint]')).toBeNull();
    expect(select('t-bj.pdf').value).toBe('f:백제유적');
    expect(screen.getByRole('button', { name: '고른 3개 바꾸기' })).toBeTruthy();
    // 사용자가 제안을 직접 바꾸면 재분류가 그 선택을 덮지 않는다.
    await userEvent.selectOptions(select('t-bj.pdf'), '');
    expect(select('t-bj.pdf').value).toBe('');
    // 다시 눌러도 기억한 결과를 쓴다
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    await screen.findByText(/1개 파일에 주제 폴더를 제안했습니다/);
    expect(runTask).toHaveBeenCalledTimes(1);
    expect(select('t-bj.pdf').value).toBe('');
  });

  it('주제 폴더가 없으면 단추 대신 안내만, 내장 모델이면 내장 알림', async () => {
    setup({ files: ['t-only.pdf'], decide: () => resolved('Only') });
    await analyzeAll(1);
    expect(screen.queryByRole('button', { name: '주제 폴더로 분류(AI)' })).toBeNull();
    expect(document.querySelector('[data-topic-none]')).toBeTruthy();
    cleanup();
    setup({ files: ['t-bi.pdf', '고고학/t-x.pdf'], decide: (path) => resolved(`B ${path}`) });
    await analyzeAll(2);
    expect(document.querySelector('[data-notice="topic"]')?.textContent).toContain('이 기기의 내장 AI 모델이');
  });

  it('적합한 주제 폴더가 없으면 안내하고 파일을 옮기지 않는다', async () => {
    const runTask = vi.fn(async () => reply([{ file: 'f1', folder: 'none' }]));
    const { fake } = setup({
      files: ['unmatched.pdf', '토기/existing.pdf'],
      decide: (path) => resolved(`제목 ${path}`),
      runTask,
    });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText('맞는 주제 폴더를 찾지 못했습니다.')).toBeTruthy();
    expect(select('unmatched.pdf').value).toBe('');
    expect(fake.list()).toContain('unmatched.pdf');
  });

  it('AI가 분류 이유를 주지 않아도 제안한 목적지 폴더를 표시한다', async () => {
    const runTask = vi.fn(async () => reply([{ file: 'f1', folder: 'd1' }]));
    setup({
      files: ['no-reason.pdf', '토기/existing.pdf'],
      decide: (path) => resolved(`제목 ${path}`),
      runTask,
    });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await within(row('no-reason.pdf')).findByText('주제 폴더 제안(AI): 토기/')).toBeTruthy();
    expect(select('no-reason.pdf').value).toBe('f:토기');
  });

  it('AI 분류를 누르면 연도 아래의 주제 폴더를 미리 고른다', async () => {
    const runTask = vi.fn(async () => reply([{ file: 'f1', folder: 'd1', reason: '주제' }]));
    setup({
      files: ['t-yr.pdf', '2024/백제/t-keep.pdf'],
      decide: (path) => resolved(`Y ${path}`, { fields: { titleMain: `Y ${path}`, year: '2024' } }),
      runTask,
    });
    await analyzeAll(2);
    expect(select('t-yr.pdf').value).toBe('f:2024');
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(
      await screen.findByText('1개 파일에 주제 폴더를 제안했습니다. 미리보기에서 확인한 뒤 적용하세요.'),
    ).toBeTruthy();
    expect(select('t-yr.pdf').value).toBe('f:2024/백제');
    expect(within(row('t-yr.pdf')).getByText('주제 폴더 제안(AI): 2024/백제/ — 주제')).toBeTruthy();
    const input = runTask.mock.calls[0] as unknown as [string, { files: { title: string }[] }];
    expect(input[1].files.map((f) => f.title)).toEqual(['Y t-yr.pdf']);
  });

  it('잠겨서 못 읽은 파일도 있으면 잠금을 풀 때 그것을 먼저 다시 분석한다(주제 분류는 단추로 이어 간다)', async () => {
    const runTask = vi.fn(async (): Promise<TaskResponse> => ({ ok: false, reason: 'locked' }));
    let unlocked = false;
    const { calls, api } = setup({
      files: ['t-l1.pdf', 't-l2.pdf', '역사/t-l3.pdf'],
      decide: (path) => (path === 't-l2.pdf' && !unlocked ? { status: 'locked' } : resolved(`K ${path}`)),
      runTask,
    });
    api.unlock = vi.fn(async () => {
      unlocked = true;
      return { ok: true } as const;
    });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '주제 폴더로 분류(AI)' }));
    await screen.findByText(/키 보관소가 잠겨 주제 분류를 하지 못했습니다/);
    await userEvent.type(screen.getByLabelText(/키 보관소가 잠겨/), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '잠금 풀고 다시 분석' }));
    await waitFor(() => expect(calls.filter((c) => c.path === 't-l2.pdf')).toHaveLength(2));
    expect(runTask).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: '주제 폴더로 분류(AI)' })).toBeTruthy();
  });

  it('외부 모델이 필요하면 알리고, 한도에 걸리면 언제 다시 쓸 수 있는지 함께 알린다', async () => {
    setup({
      files: ['t-ne.pdf', '역사/t-y.pdf'],
      decide: (path) => resolved(`N ${path}`),
      runTask: async () => ({ ok: false, reason: 'unsupported-language' }),
    });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText(/AI 탭에서 외부 모델을 연결한 뒤 다시 시도하세요/)).toBeTruthy();
    cleanup();
    const retryAt = Date.UTC(2026, 11, 6, 7, 0);
    const ZERO = { calls: 0, input: 0, output: 0, cache: 0 };
    setup({
      files: ['t-qt.pdf', '역사/t-q.pdf'],
      decide: (path) => resolved(`Q ${path}`),
      runTask: async () => ({ ok: false, reason: 'quota' }),
      usage: {
        settings: DEFAULT_USAGE_SETTINGS,
        totals: { hour: { ...ZERO }, day: { ...ZERO } },
        byProvider: {},
        block: { metric: 'calls', window: 'hour', limit: 60, used: 60, retryAt },
      },
    });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(
      await screen.findByText(new RegExp(`사용 한도에 걸려 주제 분류를 멈췄습니다.*${formatTime(retryAt)}부터`)),
    ).toBeTruthy();
  });

  it('그 밖의 실패는 이유를 글로 알린다(코드가 아니라)', async () => {
    setup({
      files: ['t-dl.pdf', '역사/t-d.pdf'],
      decide: (path) => resolved(`D ${path}`),
      runTask: async () => ({ ok: false, reason: 'downloading' }),
    });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText(/주제 분류를 멈췄습니다\. 내장 AI 모델을 내려받는 중입니다/)).toBeTruthy();
    cleanup();
    setup({
      files: ['t-wd.pdf', '역사/t-w.pdf'],
      decide: (path) => resolved(`W ${path}`),
      runTask: async () => ({ ok: false, reason: 'weird-thing' }),
    });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText(/주제 분류를 멈췄습니다\. AI 모델이 오류를 냈습니다/)).toBeTruthy();
  });

  it('주제 분류 요청이 예외로 끝나면 오류를 안내하고 재시도할 수 있다', async () => {
    const runTask = vi.fn(async (): Promise<TaskResponse> => {
      throw new Error('connection');
    });
    const { fake } = setup({
      files: ['topic-throw.pdf', '역사/topic-existing.pdf'],
      decide: (path) => resolved(`문서 ${path}`),
      runTask,
    });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText(/주제 분류를 멈췄습니다\. AI 모델이 오류를 냈습니다/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' })).toBeTruthy();
    expect(fake.list()).toContain('topic-throw.pdf');
  });

  it('주제 분류 중 잠금 상태 재조회가 실패해도 멈춘 이유를 알리고 파일을 보존한다', async () => {
    const { fake, api } = setup({
      files: ['topic-state-error.pdf', '역사/topic-state-existing.pdf'],
      decide: (path) => resolved(`문서 ${path}`),
      runTask: async () => ({ ok: false, reason: 'locked' }),
    });
    await analyzeAll(2);
    vi.spyOn(api, 'aiState').mockRejectedValueOnce(new Error('state unavailable'));
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText(/키 보관소가 잠겨 주제 분류를 하지 못했습니다/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' })).not.toHaveProperty('disabled', true);
    expect(fake.list()).toContain('topic-state-error.pdf');
  });

  it('주제 분류 한도 상태를 읽지 못해도 제한 안내를 표시한다', async () => {
    const { api } = setup({
      files: ['topic-quota-error.pdf', '역사/topic-quota-existing.pdf'],
      decide: (path) => resolved(`문서 ${path}`),
      runTask: async () => ({ ok: false, reason: 'quota' }),
    });
    vi.mocked(api.usageStatus).mockRejectedValue(new Error('storage'));
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText(/사용 한도에 걸려 주제 분류를 멈췄습니다/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' })).toBeTruthy();
  });

  it('권한 때문에 멈춘 주제 분류는 접근을 허용한 뒤 이어서 실행한다', async () => {
    const runTask = vi
      .fn<(task: string, input: unknown) => Promise<TaskResponse>>()
      .mockResolvedValueOnce({ ok: false, reason: 'no-permission' })
      .mockResolvedValue(reply([{ file: 'f1', folder: 'd1', reason: '역사' }]));
    const { api } = setup({
      files: ['t-access.pdf', '역사/access.pdf'],
      external: 'openai',
      missingOrigin: 'https://api.openai.com',
      decide: (path) => resolved('A ' + path),
      runTask,
    });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    await userEvent.click(await screen.findByRole('button', { name: '접근 허용하고 계속' }));
    expect(await screen.findByText(/1개 파일에 주제 폴더를 제안했습니다/)).toBeTruthy();
    expect(api.unlock).not.toHaveBeenCalled();
    expect(runTask).toHaveBeenCalledTimes(2);
  });

  it('잠겨서 멈추면 잠금을 묻고, 풀면 이어서 분류한다', async () => {
    const runTask = vi
      .fn<(task: string, input: unknown) => Promise<TaskResponse>>()
      .mockResolvedValueOnce({ ok: false, reason: 'locked' })
      .mockResolvedValue(reply([{ file: 'f1', folder: 'd1', reason: '역사' }]));
    setup({ files: ['t-lk.pdf', '역사/t-l.pdf'], decide: (path) => resolved(`L ${path}`), runTask });
    await analyzeAll(2);
    await userEvent.click(screen.getByRole('button', { name: '주제 폴더로 분류(AI)' }));
    expect(await screen.findByText(/키 보관소가 잠겨 주제 분류를 하지 못했습니다/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/키 보관소가 잠겨/), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '잠금 풀고 이어서 분류' }));
    expect(await screen.findByText(/1개 파일에 주제 폴더를 제안했습니다/)).toBeTruthy();
    expect(runTask).toHaveBeenCalledTimes(2);
  });
});

describe('폴더 정리: 되돌리기(6.8)', () => {
  const done = (patch: Partial<JournalEntry>): JournalEntry => ({
    runId: 'r1',
    pickedAt: 42,
    dir: [],
    from: 'a.pdf',
    to: 'b.pdf',
    state: 'done',
    at: 1_700_000_000_000,
    ...patch,
  });

  it('실행한 뒤 되돌리면 원래 이름으로 돌아오고(권한 요청이 먼저) 표를 비운다', async () => {
    const { fake, folder, stored, journal } = setup({ files: ['u-a.pdf'], decide: () => resolved('New Name') });
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await userEvent.click(await screen.findByRole('button', { name: '고른 1개 바꾸기' }));
    expect(await screen.findByText(/최근 실행\(.+\): 기록 1건/)).toBeTruthy();
    expect(journal.trimRuns).toHaveBeenCalledWith(20);
    expect(fake.list()).toEqual(['New Name.pdf']);
    const request = vi.spyOn(folder.handle, 'requestPermission');
    fireEvent.click(screen.getByRole('button', { name: '이 실행 되돌리기' }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('1건을 돌렸습니다. 찾지 못함 0건, 돌리지 못함 0건.')).toBeTruthy();
    expect(fake.list()).toEqual(['u-a.pdf']);
    expect(stored.size).toBe(0);
    expect(document.querySelector('[data-row]')).toBeNull();
    expect(screen.getByText('New Name.pdf → u-a.pdf', { exact: false })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이 실행 되돌리기' })).toBeNull();
    await waitFor(() => expect(screen.queryByText(/최근 실행/)).toBeNull());
  });

  it('가장 최근 실행에만 단추가 있고, 되돌리면 그 전 실행의 단추가 생긴다', async () => {
    const { fake } = setup({
      files: ['c.pdf'],
      decide: () => resolved('x'),
      seed: [done({ runId: 'old' }), done({ runId: 'new', from: 'b.pdf', to: 'c.pdf', at: 1_700_000_100_000 })],
    });
    expect(await screen.findByText('그 전 실행 1개는 이것을 되돌린 뒤 차례로 되돌릴 수 있습니다.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '이 실행 되돌리기' })).toHaveLength(1);
    expect(screen.getByText(`최근 실행(${formatTime(1_700_000_100_000)}): 기록 1건`)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '이 실행 되돌리기' }));
    await screen.findByText(`최근 실행(${formatTime(1_700_000_000_000)}): 기록 1건`);
    expect(fake.list()).toEqual(['b.pdf']);
    expect(screen.queryByText(/그 전 실행/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '이 실행 되돌리기' }));
    await waitFor(() => expect(fake.list()).toEqual(['a.pdf']));
  });

  it('찾지 못한 기록은 알리고 지운다', async () => {
    const { stored } = setup({ files: ['z.pdf'], decide: () => resolved('x'), seed: [done({})] });
    await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
    expect(await screen.findByText('0건을 돌렸습니다. 찾지 못함 1건, 돌리지 못함 0건.')).toBeTruthy();
    expect(screen.getByText(/찾지 못함\(기록에서 지움\)/)).toBeTruthy();
    expect(stored.size).toBe(0);
  });

  it('다른 폴더를 골랐을 때의 기록은 되돌리지 않고 지우기만 보인다', async () => {
    const { stored, fake } = setup({ files: ['b.pdf'], decide: () => resolved('x'), seed: [done({ pickedAt: 7 })] });
    expect(await screen.findByText('전에 고른 다른 폴더의 기록 1건이 있습니다(되돌릴 수 없습니다).')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이 실행 되돌리기' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '그 기록 지우기' }));
    await waitFor(() => expect(document.querySelector('[data-undo]')).toBeNull());
    expect(stored.size).toBe(0);
    expect(fake.list()).toEqual(['b.pdf']);
  });

  it('권한을 받지 못하면 되돌리지 않는다(기록은 남는다)', async () => {
    const { fake, stored } = setup({
      files: ['b.pdf'],
      decide: () => resolved('x'),
      hooks: { permission: 'prompt' },
      seed: [done({})],
    });
    await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
    expect(await screen.findByText('폴더 권한을 받지 못해 되돌리지 않았습니다.')).toBeTruthy();
    expect(fake.list()).toEqual(['b.pdf']);
    expect(stored.size).toBe(1);
  });

  it('분석하는 동안에는 되돌리기를 누를 수 없다', async () => {
    let release: () => void = () => undefined;
    setup({
      files: ['b.pdf'],
      decide: () => new Promise((resolve) => (release = () => resolve(resolved('x')))),
      seed: [done({})],
    });
    const undo = await screen.findByRole('button', { name: '이 실행 되돌리기' });
    await userEvent.click(screen.getByRole('button', { name: 'PDF 찾고 분석하기' }));
    await waitFor(() => expect((undo as HTMLButtonElement).disabled).toBe(true));
    release();
    await waitFor(() => expect((undo as HTMLButtonElement).disabled).toBe(false));
  });

  it('되돌리는 동안에는 분석을 시작할 수 없다', async () => {
    const { journal } = setup({ files: ['b.pdf'], decide: () => resolved('x'), seed: [done({})] });
    let release: () => void = () => undefined;
    journal.drop = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
    const start = screen.getByRole('button', { name: 'PDF 찾고 분석하기' }) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(true));
    release();
    await waitFor(() => expect(start.disabled).toBe(false));
  });
});

describe('폴더 정리 방식 선택', () => {
  const choose = async (mode: string) =>
    userEvent.selectOptions(await screen.findByRole('combobox', { name: '정리 방식' }), mode);
  const target = (path: string) => within(row(path)).getByRole('combobox', { name: '옮길 폴더' }) as HTMLSelectElement;
  const analyze = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'PDF 찾고 분석하기' }));
    await screen.findByRole('button', { name: /고른 .*개 바꾸기/ });
  };
  const classify = async () => {
    await userEvent.click(await screen.findByRole('button', { name: '주제 폴더로 분류(AI)' }));
    await screen.findByText(/개 파일에 주제 폴더를 제안했습니다/);
  };
  const run = () =>
    vi.fn(async (_task: string, input: unknown): Promise<TaskResponse> => {
      const { files, folders } = input as { files: { id: string; title: string }[]; folders: unknown[] };
      return {
        ok: true,
        provider: 'chrome-builtin',
        value: {
          items: files.map((f) => ({
            file: f.id,
            folder: folders.length ? (f.title === '백제' ? 'd1' : 'none') : 'new:토기 연구',
            reason: '토기',
          })),
        },
      };
    });
  it('정리 방식을 바꾸더라도 사용자가 제외한 파일은 제외 상태로 유지한다', async () => {
    const { fake } = setup({ files: ['selected.pdf'], decide: () => resolved('새 이름') });
    await analyze();
    const box = within(row('selected.pdf')).getByRole('checkbox') as HTMLInputElement;
    expect(box.checked).toBe(true);
    await userEvent.click(box);
    await choose('fresh');
    expect(box.checked).toBe(false);
    await choose('rename');
    expect(box.checked).toBe(false);
    expect(screen.getByRole('button', { name: '고른 0개 바꾸기' })).toHaveProperty('disabled', true);
    expect(fake.list()).toEqual(['selected.pdf']);
  });

  it('선택을 건드리지 않은 파일은 정리 방식을 바꿔도 새 이름이 있으면 선택된 채로 남는다', async () => {
    const { fake } = setup({ files: ['untouched.pdf'], decide: () => resolved('새 이름') });
    await analyze();
    const box = within(row('untouched.pdf')).getByRole('checkbox') as HTMLInputElement;
    expect(box.checked).toBe(true);
    await choose('fresh');
    expect(box.checked).toBe(true);
    await choose('rename');
    expect(box.checked).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText(/1개를 바꿨습니다/);
    expect(fake.list()).toEqual(['새 이름.pdf']);
  });

  it('최상위 이름 목록이 없는 스캔 결과도 새 주제 제안을 미리 보고 적용한다', async () => {
    const originalScan = folderScan.scanFolder;
    const scan = vi.spyOn(folderScan, 'scanFolder').mockImplementation(async (...args) => {
      const result = await originalScan(...args);
      result.names.delete('');
      return result;
    });
    try {
      const { fake } = setup({ files: ['missing-names.pdf'], decide: () => resolved('백제 토기'), runTask: run() });
      await choose('fresh');
      await analyze();
      await classify();
      expect(target('missing-names.pdf').value).toBe('n:토기 연구');
      expect(fake.list()).toEqual(['missing-names.pdf']);
      await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
      await screen.findByText(/1개를 바꿨습니다/);
      expect(fake.list('토기 연구')).toEqual(['백제 토기.pdf']);
    } finally {
      scan.mockRestore();
    }
  });

  it('새 주제 분류에서는 제목을 읽지 못한 파일을 AI에 보내지 않는다', async () => {
    const runTask = run();
    const { fake } = setup({
      files: ['untitled.pdf', 'titled.pdf'],
      decide: (path) => (path === 'untitled.pdf' ? resolved('', { fields: { year: '2024' } }) : resolved('백제 토기')),
      runTask,
    });
    await choose('fresh');
    await analyze();
    await classify();
    const input = runTask.mock.calls[0]?.[1] as { files: { title: string }[] };
    expect(input.files.map((file) => file.title)).toEqual(['백제 토기']);
    expect(fake.list()).toEqual(['titled.pdf', 'untitled.pdf']);
  });

  it('주제 분류에 서지 부제와 학술지, 연도를 정리해 전달한다', async () => {
    const runTask = run();
    setup({
      files: ['topic.pdf'],
      decide: () =>
        resolved('백제 토기', {
          fields: { titleMain: ' 백제 토기 ', titleSub: ' 제작 기술 ', journalName: ' 한국고고학보 ', year: ' 2024 ' },
        }),
      runTask,
    });
    await choose('fresh');
    await analyze();
    await classify();
    expect(runTask).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        files: [
          expect.objectContaining({ title: '백제 토기', subtitle: '제작 기술', journal: '한국고고학보', year: '2024' }),
        ],
      }),
    );
  });

  it('기존 폴더가 분류 상한을 넘으면 제한된 범위와 안내를 표시한다', async () => {
    const runTask = run();
    const { fake } = setup({
      files: ['root.pdf'],
      decide: () => resolved('백제'),
      runTask,
    });
    for (let i = 0; i <= TOPIC_MAX_FOLDERS; i++) fake.dir(`주제${i}`);
    await choose('existing');
    await analyze();
    await classify();
    expect(runTask).toHaveBeenCalledOnce();
    const input = runTask.mock.calls[0]?.[1] as { folders: unknown[] };
    expect(input.folders).toHaveLength(TOPIC_MAX_FOLDERS);
    expect(
      screen.getByText(new RegExp(t('options.library.rename.topic.truncated', { max: TOPIC_MAX_FOLDERS }))),
    ).toBeTruthy();
  });

  it('새 분류에서 외부 모델 전송 안내를 보이고 기존 폴더 목록은 보내지 않는다', async () => {
    const runTask = run();
    const { fake } = setup({
      files: ['external.pdf', '기존/keep.pdf'],
      decide: () => resolved('백제 토기'),
      external: 'openai',
      runTask,
    });
    await choose('fresh');
    await analyze();
    expect(document.querySelector('[data-notice="topic"]')?.textContent).toContain(
      '외부 AI를 사용하면 제목·부제·학술지·연도를 OpenAI에 보냅니다. 기존 폴더 목록은 보내지 않습니다.',
    );
    await classify();
    expect(runTask).toHaveBeenCalledOnce();
    expect(runTask.mock.calls[0]?.[1]).toMatchObject({ allowNew: true, folders: [] });
    expect(fake.list()).toEqual(['external.pdf', '기존']);
    expect(fake.list('기존')).toEqual(['keep.pdf']);
  });
  it('기존 주제를 활용하고 새 폴더와 이동은 일괄 실행할 때만 적용한다', async () => {
    const runTask = run();
    const { fake, begun } = setup({
      files: ['mix1.pdf', 'mix2.pdf', '백제/keep.pdf'],
      decide: (path) => resolved(path === 'mix1.pdf' ? '백제' : path === 'mix2.pdf' ? '토기' : 'keep'),
      runTask,
    });
    await choose('extend');
    await analyze();
    await classify();
    expect(runTask).toHaveBeenCalledTimes(2);
    expect(runTask.mock.calls[1]?.[1]).toMatchObject({ allowNew: true, folders: [], files: [{ title: '토기' }] });
    expect(target('mix1.pdf').value).toBe('f:백제');
    expect(target('mix2.pdf').value).toBe('n:토기 연구');
    expect(target('백제/keep.pdf').value).toBe('');
    expect(begun).toHaveLength(0);
    expect(fake.list()).not.toContain('토기 연구');
    await userEvent.click(screen.getByRole('button', { name: '고른 2개 바꾸기' }));
    await screen.findByText(/2개를 바꿨습니다/);
    expect(fake.list('토기 연구')).toEqual(['토기.pdf']);
    expect(fake.list('백제')).toContain('백제.pdf');
    expect(begun).toContainEqual(expect.objectContaining({ op: 'mkdir', from: '토기 연구' }));
  });
  it('새 분류에서 기존 폴더와 이름이 같으면 목록을 전송하지 않고 해당 폴더로 옮긴다', async () => {
    const runTask = run();
    const { fake, begun } = setup({
      files: ['match.pdf', '토기 연구/keep.pdf'],
      decide: (path) => resolved(path === 'match.pdf' ? '도기' : 'keep'),
      runTask,
    });
    await choose('fresh');
    await analyze();
    await classify();
    expect(runTask.mock.calls[0]?.[1]).toMatchObject({ allowNew: true, folders: [] });
    expect(target('match.pdf').value).toBe('f:토기 연구');
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText(/1개를 바꿨습니다/);
    expect(fake.list('토기 연구')).toContain('도기.pdf');
    expect(begun).not.toContainEqual(expect.objectContaining({ op: 'mkdir' }));
  });
  it('새 분류는 기존 주제 안의 파일도 포함하고 폴더 목록을 보내지 않는다. 이름만 변경으로 전환하면 이동하지 않는다', async () => {
    const runTask = run();
    const { fake } = setup({ files: ['기존/fresh.pdf'], decide: () => resolved('도기'), runTask });
    await choose('fresh');
    await analyze();
    await classify();
    expect(runTask.mock.calls[0]?.[1]).toMatchObject({ allowNew: true, folders: [], files: [{ title: '도기' }] });
    expect(target('기존/fresh.pdf').value).toBe('n:토기 연구');
    await choose('rename');
    expect(screen.queryByRole('combobox', { name: '옮길 폴더' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '고른 1개 바꾸기' }));
    await screen.findByText(/1개를 바꿨습니다/);
    expect(fake.list('기존')).toEqual(['도기.pdf']);
    expect(fake.list()).toEqual(['기존']);
  });
});
