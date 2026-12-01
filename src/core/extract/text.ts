// 서지 글자 규칙 중 언어를 가리지 않는 것 (PLAN.md 10.1·10.2, 4.2~4.4). legacy metadata에서 옮겼다(동작은 같다, 타입만 붙였다).
// 한국어 사이트를 가정한 규칙(한글 없는 괄호 지우기, 대등제목 떼기, 한글 이름 고르기, 소속 지우기)은 4.4에서 locale/ko/text로 옮겼다.
// isUsableTitle·isSiteNameTitle·isControlLabel·isMetadataUiLabel·cleanValue의 문구 목록은 한국어 사이트 UI 문구지만 여기 둔다:
// 거르기만 하고(값을 바꾸지 않는다) 한국어가 없는 글에는 맞지 않으므로 어느 로케일에서나 같이 써도 된다(4.4 결정).
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.

/** querySelector가 있는 것(Document, Element) */
export interface ParentNodeLike {
  querySelector?(selector: string): Element | null;
  querySelectorAll?(selector: string): ArrayLike<Element> & Iterable<Element>;
}

export function normalizeSpaces(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function fixTypography(value: unknown): string {
  return normalizeSpaces(value)
    .replace(/`([^`]+)`/g, '‘$1’')
    .replace(/'([^']+)'/g, '‘$1’')
    .replace(/"([^"]+)"/g, '“$1”')
    .replace(/</g, '〈')
    .replace(/>/g, '〉')
    .replace(/[•ㆍᆞ・･‧⋅]/g, '·')
    .replace(/[‐‑⁃⁻₋﹣－―]/g, '-')
    .replace(/\.{3}/g, '…');
}

export function cleanLabel(value: unknown): string {
  return normalizeSpaces(value)
    .replace(/[:：]\s*$/g, '')
    .replace(/\s+/g, '');
}

function stripNavigationLabels(value: unknown): string {
  return normalizeSpaces(value)
    .replace(/(?:\s*(?:바로가기|원문보기|원문\s*보기|상세보기|상세\s*보기|초록보기|초록\s*보기)\s*)+$/g, '')
    .trim();
}

export function cleanValue(value: unknown): string {
  return stripNavigationLabels(
    fixTypography(
      String(value || '')
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' '),
    ),
  );
}

/** 제목·부제로 나눈다(대등제목은 떼지 않는다. 한국어 페이지는 locale/ko/text의 splitTitle) */
export function splitTitleText(rawValue: unknown): { titleMain: string; titleSub: string } {
  let raw = fixTypography(rawValue);
  raw = raw.replace(/\s*\|\s*.*$/g, '');
  raw = raw.replace(
    /^\[(?:논문|학위논문|국내학술논문|연구보고서|보고서|Short\s*Communication|Review|Article)\]\s*/i,
    '',
  );
  const ranges: Array<[number, number]> = [];
  (
    [
      ['『', '』'],
      ['「', '」'],
      ['‘', '’'],
      ['“', '”'],
    ] as const
  ).forEach(([open, close]) => {
    const start = raw.indexOf(open);
    const end = raw.indexOf(close);
    if (start >= 0 && end > start) {
      ranges.push([start, end]);
    }
  });

  const delimiters = [':', ' — ', ' – ', raw.includes(' - ') ? ' - ' : '-'];
  for (const delimiter of delimiters) {
    let index = raw.indexOf(delimiter);
    while (index >= 0) {
      const insideBrackets = ranges.some(([start, end]) => index > start && index < end);
      const numberHyphen = delimiter === '-' && /\d/.test(raw.charAt(index - 1)) && /\d/.test(raw.charAt(index + 1));
      const wordHyphen =
        delimiter === '-' &&
        /[A-Za-z0-9가-힣]/.test(raw.charAt(index - 1)) &&
        /[A-Za-z0-9가-힣]/.test(raw.charAt(index + 1));
      if (!insideBrackets && !numberHyphen && !wordHyphen) {
        const main = normalizeSpaces(raw.slice(0, index));
        const sub = normalizeSpaces(raw.slice(index + delimiter.length).replace(/^[\s\-–—]+|[\s\-–—]+$/g, ''));
        return { titleMain: main, titleSub: sub };
      }
      index = raw.indexOf(delimiter, index + delimiter.length);
    }
  }
  return { titleMain: raw, titleSub: '' };
}

export function parseYear(value: unknown): string {
  const match = normalizeSpaces(value).match(/(?:19|20)\d{2}/);
  return match ? match[0] : '';
}

export function uniqueValues(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  values.forEach((value) => {
    const cleaned = cleanValue(value);
    const key = cleaned.replace(/\s+/g, '').toLowerCase();
    if (!cleaned || seen.has(key)) {
      return;
    }
    seen.add(key);
    output.push(cleaned);
  });
  return output;
}

export function textOf(element: unknown): string {
  if (typeof element === 'string') {
    return cleanValue(element);
  }
  const node = element as { innerText?: unknown; textContent?: unknown; value?: unknown } | null | undefined;
  return cleanValue((node && (node.innerText || node.textContent || node.value)) || '');
}

export function q(doc: ParentNodeLike | null | undefined, selector: string): Element | null {
  try {
    return doc && doc.querySelector ? doc.querySelector(selector) : null;
  } catch (_error) {
    return null;
  }
}

export function qAll(doc: ParentNodeLike | null | undefined, selector: string): Element[] {
  try {
    return doc && doc.querySelectorAll ? Array.from(doc.querySelectorAll(selector)) : [];
  } catch (_error) {
    return [];
  }
}

export function firstText(doc: ParentNodeLike | null | undefined, selectors: readonly string[]): string {
  for (const selector of selectors) {
    const element = q(doc, selector);
    const value = textOf(element);
    if (value) {
      return value;
    }
  }
  return '';
}

export function metaContent(doc: ParentNodeLike | null | undefined, selectors: readonly string[]): string {
  for (const selector of selectors) {
    const element = q(doc, selector);
    const value = cleanValue(element && element.getAttribute && element.getAttribute('content'));
    if (value) {
      return value;
    }
  }
  return '';
}

const SITE_NAME_PATTERN = new RegExp(
  '^(?:' +
    [
      'RISS',
      'KCI',
      'KISS',
      'DBpia',
      'e-?Article',
      'ScienceON',
      'KoreaScience',
      'KRM',
      'dCollection',
      'Google\\s*(?:학술\\s*검색|Scholar)',
      '교보\\s*스콜라',
      '교보문고\\s*스콜라',
      'Kyobo\\s*Scholar',
      '한국학술지인용색인',
      '한국학술지\\s*인용색인',
      '학술연구정보서비스',
      '한국학술정보',
      '누리미디어',
      '국회도서관',
      '국립중앙도서관',
      '국가전자도서관',
      '기초학문자료센터',
      '서울역사아카이브',
      '서울역사편찬원',
      '원문\\s*(?:보기|뷰어)',
      'PDF\\s*(?:Viewer|뷰어)',
      '뷰어',
      'Viewer',
      'StreamDocs',
      '학위논문\\s*원문',
      '도서관',
      '전자도서관',
      'Library',
      'Proxy',
      '로그인',
    ].join('|') +
    ')(?:\\s*[-|:·>]\\s*(?:RISS|KCI|KISS|DBpia|홈|메인|Home|Main|상세(?:보기)?|원문(?:보기)?|Viewer|뷰어|검색))*$',
  'i',
);

// "원문 PDF 다운로드", "Full Text 보기"처럼 버튼 문구로만 이루어진 문자열은 제목이 아니다.
const CONTROL_WORDS = new Set([
  '원문',
  'pdf',
  'hwp',
  '다운로드',
  '다운',
  '내려받기',
  '보기',
  '원문보기',
  '미리보기',
  '저장',
  '받기',
  '새창',
  '새',
  '창',
  '열기',
  'download',
  'view',
  'full',
  'text',
  'fulltext',
  '무료',
  '유료',
  '바로가기',
  '링크',
  'link',
  'html',
  '파일',
  '첨부',
  '첨부파일',
  'file',
  'save',
  'open',
  'kci',
  'riss',
  '외부',
  'url',
  '이동',
  '원문복사',
  '복사',
  '신청',
  '구매',
  '열람',
  '이용',
]);

export function isControlLabel(value: unknown): boolean {
  const tokens = cleanValue(value)
    .toLowerCase()
    .replace(/[[\]()<>{}:|/·,.-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return tokens.length > 0 && tokens.length <= 6 && tokens.every((token) => CONTROL_WORDS.has(token));
}

export function isSiteNameTitle(value: unknown): boolean {
  const text = cleanValue(value)
    .replace(/[()（）[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (
    SITE_NAME_PATTERN.test(text) ||
    // "○○대학교 도서관", "○○대학교 학술정보원" 같은 프록시/도서관 화면 제목
    // 뒤에 다른 말이 붙으면("○○대학교 도서관 이용 실태 연구") 논문 제목일 수 있으므로 구분자로 이어질 때만 거른다.
    /^[가-힣A-Za-z\s]{1,20}(?:대학교?|University)\s*(?:중앙)?(?:도서관|학술정보원|학술정보관|Library)(?:\s*[-|:·>]\s*.{0,20})?$/i.test(
      text,
    )
  );
}

export function isUsableTitle(value: unknown): boolean {
  const text = cleanValue(value);
  if (/(?:dCollection\s*디지털\s*학술정보\s*유통시스템|디지털\s*학술정보\s*유통시스템)/i.test(text)) {
    return false;
  }
  if (
    /(?:RISS\s*\uac80\uc0c9|\ud1b5\ud569\uac80\uc0c9|\uac80\uc0c9\uacb0\uacfc|KCI\s*\uc6d0\ubb38|\ub17c\ubb38\uc815\ubcf4|\ucd08\ub85d\s*\uc5f4\uae30\s*\ub2eb\uae30\s*\ubc84\ud2bc|\uc6d0\ubb38\s*\ub0b4\ub824\ubc1b\uae30)/i.test(
      text,
    )
  ) {
    return false;
  }
  // 검색 화면의 UI 제목들(논문 검색, 상세 검색, 검색 결과 등)은 논문 제목이 아니다.
  // 접두/접미 앵커로 한정해 "검색엔진 연구" 같은 실제 논문 제목은 통과시킨다.
  if (
    /^(?:논문|상세|통합|기본|전체|간단|추천|인기|최근|키워드)?\s*(?:검색(?:어|결과|창)?|조회)\s*(?:결과|창)?$/.test(
      text,
    )
  ) {
    return false;
  }
  if (/(?:Copyright|rights\s*reserved|KERIS|학술연구정보서비스|대국민\s*서비스|국내·국외\s*학술정보)/i.test(text)) {
    return false;
  }
  // 4.4: 180자 상한은 한국어 제목에 맞춘 것이다. 로마자 제목은 같은 내용에 글자가 두 배쯤 들어 한글이 없으면 300자까지 받는다.
  // 페이지 언어가 아니라 글 자체로 정해, 같은 판정을 쓰는 백그라운드·콘텐츠 스크립트·매처가 같은 답을 낸다.
  if (text.length < 4 || text.length > (/[가-힣]/.test(text) ? 180 : 300)) {
    return false;
  }
  // 뷰어 팝업·프록시 화면은 문서 제목이 사이트 이름뿐이다("한국학술지인용색인").
  // 이걸 논문 제목으로 쓰면 이름을 안 바꾸느니만 못하므로 사이트 이름 자체는 거른다.
  if (isSiteNameTitle(text) || isControlLabel(text)) {
    return false;
  }
  if (/^(초록|키워드|논문정보|참고문헌|인용현황|원문\s*찾아보기|Download|Loading)$/i.test(text)) {
    return false;
  }
  if (/(열기|닫기)\s*버튼/.test(text)) {
    return false;
  }
  if (/^(구분|순서|번호|목록|선택|기능|열기|닫기|보기|상세|정보|검색)$/.test(text)) {
    return false;
  }
  // 사이트 안내 문구("KCI 국내학술지 인용색인 정보 포털입니다." 등)는 제목이 아니다.
  if (/입니다\.?$/.test(text)) {
    return false;
  }
  return /[가-힣A-Za-z0-9]/.test(text);
}

export function isMetadataUiLabel(value: unknown): boolean {
  return /^(?:논문정보|초록|키워드|참고문헌|인용현황|원문\s*찾아보기|Download|Loading)$/i.test(cleanValue(value));
}

export function parsePages(value: unknown): { pageFirst?: string; pageLast?: string } {
  const text = normalizeSpaces(value)
    .replace(/[–—~〜]/g, '-')
    // BibTeX는 쪽 범위를 "15--42"로 쓴다. 연속 하이픈을 하나로 모은다.
    .replace(/-{2,}/g, '-')
    .replace(/쪽/g, '')
    .replace(/pp?\./gi, '');
  const range = text.match(/(\d+)\s*-\s*(\d+)/);
  if (range) {
    return { pageFirst: range[1] as string, pageLast: range[2] as string };
  }
  const one = text.match(/\b(\d+)\b/);
  return one ? { pageFirst: one[1] as string, pageLast: '' } : {};
}

export function parseVolumeIssue(value: unknown): { volume: string; issue: string } {
  const text = normalizeSpaces(value);
  let volume = '';
  let issue = '';
  // vol./no. 패턴 — 이전에 safeVol/volNo로 이중 정의되어 volNo가 safeVol을 덮어새는 버그가 있었음 — 하나로 통합
  const matchVol = text.match(/vol\.?\s*([0-9A-Za-z\uac00-\ud7a3.-]+)/i);
  const matchNo = text.match(/no\.?\s*([0-9A-Za-z\uac00-\ud7a3.-]+)/i);
  const matchKorean = text.match(/(\d+)\s*\uad8c\s*(?:(\d+)\s*\ud638)?/);
  const compact = text.match(/(\d+)\s*\(\s*(\d+)\s*\)/);
  const koreanVolume = text.match(/(?:\uc81c\s*)?(\d+)\s*(?:\uad8c|\uc9d1|\ud638)/);
  const koreanIssue = text.match(/(?:\uc81c\s*)?\d+\s*(?:\uad8c|\uc9d1)\s*(?:\uc81c\s*)?(\d+)\s*\ud638/);

  if (matchVol) {
    volume = (matchVol[1] as string).replace(/[-,.;]+$/g, '');
  }
  if (matchKorean) {
    volume = volume || (matchKorean[1] as string);
    issue = issue || (matchKorean[2] as string) || '';
  }
  if (matchNo && (matchNo[1] as string) !== '-') {
    issue = issue || (matchNo[1] as string).replace(/[-,.;]+$/g, '');
  }
  if (!volume && compact) {
    volume = compact[1] as string;
    issue = compact[2] as string;
  }
  if (!volume && koreanVolume) {
    volume = koreanVolume[1] as string;
  }
  if (!issue && koreanIssue) {
    issue = koreanIssue[1] as string;
  }
  // KCI 검색 행 표기: "27()" = 권 27/호 없음, "(54)" = 호 54
  if (!volume && !issue) {
    const bareVolume = text.match(/^(\d+)\(\)$/);
    const bareIssue = text.match(/^\((\d+)\)$/);
    if (bareVolume) {
      volume = bareVolume[1] as string;
    } else if (bareIssue) {
      issue = bareIssue[1] as string;
    }
  }
  return { volume, issue };
}
