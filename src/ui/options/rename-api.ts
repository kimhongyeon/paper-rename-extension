// 옵션 "폴더 정리" 탭의 이름 바꾸기(PLAN.md 12.4, 6.5)가 쓰는 브라우저 기능. 화면은 이 인터페이스만 알고 시험은 가짜를 넘긴다.
// 새 이름은 다운로드와 같은 설정(활성 논문 프리셋·길이 상한·바이트 상한)으로 짓는다.
import { browser } from 'wxt/browser';
import { loadRuntimeConfig } from '../../core/config/runtime-settings';
import type { NamingConfig } from '../../core/library/analyze';
import { createRenameJournal, type RenameJournal } from '../../core/library/rename-journal';
import type { UndoJournal } from './RenameUndo';
import { fetchCrossrefWork } from '../../core/net/crossref-fetch';
import { createBrowserBibResolver, messageRunTask, type MessageRunTask } from '../../core/pdf/browser-bib';
import { createBrowserPdfReader } from '../../core/pdf/browser-pdf';
import { createCrossrefSession, type CrossrefConsent, type ResolveOutcome } from '../../core/pdf/resolve-bib';
import { filenameByteLimit } from '../popup/format';
import type { UsageStatus } from '../../core/llm/usage/ledger';
import { browserAiApi, type AiResult, type AiState } from './ai-api';

export interface RenameSession {
  /** 허락 값마다 서지 결정기를 만든다(Crossref 조회는 세션 안에서 같이 쓴다: 같은 DOI 한 번, 429 뒤 멈춤) */
  resolve(consent: CrossrefConsent, bytes: Uint8Array, signal?: AbortSignal): Promise<ResolveOutcome>;
  dispose(): void;
}

export interface RenameApi {
  naming(): Promise<NamingConfig>;
  /** 설정에서 Crossref를 켰으면 granted, 아니면 unknown(분석 중 한 번 묻는다) */
  crossrefConsent(): Promise<CrossrefConsent>;
  aiState(): Promise<AiState | null>;
  requestPermission(origin: string): Promise<boolean>;
  unlock(password: string): Promise<AiResult>;
  /** 6.6b: 외부 모델 사용 한도에 걸린 파일이 있을 때 언제 다시 쓸 수 있는지 */
  usageStatus(): Promise<UsageStatus | null>;
  /** 6.7 주제 폴더 분류(llm-run, 멈추면 llm-cancel) */
  runTask: MessageRunTask;
  /** 분석 한 번(폴더 하나)에 하나. pdf.js 워커를 같이 쓴다 */
  session(): Promise<RenameSession>;
  /** 6.8: 되돌리기는 기록을 열쇠와 함께 읽고 지운다. 실행 뒤 오래된 실행을 지운다 */
  journal: RenameJournal & UndoJournal & { trimRuns(keep: number): Promise<number> };
  newRunId(): string;
}

function runtimeConfig() {
  return new Promise<Parameters<Parameters<typeof loadRuntimeConfig>[1]>[0]>((resolve) =>
    loadRuntimeConfig(
      (keys, callback) =>
        void browser.storage.sync.get(keys).then(
          (items) => callback(items),
          () => callback(undefined),
        ),
      resolve,
    ),
  );
}

export function createBrowserRenameApi(): RenameApi {
  return {
    async naming() {
      const config = await runtimeConfig();
      const maxChars = config.settings.maxFilenameLength;
      return {
        preset: config.presets.paper,
        maxFilenameLength: maxChars,
        limits: { maxChars, maxBytes: filenameByteLimit() },
      };
    },
    async crossrefConsent() {
      return (await runtimeConfig()).settings.useCrossref ? 'granted' : 'unknown';
    },
    aiState: () => browserAiApi.state(),
    requestPermission: browserAiApi.requestPermission,
    unlock: (password) => browserAiApi.unlock(password),
    usageStatus: () => browserAiApi.usageStatus(),
    runTask: messageRunTask(
      (message) => browser.runtime.sendMessage(message),
      () => crypto.randomUUID(),
    ),
    async session() {
      const reader = await createBrowserPdfReader();
      const crossref = createCrossrefSession((doi, signal) => fetchCrossrefWork(doi, { signal }));
      const resolvers = new Map<CrossrefConsent, ReturnType<typeof createBrowserBibResolver>>();
      return {
        resolve(consent, bytes, signal) {
          let resolver = resolvers.get(consent);
          if (!resolver) {
            resolver = createBrowserBibResolver({ reader, crossrefConsent: consent, crossref });
            resolvers.set(consent, resolver);
          }
          return resolver.resolve(bytes, signal);
        },
        dispose: () => reader.dispose(),
      };
    },
    journal: createRenameJournal(),
    newRunId: () => crypto.randomUUID(),
  };
}
