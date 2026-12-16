// 키 보관소(PLAN.md 11.7, 5.8). 외부 LLM 제공자의 API 키를 잠금 암호로 암호화해 storage.local에 두고, 잠금을 풀면
// 복호화한 키와 AES 키를 storage.session(메모리 전용, 브라우저를 닫으면 사라짐)에 둔다.
// - 키를 읽는 것은 백그라운드의 제공자 구현뿐이다(getKey). 화면으로는 last4·출처만 간다. 키를 돌려주는 메시지는 없다.
//   (확장 화면도 storage.session을 직접 읽을 수 있다: 같은 신뢰 영역이다. "메시지로 키를 돌려주지 않는다"는 경로의 규칙이다.)
// - 키는 출처(origin)에 묶인다. 출처는 AAD로 암호문에 묶여 있어 바꾸면 풀리지 않는다. 요청 주소의 출처가 다르면 거부한다.
// - 암호 변경은 전부 풀어 본 뒤에만 한 번에 쓴다. 암호를 잊으면 복구할 수 없다(초기화).
// - 저장소 접근 수준(setAccessLevel)이 확인되지 않으면 키를 쓰지 않는다(storageReady).
// 백그라운드에서만 쓴다.
import {
  deriveKey,
  exportKey,
  fromBase64,
  importKey,
  open,
  PBKDF2_ITERATIONS,
  PBKDF2_MIN_ITERATIONS,
  randomBytes,
  seal,
  toBase64,
  type Sealed,
} from './crypto';

export const VAULT_STORAGE_KEY = 'vault';
export const VAULT_SESSION_KEY = 'vaultUnlocked';

export const VAULT_PROVIDERS = ['openai', 'anthropic', 'google', 'openai_compatible'] as const;
export type VaultProvider = (typeof VAULT_PROVIDERS)[number];

/** 고정 제공자의 출처. 화면이 정하지 않는다 */
export const PROVIDER_ORIGINS: Record<Exclude<VaultProvider, 'openai_compatible'>, string> = {
  openai: 'https://api.openai.com',
  anthropic: 'https://api.anthropic.com',
  google: 'https://generativelanguage.googleapis.com',
};

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;

/**
 * 잠금 암호 기준(사용자 결정): 12자 이상, 영문 소문자·대문자·숫자·특수문자(ASCII 기호)를 모두 넣는다.
 * 파일을 훔친 사람의 오프라인 대입을 늦추는 것은 PBKDF2 반복보다 암호의 길이·다양성이 크다. 잠금 풀기는 기준을 보지 않는다.
 */
export function isStrongPassword(password: unknown): password is string {
  return (
    typeof password === 'string' &&
    password.length >= PASSWORD_MIN &&
    password.length <= PASSWORD_MAX &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[!-/:-@[-`{-~]/.test(password)
  );
}
export const API_KEY_MAX = 500;
// 키 없는 호환 서버에 SDK가 요구하는 자리 표시자. 끝 네 자리를 사용자 키처럼 보여 주지 않는다.
export const COMPATIBLE_PLACEHOLDER = 'not-needed';
const CHECK_TEXT = 'paper-rename-vault-check';

interface StoredItem extends Sealed {
  origin: string;
  last4: string;
}

interface StoredVault {
  v: 1;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  check: Sealed;
  items: Partial<Record<VaultProvider, StoredItem>>;
}

interface Unlocked {
  key: string;
  items: Partial<Record<VaultProvider, string>>;
  lastUsed: number;
}

export interface Area {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface VaultDeps {
  local: Area;
  session: Area;
  /** 저장소 접근 수준을 확인했는가(백그라운드 시작 때의 setAccessLevel). false면 키를 쓰지 않는다 */
  storageReady: () => Promise<boolean>;
  now?: () => number;
  /** 시험에서만 낮춘다 */
  iterations?: number;
  /** 자동 잠금(분). 0이면 끔 */
  autoLockMinutes?: () => Promise<number>;
}

export type VaultReason =
  | 'no-vault'
  | 'exists'
  | 'locked'
  | 'wrong-password'
  | 'weak-password'
  | 'bad-key'
  | 'bad-origin'
  | 'origin-mismatch'
  | 'no-key'
  | 'storage-exposed'
  | 'corrupt';

export type VaultResult = { ok: true } | { ok: false; reason: VaultReason };

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  /** 화면에 보일 것만: 끝 네 자리와 출처 */
  items: Partial<Record<VaultProvider, { last4: string; origin: string }>>;
}

const aadFor = (provider: VaultProvider, origin: string) => `vault-v1|${provider}|${origin}`;
const CHECK_AAD = 'vault-v1|check';

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** 제공자의 출처. openai_compatible은 https이거나 http는 이 기기(loopback)만. 알 수 없으면 빈 문자열 */
export function originFor(provider: VaultProvider, baseUrl?: string): string {
  if (provider !== 'openai_compatible') return PROVIDER_ORIGINS[provider];
  try {
    const url = new URL(String(baseUrl ?? ''));
    if (url.username || url.password) return '';
    if (url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname))) return url.origin;
    return '';
  } catch {
    return '';
  }
}

function parseVault(value: unknown): StoredVault | null {
  const v = value as StoredVault | undefined;
  if (!v || v.v !== 1 || !v.kdf || !v.check || typeof v.kdf.salt !== 'string') return null;
  if (!Number.isInteger(v.kdf.iterations)) return null;
  return { ...v, items: v.items && typeof v.items === 'object' ? v.items : {} };
}

export function createVault(deps: VaultDeps) {
  const now = deps.now ?? (() => Date.now());
  const iterations = deps.iterations ?? PBKDF2_ITERATIONS;
  // 세션 저장소 삭제와 덮어쓰기가 모두 실패해도 현재 워커에서는 복호화 키를 다시 읽지 않는다.
  let lockRequested = false;
  let lockGeneration = 0;
  // 보관소 전체를 읽고 쓰는 변경을 직렬화해 서로의 키나 초기화를 덮어쓰지 않는다.
  let mutations: Promise<unknown> = Promise.resolve();
  function mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = mutations.then(operation);
    mutations = result.catch(() => undefined);
    return result;
  }

  async function readVault(): Promise<StoredVault | null> {
    return parseVault((await deps.local.get(VAULT_STORAGE_KEY))[VAULT_STORAGE_KEY]);
  }

  async function readUnlocked(): Promise<Unlocked | null> {
    if (lockRequested) return null;
    const value = (await deps.session.get(VAULT_SESSION_KEY))[VAULT_SESSION_KEY] as Unlocked | undefined;
    if (lockRequested) return null;
    if (!value || typeof value.key !== 'string') return null;
    const minutes = deps.autoLockMinutes ? await deps.autoLockMinutes() : 0;
    if (minutes > 0 && now() - Number(value.lastUsed) >= minutes * 60_000) {
      await lock();
      return null;
    }
    return lockRequested ? null : value;
  }

  async function lock(): Promise<void> {
    lockRequested = true;
    lockGeneration++;
    try {
      await deps.session.remove(VAULT_SESSION_KEY);
    } catch {
      // 삭제가 실패해도 세션에 복호화된 키를 남기지 않도록 덮어쓰기를 시도한다.
      await deps.session.set({ [VAULT_SESSION_KEY]: null });
    }
  }

  async function status(): Promise<VaultStatus> {
    const vault = await readVault();
    const unlocked = vault ? Boolean(await readUnlocked()) : false;
    const items: VaultStatus['items'] = {};
    for (const provider of VAULT_PROVIDERS) {
      const item = vault?.items[provider];
      if (item) items[provider] = { last4: item.last4, origin: item.origin };
    }
    return { exists: Boolean(vault), unlocked, items };
  }

  const weak = (password: unknown) => !isStrongPassword(password);

  async function setup(password: string): Promise<VaultResult> {
    const generation = lockGeneration;
    if (!(await deps.storageReady())) return { ok: false, reason: 'storage-exposed' };
    if (await readVault()) return { ok: false, reason: 'exists' };
    if (weak(password)) return { ok: false, reason: 'weak-password' };
    const salt = randomBytes(16);
    const key = await deriveKey(password, salt, iterations);
    const vault: StoredVault = {
      v: 1,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
      check: await seal(key, CHECK_TEXT, CHECK_AAD),
      items: {},
    };
    await deps.local.set({ [VAULT_STORAGE_KEY]: vault });
    await deps.session.set({ [VAULT_SESSION_KEY]: { key: await exportKey(key), items: {}, lastUsed: now() } });
    if (generation !== lockGeneration) await lock();
    else lockRequested = false;
    return { ok: true };
  }

  async function keyFromPassword(vault: StoredVault, password: string): Promise<CryptoKey | null> {
    if (vault.kdf.iterations < PBKDF2_MIN_ITERATIONS && vault.kdf.iterations !== iterations) return null;
    const key = await deriveKey(password, fromBase64(vault.kdf.salt), vault.kdf.iterations);
    return (await open(key, vault.check, CHECK_AAD)) === CHECK_TEXT ? key : null;
  }

  /** 모든 항목을 푼다. 하나라도 풀리지 않으면 null(변조) */
  async function openAll(vault: StoredVault, key: CryptoKey): Promise<Unlocked['items'] | null> {
    const items: Unlocked['items'] = {};
    for (const provider of VAULT_PROVIDERS) {
      const item = vault.items[provider];
      if (!item) continue;
      const plain = await open(key, item, aadFor(provider, item.origin));
      if (plain === null) return null;
      items[provider] = plain;
    }
    return items;
  }

  async function unlock(password: string): Promise<VaultResult> {
    const generation = lockGeneration;
    const vault = await readVault();
    if (!vault) return { ok: false, reason: 'no-vault' };
    if (typeof password !== 'string' || password.length > PASSWORD_MAX) return { ok: false, reason: 'wrong-password' };
    const key = await keyFromPassword(vault, password);
    if (!key) return { ok: false, reason: 'wrong-password' };
    const items = await openAll(vault, key);
    if (!items) return { ok: false, reason: 'corrupt' };
    await deps.session.set({ [VAULT_SESSION_KEY]: { key: await exportKey(key), items, lastUsed: now() } });
    if (generation !== lockGeneration) {
      await lock();
      return { ok: false, reason: 'locked' };
    }
    lockRequested = false;
    return { ok: true };
  }

  async function setKey(provider: VaultProvider, apiKey: string, baseUrl?: string): Promise<VaultResult> {
    const generation = lockGeneration;
    if (!(await deps.storageReady())) return { ok: false, reason: 'storage-exposed' };
    const vault = await readVault();
    if (!vault) return { ok: false, reason: 'no-vault' };
    const unlocked = await readUnlocked();
    if (!unlocked) return { ok: false, reason: 'locked' };
    const trimmed = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (trimmed.length < 8 || trimmed.length > API_KEY_MAX || /\s/.test(trimmed))
      return { ok: false, reason: 'bad-key' };
    const origin = originFor(provider, baseUrl);
    if (!origin) return { ok: false, reason: 'bad-origin' };
    const key = await importKey(unlocked.key);
    const item: StoredItem = {
      ...(await seal(key, trimmed, aadFor(provider, origin))),
      origin,
      last4: provider === 'openai_compatible' && trimmed === COMPATIBLE_PLACEHOLDER ? '' : trimmed.slice(-4),
    };
    await deps.local.set({ [VAULT_STORAGE_KEY]: { ...vault, items: { ...vault.items, [provider]: item } } });
    await deps.session.set({
      [VAULT_SESSION_KEY]: { ...unlocked, items: { ...unlocked.items, [provider]: trimmed }, lastUsed: now() },
    });
    if (generation !== lockGeneration) {
      await lock();
      return { ok: false, reason: 'locked' };
    }
    return { ok: true };
  }

  async function removeKey(provider: VaultProvider): Promise<VaultResult> {
    const generation = lockGeneration;
    const vault = await readVault();
    if (!vault) return { ok: false, reason: 'no-vault' };
    const items = { ...vault.items };
    delete items[provider];
    await deps.local.set({ [VAULT_STORAGE_KEY]: { ...vault, items } });
    const unlocked = await readUnlocked();
    if (unlocked) {
      const open = { ...unlocked.items };
      delete open[provider];
      await deps.session.set({ [VAULT_SESSION_KEY]: { ...unlocked, items: open } });
      if (generation !== lockGeneration) await lock();
    }
    return { ok: true };
  }

  async function changePassword(oldPassword: string, newPassword: string): Promise<VaultResult> {
    const generation = lockGeneration;
    if (!(await deps.storageReady())) return { ok: false, reason: 'storage-exposed' };
    const vault = await readVault();
    if (!vault) return { ok: false, reason: 'no-vault' };
    if (weak(newPassword)) return { ok: false, reason: 'weak-password' };
    const oldKey = typeof oldPassword === 'string' ? await keyFromPassword(vault, oldPassword) : null;
    if (!oldKey) return { ok: false, reason: 'wrong-password' };
    // 전부 풀어 본 뒤에만 쓴다(하나라도 실패하면 아무것도 바꾸지 않는다)
    const plain = await openAll(vault, oldKey);
    if (!plain) return { ok: false, reason: 'corrupt' };
    const salt = randomBytes(16);
    const key = await deriveKey(newPassword, salt, iterations);
    const items: StoredVault['items'] = {};
    for (const provider of VAULT_PROVIDERS) {
      const item = vault.items[provider];
      const value = plain[provider];
      if (!item || value === undefined) continue;
      items[provider] = {
        ...(await seal(key, value, aadFor(provider, item.origin))),
        origin: item.origin,
        last4: item.last4,
      };
    }
    const next: StoredVault = {
      v: 1,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
      check: await seal(key, CHECK_TEXT, CHECK_AAD),
      items,
    };
    await deps.local.set({ [VAULT_STORAGE_KEY]: next });
    await deps.session.set({ [VAULT_SESSION_KEY]: { key: await exportKey(key), items: plain, lastUsed: now() } });
    if (generation !== lockGeneration) await lock();
    else lockRequested = false;
    return { ok: true };
  }

  /** 보관소를 지운다(암호를 잊었을 때). 되돌릴 수 없다 */
  async function reset(): Promise<VaultResult> {
    await deps.local.remove(VAULT_STORAGE_KEY);
    await lock();
    return { ok: true };
  }

  /**
   * 제공자 구현만 부른다(5.9). 잠겨 있거나, 키가 없거나, 요청 주소의 출처가 키의 출처와 다르면 이유. 키를 돌려주는 메시지는 없다.
   */
  async function getKey(
    provider: VaultProvider,
    targetUrl: string,
  ): Promise<{ ok: true; key: string } | { ok: false; reason: VaultReason }> {
    const generation = lockGeneration;
    const vault = await readVault();
    if (!vault) return { ok: false, reason: 'no-vault' };
    const item = vault.items[provider];
    if (!item) return { ok: false, reason: 'no-key' };
    let target: string;
    try {
      target = new URL(targetUrl).origin;
    } catch {
      target = '';
    }
    if (!target || target !== item.origin) return { ok: false, reason: 'origin-mismatch' };
    const unlocked = await readUnlocked();
    if (!unlocked) return { ok: false, reason: 'locked' };
    const key = unlocked.items[provider];
    if (!key) return { ok: false, reason: 'no-key' };
    await deps.session.set({ [VAULT_SESSION_KEY]: { ...unlocked, lastUsed: now() } });
    if (generation !== lockGeneration) {
      // 늦은 사용 시각 기록이 잠근 세션을 되살렸을 수 있다.
      await lock();
      return { ok: false, reason: 'locked' };
    }
    return { ok: true, key };
  }

  // 상태 조회는 키 사용이 아니다. 알람을 다시 걸 때도 마지막 사용 시각을 기준으로 한다.
  async function remainingLockMinutes(minutes: number): Promise<number | null> {
    const session = await readUnlocked();
    if (!session || !minutes) return null;
    return Math.max(0, minutes - (now() - session.lastUsed) / 60_000);
  }

  return {
    remainingLockMinutes,
    status,
    setup: (password: string) => mutate(() => setup(password)),
    unlock: (password: string) => mutate(() => unlock(password)),
    lock,
    setKey: (provider: VaultProvider, apiKey: string, baseUrl?: string) =>
      mutate(() => setKey(provider, apiKey, baseUrl)),
    removeKey: (provider: VaultProvider) => mutate(() => removeKey(provider)),
    changePassword: (oldPassword: string, newPassword: string) =>
      mutate(() => changePassword(oldPassword, newPassword)),
    reset: () => {
      // 앞선 쓰기를 기다리는 동안에도 복호화 키는 즉시 잠근다.
      const locking = lock().catch(() => undefined);
      return mutate(async () => {
        await locking;
        return reset();
      });
    },
    getKey: (provider: VaultProvider, targetUrl: string) => mutate(() => getKey(provider, targetUrl)),
  };
}

export type Vault = ReturnType<typeof createVault>;
