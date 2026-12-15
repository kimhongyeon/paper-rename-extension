import { expect, it, vi } from 'vitest';
import { LLM_MESSAGES } from '../messaging/messages';
import { AUTO_LOCK_ALARM, createVaultBackground, LLM_CONFIG_STORAGE_KEY } from './vault-background';

function memory() {
  const values: Record<string, unknown> = {};
  return {
    values,
    get: vi.fn(async (key: string) => ({ [key]: values[key] })),
    set: vi.fn(async (items: Record<string, unknown>) => Object.assign(values, structuredClone(items))),
    remove: vi.fn(async (key: string) => void delete values[key]),
    setAccessLevel: vi.fn(async () => undefined),
  };
}

function setup() {
  const local = memory();
  const session = memory();
  let onAlarm: (alarm: { name: string }) => void = () => {};
  const alarms = {
    create: vi.fn(),
    clear: vi.fn(async () => true),
    onAlarm: { addListener: (listener: typeof onAlarm) => (onAlarm = listener) },
  };
  const background = createVaultBackground({ storage: { local, session }, alarms }, { iterations: 1000 });
  const send = (message: Record<string, unknown>) =>
    new Promise<unknown>((resolve) => {
      expect(background.onMessage(message, resolve)).toBe(true);
    });
  return { background, local, session, alarms, send, fire: (name: string) => onAlarm({ name }) };
}

it.each([{}, { type: null }])('메시지 종류가 없는 요청은 보관소 명령으로 처리하지 않는다: %j', (message) => {
  const { background, local, session } = setup();
  const respond = vi.fn();
  expect(background.onMessage(message, respond)).toBeNull();
  expect(respond).not.toHaveBeenCalled();
  expect(local.set).not.toHaveBeenCalled();
  expect(session.set).not.toHaveBeenCalled();
});

it('외부 모델 설정을 검증해 저장하고 잘못된 모델이나 주소는 거부한다', async () => {
  const { background, local, send } = setup();
  expect(background.onMessage({ type: 'other' }, vi.fn())).toBeNull();
  expect(await send({ type: LLM_MESSAGES.SAVE_CONFIG, model: { provider: 'unknown', id: 'model' } })).toEqual({
    ok: false,
    reason: 'bad-model',
  });
  expect(await send({ type: LLM_MESSAGES.SAVE_CONFIG, compatibleBaseUrl: 'http://remote.example/v1' })).toEqual({
    ok: false,
    reason: 'bad-origin',
  });
  expect(
    await send({
      type: LLM_MESSAGES.SAVE_CONFIG,
      activeExternal: 'openai_compatible',
      model: { provider: 'openai_compatible', id: 'my-model' },
      compatibleBaseUrl: 'https://example.org/v1',
      compatibleDisableReasoning: false,
      preferExternal: true,
      autoEnrichExternal: false,
    }),
  ).toEqual({ ok: true });
  expect(local.values[LLM_CONFIG_STORAGE_KEY]).toMatchObject({
    activeExternal: 'openai_compatible',
    models: { openai_compatible: 'my-model' },
    compatibleBaseUrl: 'https://example.org/v1',
    compatibleDisableReasoning: false,
    preferExternal: true,
    autoEnrichExternal: false,
  });
  expect(await send({ type: LLM_MESSAGES.SAVE_CONFIG, autoEnrichExternal: true })).toEqual({ ok: true });
  expect(local.values[LLM_CONFIG_STORAGE_KEY]).toMatchObject({ preferExternal: true, autoEnrichExternal: true });
});

it('자동 잠금 시간은 범위를 검증하고 잠금 상태에 맞게 알람을 관리한다', async () => {
  const { send, alarms, fire } = setup();
  expect(await send({ type: LLM_MESSAGES.VAULT_SET_AUTO_LOCK, minutes: -1 })).toEqual({
    ok: false,
    reason: 'bad-minutes',
  });
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  expect(await send({ type: LLM_MESSAGES.VAULT_SET_AUTO_LOCK, minutes: 5 })).toEqual({ ok: true });
  expect(alarms.create).toHaveBeenLastCalledWith(AUTO_LOCK_ALARM, { delayInMinutes: expect.any(Number) });
  alarms.create.mockClear();
  fire('other');
  expect(alarms.create).not.toHaveBeenCalled();
  fire(AUTO_LOCK_ALARM);
  await vi.waitFor(() => expect(alarms.create).toHaveBeenCalledOnce());
  expect(await send({ type: LLM_MESSAGES.VAULT_LOCK })).toEqual({ ok: true });
  expect(alarms.clear).toHaveBeenCalledWith(AUTO_LOCK_ALARM);
});

it('저장소 오류 메시지를 숨기고 잘못된 키 제거 요청을 거부한다', async () => {
  const { local, send } = setup();
  expect(await send({ type: LLM_MESSAGES.VAULT_REMOVE_KEY, provider: 'invalid' })).toEqual({
    ok: false,
    reason: 'no-key',
  });
  local.get.mockRejectedValueOnce(new Error('secret storage error'));
  expect(await send({ type: LLM_MESSAGES.VAULT_STATUS })).toEqual({ ok: false, reason: 'error' });
  expect(await send({ type: 'llm-vault-unknown' })).toEqual({ ok: false, reason: 'unknown' });
});

it('암호나 키가 빠진 요청은 보관소를 열거나 키를 저장하지 않는다', async () => {
  const { send, background } = setup();
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP })).toEqual({ ok: false, reason: 'weak-password' });
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  expect(await send({ type: LLM_MESSAGES.VAULT_SET_KEY, provider: 'openai' })).toEqual({
    ok: false,
    reason: 'bad-key',
  });
  await send({ type: LLM_MESSAGES.VAULT_LOCK });
  expect(await send({ type: LLM_MESSAGES.VAULT_UNLOCK })).toEqual({ ok: false, reason: 'wrong-password' });
  expect((await background.vault.status()).unlocked).toBe(false);
});

it('암호 변경 요청에 기존 암호나 새 암호가 빠지면 저장된 키를 보존한다', async () => {
  const { send, background } = setup();
  const password = 'Correct-Horse-9-Battery';
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password })).toEqual({ ok: true });
  expect(await send({ type: LLM_MESSAGES.VAULT_SET_KEY, provider: 'openai', apiKey: 'sk-test-secret-123' })).toEqual({
    ok: true,
  });
  expect(await send({ type: LLM_MESSAGES.VAULT_CHANGE_PASSWORD, oldPassword: password })).toEqual({
    ok: false,
    reason: 'weak-password',
  });
  expect(await send({ type: LLM_MESSAGES.VAULT_CHANGE_PASSWORD, newPassword: 'Another-Strong-9-Password' })).toEqual({
    ok: false,
    reason: 'wrong-password',
  });
  await send({ type: LLM_MESSAGES.VAULT_LOCK });
  expect(await send({ type: LLM_MESSAGES.VAULT_UNLOCK, password })).toEqual({ ok: true });
  expect(await background.vault.getKey('openai', 'https://api.openai.com/')).toEqual({
    ok: true,
    key: 'sk-test-secret-123',
  });
});

it('반복 횟수를 지정하지 않은 보관소도 설정 상태를 읽는다', async () => {
  const background = createVaultBackground({ storage: { local: memory(), session: memory() } });
  const response = await new Promise<unknown>((resolve) => {
    background.onMessage({ type: LLM_MESSAGES.VAULT_STATUS }, resolve);
  });
  expect(response).toMatchObject({ ok: true, status: { exists: false, unlocked: false } });
});

it('잠금 알람을 지우지 못해도 보관소는 잠기고 오류 상세는 응답하지 않는다', async () => {
  const { send, alarms, background } = setup();
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  alarms.clear.mockRejectedValue(new Error('secret alarm failure'));
  expect(await send({ type: LLM_MESSAGES.VAULT_LOCK })).toEqual({ ok: true });
  expect((await background.vault.status()).unlocked).toBe(false);
  expect(alarms.clear).toHaveBeenCalledWith(AUTO_LOCK_ALARM);
});

it.each(['throw', 'reject'])(
  '자동 잠금 알람이 %s로 실패하면 보관소를 잠그고 다시 열 때 알람을 건다',
  async (failure) => {
    const { send, alarms, background } = setup();
    expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
    alarms.create.mockImplementationOnce(() => {
      if (failure === 'throw') throw new Error('private alarm error');
      return Promise.reject(new Error('private alarm error'));
    });
    expect(await send({ type: LLM_MESSAGES.VAULT_STATUS })).toEqual({ ok: false, reason: 'error' });
    expect((await background.vault.status()).unlocked).toBe(false);
    alarms.create.mockClear();
    expect(await send({ type: LLM_MESSAGES.VAULT_UNLOCK, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
    expect(alarms.create).toHaveBeenCalledWith(
      AUTO_LOCK_ALARM,
      expect.objectContaining({ delayInMinutes: expect.any(Number) }),
    );
  },
);

it('잠금 알람의 상태 조회가 실패하면 잠그고 다시 열 때 알람을 건다', async () => {
  const { send, local, alarms, fire, background } = setup();
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  local.get.mockRejectedValueOnce(new Error('private storage error'));
  alarms.create.mockClear();
  fire(AUTO_LOCK_ALARM);
  await vi.waitFor(async () => expect((await background.vault.status()).unlocked).toBe(false));
  expect(await send({ type: LLM_MESSAGES.VAULT_UNLOCK, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  await vi.waitFor(() => expect(alarms.create).toHaveBeenCalledOnce());
});

it('알람 등록과 세션 삭제가 함께 실패해도 세션을 덮어써 복호화된 키를 지운다', async () => {
  const { send, session, alarms, background } = setup();
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  expect(await send({ type: LLM_MESSAGES.VAULT_SET_KEY, provider: 'openai', apiKey: 'sk-test-secret-123' })).toEqual({
    ok: true,
  });
  alarms.create.mockImplementationOnce(() => {
    throw new Error('alarm unavailable');
  });
  session.remove.mockRejectedValueOnce(new Error('remove unavailable'));
  expect(await send({ type: LLM_MESSAGES.VAULT_STATUS })).toEqual({ ok: false, reason: 'error' });
  expect(JSON.stringify(session.values)).not.toContain('sk-test-secret-123');
  expect((await background.vault.status()).unlocked).toBe(false);
});

it('알람 등록과 세션 삭제·덮어쓰기가 모두 실패하면 오류를 반환하고 이후 잠금을 다시 시도할 수 있다', async () => {
  const { send, session, alarms, background } = setup();
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  expect(await send({ type: LLM_MESSAGES.VAULT_SET_KEY, provider: 'openai', apiKey: 'sk-test-secret-123' })).toEqual({
    ok: true,
  });
  alarms.create.mockImplementationOnce(() => {
    throw new Error('private alarm failure');
  });
  session.remove.mockRejectedValueOnce(new Error('private remove failure'));
  session.set.mockRejectedValueOnce(new Error('private write failure'));
  expect(await send({ type: LLM_MESSAGES.VAULT_STATUS })).toEqual({ ok: false, reason: 'error' });
  expect((await background.vault.status()).unlocked).toBe(false);
  expect(await background.vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'locked' });
  expect(await send({ type: LLM_MESSAGES.VAULT_UNLOCK, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  expect(await background.vault.getKey('openai', 'https://api.openai.com/')).toEqual({
    ok: true,
    key: 'sk-test-secret-123',
  });
  expect(await send({ type: LLM_MESSAGES.VAULT_LOCK })).toEqual({ ok: true });
  expect((await background.vault.status()).unlocked).toBe(false);
});

it('알람 처리와 세션 삭제·덮어쓰기가 모두 실패해도 이후 잠금을 다시 시도할 수 있다', async () => {
  const { send, local, session, fire, background } = setup();
  expect(await send({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' })).toEqual({ ok: true });
  local.get.mockRejectedValueOnce(new Error('private storage failure'));
  session.remove.mockRejectedValueOnce(new Error('private remove failure'));
  session.set.mockRejectedValueOnce(new Error('private write failure'));
  fire(AUTO_LOCK_ALARM);
  await vi.waitFor(() => expect(session.remove).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(session.set).toHaveBeenCalledTimes(2));
  expect((await background.vault.status()).unlocked).toBe(false);
  expect(await send({ type: LLM_MESSAGES.VAULT_LOCK })).toEqual({ ok: true });
  expect((await background.vault.status()).unlocked).toBe(false);
});

it('알람을 지원하지 않는 환경에서도 보관소 설정 응답은 정상 반환한다', async () => {
  const background = createVaultBackground({ storage: { local: memory(), session: memory() } }, { iterations: 1000 });
  const result = await new Promise<unknown>((resolve) => {
    expect(background.onMessage({ type: LLM_MESSAGES.VAULT_SET_AUTO_LOCK, minutes: 10 }, resolve)).toBe(true);
  });
  expect(result).toEqual({ ok: true });
});

it('자동 잠금을 켠 보관소는 알람을 지원하지 않으면 열린 채로 두지 않는다', async () => {
  const background = createVaultBackground({ storage: { local: memory(), session: memory() } }, { iterations: 1000 });
  const response = await new Promise<unknown>((resolve) => {
    background.onMessage({ type: LLM_MESSAGES.VAULT_SETUP, password: 'Correct-Horse-9-Battery' }, resolve);
  });
  expect(response).toEqual({ ok: false, reason: 'error' });
  expect(await background.vault.status()).toMatchObject({ exists: true, unlocked: false });
});
