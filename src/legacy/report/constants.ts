// 원본: legacy-archreport/src/constants.js. 1단계 이식: 본문 로직은 그대로 두고 모듈 형식만 바꿨다.
import * as sitePolicy from '../../core/sites/site-policy';
import { APP_NAME } from '../../core/config/app';

const APP_TITLE = '\uAD6D\uAC00\uC720\uC0B0 \uBCF4\uACE0\uC11C \uD30C\uC77C\uBA85 \uC124\uC815';

const MESSAGES = {
  DOWNLOAD_CONTEXT: 'arch-report-download-context',
  PAGE_READY: 'arch-report-page-ready',
  START_EMINWON_QUEUE: 'arch-report-start-eminwon-download-queue',
  EMINWON_CONTEXT_BRIDGE: 'arch-report-eminwon-context-bridge',
  EMINWON_CONTEXT_REQUEST: 'arch-report-eminwon-context-request',
  EMINWON_QUEUE_BRIDGE: 'arch-report-eminwon-download-queue-bridge',
  EMINWON_QUEUE_DOWNLOAD_STARTED: 'arch-report-eminwon-queue-download-started',
  REPORT_METADATA_EXTRACTED: 'arch-report-metadata-extracted',
  GET_REPORT_TITLE: 'arch-report-get-title',
  COOP_STATUS: 'arch-report-coop-status',
};

const HOSTS = {
  HERITAGE: 'heritage.go.kr',
  HERITAGE_IP: '116.67.83.213',
  CHA: 'cha.go.kr',
  KHS: 'khs.go.kr',
  EMINWON: 'e-minwon.go.kr',
  NRICH: 'nrich.go.kr',
  CIHC: 'cihc.or.kr',
  IHA: 'iha.go.kr',
};

// macOS(APFS)/리눅스(ext4 등)의 파일명 한 조각 255바이트 한도 보호용 상한.
// Windows(NTFS)는 문자 수 제한(180자)이 먼저 걸리므로 호출부에서 OS별로 적용한다.
const MAX_FILENAME_BYTES = 235;

const SOURCES = {
  HERITAGE: 'heritage',
  EMINWON: 'e-minwon',
  NRICH: 'nrich',
  CIHC: 'cihc',
  IHA: 'iha',
  UNKNOWN: 'unknown',
};

const TIMING = {
  COPIED_STATE_MS: 1500,
  EMINWON_QUEUE_ACK_TIMEOUT_MS: 10000,
  EMINWON_QUEUE_AFTER_ACK_DELAY_MS: 350,
  EMINWON_QUEUE_CLICK_DELAY_MS: 120,
  EMINWON_CHILD_QUEUE_TIMEOUT_MS: 1200,
  PAGE_INIT_RETRY_DELAYS_MS: [1000, 3000, 6000],
};

const ACTION = {
  DISABLED_BADGE_TEXT: 'OFF',
  DISABLED_BADGE_COLOR: '#9b5b1c',
  DEFAULT_TITLE: APP_TITLE,
  DISABLED_TITLE: `${APP_TITLE} - \uAEBC\uC9D0`,
};

// 다른 확장 프로그램(예: 논문 PDF 인용식 파일명)과의 공존을 위한 설정.
// 학술 DB 호스트와, 다른 확장이 직접 시작한 다운로드에 양보한다.
const COEXISTENCE = {
  // 통합 확장의 이름과 같아야 한다(byExtensionName 비교용).
  OWN_EXTENSION_NAME: APP_NAME,
};

export const SETTINGS_STORAGE_KEY = 'archReportSettings';
export { sitePolicy, ACTION, APP_TITLE, COEXISTENCE, HOSTS, MAX_FILENAME_BYTES, MESSAGES, SOURCES, TIMING };
