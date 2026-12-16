import { beforeEach, expect, it, vi } from 'vitest';
import { browserAiApi as api } from './ai-api';
import { LLM_MESSAGES as msg } from '../../core/messaging/messages';
import { parseUsageSettings } from '../../core/llm/usage/limits';
const { send, contains, request, set } = vi.hoisted(() => ({
  send: vi.fn(),
  contains: vi.fn(),
  request: vi.fn(),
  set: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: { runtime: { sendMessage: send }, permissions: { contains, request }, storage: { session: { set } } },
}));
beforeEach(() => {
  vi.resetAllMocks();
});
const origin = 'https://api.openai.com';
it('보관소와 설정 명령에 필요한 인자만 보낸다', async () => {
  send.mockResolvedValue({ ok: true });
  const results = await Promise.all([
    api.setup('new'),
    api.unlock('new'),
    api.changePassword('new', 'next'),
    api.lock(),
    api.setKey('openai', 'fake'),
    api.setKey('openai_compatible', 'test', 'https://example.org'),
    api.removeKey('openai'),
    api.saveConfig({ preferExternal: true }),
    api.setAutoLock(3),
    api.testConnection(),
    api.clearUsage(),
    api.reset(),
  ]);
  expect(results.every((r) => r.ok)).toBe(true);
  expect(send.mock.calls.map(([body]) => body)).toEqual([
    { type: msg.VAULT_SETUP, password: 'new' },
    { type: msg.VAULT_UNLOCK, password: 'new' },
    { type: msg.VAULT_CHANGE_PASSWORD, oldPassword: 'new', newPassword: 'next' },
    { type: msg.VAULT_LOCK },
    { type: msg.VAULT_SET_KEY, provider: 'openai', apiKey: 'fake' },
    { type: msg.VAULT_SET_KEY, provider: 'openai_compatible', apiKey: 'test', baseUrl: 'https://example.org' },
    { type: msg.VAULT_REMOVE_KEY, provider: 'openai' },
    { type: msg.SAVE_CONFIG, preferExternal: true },
    { type: msg.VAULT_SET_AUTO_LOCK, minutes: 3 },
    { type: msg.TEST_CONNECTION },
    { type: msg.USAGE_CLEAR },
    { type: msg.VAULT_RESET },
  ]);
});
it('공급자와 키 출처가 일치할 때만 실제 권한을 조회한다', async () => {
  const status = { items: { openai: { origin } } };
  for (const config of [{}, { activeExternal: 'openai_compatible' }, { activeExternal: 'google' }]) {
    send.mockResolvedValueOnce({ ok: true, status, config });
    expect(await api.state()).toEqual({ vault: status, config });
  }
  expect(contains).not.toHaveBeenCalled();
  send.mockResolvedValueOnce({ ok: true, status, config: { activeExternal: 'openai' } });
  contains.mockResolvedValueOnce(false);
  expect((await api.state())?.permission).toEqual({ origin, granted: false });
  expect(contains).toHaveBeenCalledWith({ origins: [origin + '/*'] });
  for (const value of [null, { ok: true }, { ok: true, status }]) {
    send.mockResolvedValueOnce(value);
    expect(await api.state()).toBeNull();
  }
});
it('권한 요청 전에 출처 의도를 남기고 실패하면 거절로 처리한다', async () => {
  set.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
  request.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error());
  expect(await api.requestPermission(origin)).toBe(true);
  expect(set).toHaveBeenCalledBefore(request);
  expect(request).toHaveBeenCalledWith({ origins: [origin + '/*'] });
  expect(await api.requestPermission(origin)).toBe(false);
});
it('사용량 한도 오류와 연결 끊김을 구분한다', async () => {
  const settings = parseUsageSettings(null);
  const problem = { metric: 'calls', window: 'hour' };
  send
    .mockResolvedValueOnce({ ok: true, status: { settings } })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(null);
  expect(await api.usageStatus()).toEqual({ settings });
  expect(await api.usageStatus()).toBeNull();
  expect(await api.usageStatus()).toBeNull();
  send
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ ok: false, reason: 'invalid', problem })
    .mockResolvedValueOnce(null);
  expect(await api.saveUsage(settings)).toEqual({ ok: true });
  expect(await api.saveUsage(settings)).toEqual({ ok: false, reason: 'invalid', problem });
  const error = { ok: false, reason: 'error' };
  expect(await api.saveUsage(settings)).toEqual(error);
  send.mockResolvedValueOnce({ reason: 'locked' }).mockResolvedValueOnce(null).mockRejectedValue(new Error());
  expect(await api.testConnection()).toEqual({ ok: false, reason: 'locked' });
  expect(await api.testConnection()).toEqual(error);
  expect(await api.lock()).toEqual(error);
  expect(await api.saveUsage(settings)).toEqual(error);
  expect(await api.state()).toBeNull();
  expect(await api.usageStatus()).toBeNull();
});
