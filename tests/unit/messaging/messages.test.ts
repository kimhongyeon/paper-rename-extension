import { describe, expect, it } from 'vitest';
import { messageSide, PAPER_MESSAGES, REPORT_MESSAGES } from '../../../src/core/messaging/messages';

describe('messages', () => {
  it('원본 두 확장의 메시지 이름 그대로다(4.14: legacy constants를 지우며 값을 여기에 적었다)', () => {
    expect(PAPER_MESSAGES).toEqual({
      DOWNLOAD_CONTEXT: 'paper-rename-download-context',
      GET_DOWNLOAD_DIAGNOSTICS: 'paper-rename-get-download-diagnostics',
      CLEAR_DOWNLOAD_DIAGNOSTICS: 'paper-rename-clear-download-diagnostics',
      SET_DOWNLOAD_DIAGNOSTICS_ENABLED: 'paper-rename-set-download-diagnostics-enabled',
      GET_PAGE_INFO: 'paper-rename-get-page-info',
      GET_TAB_PAGE_INFO: 'paper-rename-get-tab-page-info',
      SET_USER_EDITS: 'paper-rename-set-user-edits',
      SET_LLM_ESTIMATE: 'paper-rename-set-llm-estimate',
      GET_LLM_ESTIMATE: 'paper-rename-get-llm-estimate',
      GET_PAGE_TEXT: 'paper-rename-get-page-text',
      GET_USER_ADAPTER: 'paper-rename-get-user-adapter',
      LIST_USER_ADAPTERS: 'paper-rename-list-user-adapters',
      SET_USER_ADAPTER: 'paper-rename-set-user-adapter',
      GET_PAGE_OUTLINE: 'paper-rename-get-page-outline',
      BUILD_LEARNED_ADAPTER: 'paper-rename-build-learned-adapter',
      USER_ADAPTER_CHANGED: 'paper-rename-user-adapter-changed',
    });
    expect(REPORT_MESSAGES).toEqual({
      DOWNLOAD_CONTEXT: 'arch-report-download-context',
      PAGE_READY: 'arch-report-page-ready',
      START_EMINWON_QUEUE: 'arch-report-start-eminwon-download-queue',
      EMINWON_CONTEXT_REQUEST: 'arch-report-eminwon-context-request',
      EMINWON_GET_CONTEXTS: 'arch-report-eminwon-get-contexts',
      EMINWON_QUEUE_DOWNLOAD_STARTED: 'arch-report-eminwon-queue-download-started',
      REPORT_METADATA_EXTRACTED: 'arch-report-metadata-extracted',
      GET_REPORT_TITLE: 'arch-report-get-title',
    });
  });

  it('모든 메시지 이름에 쪽을 가리는 접두사가 있다', () => {
    for (const type of Object.values(PAPER_MESSAGES)) expect(messageSide({ type })).toBe('paper');
    for (const type of Object.values(REPORT_MESSAGES)) expect(messageSide({ type })).toBe('report');
  });

  it('모르는 메시지는 어느 쪽도 아니다', () => {
    expect(messageSide({ type: 'report-metadata-extracted' })).toBeNull();
    expect(messageSide({ type: 1 })).toBeNull();
    expect(messageSide(null)).toBeNull();
    expect(messageSide('paper-rename-x')).toBeNull();
  });
});
