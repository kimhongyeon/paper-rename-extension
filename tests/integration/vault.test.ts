// 5.8(PLAN.md 11.7): 키 보관소를 관문·워커를 거쳐 본다. 시작 때 storage.local을 막고, 확장 화면만 부르며,
// 키 문자열은 어떤 응답·콘솔·local·진단에도 나오지 않는다(잠금을 푼 동안 세션 항목에만 있다).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, type Loose, type Worker } from '../helpers/worker';

const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
  vi.useRealTimers();
});
const worker = (vault: NonNullable<NonNullable<Parameters<typeof createWorker>[0]>['vault']> = {}, data?: Loose) => {
  const w = createWorker({ vault, ...(data ? { data } : {}) });
  workers.push(w);
  return w;
};

const KEY = 'sk-LEAKCHECK-7f3a9c2e1b4d6a8f0e5c';
const PASSWORD = 'Correct-Horse-9-Battery';

function send(w: Worker, payload: Loose, sender?: Loose): Promise<Loose> {
  return new Promise((resolve) => {
    const from = sender ?? { id: w.chrome.runtime.id, url: `chrome-extension://${w.chrome.runtime.id}/options.html` };
    let async = false;
    w.chrome.runtime.onMessage.listeners.forEach((fn) => {
      if (fn(payload, from, (value: Loose) => resolve(value)) === true) async = true;
    });
    if (!async) resolve(undefined);
  });
}

describe('키 보관소 메시지(5.8)', () => {
  it('시작할 때 storage.local을 확장 화면 전용으로 막는다', async () => {
    const w = worker();
    expect(w.accessLevelCalls).toEqual([{ accessLevel: 'TRUSTED_CONTEXTS' }]);
    expect(await send(w, { type: 'llm-vault-setup', password: PASSWORD })).toEqual({ ok: true });
  });

  it('막지 못하면(실패·지원 안 함) 보관소를 만들지 않는다', async () => {
    for (const accessLevel of ['fail', 'missing'] as const) {
      const w = worker({ accessLevel });
      expect(await send(w, { type: 'llm-vault-setup', password: PASSWORD }), accessLevel).toEqual({
        ok: false,
        reason: 'storage-exposed',
      });
      w.dispose();
    }
  });

  it('웹 페이지(콘텐츠 스크립트)는 보관소 메시지를 보낼 수 없다', async () => {
    const w = worker();
    const page = { id: w.chrome.runtime.id, url: 'https://www.riss.kr/x', tab: { id: 3 }, frameId: 0 };
    for (const type of [
      'llm-vault-status',
      'llm-vault-setup',
      'llm-vault-unlock',
      'llm-vault-set-key',
      'llm-vault-reset',
    ])
      expect(await send(w, { type, password: PASSWORD, provider: 'openai', apiKey: KEY }, page), type).toBeUndefined();
  });

  it('키 문자열은 응답·콘솔·local·진단 어디에도 없고, 잠금을 푼 동안 세션 항목에만 있다', async () => {
    const w = worker();
    const logs: unknown[][] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args) => logs.push(args));
    const infoSpy = vi.spyOn(console, 'info').mockImplementation((...args) => logs.push(args));
    const responses: unknown[] = [];
    const call = async (payload: Loose) => {
      const response = await send(w, payload);
      responses.push(response);
      return response;
    };
    await call({ type: 'llm-vault-setup', password: PASSWORD });
    await call({ type: 'llm-vault-set-key', provider: 'openai', apiKey: KEY });
    await call({ type: 'llm-vault-set-key', provider: 'evil', apiKey: KEY });
    await call({
      type: 'llm-vault-set-key',
      provider: 'openai_compatible',
      apiKey: KEY,
      baseUrl: 'http://evil.example',
    });
    const status = await call({ type: 'llm-vault-status' });
    expect(status.status.items.openai).toEqual({ last4: '0e5c', origin: 'https://api.openai.com' });
    expect(JSON.stringify(w.stores.session)).toContain(KEY);
    await call({ type: 'llm-vault-lock' });
    expect(JSON.stringify(w.stores.session)).not.toContain(KEY);
    await call({ type: 'llm-vault-unlock', password: 'wrong password!' });
    await call({ type: 'llm-vault-unlock', password: PASSWORD });
    await call({ type: 'llm-vault-change-password', oldPassword: PASSWORD, newPassword: 'Another-Password-1' });
    await call({ type: 'llm-vault-change-password', oldPassword: KEY, newPassword: KEY });
    await call({ type: 'llm-vault-set-auto-lock', minutes: 5 });
    await call({ type: 'paper-rename-get-download-diagnostics' });
    await call({ type: 'llm-vault-remove-key', provider: 'openai' });
    await call({ type: 'llm-vault-set-key', provider: 'anthropic', apiKey: KEY });
    await call({ type: 'llm-vault-reset' });
    logSpy.mockRestore();
    infoSpy.mockRestore();
    for (const [where, value] of Object.entries({
      responses,
      console: [...logs, ...w.warnings],
      local: w.stores.local,
      sync: w.stores.sync,
      sessionAfterReset: w.stores.session,
    }))
      expect(JSON.stringify(value), where).not.toContain(KEY);
    expect(responses.every((r) => r && typeof r === 'object')).toBe(true);
  });

  it('자동 잠금: 알람이 울렸을 때 정한 시간 동안 쓰지 않았으면 세션의 키를 지운다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const w = worker();
    await send(w, { type: 'llm-vault-setup', password: PASSWORD });
    await send(w, { type: 'llm-vault-set-auto-lock', minutes: 10 });
    await send(w, { type: 'llm-vault-set-key', provider: 'openai', apiKey: KEY });
    expect(w.alarms.get('vault-auto-lock')).toEqual({ delayInMinutes: 10 });
    vi.setSystemTime(Date.now() + 8 * 60_000);
    await send(w, { type: 'llm-vault-status' });
    expect(w.alarms.get('vault-auto-lock')).toEqual({ delayInMinutes: 2 });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    w.fireAlarm('vault-auto-lock');
    await vi.waitFor(() => expect(JSON.stringify(w.stores.session)).not.toContain(KEY));
    expect((await send(w, { type: 'llm-vault-status' })).status.unlocked).toBe(false);
    expect(w.alarms.has('vault-auto-lock')).toBe(false);
  });

  it('자동 잠금 기본값은 60분이고, 0으로 정하면 끈다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const w = worker();
    await send(w, { type: 'llm-vault-setup', password: PASSWORD });
    expect(w.alarms.get('vault-auto-lock')).toEqual({ delayInMinutes: 60 });
    expect((await send(w, { type: 'llm-vault-status' })).config.autoLockMinutes).toBe(60);
    await send(w, { type: 'llm-vault-set-key', provider: 'openai', apiKey: KEY });
    vi.setSystemTime(Date.now() + 59 * 60_000);
    expect((await send(w, { type: 'llm-vault-status' })).status.unlocked).toBe(true);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    w.fireAlarm('vault-auto-lock');
    await vi.waitFor(() => expect(JSON.stringify(w.stores.session)).not.toContain(KEY));
    const off = worker();
    await send(off, { type: 'llm-vault-set-auto-lock', minutes: 0 });
    await send(off, { type: 'llm-vault-setup', password: PASSWORD });
    expect((await send(off, { type: 'llm-vault-status' })).config.autoLockMinutes).toBe(0);
    vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
    expect((await send(off, { type: 'llm-vault-status' })).status.unlocked).toBe(true);
  });

  it('워커가 다시 떠도 잠금 해제는 세션에 남고, local에는 평문이 없다', async () => {
    const w = worker();
    await send(w, { type: 'llm-vault-setup', password: PASSWORD });
    await send(w, { type: 'llm-vault-set-key', provider: 'google', apiKey: KEY });
    const restarted = worker({}, w.data);
    expect(JSON.stringify(restarted.stores.local)).not.toContain(KEY);
    expect((await send(restarted, { type: 'llm-vault-status' })).status).toMatchObject({
      exists: true,
      unlocked: true,
    });
    expect(await restarted.vault?.vault.getKey('google', 'https://generativelanguage.googleapis.com/v1beta')).toEqual({
      ok: true,
      key: KEY,
    });
  });
});

describe('연결 설정 저장(5.10)', () => {
  it('한곳에서 합쳐 검사한다: 자동 잠금 분을 덮지 않고, 잘못된 모델·주소는 거부하고, 웹 페이지는 못 보낸다', async () => {
    const w = worker();
    await send(w, { type: 'llm-vault-set-auto-lock', minutes: 15 });
    expect(
      await send(w, {
        type: 'llm-vault-save-config',
        activeExternal: 'openai_compatible',
        model: { provider: 'openai_compatible', id: 'llama3' },
        compatibleBaseUrl: 'http://localhost:11434/v1',
        autoEnrichExternal: true,
        preferExternal: true,
      }),
    ).toEqual({ ok: true });
    const status = await send(w, { type: 'llm-vault-status' });
    expect(status.config).toMatchObject({
      activeExternal: 'openai_compatible',
      models: { openai_compatible: 'llama3' },
      compatibleBaseUrl: 'http://localhost:11434/v1',
      autoEnrichExternal: true,
      preferExternal: true,
      autoLockMinutes: 15,
    });
    expect(await send(w, { type: 'llm-vault-save-config', compatibleBaseUrl: 'http://evil.example/v1' })).toEqual({
      ok: false,
      reason: 'bad-origin',
    });
    expect(await send(w, { type: 'llm-vault-save-config', model: { provider: 'openai', id: '../x' } })).toEqual({
      ok: false,
      reason: 'bad-model',
    });
    const page = { id: w.chrome.runtime.id, url: 'https://www.riss.kr/x', tab: { id: 3 }, frameId: 0 };
    expect(await send(w, { type: 'llm-vault-save-config', autoEnrichExternal: false }, page)).toBeUndefined();
    expect((await send(w, { type: 'llm-vault-status' })).config.autoEnrichExternal).toBe(true);
  });
});

describe('저장소를 통째로 읽지 않는다(11.7)', () => {
  it('src에 storage.session.get(null)·인수 없는 session.get()이 없다', () => {
    const files = (fs.readdirSync('src', { recursive: true }) as string[])
      .filter((name) => /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name))
      .map((name) => path.join('src', name));
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/session\.get\(\s*(null)?\s*\)/);
    }
  });
});
