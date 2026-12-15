// 2.10(PLAN.md S8.3): 허용 사이트 → 권한 → 콘텐츠 스크립트 등록.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  ALLOW_INTENT_KEY,
  applyAllowGrant,
  CONTENT_SCRIPT_FILE,
  handlePermissionsAdded,
  handlePermissionsRemoved,
  originFromPattern,
  reconcileAllowedSites,
  recordAllowIntent,
  scriptIdFor,
  startAllowedRegistration,
  type RegistrationApi,
} from './allowed-registration';
import { registeredMatchPatterns } from './registry';
import { LLM_PERMISSION_INTENT_KEY } from '../llm/llm-config';
import { allowedSitePatterns, parseAllowedOrigin } from './site-policy';
import { fakePermissions, fakeScripting } from '../../testing/fake-extras';

const api = () => fakeBrowser as unknown as RegistrationApi;
const PROXY = 'https://*.openlib.uos.ac.kr';
const PROXY_PATTERNS = ['https://openlib.uos.ac.kr/*', 'https://*.openlib.uos.ac.kr/*'];
const SITE = 'https://journal.example.org';

async function allowedSites() {
  return (await fakeBrowser.storage.sync.get('allowedSites')).allowedSites;
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('출처 해석', () => {
  it('너무 넓은 와일드카드는 받지 않는다', () => {
    expect(parseAllowedOrigin('https://*.ac.kr')).toBeNull();
    expect(parseAllowedOrigin('https://*.co.uk')).toBeNull();
    expect(parseAllowedOrigin('https://*.com')).toBeNull();
    expect(parseAllowedOrigin(PROXY)).not.toBeNull();
    expect(parseAllowedOrigin('https://*.example.com')).not.toBeNull();
  });

  it('출처 ↔ 매치 패턴', () => {
    expect(allowedSitePatterns(PROXY)).toEqual(PROXY_PATTERNS);
    expect(allowedSitePatterns(SITE)).toEqual(['https://journal.example.org/*']);
    expect(originFromPattern('https://*.openlib.uos.ac.kr/*')).toBe(PROXY);
    expect(originFromPattern('https://*/*')).toBeNull();
    expect(originFromPattern('<all_urls>')).toBeNull();
    expect(originFromPattern('https://*.ac.kr/*')).toBeNull();
  });
});

describe('reconcileAllowedSites', () => {
  beforeEach(async () => {
    await fakeBrowser.storage.sync.set({
      allowedSites: [
        { origin: PROXY, kind: 'proxy' },
        { origin: SITE, kind: 'site' },
      ],
    });
  });

  it('권한이 있는 항목만 등록하고, 권한이 없는 항목은 지우지 않고 상태로 알린다', async () => {
    fakePermissions().granted.add(PROXY_PATTERNS[0]!).add(PROXY_PATTERNS[1]!);
    const statuses = await reconcileAllowedSites(api());
    expect(statuses).toEqual([
      { origin: PROXY, kind: 'proxy', granted: true },
      { origin: SITE, kind: 'site', granted: false },
    ]);
    expect([...fakeScripting().registered.keys()]).toEqual([scriptIdFor(PROXY)]);
    expect(fakeScripting().registered.get(scriptIdFor(PROXY))).toMatchObject({
      matches: PROXY_PATTERNS,
      js: [CONTENT_SCRIPT_FILE],
      allFrames: true,
      matchOriginAsFallback: true,
      persistAcrossSessions: true,
    });
    expect(await allowedSites()).toHaveLength(2);
  });

  it('여러 번 불러도 같은 ID를 두 번 등록하지 않고, 목록에서 빠진 항목은 등록을 지운다', async () => {
    fakePermissions().granted.add(PROXY_PATTERNS[0]!).add(PROXY_PATTERNS[1]!).add(`${SITE}/*`);
    await Promise.all([reconcileAllowedSites(api()), reconcileAllowedSites(api()), reconcileAllowedSites(api())]);
    expect(fakeScripting().registered.size).toBe(2);
    await fakeBrowser.storage.sync.set({ allowedSites: [{ origin: SITE, kind: 'site' }] });
    await reconcileAllowedSites(api());
    expect([...fakeScripting().registered.keys()]).toEqual([scriptIdFor(SITE)]);
  });

  it('다른 확장 기능의 등록 스크립트는 건드리지 않는다', async () => {
    fakeScripting().registered.set('other', { id: 'other', matches: ['https://x.example/*'] });
    await reconcileAllowedSites(api());
    expect(fakeScripting().registered.has('other')).toBe(true);
  });
});

describe('허용 흐름', () => {
  it('팝업의 의도 → 권한 허용 → 허용 목록·등록·현재 탭 주입', async () => {
    startAllowedRegistration(api());
    await recordAllowIntent(api(), { origin: PROXY, kind: 'proxy', tabId: 7 });
    fakePermissions().grant(PROXY_PATTERNS);
    await vi.waitFor(async () => expect(await allowedSites()).toEqual([{ origin: PROXY, kind: 'proxy' }]));
    await vi.waitFor(() => expect(fakeScripting().registered.has(scriptIdFor(PROXY))).toBe(true));
    await vi.waitFor(() =>
      expect(fakeScripting().executeScript).toHaveBeenCalledWith({
        target: { tabId: 7, allFrames: true },
        files: [CONTENT_SCRIPT_FILE],
      }),
    );
    expect((await fakeBrowser.storage.session.get(ALLOW_INTENT_KEY))[ALLOW_INTENT_KEY]).toBeUndefined();
  });

  it('의도 없이 들어온 구체적인 출처는 site로, 모든 사이트 권한은 무시한다', async () => {
    await handlePermissionsAdded(api(), { origins: ['https://*/*', 'http://*/*'] });
    expect(await allowedSites()).toBeUndefined();
    await handlePermissionsAdded(api(), { origins: ['https://lib.x.ac.kr/*'] });
    expect(await allowedSites()).toEqual([{ origin: 'https://lib.x.ac.kr', kind: 'site' }]);
    expect(fakeScripting().executeScript).not.toHaveBeenCalled();
  });

  it('LLM 제공자 권한(고정 제공자, 연결 화면이 의도를 적은 호환 서버)은 허용 사이트로 적지 않는다(5.10)', async () => {
    await handlePermissionsAdded(api(), { origins: ['https://api.openai.com/*', 'https://api.anthropic.com/*'] });
    expect(await allowedSites()).toBeUndefined();
    await fakeBrowser.storage.session.set({
      [LLM_PERMISSION_INTENT_KEY]: { origin: 'http://localhost:11434', at: Date.now() },
    });
    await handlePermissionsAdded(api(), { origins: ['http://localhost:11434/*'] });
    expect(await allowedSites()).toBeUndefined();
    // 의도가 없는 다른 주소는 전처럼 허용 사이트로
    await handlePermissionsAdded(api(), { origins: ['https://lib.x.ac.kr/*'] });
    expect(await allowedSites()).toEqual([{ origin: 'https://lib.x.ac.kr', kind: 'site' }]);
    expect(fakeScripting().executeScript).not.toHaveBeenCalled();
  });

  it('오래된 의도는 쓰지 않는다', async () => {
    await fakeBrowser.storage.session.set({
      [ALLOW_INTENT_KEY]: { origin: PROXY, kind: 'proxy', tabId: 7, at: Date.now() - 10 * 60 * 1000 },
    });
    await handlePermissionsAdded(api(), { origins: PROXY_PATTERNS });
    expect(await allowedSites()).toEqual([{ origin: PROXY, kind: 'site' }]);
    expect(fakeScripting().executeScript).not.toHaveBeenCalled();
  });

  it('크롬 설정에서 권한을 거두면 허용 목록과 등록을 지운다', async () => {
    startAllowedRegistration(api());
    await recordAllowIntent(api(), { origin: PROXY, kind: 'proxy' });
    fakePermissions().grant(PROXY_PATTERNS);
    await vi.waitFor(() => expect(fakeScripting().registered.size).toBe(1));
    fakePermissions().revoke([PROXY_PATTERNS[1]!]);
    await vi.waitFor(async () => expect(await allowedSites()).toEqual([]));
    await vi.waitFor(() => expect(fakeScripting().registered.size).toBe(0));
  });

  it('다른 기기에서 동기화된 항목은 이 기기에 권한이 없으면 등록하지 않는다', async () => {
    startAllowedRegistration(api());
    await fakeBrowser.storage.sync.set({ allowedSites: [{ origin: SITE, kind: 'site' }] });
    await flush();
    const statuses = await reconcileAllowedSites(api());
    expect(statuses).toEqual([{ origin: SITE, kind: 'site', granted: false }]);
    expect(fakeScripting().registered.size).toBe(0);
    expect(await allowedSites()).toEqual([{ origin: SITE, kind: 'site' }]);
  });
});

describe('리뷰에서 찾은 경우', () => {
  it('등록 사이트의 필수 권한이 다시 들어와도(크롬 사이트 액세스 전환) 허용 목록에 적지 않는다', async () => {
    await handlePermissionsAdded(api(), { origins: registeredMatchPatterns() });
    expect(await allowedSites()).toBeUndefined();
    expect(fakeScripting().registered.size).toBe(0);
  });

  it('이미 권한이 있는 출처를 허용하면(허용 창·onAdded 없음) 팝업 쪽 마무리로 목록·등록·주입이 된다', async () => {
    startAllowedRegistration(api());
    fakePermissions().granted.add(`${SITE}/*`);
    await recordAllowIntent(api(), { origin: SITE, kind: 'site', tabId: 9 });
    expect(await fakePermissions().request({ origins: [`${SITE}/*`] })).toBe(true);
    expect(fakePermissions().onAdded.listeners()).toHaveLength(1); // 리스너는 있지만
    expect(await allowedSites()).toBeUndefined(); // 새 권한이 아니라 onAdded가 오지 않았다
    await applyAllowGrant(api(), { origin: SITE, kind: 'site', tabId: 9 });
    expect(await allowedSites()).toEqual([{ origin: SITE, kind: 'site' }]);
    expect(fakeScripting().registered.has(scriptIdFor(SITE))).toBe(true);
    expect(fakeScripting().executeScript).toHaveBeenCalledWith({
      target: { tabId: 9, allFrames: true },
      files: [CONTENT_SCRIPT_FILE],
    });
  });

  it('권한이 없으면 applyAllowGrant는 아무것도 하지 않는다', async () => {
    await applyAllowGrant(api(), { origin: SITE, kind: 'site', tabId: 9 });
    expect(await allowedSites()).toBeUndefined();
    expect(fakeScripting().executeScript).not.toHaveBeenCalled();
  });

  it('onAdded와 팝업 마무리가 둘 다 돌아도 결과가 같다', async () => {
    startAllowedRegistration(api());
    await recordAllowIntent(api(), { origin: PROXY, kind: 'proxy', tabId: 3 });
    fakePermissions().grant(PROXY_PATTERNS);
    await applyAllowGrant(api(), { origin: PROXY, kind: 'proxy', tabId: 3 });
    await vi.waitFor(async () => expect(await allowedSites()).toEqual([{ origin: PROXY, kind: 'proxy' }]));
    await flush();
    expect([...fakeScripting().registered.keys()]).toEqual([scriptIdFor(PROXY)]);
  });
});

const siteGrant = { origin: SITE, kind: 'site' as const };
it('권한 조회가 실패하면 새로 등록하지 않고 기존 항목은 미허용으로 둔다', async () => {
  const browser = api();
  const contains = vi.fn().mockRejectedValue(new Error('permissions'));
  const failing = { ...browser, permissions: { ...browser.permissions, contains } };
  await applyAllowGrant(failing, { ...siteGrant, origin: 'bad' });
  expect(contains).not.toHaveBeenCalled();
  await applyAllowGrant(failing, siteGrant);
  expect(await allowedSites()).toBeUndefined();
  await browser.storage.sync.set({ allowedSites: [siteGrant] });
  expect(await reconcileAllowedSites(failing)).toEqual([{ ...siteGrant, granted: false }]);
});
it('스크립트 등록 조회가 실패해도 다음 작업을 막지 않고 탭이 닫혀도 등록을 유지한다', async () => {
  const browser = api();
  fakePermissions().granted.add(SITE + '/*');
  const failed = {
    ...browser,
    scripting: {
      ...browser.scripting,
      getRegisteredContentScripts: vi.fn().mockRejectedValue(new Error('unavailable')),
    },
  };
  await expect(reconcileAllowedSites(failed)).rejects.toThrow('unavailable');
  const executeScript = vi.fn().mockRejectedValue(new Error('closed'));
  await applyAllowGrant({ ...browser, scripting: { ...browser.scripting, executeScript } }, { ...siteGrant, tabId: 2 });
  expect(executeScript).toHaveBeenCalledOnce();
  expect(fakeScripting().registered.has(scriptIdFor(SITE))).toBe(true);
});
it('관련 없는 권한 변경은 허용 목록을 수정하지 않는다', async () => {
  const browser = api();
  await browser.storage.sync.set({ allowedSites: [siteGrant] });
  await handlePermissionsAdded(browser, {});
  await handlePermissionsRemoved(browser, {});
  await handlePermissionsRemoved(browser, { origins: PROXY_PATTERNS });
  expect(await allowedSites()).toEqual([siteGrant]);
});
it('잘못된 등록 의도에 딸린 탭에는 주입하지 않는다', async () => {
  const browser = api();
  await browser.storage.session.set({
    [ALLOW_INTENT_KEY]: { ...siteGrant, kind: 'invalid', at: Date.now(), tabId: 7 },
  });
  fakePermissions().granted.add(SITE + '/*');
  const executeScript = vi.fn();
  await handlePermissionsAdded(
    { ...browser, scripting: { ...browser.scripting, executeScript } },
    { origins: [SITE + '/*'] },
  );
  expect(executeScript).not.toHaveBeenCalled();
  expect(await allowedSites()).toEqual([siteGrant]);
});
it('remove가 없어도 등록 의도는 한 번만 소비한다', async () => {
  const browser = api();
  const session = browser.storage.session;
  const set = vi.fn((items: Record<string, unknown>) => session.set(items));
  await recordAllowIntent(browser, siteGrant);
  fakePermissions().granted.add(SITE + '/*');
  await handlePermissionsAdded(
    {
      ...browser,
      storage: { ...browser.storage, session: { get: (key) => session.get(key), set } },
    },
    { origins: [SITE + '/*'] },
  );
  expect(set).toHaveBeenCalledWith({ [ALLOW_INTENT_KEY]: null });
});

it('스크립팅을 지원하지 않는 환경에는 리스너를 설치하지 않는다', () => {
  startAllowedRegistration({ permissions: api().permissions } as RegistrationApi);
  expect(fakePermissions().onAdded.listeners()).toHaveLength(0);
});
it('시작과 권한 이벤트에서 저장소가 응답하지 않아도 다음 동기화는 성공한다', async () => {
  const browser = api();
  const get = vi.fn().mockRejectedValue(new Error('offline'));
  const failing = { ...browser, storage: { ...browser.storage, sync: { ...browser.storage.sync, get } } };
  startAllowedRegistration(failing);
  await flush();
  fakePermissions().onAdded.trigger({ origins: [SITE + '/*'] });
  fakePermissions().onRemoved.trigger({ origins: PROXY_PATTERNS });
  await browser.storage.sync.set({ allowedSites: [siteGrant] });
  await flush();
  expect(get.mock.calls.length).toBeGreaterThanOrEqual(4);
  expect(await reconcileAllowedSites(browser)).toEqual([{ ...siteGrant, granted: false }]);
});
