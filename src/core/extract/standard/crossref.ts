// Crossref works 응답 → 서지 (PLAN.md 10.1, 4.2). legacy metadata에서 그대로 옮겼다(동작은 같다).
// 문서를 읽는 추출기가 아니라 백그라운드가 받아 온 JSON을 읽는 파서다(값은 빈 칸만 채운다, 순위 crossref).
// 응답 JSON의 모양을 알 수 없어 이 파일은 any를 쓴다.
/* eslint-disable @typescript-eslint/no-explicit-any -- 위 이유 */
import { cleanValue, parsePages, parseYear } from '../text';
import { splitTitle } from '../../locale/ko/text';
import { normalizeDoi } from './doi';
import type { PaperFields } from './meta-tags';

export function parseCrossrefWork(payload: any): PaperFields {
  const message = payload && (payload.message || payload);
  if (!message || typeof message !== 'object') {
    return {};
  }
  const out: any = {};
  const title = Array.isArray(message.title) ? message.title[0] : message.title;
  if (title) {
    Object.assign(out, splitTitle(cleanValue(String(title))));
  }
  const authors = Array.isArray(message.author) ? message.author : [];
  const names = authors
    .map((person: any) => {
      if (!person || typeof person !== 'object') {
        return '';
      }
      if (person.name) {
        return cleanValue(person.name);
      }
      const given = cleanValue(person.given);
      const family = cleanValue(person.family);
      if (!given && !family) {
        return '';
      }
      // 한글 이름은 given/family가 나뉘어 있어도 붙여 쓴다.
      if (/[가-힣]/.test(`${given}${family}`)) {
        return `${family}${given}`.trim();
      }
      return `${given} ${family}`.trim();
    })
    .map(cleanValue)
    .filter(Boolean);
  if (names.length) {
    out.authors = names;
  }
  const container = Array.isArray(message['container-title'])
    ? message['container-title'][0]
    : message['container-title'];
  if (container) {
    out.journalName = cleanValue(String(container));
  }
  if (message.publisher) {
    out.publisher = cleanValue(String(message.publisher));
  }
  if (message.volume) {
    out.volume = cleanValue(String(message.volume));
  }
  if (message.issue) {
    out.issue = cleanValue(String(message.issue));
  }
  if (message.page) {
    Object.assign(out, parsePages(String(message.page)));
  }
  const dateParts =
    (message.issued && message.issued['date-parts']) ||
    (message.published && message.published['date-parts']) ||
    (message['published-print'] && message['published-print']['date-parts']) ||
    (message['published-online'] && message['published-online']['date-parts']);
  const yearValue = Array.isArray(dateParts) && Array.isArray(dateParts[0]) ? dateParts[0][0] : '';
  if (yearValue) {
    out.year = parseYear(String(yearValue));
  }
  if (message.DOI) {
    out.doi = normalizeDoi(String(message.DOI));
  }
  return out;
}
