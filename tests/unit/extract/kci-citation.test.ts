import { expect, it } from 'vitest';
import { parseKciCitationText } from '../../../src/core/extract/sites/modules';

it.each(['PDF 다운로드', 'PDF내려받기', '원문'])('KCI 발행기관 뒤의 %s 단추를 제외한다', (button) => {
  expect(parseKciCitationText(`발행기관: 한국고고학회 ${button}`).publisher).toBe('한국고고학회');
});
