// 페이지 글의 언어 (PLAN.md 10.2, 4.4). 추출 규칙(core/extract/text-rules)을 고르는 데 쓴다.
// 사이트 어댑터의 language(4.5~)가 오기 전에는 이렇게 정한다:
// 1. 등록된 국내 사이트(legacy 출처 이름이 'unknown'이 아니다)면 'ko'.
// 2. 제목 후보(citation_title, dc.title, og:title, <title>)나 학술지·발행기관(citation_journal_title, citation_publisher,
//    dc.publisher, dc.relation)에 한글이 있거나, 선언된 언어(citation_language, dc.language, <html lang>, Content-Language)가
//    한국어면 'ko'. 저장한 한국어 페이지에는 lang이 없거나 틀린 것이 많아 한글을 먼저 본다.
//    학술지·발행기관을 보는 까닭: 국내 학회지의 영어 논문(제목은 영어, 학술지는 "한국고고학보 = Journal of …")도 4.4 전처럼
//    대등제목·영문 괄호를 뗀다. 저자 이름은 보지 않는다(해외 학술지의 한국인 저자가 한글 이름을 같이 쓰는 일이 있다).
// 3. 그 밖에는 선언된 언어의 첫 하위 태그(예: 'en'), 선언이 없으면 'und'(정하지 못함). 둘 다 한국어 규칙을 쓰지 않는다.
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import { metaContent, type ParentNodeLike } from './text';
import { metaContentByName } from './standard/meta-tags';

export const UNDETERMINED_LANGUAGE = 'und';

const HANGUL = /[가-힣]/;

type LanguageDocument = ParentNodeLike & { documentElement?: Element | null; title?: string };

function primaryTag(value: string): string {
  const tag =
    value
      .trim()
      .toLowerCase()
      .split(/[-_\s,;]/)[0] || '';
  if (tag === 'kor' || tag === 'korean') return 'ko';
  if (tag === 'eng' || tag === 'english') return 'en';
  return /^[a-z]{2,3}$/.test(tag) ? tag : '';
}

export function isKoreanLanguage(language: string | undefined): boolean {
  return primaryTag(String(language || '')) === 'ko';
}

/** 페이지 글의 언어(BCP 47의 첫 하위 태그). siteSource는 legacy 출처 이름(모르면 'unknown' 또는 생략). */
export function detectPageLanguage(document: LanguageDocument, siteSource?: string): string {
  if (siteSource && siteSource !== 'unknown') return 'ko';
  const titles = [
    metaContentByName(document, ['citation_title', 'dc.title', 'dcterms.title']),
    metaContent(document, ["meta[property='og:title']"]),
    String(document.title || ''),
    ...['citation_journal_title', 'citation_publisher', 'dc.publisher', 'dcterms.publisher', 'dc.relation'].map(
      (name) => metaContentByName(document, [name]),
    ),
  ];
  const declared = [
    metaContentByName(document, ['citation_language', 'dc.language', 'dcterms.language']),
    String(document.documentElement?.getAttribute?.('lang') || ''),
    metaContent(document, ["meta[http-equiv='Content-Language']", "meta[http-equiv='content-language']"]),
  ]
    .map(primaryTag)
    .filter(Boolean);
  if (titles.some((title) => HANGUL.test(title)) || declared.includes('ko')) return 'ko';
  return declared[0] || UNDETERMINED_LANGUAGE;
}
