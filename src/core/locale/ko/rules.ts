// 한국어 추출 글자 규칙 묶음 (PLAN.md 10.2, 4.4). 4.4 전 추출기·정리(normalizeMetadata)가 늘 쓰던 규칙 그대로다.
// 한국어 페이지(등록된 국내 사이트, 한국어로 쓰인 페이지)에서만 쓴다. 고르는 곳은 core/extract/text-rules.
import type { TextRules } from '../../extract/text-rules';
import { cleanAuthorName, removeNonKoreanParen, splitAuthors, splitTitle, stripParallelTitle } from './text';

export const koTextRules: TextRules = {
  id: 'ko',
  cleanName: removeNonKoreanParen,
  splitTitle,
  splitAuthors,
  authorsFromList: (values) => splitAuthors(values.join(';')),
  cleanAuthorName,
  // 대등제목("한국고고학보 = Journal of Korean Archaeology")과 끝의 영문 괄호("(JKA)")를 뗀다.
  normalizeJournalName: (value) =>
    stripParallelTitle(value)
      .trim()
      .replace(/\s*\([A-Za-z0-9\s,.:&'-]+\)\s*$/g, '')
      .trim(),
  siteNameAsJournal: true,
  metaAuthor: true,
  bodyYear: true,
};
