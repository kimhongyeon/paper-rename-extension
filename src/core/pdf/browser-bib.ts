// 6.4(PLAN.md 12.3): 확장 화면에서 서지 결정 사슬을 돌리는 연결. pdf.js 읽기·첫 쪽 그림(browser-pdf), Crossref(묶음 하나에서
// 같은 DOI 한 번·429 뒤 멈춤), 모델은 llm-run 메시지(실행 ID를 붙여 취소하면 llm-cancel로 나간 호출도 끊는다).
// 화면(6.5)은 폴더 하나를 읽을 때 이것을 하나 만들어 파일마다 resolve를 부른다.
import { browser } from 'wxt/browser';
import { LLM_MESSAGES } from '../messaging/messages';
import { fetchCrossrefWork, type CrossrefFetchResult } from '../net/crossref-fetch';
import type { BrowserPdfReader } from './browser-pdf';
import {
  createCrossrefSession,
  resolveBib,
  type CrossrefConsent,
  type ResolveOutcome,
  type TaskResponse,
} from './resolve-bib';

type Send = (message: Record<string, unknown>) => Promise<unknown>;

export interface BrowserBibResolverOptions {
  reader: Pick<BrowserPdfReader, 'read' | 'renderFirstPage'>;
  crossrefConsent: CrossrefConsent;
  /** 시험에서 바꾼다. 기본은 fetchCrossrefWork를 묶음 세션으로 감싼 것 */
  crossref?: (doi: string, signal?: AbortSignal) => Promise<CrossrefFetchResult>;
  /** 시험에서 바꾼다. 기본은 runtime.sendMessage */
  send?: Send;
  /** 실행 ID 만들기(시험에서 바꾼다) */
  newRunId?: () => string;
}

/** 그림 → base64(큰 그림도 호출 스택을 넘지 않게 조각으로) */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function taskResponse(value: unknown): TaskResponse {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  if (record?.ok === true && typeof record.provider === 'string')
    return { ok: true, value: record.value, provider: record.provider };
  if (record?.ok === false && typeof record.reason === 'string') return { ok: false, reason: record.reason };
  // 관문이 받지 않았거나(응답 없음) 모양이 틀린 응답
  return { ok: false, reason: 'error' };
}

/** llm-run을 보낸다. 신호가 멈추면 llm-cancel을 보내고 aborted로 끝낸다(백그라운드의 답을 기다리지 않는다) */
/** 작업 이름과 입력을 받아 llm-run으로 보낸다(6.7 주제 분류도 쓴다) */
export type MessageRunTask = (task: string, input: unknown, signal?: AbortSignal) => Promise<TaskResponse>;

export function messageRunTask(send: Send, newRunId: () => string): MessageRunTask {
  return async (task, input, signal) => {
    if (signal?.aborted) return { ok: false, reason: 'aborted' };
    const runId = newRunId();
    let onAbort: () => void = () => undefined;
    const stopped = new Promise<TaskResponse>((resolve) => {
      onAbort = () => {
        void send({ type: LLM_MESSAGES.CANCEL, runId }).catch(() => undefined);
        resolve({ ok: false, reason: 'aborted' });
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const sent = send({ type: LLM_MESSAGES.RUN, task, input, runId }).then(taskResponse, () => taskResponse(null));
      return await Promise.race([sent, stopped]);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  };
}

export function createBrowserBibResolver(options: BrowserBibResolverOptions) {
  const send: Send = options.send ?? ((message) => browser.runtime.sendMessage(message));
  const crossref = options.crossref ?? createCrossrefSession((doi, signal) => fetchCrossrefWork(doi, { signal }));
  const runTask = messageRunTask(send, options.newRunId ?? (() => crypto.randomUUID()));
  return {
    async resolve(bytes: Uint8Array, signal?: AbortSignal): Promise<ResolveOutcome> {
      const read = await options.reader.read(bytes, signal);
      return resolveBib(
        read,
        {
          crossrefConsent: options.crossrefConsent,
          crossref,
          runTask,
          async renderFirstPage(renderSignal) {
            const blob = await options.reader.renderFirstPage(bytes, undefined, renderSignal);
            return blob ? { mediaType: 'image/jpeg', base64: await blobToBase64(blob) } : null;
          },
        },
        signal,
      );
    },
  };
}
