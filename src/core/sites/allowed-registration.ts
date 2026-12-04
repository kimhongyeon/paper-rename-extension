// 사용자가 허용한 사이트에 콘텐츠 스크립트를 등록한다 (PLAN.md S8.3). 백그라운드에서 돈다.
//
// 흐름:
// 1. 팝업이 버튼 클릭 핸들러에서 허용 의도({ origin, kind, tabId })를 storage.session에 적고(recordAllowIntent),
//    곧바로 permissions.request를 부른다. 허용 창이 뜨면 팝업이 닫힐 수 있어 그 뒤의 일은 여기서 한다.
// 2. permissions.onAdded: 의도와 맞으면 그 종류로, 맞지 않는 구체적인 출처(크롬 설정에서 사용자가 직접 허용 등)는
//    'site'로 허용 목록(sync:allowedSites)에 더하고, 등록을 맞춘 뒤 의도한 탭에 스크립트를 한 번 넣는다
//    (등록된 스크립트는 이미 열린 탭에는 들어가지 않는다).
// 3. permissions.onRemoved: 거둔 권한에 해당하는 항목을 허용 목록에서 지운다.
// 4. 허용 목록이 바뀔 때(다른 화면·다른 기기)와 서비스 워커가 시작할 때 실제 권한·등록 상태와 맞춘다(reconcile).
//    허용 목록은 동기화되지만 권한은 기기마다 따로다. 이 기기에 권한이 없는 항목은 지우지 않고 등록만 하지 않는다
//    (화면에는 "이 기기에서 허용 필요"로 보인다).
import { ALLOWED_SITES_KEY } from './allowed-sites';
import { registeredMatchPatterns } from './registry';
import { LLM_FIXED_ORIGINS, LLM_PERMISSION_INTENT_KEY, llmPermissionPatterns } from './llm-permission';
import {
  allowedSitePatterns,
  normalizeAllowedSites,
  parseAllowedOrigin,
  type AllowedSite,
  type AllowedSiteKind,
} from './site-policy';

/** 빌드된 콘텐츠 스크립트 경로. check:build가 manifest의 content_scripts와 같은지 확인한다. */
export const CONTENT_SCRIPT_FILE = 'content-scripts/content.js';
/** 허용 사이트용 등록 스크립트 ID 접두사. 다른 등록 스크립트와 섞이지 않게 한다. */
export const ALLOWED_SCRIPT_PREFIX = 'allowed-site:';
export const ALLOW_INTENT_KEY = 'allowSiteIntent';
/** 허용 창을 띄운 뒤 사용자가 고르기까지 기다리는 최대 시간 */
export const ALLOW_INTENT_TTL_MS = 5 * 60 * 1000;

export interface AllowIntent {
  origin: string;
  kind: AllowedSiteKind;
  tabId?: number;
  at: number;
}

export interface AllowedSiteStatus extends AllowedSite {
  /** 이 기기에서 권한을 받았는가 */
  granted: boolean;
}

type Items = Record<string, unknown>;
interface Area {
  get(key: string): Promise<Items>;
  set(items: Items): Promise<void>;
  remove?(key: string): Promise<void>;
}
interface Event<A extends unknown[]> {
  addListener(fn: (...args: A) => void): void;
}
interface Permissions {
  origins?: string[];
}
interface RegisteredScript {
  id: string;
  matches?: string[];
  js?: string[];
  allFrames?: boolean;
  matchOriginAsFallback?: boolean;
  runAt?: 'document_start' | 'document_end' | 'document_idle';
  persistAcrossSessions?: boolean;
}

export interface RegistrationApi {
  permissions: {
    contains(permissions: Permissions): Promise<boolean>;
    onAdded: Event<[Permissions]>;
    onRemoved: Event<[Permissions]>;
  };
  scripting: {
    getRegisteredContentScripts(filter?: { ids?: string[] }): Promise<RegisteredScript[]>;
    registerContentScripts(scripts: RegisteredScript[]): Promise<void>;
    unregisterContentScripts(filter?: { ids?: string[] }): Promise<void>;
    executeScript(injection: { target: { tabId: number; allFrames?: boolean }; files: string[] }): Promise<unknown>;
  };
  storage: {
    sync: Area;
    session: Area;
    onChanged: Event<[Record<string, unknown>, string]>;
  };
}

export const scriptIdFor = (origin: string): string => `${ALLOWED_SCRIPT_PREFIX}${origin}`;

const sameSet = (a: readonly string[] = [], b: readonly string[] = []) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

async function readAllowedSites(api: RegistrationApi): Promise<AllowedSite[]> {
  const items = await api.storage.sync.get(ALLOWED_SITES_KEY);
  return normalizeAllowedSites(items?.[ALLOWED_SITES_KEY]);
}

async function writeAllowedSites(api: RegistrationApi, sites: AllowedSite[]): Promise<void> {
  await api.storage.sync.set({ [ALLOWED_SITES_KEY]: sites });
}

// 맞추기는 한 번에 하나씩 한다(같은 ID를 두 번 등록하면 크롬이 거절한다).
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function reconcileNow(api: RegistrationApi): Promise<AllowedSiteStatus[]> {
  const sites = await readAllowedSites(api);
  const statuses: AllowedSiteStatus[] = await Promise.all(
    sites.map(async (site) => ({
      ...site,
      granted: await api.permissions.contains({ origins: allowedSitePatterns(site.origin) }).catch(() => false),
    })),
  );
  const desired = new Map(
    statuses.filter((site) => site.granted).map((site) => [scriptIdFor(site.origin), allowedSitePatterns(site.origin)]),
  );
  const registered = (await api.scripting.getRegisteredContentScripts()).filter((script) =>
    script.id.startsWith(ALLOWED_SCRIPT_PREFIX),
  );
  const stale = registered
    .filter((script) => !desired.has(script.id) || !sameSet(script.matches, desired.get(script.id)))
    .map((script) => script.id);
  if (stale.length) await api.scripting.unregisterContentScripts({ ids: stale });
  const kept = new Set(registered.map((script) => script.id).filter((id) => !stale.includes(id)));
  const missing = [...desired].filter(([id]) => !kept.has(id));
  if (missing.length) {
    await api.scripting.registerContentScripts(
      missing.map(([id, matches]) => ({
        id,
        matches,
        js: [CONTENT_SCRIPT_FILE],
        allFrames: true,
        matchOriginAsFallback: true,
        runAt: 'document_idle',
        persistAcrossSessions: true,
      })),
    );
  }
  return statuses;
}

/** 허용 목록과 이 기기의 권한·등록 상태를 맞추고, 항목별 상태를 돌려준다. */
export function reconcileAllowedSites(api: RegistrationApi): Promise<AllowedSiteStatus[]> {
  return serialize(() => reconcileNow(api));
}

/** 팝업이 permissions.request 직전에 부른다. await하지 않아도 된다(사용자 동작을 잃지 않게). */
export function recordAllowIntent(api: Pick<RegistrationApi, 'storage'>, intent: Omit<AllowIntent, 'at'>) {
  return api.storage.session.set({ [ALLOW_INTENT_KEY]: { ...intent, at: Date.now() } });
}

/** 권한 패턴(`https://*.x.ac.kr/*`)을 허용 목록의 출처(`https://*.x.ac.kr`)로. 너무 넓거나 이상하면 null. */
export function originFromPattern(pattern: string): string | null {
  const m = /^(https?:\/\/(?:\*\.)?[^/*]+)\/\*$/i.exec(pattern);
  if (!m) return null;
  return parseAllowedOrigin(m[1]!) ? m[1]! : null;
}

/** 의도 없이 들어온 권한을 출처 목록으로 모은다. 와일드카드가 있으면 같은 호스트의 단일 출처는 뺀다. */
function originsFromGrant(patterns: readonly string[]): string[] {
  const origins = new Set(patterns.map(originFromPattern).filter((origin): origin is string => Boolean(origin)));
  for (const origin of [...origins]) {
    const wildcard = origin.replace('://', '://*.');
    if (!origin.includes('://*.') && origins.has(wildcard)) origins.delete(origin);
  }
  return [...origins];
}

async function readIntent(api: RegistrationApi): Promise<AllowIntent | null> {
  const items = await api.storage.session.get(ALLOW_INTENT_KEY);
  const intent = items?.[ALLOW_INTENT_KEY] as AllowIntent | undefined;
  if (!intent || typeof intent.origin !== 'string' || !parseAllowedOrigin(intent.origin)) return null;
  if (intent.kind !== 'site' && intent.kind !== 'proxy') return null;
  if (!(Date.now() - Number(intent.at) <= ALLOW_INTENT_TTL_MS)) return null;
  return intent;
}

async function upsertAllowedSites(api: RegistrationApi, additions: AllowedSite[]): Promise<void> {
  if (!additions.length) return;
  const sites = await readAllowedSites(api);
  let changed = false;
  for (const addition of additions) {
    const existing = sites.find((site) => site.origin === addition.origin);
    if (!existing) {
      sites.push(addition);
      changed = true;
    } else if (existing.kind !== addition.kind) {
      existing.kind = addition.kind;
      changed = true;
    }
  }
  if (changed) await writeAllowedSites(api, sites);
}

/**
 * 권한을 받은 뒤의 일: 허용 목록에 넣고, 등록을 맞추고, 의도한 탭에 한 번 넣는다. 여러 번 불러도 결과가 같다.
 * 두 곳에서 부른다:
 * - 백그라운드 onAdded: 허용 창이 떠서 팝업이 닫혔을 수 있는 경우
 * - 팝업의 permissions.request가 true로 끝난 뒤: 이미 권한이 있으면(크롬의 "모든 사이트에서" 등) 허용 창도
 *   onAdded도 없이 바로 true가 오므로, 팝업이 직접 해야 한다
 * 둘 다 돌아도 괜찮다(목록 넣기는 같은 값이면 쓰지 않고, 맞추기는 한 번에 하나씩, 주입은 콘텐츠 스크립트 표식이 막는다).
 */
export async function applyAllowGrant(
  api: RegistrationApi,
  grant: { origin: string; kind: AllowedSiteKind; tabId?: number },
): Promise<void> {
  if (!parseAllowedOrigin(grant.origin)) return;
  const granted = await api.permissions.contains({ origins: allowedSitePatterns(grant.origin) }).catch(() => false);
  if (!granted) return;
  await upsertAllowedSites(api, [{ origin: grant.origin, kind: grant.kind }]);
  await reconcileAllowedSites(api);
  if (Number.isInteger(grant.tabId)) {
    await api.scripting
      .executeScript({ target: { tabId: grant.tabId!, allFrames: true }, files: [CONTENT_SCRIPT_FILE] })
      .catch(() => undefined);
  }
}

/** 허용 사이트로 적지 않을 LLM 권한 패턴: 고정 제공자 + 연결 화면이 적은 의도(5분 안) */
async function llmPatterns(api: RegistrationApi): Promise<Set<string>> {
  const patterns = new Set(LLM_FIXED_ORIGINS.flatMap((origin) => llmPermissionPatterns(origin)));
  try {
    const items = await api.storage.session.get(LLM_PERMISSION_INTENT_KEY);
    const intent = items?.[LLM_PERMISSION_INTENT_KEY] as { origin?: unknown; at?: unknown } | undefined;
    if (intent && typeof intent.origin === 'string' && Date.now() - Number(intent.at) <= ALLOW_INTENT_TTL_MS)
      for (const pattern of llmPermissionPatterns(intent.origin)) patterns.add(pattern);
  } catch {
    // 세션을 못 읽으면 고정 제공자만 거른다
  }
  return patterns;
}

export async function handlePermissionsAdded(api: RegistrationApi, permissions: Permissions): Promise<void> {
  // 등록 사이트의 패턴은 필수 권한이다. 사용자가 크롬에서 사이트 액세스를 "클릭 시"로 했다가 되돌리면
  // 필수 권한이 다시 들어오며 onAdded가 올 수 있다. 이것을 허용 사이트로 적지 않는다.
  const registered = new Set(registeredMatchPatterns());
  // 5.10: LLM 제공자 권한(고정 제공자, 또는 LLM 연결 화면이 의도를 적은 호환 서버)은 허용 사이트가 아니다
  const llm = await llmPatterns(api);
  const granted = (permissions?.origins ?? []).filter((pattern) => !registered.has(pattern) && !llm.has(pattern));
  if (!granted.length) return;
  const intent = await readIntent(api);
  if (intent && allowedSitePatterns(intent.origin).every((p) => granted.includes(p))) {
    if (api.storage.session.remove) await api.storage.session.remove(ALLOW_INTENT_KEY);
    else await api.storage.session.set({ [ALLOW_INTENT_KEY]: null });
    await applyAllowGrant(api, intent);
    return;
  }
  await upsertAllowedSites(
    api,
    originsFromGrant(granted).map((origin) => ({ origin, kind: 'site' as const })),
  );
  await reconcileAllowedSites(api);
}

export async function handlePermissionsRemoved(api: RegistrationApi, permissions: Permissions): Promise<void> {
  const removed = new Set(permissions?.origins ?? []);
  if (!removed.size) return;
  const sites = await readAllowedSites(api);
  const remaining = sites.filter((site) => !allowedSitePatterns(site.origin).some((p) => removed.has(p)));
  if (remaining.length !== sites.length) await writeAllowedSites(api, remaining);
  await reconcileAllowedSites(api);
}

/** 백그라운드 시작 시 부른다. 리스너는 동기로 등록한다(서비스 워커가 깨어난 이벤트를 놓치지 않게). */
export function startAllowedRegistration(api: RegistrationApi): void {
  if (!api.scripting || !api.permissions) return;
  api.permissions.onAdded.addListener((permissions) => void handlePermissionsAdded(api, permissions).catch(() => {}));
  api.permissions.onRemoved.addListener(
    (permissions) => void handlePermissionsRemoved(api, permissions).catch(() => {}),
  );
  api.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync' && changes?.[ALLOWED_SITES_KEY]) void reconcileAllowedSites(api).catch(() => {});
  });
  void reconcileAllowedSites(api).catch(() => {});
}
