// 서비스 워커 배선: 논문·보고서 두 쪽을 하나의 다운로드 리스너와 메시지 리스너로 묶는다.
// 두 확장이 따로 있던 시절 coop.js의 chooseFinal·handleDetermining이 하던 일을 한 확장 안에서 한다.
import { runDecision, type LegacyDecide } from '../download/run-decision';
import type { FilenameSuggestion } from '../download/suggestion';
import { ACTION_STATE, actionTitle } from '../config/app';
import { ALLOWED_SITES_WAIT_MS } from '../config/timing';
import { guardMessage } from '../messaging/guard';
import { messageSide } from '../messaging/messages';
import type { SenderLike } from '../match/trust';
import { startAllowedSites, waitForAllowedSites, type StorageApi } from '../sites/allowed-sites';
import { isRegisteredSiteUrl, looksLikeReportSite } from '../sites/site-policy';

/** 원본 coop.js의 LISTENER_DEADLINE_MS. 무슨 일이 있어도 다운로드를 이보다 오래 붙잡지 않는다. */
export const LISTENER_DEADLINE_MS = 7000;

export interface DownloadItemLike {
  id?: number;
  url?: string;
  finalUrl?: string;
  referrer?: string;
  filename?: string;
  mime?: string;
  byExtensionId?: string;
  byExtensionName?: string;
}

type SendResponse = (response?: unknown) => void;

/** 한쪽(논문 또는 보고서) 백그라운드가 엔트리포인트에 내놓는 것. */
export interface BackgroundSide {
  decide: LegacyDecide<DownloadItemLike>;
  onMessage(message: unknown, sender: unknown, sendResponse: SendResponse): boolean | void;
  registerListeners(): void;
}

/** 다운로드 이름을 정하는 두 쪽 */
export type DownloadSideName = 'paper' | 'report';

/** 메시지만 받는 쪽(5.1의 LLM). 다운로드 결정에는 끼지 않는다(PLAN.md 11.2) */
export interface MessageSide {
  onMessage(message: unknown, sender: unknown, sendResponse: SendResponse): boolean | void;
}

export interface Sides {
  paper: BackgroundSide;
  report: BackgroundSide;
  llm?: MessageSide;
}

/**
 * 보고서 사이트에서 시작된 다운로드면 보고서 쪽이 먼저다(원본 chooseFinal과 같은 규칙).
 * 순서만 정하므로 느슨한 판정을 쓴다. 실제로 가져갈지는 각 쪽이 엄격한 판정으로 정한다(PLAN.md S1).
 */
export function isReportFirst(item: DownloadItemLike): boolean {
  return [item.url, item.finalUrl, item.referrer].some((value) => Boolean(value) && looksLikeReportSite(value));
}

/**
 * 두 쪽의 결정을 동시에 시작하고, 우선순위가 높은 쪽의 제안을 쓴다. 그쪽이 제안하지 않으면 다른 쪽을 쓴다.
 * 둘 다 없으면 undefined(원래 이름 유지). 전체가 LISTENER_DEADLINE_MS를 넘으면 그때까지 나온 것으로 정한다.
 */
export function decideFilename(
  item: DownloadItemLike,
  sides: Sides,
  deadlineMs: number = LISTENER_DEADLINE_MS,
): Promise<FilenameSuggestion | undefined> {
  const order: DownloadSideName[] = isReportFirst(item) ? ['report', 'paper'] : ['paper', 'report'];
  const results: Partial<Record<DownloadSideName, FilenameSuggestion | undefined>> = {};
  const pick = () => {
    for (const side of order) {
      const suggestion = results[side];
      if (suggestion) return suggestion;
    }
    return undefined;
  };
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      resolve(pick());
    };
    const deadline = setTimeout(finish, deadlineMs);
    let pending = order.length;
    for (const side of order) {
      runDecision(sides[side].decide, item).then((suggestion) => {
        results[side] = suggestion;
        pending -= 1;
        if (pending === 0) finish();
      });
    }
  });
}

/** 엔트리포인트가 넘기는 확장 API. 크롬에서는 WXT의 browser(= chrome)이고, 테스트에서는 콜백식 모의 객체다. */
export interface ExtensionApi {
  downloads: {
    onDeterminingFilename: {
      addListener(fn: (item: DownloadItemLike, suggest: (s?: FilenameSuggestion) => void) => boolean | void): void;
    };
    /** 6.9 자동 보정(다운로드가 끝났는지) */
    onChanged?: { addListener(fn: (delta: { id: number; state?: { current?: string } }) => void): void };
  };
  runtime: {
    id?: string;
    onMessage: { addListener(fn: (message: unknown, sender: unknown, sendResponse: SendResponse) => unknown): void };
  };
  action?: {
    setBadgeText?(details: { text: string }): unknown;
    setBadgeBackgroundColor?(details: { color: string }): unknown;
    setTitle?(details: { title: string }): unknown;
  };
}

/**
 * 두 쪽의 켜짐 여부를 합쳐 툴바를 정한다. 둘 다 꺼졌을 때만 OFF 배지를 띄운다(PLAN.md 6.13).
 * 아직 상태를 알리지 않은 쪽은 켜진 것으로 본다.
 */
export function createActionState(api: ExtensionApi) {
  const enabled = { paper: true, report: true };
  const apply = () => {
    const off = !enabled.paper && !enabled.report;
    api.action?.setBadgeText?.({ text: off ? ACTION_STATE.OFF_BADGE_TEXT : '' });
    api.action?.setBadgeBackgroundColor?.({ color: ACTION_STATE.OFF_BADGE_COLOR });
    api.action?.setTitle?.({ title: actionTitle(off) });
  };
  return {
    report: (side: DownloadSideName, value: boolean) => {
      enabled[side] = value;
      apply();
    },
    get enabled() {
      return { ...enabled };
    },
  };
}

/**
 * 리스너를 등록한다. 서비스 워커가 깨어날 때 이벤트를 놓치지 않도록 반드시 동기적으로 끝난다.
 */
/** 등록 사이트에서 시작된 다운로드는 허용 목록 없이 판정할 수 있다. 그 밖에는 목록을 먼저 읽어야 한다. */
export function needsAllowedSites(item: DownloadItemLike): boolean {
  return ![item.url, item.finalUrl, item.referrer].some((value) => Boolean(value) && isRegisteredSiteUrl(value));
}

/** 6.9: 이름 정하기 뒤(정하지 못한 PDF를 저장 폴더로)와 다운로드가 끝났을 때(자동 보정) */
export interface DownloadHooks {
  skip?(item: DownloadItemLike): Promise<boolean>;
  route(item: DownloadItemLike, suggestion: FilenameSuggestion | undefined): Promise<FilenameSuggestion | undefined>;
  onChanged(delta: { id: number; state?: { current?: string } }): unknown;
}

export function startBackground(api: ExtensionApi, sides: Sides, hooks?: DownloadHooks): void {
  const allowedSitesReady = startAllowedSites(api as StorageApi);
  api.downloads.onDeterminingFilename.addListener((item, suggest) => {
    // 등록 사이트는 기다리지 않는다(기존 시간 그대로). 그 밖에는 워커가 막 깨어났을 때만 잠깐 기다린다.
    const ready = needsAllowedSites(item)
      ? waitForAllowedSites(allowedSitesReady, ALLOWED_SITES_WAIT_MS)
      : Promise.resolve();
    ready
      .then(async () => {
        if (await hooks?.skip?.(item)) return undefined;
        const suggestion = await decideFilename(item, sides);
        return hooks ? hooks.route(item, suggestion).catch(() => suggestion) : suggestion;
      })
      .catch(() => undefined)
      .then((suggestion) => {
        try {
          suggest(suggestion);
        } catch {
          // 다운로드가 이미 끝났거나 취소됐으면 suggest가 오류를 낸다. 할 수 있는 일이 없다.
        }
      });
    return true;
  });
  if (hooks) api.downloads.onChanged?.addListener((delta) => void hooks.onChanged(delta));
  // 관문(발신자·페이로드 검사, 컨텍스트 신뢰 규칙)을 통과한 메시지만 접두사(paper-rename- / arch-report-)에 맞는
  // 한쪽에 넘긴다(PLAN.md S2, S9). 받지 않는 메시지는 조용히 무시한다.
  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const guarded = guardMessage(message, (sender ?? {}) as SenderLike, api.runtime.id);
    if (!guarded.ok) return false;
    const side = messageSide(guarded.message);
    if (!side) return false;
    const handler = side === 'llm' ? sides.llm : sides[side];
    return handler?.onMessage(guarded.message, sender, sendResponse) === true;
  });
  sides.paper.registerListeners();
  sides.report.registerListeners();
}
