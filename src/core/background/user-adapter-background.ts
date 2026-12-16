// 학습한 사이트 어댑터의 저장소(5.5, PLAN.md 11.6의 2). storage.local에 호스트별로 둔다.
// - 콘텐츠 스크립트는 저장소를 직접 읽지 않고(5.8에서 local을 확장 화면 전용으로 막는다) GET_USER_ADAPTER로 자기 프레임
//   호스트의 것만 받는다. 주소는 관문이 발신자 프레임으로 고친다(페이지가 밝힌 주소를 믿지 않는다).
// - 저장·지우기·목록은 확장 화면(팝업·옵션)에서만 온다(관문). 값은 여기서 다시 검사한다(core/sites/user-adapter).
// - 새로 저장하는 것은 등록 사이트이거나 사용자가 허용한 사이트의 주소만. 옵션 화면의 고치기·지우기는 이미 있는 호스트만.
import { PAPER_MESSAGES } from '../messaging/messages';
import { isAcademicSite } from '../sites/site-policy';
import {
  checkLearnedAdapter,
  isUserAdapterHost,
  parseUserAdapterMap,
  putUserAdapter,
  userAdapterHostOf,
  type UserAdapterMap,
} from '../sites/user-adapter';

export const USER_ADAPTERS_STORAGE_KEY = 'paperRenameUserAdapters';

type SendResponse = (response?: unknown) => void;

interface LocalArea {
  get(key: string, callback: (items: Record<string, unknown>) => void): unknown;
  set(items: Record<string, unknown>, callback?: () => void): unknown;
}

declare const chrome: { storage?: { local?: LocalArea }; runtime?: { lastError?: unknown } };

function localArea(): LocalArea | null {
  return typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null;
}

function load(callback: (map: UserAdapterMap | null) => void): void {
  const area = localArea();
  if (!area) return callback(null);
  try {
    area.get(USER_ADAPTERS_STORAGE_KEY, (items) =>
      callback(chrome.runtime?.lastError ? null : parseUserAdapterMap(items?.[USER_ADAPTERS_STORAGE_KEY])),
    );
  } catch {
    callback(null);
  }
}

function save(map: UserAdapterMap, callback: (ok: boolean) => void): void {
  const area = localArea();
  if (!area) return callback(false);
  try {
    area.set({ [USER_ADAPTERS_STORAGE_KEY]: map }, () => callback(!chrome.runtime?.lastError));
  } catch {
    callback(false);
  }
}

// 저장소의 전체 맵을 읽고 다시 쓰므로 변경은 한 번에 하나씩 처리한다.
const pendingWrites: Array<(done: () => void) => void> = [];
let writing = false;
function enqueueWrite(task: (done: () => void) => void): void {
  pendingWrites.push(task);
  const next = () => {
    if (writing) return;
    const queued = pendingWrites.shift();
    if (!queued) return;
    writing = true;
    queued(() => {
      writing = false;
      // Chrome의 lastError가 이전 콜백에서만 유효하므로 다음 읽기는 콜백 종료 뒤 시작한다.
      queueMicrotask(next);
    });
  };
  next();
}

const learnedOf = (entry: UserAdapterMap[string]) => ({
  ...(entry.fields ? { fields: entry.fields } : {}),
  ...(entry.labels ? { labels: entry.labels } : {}),
});

/** 처리했으면 true(응답을 비동기로 보낸다), 이 모듈의 메시지가 아니면 null */
export function handleUserAdapterMessage(message: Record<string, unknown>, sendResponse: SendResponse): boolean | null {
  switch (message.type) {
    case PAPER_MESSAGES.GET_USER_ADAPTER: {
      const host = userAdapterHostOf(message.pageUrl);
      if (!host) {
        sendResponse({ success: true, host: '', adapter: null });
        return false;
      }
      load((map) => {
        if (!map) return sendResponse({ success: false, errors: ['storage'] });
        const entry = map[host];
        sendResponse({ success: true, host, adapter: entry ? learnedOf(entry) : null });
      });
      return true;
    }
    case PAPER_MESSAGES.LIST_USER_ADAPTERS:
      load((map) =>
        sendResponse(
          map
            ? {
                success: true,
                adapters: Object.values(map)
                  .sort((a, b) => b.at - a.at)
                  .map((entry) => ({ host: entry.host, at: entry.at, ...learnedOf(entry) })),
              }
            : { success: false, errors: ['storage'] },
        ),
      );
      return true;
    case PAPER_MESSAGES.SET_USER_ADAPTER: {
      const fromPage = typeof message.pageUrl === 'string' && message.pageUrl;
      const host = fromPage ? userAdapterHostOf(message.pageUrl) : message.host;
      if (!isUserAdapterHost(host)) {
        sendResponse({ success: false, errors: ['host'] });
        return false;
      }
      // 새로 배우는 것(팝업): 등록·허용 사이트에서만(11.6의 2)
      if (fromPage && !isAcademicSite(message.pageUrl)) {
        sendResponse({ success: false, errors: ['not-allowed-site'] });
        return false;
      }
      let adapter = null;
      if (message.adapter !== null) {
        const checked = checkLearnedAdapter(message.adapter);
        if (!checked.ok) {
          sendResponse({ success: false, errors: checked.errors });
          return false;
        }
        adapter = checked.adapter;
      }
      enqueueWrite((done) => {
        const respond = (response: unknown) => {
          try {
            sendResponse(response);
          } finally {
            done();
          }
        };
        load((map) => {
          if (!map) return respond({ success: false, errors: ['storage'] });
          // 옵션 화면(주소 없이 호스트로): 이미 있는 것만 고치거나 지운다
          if (!fromPage && !map[host]) return respond({ success: false, errors: ['unknown-host'] });
          save(putUserAdapter(map, host, adapter, Date.now()), (ok) => respond({ success: ok, host }));
        });
      });
      return true;
    }
    default:
      return null;
  }
}
