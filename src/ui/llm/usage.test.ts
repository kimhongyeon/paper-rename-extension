import { expect, it } from 'vitest';
import { quotaBlockMessage, formatCount, metricLabel, windowLabel } from './usage';
import { t } from '../i18n';
it('단일 요청이 한도를 넘으면 재시도 시각을 제시하지 않는다', () => {
  expect(quotaBlockMessage({ window: 'day', metric: 'input', limit: 4096, used: 0, retryAt: null })).toBe(
    t('llm.usage.blockedTooBig', {
      window: windowLabel('day'),
      metric: metricLabel('input'),
      limit: formatCount(4096),
    }),
  );
});
