// 외부 LLM 사용 한도(PLAN.md 11.10, 6.6b)의 화면 문구. AI 탭과 폴더 정리가 같은 문구를 쓴다.
import type { QuotaBlock, UsageMetric, UsageWindow } from '../../core/llm/usage/limits';
import { t, uiLanguage } from '../i18n';

const METRIC_KEYS = {
  calls: 'llm.usage.metric.calls',
  input: 'llm.usage.metric.input',
  output: 'llm.usage.metric.output',
  cache: 'llm.usage.metric.cache',
} as const satisfies Record<UsageMetric, string>;

const WINDOW_KEYS = {
  hour: 'llm.usage.window.hour',
  day: 'llm.usage.window.day',
} as const satisfies Record<UsageWindow, string>;

export const metricLabel = (metric: UsageMetric): string => t(METRIC_KEYS[metric]);
export const windowLabel = (window: UsageWindow): string => t(WINDOW_KEYS[window]);

const locale = () => (uiLanguage() === 'en' ? 'en-US' : 'ko-KR');

export const formatCount = (value: number): string => new Intl.NumberFormat(locale()).format(value);

/** 다시 쓸 수 있는 시각(월·일 시:분) */
export function formatTime(at: number, showSeconds = false): string {
  return new Intl.DateTimeFormat(locale(), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(showSeconds ? { second: '2-digit' as const } : {}),
    hour12: false,
  }).format(at);
}

/** 막힌 칸과 다시 쓸 수 있는 시각. 이번 요청 혼자 한도보다 크면(retryAt null) 한도를 늘리라고 한다 */
export function quotaBlockMessage(block: QuotaBlock): string {
  const window = windowLabel(block.window);
  const metric = metricLabel(block.metric);
  const limit = formatCount(block.limit);
  return block.retryAt === null
    ? t('llm.usage.blockedTooBig', { window, metric, limit })
    : t('llm.usage.blocked', {
        window,
        metric,
        limit,
        used: formatCount(block.used),
        // 실제 허용 시각보다 일찍 안내하지 않도록 초 단위로 올린다.
        time: formatTime(Math.ceil(block.retryAt / 1000) * 1000, block.retryAt % 60_000 !== 0),
      });
}
