// 5.8(PLAN.md 11.7): 키 보관소. 암호화 왕복, 틀린 암호, 출처 불일치, 잠금, 변조, AAD(출처·칸 바꿔치기), 접근 수준 관문,
// 암호 변경(전부 풀어 본 뒤에만), 자동 잠금, 초기화.
import { describe, expect, it, vi } from 'vitest';
import { PBKDF2_ITERATIONS } from './crypto';
import {
  createVault,
  isStrongPassword,
  originFor,
  PASSWORD_MAX,
  VAULT_SESSION_KEY,
  VAULT_STORAGE_KEY,
  type Area,
} from './vault';

function memoryArea(): Area & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(key) {
      return { [key]: structuredClone(data[key]) };
    },
    async set(items) {
      Object.assign(data, structuredClone(items));
    },
    async remove(key) {
      delete data[key];
    },
  };
}

const KEY = 'sk-test-SECRET-1234567890abcd';
const PASSWORD = 'Correct-Horse-9-Battery';

function setup(options: { ready?: boolean | (() => boolean); minutes?: number } = {}) {
  const local = memoryArea();
  const session = memoryArea();
  let clock = 1_000_000;
  const vault = createVault({
    local,
    session,
    storageReady: async () => (typeof options.ready === 'function' ? options.ready() : (options.ready ?? true)),
    iterations: 1000,
    now: () => clock,
    autoLockMinutes: async () => options.minutes ?? 0,
  });
  return { vault, local, session, tick: (ms: number) => (clock += ms) };
}

describe('키 보관소', () => {
  it('키 저장이 진행 중일 때 초기화해도 삭제한 보관소가 다시 생기지 않는다', async () => {
    const { vault, local, session } = setup();
    await vault.setup(PASSWORD);
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = local.set.bind(local);
    vi.spyOn(local, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const saving = vault.setKey('openai', KEY);
    await started.promise;
    const resetting = vault.reset();
    expect((await vault.status()).unlocked).toBe(false);
    pending.resolve();
    await Promise.all([saving, resetting]);
    expect(local.data[VAULT_STORAGE_KEY]).toBeUndefined();
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
    expect((await vault.status()).exists).toBe(false);
  });

  it('서로 다른 제공자의 키를 동시에 저장해도 두 키가 모두 보존된다', async () => {
    const { vault, local } = setup();
    await vault.setup(PASSWORD);
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = local.set.bind(local);
    vi.spyOn(local, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const first = vault.setKey('openai', KEY);
    await started.promise;
    const second = vault.setKey('anthropic', 'sk-ant-OTHER-123456789');
    pending.resolve();
    expect(await Promise.all([first, second])).toEqual([{ ok: true }, { ok: true }]);
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: true, key: KEY });
    expect(await vault.getKey('anthropic', 'https://api.anthropic.com/')).toEqual({
      ok: true,
      key: 'sk-ant-OTHER-123456789',
    });
  });

  it('잠금 해제와 암호 변경이 겹쳐도 새 암호화 키로 다음 키를 저장한다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    await vault.lock();
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = session.set.bind(session);
    vi.spyOn(session, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const unlocking = vault.unlock(PASSWORD);
    await started.promise;
    const changing = vault.changePassword(PASSWORD, 'New-Password-123');
    pending.resolve();
    expect(await Promise.all([unlocking, changing])).toEqual([{ ok: true }, { ok: true }]);
    expect(await vault.setKey('anthropic', 'sk-ant-OTHER-123456789')).toEqual({ ok: true });
    await vault.lock();
    expect(await vault.unlock('New-Password-123')).toEqual({ ok: true });
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: true, key: KEY });
    expect(await vault.getKey('anthropic', 'https://api.anthropic.com/')).toEqual({
      ok: true,
      key: 'sk-ant-OTHER-123456789',
    });
  });

  it('보관소 변경이 실패해도 뒤이어 온 변경은 실행한다', async () => {
    const { vault, local } = setup();
    await vault.setup(PASSWORD);
    vi.spyOn(local, 'set').mockRejectedValueOnce(new Error('storage unavailable'));
    const failed = vault.setKey('openai', KEY);
    const next = vault.setKey('anthropic', 'sk-ant-OTHER-123456789');
    await expect(failed).rejects.toThrow('storage unavailable');
    expect(await next).toEqual({ ok: true });
    expect(await vault.getKey('anthropic', 'https://api.anthropic.com/')).toEqual({
      ok: true,
      key: 'sk-ant-OTHER-123456789',
    });
  });

  it('초기화 시작 시 세션 잠금이 실패해도 삭제 후 잠금을 다시 시도한다', async () => {
    const { vault, local, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    vi.spyOn(session, 'remove').mockRejectedValueOnce(new Error('remove unavailable'));
    vi.spyOn(session, 'set').mockRejectedValueOnce(new Error('write unavailable'));
    expect(await vault.reset()).toEqual({ ok: true });
    expect(local.data[VAULT_STORAGE_KEY]).toBeUndefined();
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
  });
  it('보관소 생성 중 잠그면 생성은 완료하되 잠금 상태를 유지한다', async () => {
    const { vault, session } = setup();
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = session.set.bind(session);
    vi.spyOn(session, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const creating = vault.setup(PASSWORD);
    await started.promise;
    await vault.lock();
    pending.resolve();
    expect(await creating).toEqual({ ok: true });
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
    expect(await vault.status()).toMatchObject({ exists: true, unlocked: false });
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: true });
  });

  it('암호 변경 중 잠그면 새 암호를 저장하고 보관소는 잠긴 상태로 둔다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = session.set.bind(session);
    vi.spyOn(session, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const changing = vault.changePassword(PASSWORD, 'New-Password-123');
    await started.promise;
    await vault.lock();
    pending.resolve();
    expect(await changing).toEqual({ ok: true });
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'locked' });
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: false, reason: 'wrong-password' });
    expect(await vault.unlock('New-Password-123')).toEqual({ ok: true });
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: true, key: KEY });
  });

  it('키 삭제 중 잠기면 늦은 세션 갱신을 지우고 다른 키도 잠금 상태로 둔다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    await vault.setKey('anthropic', 'sk-ant-OTHER-123456789');
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = session.set.bind(session);
    vi.spyOn(session, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const removing = vault.removeKey('openai');
    await started.promise;
    await vault.lock();
    pending.resolve();
    expect(await removing).toEqual({ ok: true });
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
    expect(await vault.getKey('anthropic', 'https://api.anthropic.com/')).toEqual({ ok: false, reason: 'locked' });
    await vault.unlock(PASSWORD);
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'no-key' });
    expect(await vault.getKey('anthropic', 'https://api.anthropic.com/')).toEqual({
      ok: true,
      key: 'sk-ant-OTHER-123456789',
    });
  });

  it('키 저장 중 잠기면 늦은 세션 기록을 지우고 다시 열기 전에는 키를 사용할 수 없다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = session.set.bind(session);
    vi.spyOn(session, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const saving = vault.setKey('openai', KEY);
    await started.promise;
    await vault.lock();
    pending.resolve();
    expect(await saving).toEqual({ ok: false, reason: 'locked' });
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'locked' });
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: true });
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: true, key: KEY });
  });

  it('잠금 해제 기록 중 다시 잠그면 늦은 해제 요청은 세션을 열지 않는다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    await vault.lock();
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = session.set.bind(session);
    vi.spyOn(session, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const unlocking = vault.unlock(PASSWORD);
    await started.promise;
    await vault.lock();
    pending.resolve();
    expect(await unlocking).toEqual({ ok: false, reason: 'locked' });
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'locked' });
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: true });
  });

  it.each([false, true])('키 사용 기록 중 잠기면 늦게 기록된 세션을 지운다 (중간에 다시 해제: %s)', async (reopen) => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const write = session.set.bind(session);
    vi.spyOn(session, 'set').mockImplementationOnce(async (items) => {
      started.resolve();
      await pending.promise;
      await write(items);
    });
    const key = vault.getKey('openai', 'https://api.openai.com/');
    await started.promise;
    await vault.lock();
    const reopening = reopen ? vault.unlock(PASSWORD) : null;
    pending.resolve();
    expect(await key).toEqual({ ok: false, reason: 'locked' });
    if (reopening) {
      expect(await reopening).toEqual({ ok: true });
      expect((await vault.status()).unlocked).toBe(true);
    } else {
      expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
      expect((await vault.status()).unlocked).toBe(false);
    }
  });

  it('자동 잠금 설정을 읽는 사이 잠기면 이전에 읽은 키를 반환하지 않는다', async () => {
    const local = memoryArea();
    const session = memoryArea();
    const pending = Promise.withResolvers<number>();
    const started = Promise.withResolvers<void>();
    let pause = false;
    const vault = createVault({
      local,
      session,
      storageReady: async () => true,
      iterations: 1000,
      autoLockMinutes: async () => {
        if (!pause) return 0;
        started.resolve();
        return pending.promise;
      },
    });
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    pause = true;
    const key = vault.getKey('openai', 'https://api.openai.com/');
    await started.promise;
    await vault.lock();
    pending.resolve(0);
    expect(await key).toEqual({ ok: false, reason: 'locked' });
  });

  it('잠금 중 세션 삭제가 실패하면 덮어써서 평문 키를 지운다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    vi.spyOn(session, 'remove').mockRejectedValueOnce(new Error('remove unavailable'));
    await expect(vault.lock()).resolves.toBeUndefined();
    expect(session.data[VAULT_SESSION_KEY]).toBeNull();
    expect(JSON.stringify(session.data)).not.toContain(KEY);
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'locked' });
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: true });
  });

  it('세션 삭제와 덮어쓰기가 모두 실패하면 잠금 성공으로 처리하지 않는다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    vi.spyOn(session, 'remove').mockRejectedValueOnce(new Error('remove unavailable'));
    vi.spyOn(session, 'set').mockRejectedValueOnce(new Error('write unavailable'));
    await expect(vault.lock()).rejects.toThrow('write unavailable');
  });
  it('보관소가 없으면 키와 암호를 변경하거나 조회하지 않는다', async () => {
    const { vault } = setup();
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: false, reason: 'no-vault' });
    expect(await vault.setKey('openai', KEY)).toEqual({ ok: false, reason: 'no-vault' });
    expect(await vault.removeKey('openai')).toEqual({ ok: false, reason: 'no-vault' });
    expect(await vault.changePassword(PASSWORD, 'New-Password-123')).toEqual({ ok: false, reason: 'no-vault' });
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'no-vault' });
  });

  it('잠긴 보관소에는 키를 쓸 수 없고 없는 키는 읽을 수 없다', async () => {
    const { vault } = setup();
    await vault.setup(PASSWORD);
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'no-key' });
    await vault.lock();
    expect(await vault.setKey('openai', KEY)).toEqual({ ok: false, reason: 'locked' });
    expect(await vault.unlock('x'.repeat(PASSWORD_MAX + 1))).toEqual({ ok: false, reason: 'wrong-password' });
  });

  it('암호화된 키가 손상되면 암호를 바꾸지 않고 원본을 유지한다', async () => {
    const { vault, local } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    const stored = local.data[VAULT_STORAGE_KEY] as { items: { openai: { ct: string } } };
    stored.items.openai.ct = 'AAAA';
    const before = structuredClone(local.data[VAULT_STORAGE_KEY]);
    expect(await vault.changePassword(PASSWORD, 'New-Password-123')).toEqual({ ok: false, reason: 'corrupt' });
    expect(local.data[VAULT_STORAGE_KEY]).toEqual(before);
  });

  it('운영 보관소의 KDF 반복 횟수가 비정상적으로 낮으면 암호를 거부한다', async () => {
    const { vault, local } = setup();
    await vault.setup(PASSWORD);
    const stored = local.data[VAULT_STORAGE_KEY] as { kdf: { iterations: number } };
    stored.kdf.iterations = 10;
    await vault.lock();
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: false, reason: 'wrong-password' });
  });

  it('세션의 복호화된 키가 사라지면 저장된 암호문을 평문으로 돌려주지 않는다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    const unlocked = session.data[VAULT_SESSION_KEY] as { items: Record<string, string> };
    delete unlocked.items.openai;
    expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'no-key' });
  });

  it('저장된 보관소의 KDF 설정이 손상되면 유효한 보관소로 보지 않는다', async () => {
    const { vault, local } = setup();
    await vault.setup(PASSWORD);
    const stored = local.data[VAULT_STORAGE_KEY] as { kdf: { iterations: number } };
    stored.kdf.iterations = 1.5;
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: false, reason: 'no-vault' });
    expect((await vault.status()).exists).toBe(false);
  });
  it('설정 → 키 저장 → 잠금 → 풀기 → 같은 키(암호화 왕복), local에는 평문이 없다', async () => {
    const { vault, local } = setup();
    expect(await vault.setup(PASSWORD)).toEqual({ ok: true });
    expect(await vault.setKey('openai', KEY)).toEqual({ ok: true });
    expect(JSON.stringify(local.data)).not.toContain(KEY);
    expect(await vault.status()).toEqual({
      exists: true,
      unlocked: true,
      items: { openai: { last4: 'abcd', origin: 'https://api.openai.com' } },
    });
    await vault.lock();
    expect(await vault.getKey('openai', 'https://api.openai.com/v1/chat/completions')).toEqual({
      ok: false,
      reason: 'locked',
    });
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: true });
    expect(await vault.getKey('openai', 'https://api.openai.com/v1/chat/completions')).toEqual({ ok: true, key: KEY });
  });

  it('틀린 암호는 거부하고, 잠그면 세션 항목을 지운다', async () => {
    const { vault, session } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('anthropic', KEY);
    await vault.lock();
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
    expect(await vault.unlock('wrong password!')).toEqual({ ok: false, reason: 'wrong-password' });
    expect((await vault.status()).unlocked).toBe(false);
  });

  it('요청 주소의 출처가 키의 출처와 다르면 거부한다', async () => {
    const { vault } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    for (const url of [
      'https://evil.example/v1',
      'http://api.openai.com/v1',
      'https://api.openai.com.evil.example/',
      'nope',
    ])
      expect(await vault.getKey('openai', url), url).toEqual({ ok: false, reason: 'origin-mismatch' });
  });

  it('변조된 암호문, 바꾼 출처, 다른 칸으로 옮긴 암호문은 풀리지 않는다(AAD)', async () => {
    for (const tamper of ['ct', 'origin', 'swap'] as const) {
      const { vault, local } = setup();
      await vault.setup(PASSWORD);
      await vault.setKey('openai', KEY);
      await vault.lock();
      const stored = local.data[VAULT_STORAGE_KEY] as { items: Record<string, { ct: string; origin: string }> };
      const item = stored.items.openai as { ct: string; origin: string };
      if (tamper === 'ct') item.ct = `${item.ct.slice(0, -4)}AAAA`;
      if (tamper === 'origin') item.origin = 'https://evil.example';
      if (tamper === 'swap') {
        stored.items.anthropic = { ...item, origin: 'https://api.anthropic.com' };
        delete stored.items.openai;
      }
      expect(await vault.unlock(PASSWORD), tamper).toEqual({ ok: false, reason: 'corrupt' });
    }
  });

  it('저장소 접근 수준을 확인하지 못하면 보관소를 만들거나 키를 쓰지 않는다', async () => {
    const { vault, local } = setup({ ready: false });
    expect(await vault.setup(PASSWORD)).toEqual({ ok: false, reason: 'storage-exposed' });
    expect(local.data[VAULT_STORAGE_KEY]).toBeUndefined();
    let ready = true;
    const later = setup({ ready: () => ready });
    await later.vault.setup(PASSWORD);
    ready = false;
    expect(await later.vault.setKey('openai', KEY)).toEqual({ ok: false, reason: 'storage-exposed' });
    expect(await later.vault.changePassword(PASSWORD, 'New-Password-123')).toEqual({
      ok: false,
      reason: 'storage-exposed',
    });
  });

  it('암호 변경: 새 암호로만 풀리고 키는 그대로, 틀린 옛 암호면 아무것도 바꾸지 않는다', async () => {
    const { vault, local } = setup();
    await vault.setup(PASSWORD);
    await vault.setKey('google', KEY);
    const before = JSON.stringify(local.data);
    expect(await vault.changePassword('not the password', 'New-Password-123')).toEqual({
      ok: false,
      reason: 'wrong-password',
    });
    expect(JSON.stringify(local.data)).toBe(before);
    expect(await vault.changePassword(PASSWORD, 'New-Password-123')).toEqual({ ok: true });
    await vault.lock();
    expect(await vault.unlock(PASSWORD)).toEqual({ ok: false, reason: 'wrong-password' });
    expect(await vault.unlock('New-Password-123')).toEqual({ ok: true });
    expect(await vault.getKey('google', 'https://generativelanguage.googleapis.com/v1beta/models')).toEqual({
      ok: true,
      key: KEY,
    });
  });

  it('호환 서버는 https 또는 이 기기의 http만, 주소를 바꾸면 그 키를 쓰지 않는다', async () => {
    expect(originFor('openai_compatible', 'https://llm.example.org/v1')).toBe('https://llm.example.org');
    expect(originFor('openai_compatible', 'http://localhost:11434/v1')).toBe('http://localhost:11434');
    expect(originFor('openai_compatible', 'http://llm.example.org/v1')).toBe('');
    expect(originFor('openai_compatible', 'https://user:pw@llm.example.org/')).toBe('');
    const { vault } = setup();
    await vault.setup(PASSWORD);
    expect(await vault.setKey('openai_compatible', KEY, 'http://llm.example.org')).toEqual({
      ok: false,
      reason: 'bad-origin',
    });
    await vault.setKey('openai_compatible', KEY, 'http://localhost:11434/v1');
    expect(await vault.getKey('openai_compatible', 'http://localhost:8080/v1')).toEqual({
      ok: false,
      reason: 'origin-mismatch',
    });
  });

  it('키가 없는 호환 서버의 자리 표시자만 숨긴다', async () => {
    const { vault } = setup();
    await vault.setup(PASSWORD);
    const url = 'http://localhost:11434/v1';
    await vault.setKey('openai_compatible', 'not-needed', url);
    expect((await vault.status()).items.openai_compatible?.last4).toBe('');
    await vault.setKey('openai_compatible', 'real-key-eded', url);
    expect((await vault.status()).items.openai_compatible?.last4).toBe('eded');
  });

  it('자동 잠금: 정한 시간 동안 쓰지 않으면 잠기고 세션 항목이 지워진다', async () => {
    const { vault, session, tick } = setup({ minutes: 10 });
    await vault.setup(PASSWORD);
    await vault.setKey('openai', KEY);
    tick(9 * 60_000);
    expect((await vault.getKey('openai', 'https://api.openai.com/x')).ok).toBe(true);
    tick(11 * 60_000);
    expect(await vault.getKey('openai', 'https://api.openai.com/x')).toEqual({ ok: false, reason: 'locked' });
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
  });

  it('약한 암호·이미 있는 보관소·잘못된 키는 거부하고, 초기화하면 다 지운다', async () => {
    const { vault, local, session } = setup();
    expect(await vault.setup('short')).toEqual({ ok: false, reason: 'weak-password' });
    expect(await vault.setup('no-upper-case-1')).toEqual({ ok: false, reason: 'weak-password' });
    expect(local.data[VAULT_STORAGE_KEY]).toBeUndefined();
    await vault.setup(PASSWORD);
    expect(await vault.changePassword(PASSWORD, 'NoSymbolHere123')).toEqual({ ok: false, reason: 'weak-password' });
    expect(await vault.setup(PASSWORD)).toEqual({ ok: false, reason: 'exists' });
    expect(await vault.setKey('openai', 'has space inside key')).toEqual({ ok: false, reason: 'bad-key' });
    expect(await vault.reset()).toEqual({ ok: true });
    expect(local.data[VAULT_STORAGE_KEY]).toBeUndefined();
    expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
    expect((await vault.status()).exists).toBe(false);
  });

  it('운영 반복 횟수는 600,000이다(시험만 낮춘다)', () => {
    expect(PBKDF2_ITERATIONS).toBe(600_000);
  });
});

describe('잠금 암호 기준(12자 이상, 소문자·대문자·숫자·특수문자)', () => {
  it.each([
    ['Ab1!Ab1!Ab1!', true],
    ['Correct-Horse-9-Battery', true],
    ['Ab1!Ab1!Ab1', false], // 11자
    ['ab1!ab1!ab1!', false], // 대문자 없음
    ['AB1!AB1!AB1!', false], // 소문자 없음
    ['Abc!Abc!Abc!', false], // 숫자 없음
    ['Abc1Abc1Abc1', false], // 특수문자 없음
    ['Abc1 Abc1 Abc1', false], // 빈칸은 특수문자로 치지 않는다
    ['Abc1가나다Abc1Abc1', false], // 한글은 특수문자로 치지 않는다
    [`Ab1!${'a'.repeat(PASSWORD_MAX)}`, false], // 너무 김
  ])('%s → %s', (password, strong) => {
    expect(isStrongPassword(password)).toBe(strong);
  });
});

it('문자열이 아닌 키와 기존 암호는 거부하고 보관소를 유지한다', async () => {
  const { vault, local } = setup();
  await vault.setup(PASSWORD);
  await vault.setKey('openai', KEY);
  const before = structuredClone(local.data[VAULT_STORAGE_KEY]);
  expect(await vault.setKey('openai', null as unknown as string)).toEqual({ ok: false, reason: 'bad-key' });
  expect(await vault.changePassword(null as unknown as string, 'New-Password-123')).toEqual({
    ok: false,
    reason: 'wrong-password',
  });
  expect(local.data[VAULT_STORAGE_KEY]).toEqual(before);
});

it('저장된 항목 목록이 사라져도 비어 있는 보관소로 읽는다', async () => {
  const { vault, local } = setup();
  await vault.setup(PASSWORD);
  const stored = local.data[VAULT_STORAGE_KEY] as { items: unknown };
  stored.items = null;
  expect(await vault.status()).toMatchObject({ exists: true, items: {} });
});

it('호환 서버 주소가 빠졌거나 파싱할 수 없으면 출처로 쓰지 않는다', () => {
  expect(originFor('openai_compatible')).toBe('');
  expect(originFor('openai_compatible', 'not a URL')).toBe('');
});

it('자동 잠금 중에 키를 삭제하면 암호화된 항목을 지우고 잠금 상태를 유지한다', async () => {
  const { vault, local, session } = setup();
  await vault.setup(PASSWORD);
  await vault.setKey('openai', KEY);
  await vault.lock();
  expect(await vault.removeKey('openai')).toEqual({ ok: true });
  expect(session.data[VAULT_SESSION_KEY]).toBeUndefined();
  expect(JSON.stringify(local.data)).not.toContain(KEY);
  expect(await vault.unlock(PASSWORD)).toEqual({ ok: true });
  expect(await vault.getKey('openai', 'https://api.openai.com/')).toEqual({ ok: false, reason: 'no-key' });
});

it('반복 횟수를 지정하지 않으면 운영 기본값을 사용한다', async () => {
  const local = memoryArea();
  const session = memoryArea();
  const vault = createVault({ local, session, storageReady: async () => true });
  expect(await vault.setup(PASSWORD)).toEqual({ ok: true });
  expect((local.data[VAULT_STORAGE_KEY] as { kdf: { iterations: number } }).kdf.iterations).toBe(PBKDF2_ITERATIONS);
});
