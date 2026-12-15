import { expect, it } from 'vitest';
import {
  normalizeLegacyPaperSettings,
  normalizeLegacyReportSettings,
  LEGACY_REPORT_DEFAULT_TEMPLATE,
} from './legacy-settings';

it('이전 설정의 잘못된 길이와 빈 보고서 양식을 기본값으로 복구한다', () => {
  for (const maxFilenameLength of [39, 'NaN'])
    expect(normalizeLegacyPaperSettings({ maxFilenameLength }).maxFilenameLength).toBe(180);
  for (const template of [[], null])
    expect(normalizeLegacyReportSettings({ template }).template).toEqual(LEGACY_REPORT_DEFAULT_TEMPLATE);
});
