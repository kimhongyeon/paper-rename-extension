// @ts-nocheck -- 1단계 이식 코드. 타입은 해당 코드를 다시 쓰는 단계에서 붙인다(PLAN.md 6.4).
// 원본: legacy-paper/src/metadata.js. 1단계 이식: 본문 로직은 그대로 두고 모듈 형식만 바꿨다.
import * as constants from './constants';
import * as citation from './citation';

const SOURCES = constants.SOURCES || {};

function normalizeSpaces(value) {
  return citation.normalizeSpaces
    ? citation.normalizeSpaces(value)
    : String(value || '')
        .replace(/\s+/g, ' ')
        .trim();
}

function fixTypography(value) {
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

// 원본 /\([^가-힣]*\)/g 를 지우는 것과 같은 결과를 선형 시간에 낸다 (PLAN.md S3).
// [^가-힣]*는 탐욕적이라, '('부터 다음 한글 앞까지의 구간에서 마지막 ')'까지 지운다.
// 그 구간에 ')'가 없으면 구간 안의 다른 '('도 맞을 수 없으므로 구간 끝으로 건너뛴다.
const isHangulSyllable = (ch) => ch >= '가' && ch <= '힣';

function removeNonKoreanParen(value) {
  const text = normalizeSpaces(value);
  let output = '';
  let cursor = 0;
  let from = 0;
  for (;;) {
    const open = text.indexOf('(', from);
    if (open < 0) break;
    let end = open + 1;
    let lastClose = -1;
    while (end < text.length && !isHangulSyllable(text.charAt(end))) {
      if (text.charAt(end) === ')') lastClose = end;
      end += 1;
    }
    if (lastClose >= 0) {
      output += text.slice(cursor, open);
      cursor = lastClose + 1;
      from = lastClose + 1;
    } else {
      from = end;
    }
  }
  return output + text.slice(cursor);
}

function cleanLabel(value) {
  return normalizeSpaces(value)
    .replace(/[:：]\s*$/g, '')
    .replace(/\s+/g, '');
}

function stripNavigationLabels(value) {
  return normalizeSpaces(value)
    .replace(/(?:\s*(?:바로가기|원문보기|원문\s*보기|상세보기|상세\s*보기|초록보기|초록\s*보기)\s*)+$/g, '')
    .trim();
}

function cleanValue(value) {
  return stripNavigationLabels(
    fixTypography(
      String(value || '')
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' '),
    ),
  );
}

// 대등제목("한글 제목 = English Parallel Title")만 분리하고 "P = NP", "α = 0.05" 같은 수식 등호는 보존한다.
function stripParallelTitle(value) {
  const text = String(value || '');
  const parallelMatch = text.match(/^(.*?)\s*=\s*(?:The\b|An?\b|[A-Z][a-z]{2,}|[A-Za-z]{2,}\s+[A-Za-z]{2,}).*$/);
  return parallelMatch && parallelMatch[1].trim() ? parallelMatch[1] : text;
}

function splitTitle(rawValue) {
  let raw = fixTypography(stripParallelTitle(rawValue));
  raw = raw.replace(/\s*\|\s*.*$/g, '');
  raw = raw.replace(
    /^\[(?:논문|학위논문|국내학술논문|연구보고서|보고서|Short\s*Communication|Review|Article)\]\s*/i,
    '',
  );
  const ranges = [];
  [
    ['『', '』'],
    ['「', '」'],
    ['‘', '’'],
    ['“', '”'],
  ].forEach(([open, close]) => {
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

function parseYear(value) {
  const match = normalizeSpaces(value).match(/(?:19|20)\d{2}/);
  return match ? match[0] : '';
}

function parsePages(value) {
  const text = normalizeSpaces(value)
    .replace(/[–—~〜]/g, '-')
    // BibTeX는 쪽 범위를 "15--42"로 쓴다. 연속 하이픈을 하나로 모은다.
    .replace(/-{2,}/g, '-')
    .replace(/쪽/g, '')
    .replace(/pp?\./gi, '');
  const range = text.match(/(\d+)\s*-\s*(\d+)/);
  if (range) {
    return { pageFirst: range[1], pageLast: range[2] };
  }
  const one = text.match(/\b(\d+)\b/);
  return one ? { pageFirst: one[1], pageLast: '' } : {};
}

function parseVolumeIssue(value) {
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
    volume = matchVol[1].replace(/[-,.;]+$/g, '');
  }
  if (matchKorean) {
    volume = volume || matchKorean[1];
    issue = issue || matchKorean[2] || '';
  }
  if (matchNo && matchNo[1] !== '-') {
    issue = issue || matchNo[1].replace(/[-,.;]+$/g, '');
  }
  if (!volume && compact) {
    volume = compact[1];
    issue = compact[2];
  }
  if (!volume && koreanVolume) {
    volume = koreanVolume[1];
  }
  if (!issue && koreanIssue) {
    issue = koreanIssue[1];
  }
  // KCI 검색 행 표기: "27()" = 권 27/호 없음, "(54)" = 호 54
  if (!volume && !issue) {
    const bareVolume = text.match(/^(\d+)\(\)$/);
    const bareIssue = text.match(/^\((\d+)\)$/);
    if (bareVolume) {
      volume = bareVolume[1];
    } else if (bareIssue) {
      issue = bareIssue[1];
    }
  }
  return { volume, issue };
}

function parseDcollectionVolumeLine(value) {
  const text = cleanValue(value);
  if (!text) {
    return {};
  }
  const out = {};
  const parts = text
    .split(/\s*,\s*/)
    .map(cleanValue)
    .filter(Boolean);
  const journal = parts.find(
    (part) => part && !parseYear(part) && !/(?:Vol\.|No\.|[0-9]+\s*[-~]\s*[0-9]+)/i.test(part),
  );
  if (journal) {
    out.journalName = removeNonKoreanParen(journal);
  }
  const year = parseYear(text);
  if (year) {
    out.year = year;
  }
  Object.assign(out, parseVolumeIssue(text));
  Object.assign(out, parsePages(text));
  return out;
}

function splitJournalAndTrailingVolume(value) {
  const text = cleanValue(value);
  const match = text.match(/^(.+?)\s+(\d{1,4})(?:\s*\((\d{1,4})\))?$/);
  if (!match) {
    return { journalName: text, volume: '', issue: '' };
  }
  return {
    journalName: cleanValue(match[1]),
    volume: match[2] || '',
    issue: match[3] || '',
  };
}

const AFFILIATION_WORD =
  /대학교?|대학원|학과|학부|전공|연구소|연구원|연구단|박물관|학회|센터|병원|교수|강사|박사|석사|과정|학예|국립|시립|도립/;

// 원본 /\([^)]*(?:소속어)[^)]*\)/g 를 ' '로 바꾸는 것과 같은 결과를 선형 시간에 낸다 (PLAN.md S3).
// 원본은 '('가 많고 ')'가 없는 입력에서 '('마다 끝까지 훑어 8,000자에 0.4초가 걸렸다.
// - '(' 뒤 첫 ')'까지가 후보다(가운데 '('도 포함). 소속어가 있으면 지우고 ')' 다음부터 이어 찾는다.
// - 없으면 그 사이의 다른 '('에서 시작하는 후보는 이 후보의 꼬리라 역시 소속어가 없다. ')' 다음으로 건너뛴다.
// - 앞에 ')'가 더 없으면 이후 어느 '('도 맞을 수 없다.
function removeAffiliationParens(text) {
  let output = '';
  let cursor = 0;
  for (;;) {
    const open = text.indexOf('(', cursor);
    if (open < 0) break;
    const close = text.indexOf(')', open + 1);
    if (close < 0) break;
    output += AFFILIATION_WORD.test(text.slice(open + 1, close))
      ? `${text.slice(cursor, open)} `
      : text.slice(cursor, close + 1);
    cursor = close + 1;
  }
  return output + text.slice(cursor);
}

function stripAuthorAffiliations(value) {
  return removeNonKoreanParen(removeAffiliationParens(String(value || '')));
}

function splitAuthors(value) {
  const robustText = stripAuthorAffiliations(fixTypography(value))
    .replace(/\s+\d+$/g, '')
    .replace(/\s+\d+\s*\uba85/g, '')
    .replace(/\s*\/\s*/g, ';')
    .replace(/\s+and\s+/gi, ';')
    .replace(/[\u00b7\u318d;]+/g, ';');
  const robustPieces = robustText
    .split(/;|,|\n|\r/)
    .map(cleanAuthorName)
    .filter(Boolean);
  if (robustPieces.length) {
    return uniqueValues(robustPieces);
  }
  const text = stripAuthorAffiliations(fixTypography(value))
    .replace(/\s+외\s+\d+\s*명/g, '')
    .replace(/\s*\/\s*/g, ';')
    .replace(/\s+and\s+/gi, ';')
    .replace(/[;；]/g, ';');
  const pieces = text
    .split(/;|ㆍ|·|\n|\r/)
    .map(cleanAuthorName)
    .filter(Boolean);
  if (pieces.length > 1) {
    return uniqueValues(pieces);
  }
  const commaPieces = text
    .split(/\s*,\s*/)
    .map(cleanAuthorName)
    .filter(Boolean);
  return commaPieces.length > 1 ? uniqueValues(commaPieces) : text ? uniqueValues([cleanAuthorName(text)]) : [];
}

function cleanAuthorName(value) {
  let text = stripAuthorAffiliations(cleanValue(value))
    .replace(/\s+\d+$/g, '')
    .replace(/\s*\^\{\d+\}\s*$/g, '');
  if (/(?:Copyright|rights\s*reserved|KERIS|학술연구|대국민\s*서비스)/i.test(text)) {
    return '';
  }
  // 1음절 성·음절이 띄어쓰기된 인명("홍 길동", "장 폴 사르트르")과 다어절 한글 인명("타케우치 칸타")을 보존하면서
  // 뒤에 붙은 로마자 병기·소속 번호("이차원 Lee ChaWon 1")는 걷어낸다.
  const korean = text.match(/[가-힣]+(?:\s*[·ㆍ]\s*[가-힣]+|\s+[가-힣]+){0,3}/);
  if (korean && korean[0].replace(/[^\uac00-\ud7a3]/g, '').length >= 2) {
    text = korean[0];
  }
  return cleanValue(text);
}

function uniqueValues(values) {
  const seen = new Set();
  const output = [];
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

function textOf(element) {
  if (typeof element === 'string') {
    return cleanValue(element);
  }
  return cleanValue((element && (element.innerText || element.textContent || element.value)) || '');
}

function q(doc, selector) {
  try {
    return doc && doc.querySelector ? doc.querySelector(selector) : null;
  } catch (_error) {
    return null;
  }
}

function qAll(doc, selector) {
  try {
    return doc && doc.querySelectorAll ? Array.from(doc.querySelectorAll(selector)) : [];
  } catch (_error) {
    return [];
  }
}

function looksLikeFieldLabel(label, names) {
  const normalized = cleanLabel(label);
  return names.some((name) => {
    const target = cleanLabel(name);
    if (!normalized || !target) {
      return false;
    }
    if (normalized === target) {
      return true;
    }
    if (/^[\uac00-\ud7a3]$/.test(target)) {
      return false;
    }
    if (/^[A-Za-z]{1,3}$/.test(target)) {
      return normalized.toLowerCase() === target.toLowerCase();
    }
    return normalized.includes(target);
  });
}

function nextValueElement(element) {
  if (!element) {
    return null;
  }
  let sibling = element.nextElementSibling;
  while (sibling) {
    if (!/^(script|style)$/i.test(sibling.tagName || '')) {
      return sibling;
    }
    sibling = sibling.nextElementSibling;
  }
  return null;
}

function directTextAfter(element) {
  if (!element) {
    return '';
  }
  const parts = [];
  let next = element.nextSibling;
  while (next) {
    if (next.nodeType === 3) {
      // TEXT_NODE
      parts.push(next.nodeValue);
    } else if (next.nodeType === 1) {
      // ELEMENT_NODE
      const tagName = (next.tagName || '').toLowerCase();
      if (/^(a|span|i|b|strong|em|font)$/.test(tagName)) {
        parts.push(next.textContent || next.innerText || '');
      } else {
        break;
      }
    }
    next = next.nextSibling;
  }
  return cleanValue(parts.join(' '));
}

// 한 필드 값의 합리적 최대 길이 — 이 이상이면 DOM 서브트리(연구분야·초록 등) 오염으로 간주해 건너뜀
const FACTS_MAX_VALUE_LENGTH = 100;

function collectFactsFromDocument(doc) {
  const facts = {};

  qAll(doc, 'tr').forEach((row) => {
    const cells = qAll(row, 'th, td');
    if (cells.length >= 2) {
      const label = cleanLabel(textOf(cells[0]));
      const value = textOf(cells.slice(1).map(textOf).join(' '));
      if (label && value && value.length <= FACTS_MAX_VALUE_LENGTH && !facts[label]) {
        facts[label] = value;
      }
    }
  });

  qAll(doc, 'dt, th').forEach((labelElement) => {
    const label = cleanLabel(textOf(labelElement));
    const value = textOf(nextValueElement(labelElement));
    if (label && value && value.length <= FACTS_MAX_VALUE_LENGTH && !facts[label]) {
      facts[label] = value;
    }
  });

  qAll(doc, 'li').forEach((item) => {
    const strong = q(item, 'span.strong, strong, b, em');
    if (!strong) {
      return;
    }
    const label = cleanLabel(textOf(strong));
    let value = directTextAfter(strong);
    if (!value) {
      const valueEl = nextValueElement(strong);
      value = valueEl ? cleanValue(textOf(valueEl)) : cleanValue(textOf(item).replace(textOf(strong), ''));
    }
    if (label && value && value.length <= FACTS_MAX_VALUE_LENGTH && !facts[label]) {
      facts[label] = value;
    }
  });

  return facts;
}

function valueByLabels(facts, labels) {
  for (const [label, value] of Object.entries(facts || {})) {
    if (looksLikeFieldLabel(label, labels) && value) {
      return cleanValue(value);
    }
  }
  return '';
}

function parseThesisDetails(value) {
  const text = cleanValue(value);
  if (!text) {
    return { institution: '', department: '', degree: '' };
  }
  const parts = text
    .split(/--|,|\||;/)
    .map(cleanValue)
    .filter(Boolean);
  let institution =
    parts.find((part) => /[\uac00-\ud7a3]*(?:\ub300\ud559\uad50|\ub300\ud559\uc6d0|\uc5f0\uad6c\uc6d0)/.test(part)) ||
    '';
  if (!institution && parts[0] && !/(?:학위논문|석사|박사)/.test(parts[0])) {
    institution = parts[0];
  }
  const institutionParts = institution.split(/\s+/).filter(Boolean);
  if (
    institutionParts.length >= 2 &&
    /\ub300\ud559\uad50$/.test(institutionParts[0]) &&
    /\ub300\ud559\uc6d0$/.test(institutionParts[1])
  ) {
    institution = institutionParts[0];
  }
  const department =
    parts.find(
      (part) =>
        part !== institution &&
        !parseYear(part) &&
        /(?:\ud559\uacfc|\uc804\uacf5|\ud559\ubd80|\uacc4\uc5f4)/.test(part),
    ) || '';
  const degreeSource = parts.find((part) => /(?:\uc11d\uc0ac|\ubc15\uc0ac|\ud559\uc704\ub17c\ubb38)/.test(part)) || '';
  let degree = '';
  if (/\ubc15\uc0ac/.test(degreeSource)) {
    degree = '박사학위논문';
  } else if (/\uc11d\uc0ac/.test(degreeSource)) {
    degree = '석사학위논문';
  } else if (/\ud559\uc704\ub17c\ubb38/.test(degreeSource)) {
    degree = degreeSource;
  }
  return { institution, department, degree };
}

function formatThesisPublisher(value) {
  const parsed = parseThesisDetails(value);
  return [parsed.institution, parsed.department, parsed.degree].filter(Boolean).join(' ');
}

function firstText(doc, selectors) {
  for (const selector of selectors) {
    const element = q(doc, selector);
    const value = textOf(element);
    if (value) {
      return value;
    }
  }
  return '';
}

function metaContent(doc, selectors) {
  for (const selector of selectors) {
    const element = q(doc, selector);
    const value = cleanValue(element && element.getAttribute && element.getAttribute('content'));
    if (value) {
      return value;
    }
  }
  return '';
}

function parseKciVolumeText(value) {
  const text = cleanValue(value);
  const out = Object.assign({}, parseVolumeIssue(text), parsePages(text));
  const year = parseYear(text);
  if (year) {
    out.year = year;
  }
  return out;
}

function parseKciDom(doc) {
  const out = {};
  const title = firstText(doc, [
    '#artiTitle',
    "[id='artiTitle']",
    '.article-title',
    "meta[name='citation_title']",
    "meta[property='citation_title']",
  ]);
  if (isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }

  const authorText = qAll(doc, ".author a, .author, [class*='author'] a")
    .map(textOf)
    // KCI 형식 "타케우치 칸타 /Takeuchi Kanta"의 로마자 표기는 별도 저자로 섞이므로
    // 한국어 표기가 있는 경우 앞부분만 남긴다.
    .map((text) => {
      const slashParts = String(text || '').split(/\s*\/\s*/);
      if (slashParts.length > 1 && /[가-힣]/.test(slashParts[0]) && /^[A-Za-z\s.,'-]+$/.test(slashParts[1] || '')) {
        return slashParts[0];
      }
      return text;
    })
    .filter(Boolean)
    .join(';');
  const authors = splitAuthors(authorText);
  if (authors.length) {
    out.authors = authors;
  }

  const journal = firstText(doc, [
    '.journalInfo .jounal a',
    '.journalInfo .journal a',
    ".journalInfo [class*='jounal'] a",
    ".journalInfo [class*='journal'] a",
    "meta[name='citation_journal_title']",
  ]);
  if (journal) {
    out.journalName = removeNonKoreanParen(journal);
  }

  const volText = firstText(doc, ['.journalInfo .vol', ".journalInfo [class*='vol']", '.journalInfo']);
  Object.assign(out, parseKciVolumeText(volText));

  const publisher = firstText(doc, [
    '.journalInfo .pub a',
    ".journalInfo [class*='pub'] a",
    "meta[name='citation_publisher']",
  ]);
  if (publisher) {
    out.publisher = removeNonKoreanParen(publisher);
  }

  return out;
}

function parseDcollectionDom(doc) {
  const out = { source: SOURCES.DCOLLECTION };
  const title = firstText(doc, ['.bookBriefInfo .bookTit', '.bookTit']);
  if (isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }

  const authorText = qAll(doc, '.bookBriefInfo .writer a, .related .writer a').map(textOf).filter(Boolean).join(';');
  const authors = splitAuthors(authorText || firstText(doc, ['.bookBriefInfo .writer', '.related .writer']));
  if (authors.length) {
    out.authors = authors;
  }

  Object.assign(out, parseDcollectionVolumeLine(firstText(doc, ['.bookBriefInfo .volume', '.related .volume'])));

  const facts = {};
  qAll(doc, '.bookDetailInfo li, .detailArea li').forEach((item) => {
    const label = cleanLabel(textOf(q(item, '.eleName')));
    const value = textOf(q(item, '.eleMeta'));
    if (label && value && value.length <= FACTS_MAX_VALUE_LENGTH && !facts[label]) {
      facts[label] = value;
    }
  });
  return applyFactsToMetadata(out, facts);
}

function parseGoogleScholarMetaTags(doc) {
  const out = {};
  const title = metaContent(doc, ["meta[name='citation_title']", "meta[property='citation_title']"]);
  if (title && isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }
  const authors = qAll(doc, "meta[name='citation_author'], meta[property='citation_author']")
    .map((el) => cleanValue(el && el.getAttribute && el.getAttribute('content')))
    .filter(Boolean);
  if (authors.length) {
    out.authors = splitAuthors(authors.join(';'));
  }
  const journal = metaContent(doc, ["meta[name='citation_journal_title']", "meta[property='citation_journal_title']"]);
  if (journal) {
    out.journalName = removeNonKoreanParen(journal);
  }
  const publisher = metaContent(doc, ["meta[name='citation_publisher']", "meta[property='citation_publisher']"]);
  if (publisher) {
    out.publisher = removeNonKoreanParen(publisher);
  }
  const date = metaContent(doc, [
    "meta[name='citation_publication_date']",
    "meta[property='citation_publication_date']",
    "meta[name='citation_date']",
  ]);
  if (date) {
    const year = parseYear(date);
    if (year) {
      out.year = year;
    }
  }
  const volume = metaContent(doc, ["meta[name='citation_volume']", "meta[property='citation_volume']"]);
  if (volume) {
    out.volume = volume;
  }
  const issue = metaContent(doc, ["meta[name='citation_issue']", "meta[property='citation_issue']"]);
  if (issue) {
    out.issue = issue;
  }
  const firstpage = metaContent(doc, ["meta[name='citation_firstpage']", "meta[property='citation_firstpage']"]);
  if (firstpage) {
    out.pageFirst = firstpage;
  }
  const lastpage = metaContent(doc, ["meta[name='citation_lastpage']", "meta[property='citation_lastpage']"]);
  if (lastpage) {
    out.pageLast = lastpage;
  }
  return out;
}

function parseGoogleScholarMetaTagsFromHtml(html) {
  const out = {};
  const title = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["']citation_title["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']citation_title["']/i,
  ]);
  if (title && isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }
  const authorPattern = /<meta[^>]+(?:name|property)=["']citation_author["'][^>]+content=["']([^"']+)["']/gi;
  const authorPatternAlt = /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']citation_author["']/gi;
  const authors = [];
  let match;
  while ((match = authorPattern.exec(html))) {
    authors.push(cleanValue(match[1]));
  }
  authorPatternAlt.lastIndex = 0;
  while ((match = authorPatternAlt.exec(html))) {
    authors.push(cleanValue(match[1]));
  }
  if (authors.length) {
    out.authors = splitAuthors(authors.join(';'));
  }
  const journal = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["']citation_journal_title["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']citation_journal_title["']/i,
  ]);
  if (journal) {
    out.journalName = removeNonKoreanParen(journal);
  }
  const publisher = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["']citation_publisher["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']citation_publisher["']/i,
  ]);
  if (publisher) {
    out.publisher = removeNonKoreanParen(publisher);
  }
  const date = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:citation_publication_date|citation_date)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:citation_publication_date|citation_date)["']/i,
  ]);
  if (date) {
    const year = parseYear(date);
    if (year) {
      out.year = year;
    }
  }
  const volume = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["']citation_volume["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']citation_volume["']/i,
  ]);
  if (volume) {
    out.volume = volume;
  }
  const issue = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["']citation_issue["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']citation_issue["']/i,
  ]);
  if (issue) {
    out.issue = issue;
  }
  const firstpage = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["']citation_firstpage["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']citation_firstpage["']/i,
  ]);
  if (firstpage) {
    out.pageFirst = firstpage;
  }
  const lastpage = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["']citation_lastpage["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']citation_lastpage["']/i,
  ]);
  if (lastpage) {
    out.pageLast = lastpage;
  }
  return out;
}

const NON_ARTICLE_LD_TYPES =
  /(?:^|\/)(?:WebSite|WebPageElement|Organization|CollegeOrUniversity|EducationalOrganization|Corporation|GovernmentOrganization|Person|BreadcrumbList|SearchAction|ImageObject|Periodical|PublicationIssue|PublicationVolume|SiteNavigationElement)$/i;
const ARTICLE_LD_TYPES =
  /(?:^|\/)(?:ScholarlyArticle|Thesis|Article|NewsArticle|Report|TechArticle|MedicalScholarlyArticle|Book|Chapter|CreativeWork)$/i;

function hasJsonLdFields(meta) {
  return Boolean(
    meta &&
    (meta.titleMain || (Array.isArray(meta.authors) && meta.authors.length > 0) || meta.journalName || meta.year),
  );
}

function jsonLdNodeTypes(obj) {
  if (!obj || typeof obj !== 'object') return [];
  return []
    .concat(obj['@type'] || [])
    .map((t) => String(t || ''))
    .filter(Boolean);
}

function flattenJsonLdCandidates(node, output) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item) => flattenJsonLdCandidates(item, output));
    return;
  }
  if (Array.isArray(node['@graph'])) {
    flattenJsonLdCandidates(node['@graph'], output);
    return;
  }
  output.push(node);
}

function extractFromJsonLdObject(obj) {
  if (!obj) return null;
  if (Array.isArray(obj) || (obj['@graph'] && Array.isArray(obj['@graph']))) {
    const candidates = [];
    flattenJsonLdCandidates(obj, candidates);
    const preferred = candidates.filter((item) => jsonLdNodeTypes(item).some((t) => ARTICLE_LD_TYPES.test(t)));
    const fallback = candidates.filter((item) => {
      const types = jsonLdNodeTypes(item);
      return !preferred.includes(item) && (!types.length || !types.every((t) => NON_ARTICLE_LD_TYPES.test(t)));
    });
    for (const item of preferred.concat(fallback)) {
      const res = extractFromJsonLdObject(item);
      if (hasJsonLdFields(res)) {
        return res;
      }
    }
    return null;
  }

  const types = jsonLdNodeTypes(obj);
  if (
    types.length &&
    types.every((t) => NON_ARTICLE_LD_TYPES.test(t)) &&
    !types.some((t) => ARTICLE_LD_TYPES.test(t))
  ) {
    return null;
  }

  const out = {};
  const headline = obj.headline || obj.name;
  if (headline && typeof headline === 'string' && isUsableTitle(headline)) {
    Object.assign(out, splitTitle(headline));
  }

  const authors = [];
  const rawAuthor = obj.author;
  if (rawAuthor) {
    const authorList = Array.isArray(rawAuthor) ? rawAuthor : [rawAuthor];
    authorList.forEach((author) => {
      if (typeof author === 'string') {
        authors.push(author);
      } else if (author && typeof author === 'object') {
        if (typeof author.name === 'string') {
          authors.push(author.name);
        } else if (Array.isArray(author.name)) {
          author.name.forEach((n) => {
            if (typeof n === 'string') authors.push(n);
          });
        }
      }
    });
  }
  if (authors.length) {
    out.authors = splitAuthors(authors.join(';'));
  }

  const date = obj.datePublished || obj.dateCreated || obj.dateModified;
  if (date) {
    const year = parseYear(String(date));
    if (year) {
      out.year = year;
    }
  }

  const publisher = obj.publisher;
  if (publisher) {
    if (typeof publisher === 'string') {
      out.publisher = removeNonKoreanParen(publisher);
    } else if (typeof publisher === 'object' && publisher.name) {
      out.publisher = removeNonKoreanParen(publisher.name);
    }
  }

  const isPartOf = obj.isPartOf;
  if (isPartOf) {
    if (typeof isPartOf === 'string') {
      out.journalName = removeNonKoreanParen(isPartOf);
    } else if (typeof isPartOf === 'object') {
      const partName = isPartOf.name || isPartOf.headline;
      if (partName) {
        out.journalName = removeNonKoreanParen(partName);
      }
    }
  }

  const pageStart = obj.pageStart;
  const pageEnd = obj.pageEnd;
  if (pageStart) {
    out.pageFirst = String(pageStart).replace(/[^\d]/g, '');
  }
  if (pageEnd) {
    out.pageLast = String(pageEnd).replace(/[^\d]/g, '');
  }
  const pagination = obj.pagination;
  if (pagination && (!out.pageFirst || !out.pageLast)) {
    const pages = parsePages(String(pagination));
    if (pages.pageFirst) out.pageFirst = pages.pageFirst;
    if (pages.pageLast) out.pageLast = pages.pageLast;
  }

  return out;
}

function parseJsonLd(doc) {
  const scripts = qAll(doc, "script[type='application/ld+json']");
  for (const script of scripts) {
    try {
      const text = script.textContent || script.innerText;
      if (!text) continue;
      const parsed = JSON.parse(text);
      const meta = extractFromJsonLdObject(parsed);
      if (hasJsonLdFields(meta)) {
        return meta;
      }
    } catch (_e) {
      // ignore
    }
  }
  return {};
}

function parseJsonLdFromHtml(html) {
  const pattern = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    try {
      const parsed = JSON.parse(match[1]);
      const meta = extractFromJsonLdObject(parsed);
      if (hasJsonLdFields(meta)) {
        return meta;
      }
    } catch (_e) {
      // ignore
    }
  }
  return {};
}

function parseUniversalMetaTags(doc) {
  const out = {};
  const scholar = parseGoogleScholarMetaTags(doc);
  Object.assign(out, scholar);

  const dcTitle = metaContent(doc, ["meta[name='DC.title']", "meta[name='dc.title']", "meta[name='DC.Title']"]);
  if (dcTitle && !out.titleMain) {
    Object.assign(out, splitTitle(dcTitle));
  }
  const dcAuthors = qAll(
    doc,
    "meta[name='DC.creator'], meta[name='dc.creator'], meta[name='DC.Creator'], meta[name='DC.author'], meta[name='dc.author']",
  )
    .map((el) => cleanValue(el && el.getAttribute && el.getAttribute('content')))
    .filter(Boolean);
  if (dcAuthors.length && (!out.authors || out.authors.length === 0)) {
    out.authors = splitAuthors(dcAuthors.join(';'));
  }
  const dcPublisher = metaContent(doc, [
    "meta[name='DC.publisher']",
    "meta[name='dc.publisher']",
    "meta[name='DC.Publisher']",
  ]);
  if (dcPublisher && !out.publisher) {
    out.publisher = removeNonKoreanParen(dcPublisher);
  }
  const dcDate = metaContent(doc, [
    "meta[name='DC.date']",
    "meta[name='dc.date']",
    "meta[name='DC.Date']",
    "meta[name='DC.issued']",
    "meta[name='dc.issued']",
  ]);
  if (dcDate && !out.year) {
    const year = parseYear(dcDate);
    if (year) {
      out.year = year;
    }
  }
  const dcJournal = metaContent(doc, ["meta[name='DC.relation']", "meta[name='dc.relation']"]);
  if (dcJournal && !out.journalName) {
    out.journalName = removeNonKoreanParen(dcJournal);
  }

  const ogTitle = metaContent(doc, ["meta[property='og:title']", "meta[name='twitter:title']"]);
  if (ogTitle && !out.titleMain && isUsableTitle(ogTitle)) {
    Object.assign(out, splitTitle(ogTitle));
  }
  const ogSiteName = metaContent(doc, ["meta[property='og:site_name']", "meta[name='citation_journal_title']"]);
  if (ogSiteName && !out.journalName) {
    out.journalName = removeNonKoreanParen(ogSiteName);
  }
  const ogPublisher = metaContent(doc, ["meta[property='article:publisher']", "meta[property='og:publisher']"]);
  if (ogPublisher && !out.publisher) {
    out.publisher = removeNonKoreanParen(ogPublisher);
  }
  const ogAuthor = metaContent(doc, [
    "meta[property='article:author']",
    "meta[name='author']",
    "meta[property='og:author']",
  ]);
  if (ogAuthor && (!out.authors || out.authors.length === 0)) {
    out.authors = splitAuthors(ogAuthor);
  }
  const ogDate = metaContent(doc, [
    "meta[property='article:published_time']",
    "meta[property='article:modified_time']",
    "meta[name='pubdate']",
    "meta[name='publish_date']",
  ]);
  if (ogDate && !out.year) {
    const year = parseYear(ogDate);
    if (year) {
      out.year = year;
    }
  }

  // 일반 SEO 메타 태그 폴백 추가 (copyright는 기관명이 저자로 오인되므로 제외)
  const stdAuthor = metaContent(doc, ["meta[name='author']", "meta[name='creator']"]);
  if (stdAuthor && (!out.authors || out.authors.length === 0)) {
    out.authors = splitAuthors(stdAuthor);
  }
  const stdPublisher = metaContent(doc, ["meta[name='publisher']"]);
  if (stdPublisher && !out.publisher) {
    out.publisher = removeNonKoreanParen(stdPublisher);
  }
  const stdDate = metaContent(doc, ["meta[name='pubdate']", "meta[name='publish_date']", "meta[name='date']"]);
  if (stdDate && !out.year) {
    const year = parseYear(stdDate);
    if (year) {
      out.year = year;
    }
  }

  return out;
}

function parseUniversalMetaTagsFromHtml(html) {
  const out = {};
  const scholar = parseGoogleScholarMetaTagsFromHtml(html);
  Object.assign(out, scholar);

  const dcTitle = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:DC\.title|dc\.title|DC\.Title)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:DC\.title|dc\.title|DC\.Title)["']/i,
  ]);
  if (dcTitle && !out.titleMain) {
    Object.assign(out, splitTitle(dcTitle));
  }
  const dcAuthorPattern =
    /<meta[^>]+(?:name|property)=["'](?:DC\.creator|dc\.creator|DC\.Creator|DC\.author|dc\.author)["'][^>]+content=["']([^"']+)["']/gi;
  const dcAuthorPatternAlt =
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:DC\.creator|dc\.creator|DC\.Creator|DC\.author|dc\.author)["']/gi;
  const dcAuthors = [];
  let match;
  while ((match = dcAuthorPattern.exec(html))) {
    dcAuthors.push(cleanValue(match[1]));
  }
  dcAuthorPatternAlt.lastIndex = 0;
  while ((match = dcAuthorPatternAlt.exec(html))) {
    dcAuthors.push(cleanValue(match[1]));
  }
  if (dcAuthors.length && (!out.authors || out.authors.length === 0)) {
    out.authors = splitAuthors(dcAuthors.join(';'));
  }
  const dcPublisher = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:DC\.publisher|dc\.publisher|DC\.Publisher)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:DC\.publisher|dc\.publisher|DC\.Publisher)["']/i,
  ]);
  if (dcPublisher && !out.publisher) {
    out.publisher = removeNonKoreanParen(dcPublisher);
  }
  const dcDate = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:DC\.date|dc\.date|DC\.Date|DC\.issued|dc\.issued)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:DC\.date|dc\.date|DC\.Date|DC\.issued|dc\.issued)["']/i,
  ]);
  if (dcDate && !out.year) {
    const year = parseYear(dcDate);
    if (year) {
      out.year = year;
    }
  }
  const dcJournal = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:DC\.relation|dc\.relation)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:DC\.relation|dc\.relation)["']/i,
  ]);
  if (dcJournal && !out.journalName) {
    out.journalName = removeNonKoreanParen(dcJournal);
  }

  const ogTitle = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:og:title|twitter:title)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:og:title|twitter:title)["']/i,
  ]);
  if (ogTitle && !out.titleMain && isUsableTitle(ogTitle)) {
    Object.assign(out, splitTitle(ogTitle));
  }
  const ogSiteName = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:og:site_name|citation_journal_title)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:og:site_name|citation_journal_title)["']/i,
  ]);
  if (ogSiteName && !out.journalName) {
    out.journalName = removeNonKoreanParen(ogSiteName);
  }
  const ogPublisher = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:article:publisher|og:publisher)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:article:publisher|og:publisher)["']/i,
  ]);
  if (ogPublisher && !out.publisher) {
    out.publisher = removeNonKoreanParen(ogPublisher);
  }
  const ogAuthor = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:article:author|author|og:author)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:article:author|author|og:author)["']/i,
  ]);
  if (ogAuthor && (!out.authors || out.authors.length === 0)) {
    out.authors = splitAuthors(ogAuthor);
  }
  const ogDate = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:article:published_time|article:modified_time|pubdate|publish_date)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:article:published_time|article:modified_time|pubdate|publish_date)["']/i,
  ]);
  if (ogDate && !out.year) {
    const year = parseYear(ogDate);
    if (year) {
      out.year = year;
    }
  }

  // 일반 SEO 메타 태그 폴백 추가 (HTML, copyright는 기관명이 저자로 오인되므로 제외)
  const stdAuthor = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:author|creator)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:author|creator)["']/i,
  ]);
  if (stdAuthor && (!out.authors || out.authors.length === 0)) {
    out.authors = splitAuthors(stdAuthor);
  }
  const stdPublisher = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:publisher)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:publisher)["']/i,
  ]);
  if (stdPublisher && !out.publisher) {
    out.publisher = removeNonKoreanParen(stdPublisher);
  }
  const stdDate = firstHtmlText(html, [
    /<meta[^>]+(?:name|property)=["'](?:pubdate|publish_date|date)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:pubdate|publish_date|date)["']/i,
  ]);
  if (stdDate && !out.year) {
    const year = parseYear(stdDate);
    if (year) {
      out.year = year;
    }
  }

  return out;
}

function applyFactsToMetadata(meta, facts) {
  const next = Object.assign({}, meta || {});

  // 레이블 목록: fallback 변수를 비코드(\uXXXX)로 중복 정의하던 방식 제거 — 유일한 레이블 목록으로 통합
  const authors = valueByLabels(facts, ['\uc800\uc790', '\uc5f0\uad6c\uc790', 'Authors', 'Author']);
  const journal = valueByLabels(facts, [
    '\ud559\uc220\uc9c0\uba85',
    '\ud559\uc220\uc9c0',
    '\uac8c\uc7ac\uc9c0',
    '\uac04\ud589\ubb3c\uba85',
    '\ub17c\ubb38\uc9d1',
    '\ub17c\ubb38\uc9c0',
    '\uc800\ub110/\ud504\ub85c\uc2dc\ub529\uba85',
    'Journal',
    'Journal/Proceedings',
  ]);
  const publisher = valueByLabels(facts, [
    '\ubc1c\ud589\uae30\uad00',
    '\ucd9c\ud310\uc0ac',
    '\ubc1c\ud589\ucc98',
    '\ubc1c\ud589\ucc98\uba85',
    '\uc18c\uc18d\uae30\uad00',
    'Publisher',
  ]);
  const year = valueByLabels(facts, [
    '\ubc1c\ud589\uc5f0\ub3c4',
    '\ubc1c\ud589\ub144\ub3c4',
    '\ubc1c\ud589\ub144',
    '\ubc1c\ud589',
    '\uc5f0\ub3c4',
    '\ud559\uc704\uc218\uc5ec\ub144\uc6d4',
    'Year',
    '\ubc1c\ud589\uc77c',
    '\uac8c\uc7ac\ub144\uc6d4',
    '\ubc1c\uac04\ub144\uc6d4',
    'Published',
  ]);
  const pages = valueByLabels(facts, ['\uc218\ub85d\uba74', '\ud398\uc774\uc9c0', '\ucabd\uc218', 'Pages', 'Page']);
  const pageFirst = valueByLabels(facts, [
    '\uc2dc\uc791\ud398\uc774\uc9c0',
    '\uc2dc\uc791 \ud398\uc774\uc9c0',
    'Start Page',
    'First Page',
  ]);
  const pageLast = valueByLabels(facts, [
    '\ub05d\ud398\uc774\uc9c0',
    '\ub05d \ud398\uc774\uc9c0',
    'End Page',
    'Last Page',
  ]);
  const volumeIssue = valueByLabels(facts, ['\uad8c\ud638\uc0ac\ud56d', '\uad8c\ud638', 'Volume', 'Issue']);
  const volume = valueByLabels(facts, ['\uad8c', 'Volume', 'Vol']);
  const issue = valueByLabels(facts, ['\ud638', 'Issue', 'No']);
  const title = valueByLabels(facts, [
    '\ub17c\ubb38\uba85',
    '\ub17c\ubb38\uc81c\ubaa9',
    '\ud559\uc704\ub17c\ubb38\uba85',
    '\uc81c\ubaa9',
    'Title',
  ]);
  // \ud559\uc704\ub17c\ubb38\uc0ac\ud56d\uc740 \ubc1c\ud589\uae30\uad00\u00b7\uc5f0\ub3c4\ub97c \ubcf5\ud569\uc73c\ub85c \ub2f4\uc73c\ubbc0\ub85c \ub2e4\ub978 \ud544\ub4dc\uc640 \ubd84\ub9ac \ud30c\uc2f1
  const thesisInfo = valueByLabels(facts, [
    '\ud559\uc704\ub17c\ubb38\uc0ac\ud56d',
    '\ud559\uc704\ub17c\ubb38 \uc0ac\ud56d',
  ]);

  if ((!Array.isArray(next.authors) || !next.authors.length) && authors) {
    next.authors = splitAuthors(authors);
  }
  if (!next.journalName && journal) {
    const parsedJournal = splitJournalAndTrailingVolume(journal);
    next.journalName = parsedJournal.journalName;
    next.volume = next.volume || parsedJournal.volume;
    next.issue = next.issue || parsedJournal.issue;
  }
  if (thesisInfo) {
    const parsedThesis = parseThesisDetails(thesisInfo);
    let inst = parsedThesis.institution;
    if (!inst) {
      const fallbackPub = publisher || next.publisher || '';
      const matchInst = fallbackPub.match(
        /[\uac00-\ud7a3]*(?:\ub300\ud559\uad50|\ub300\ud559\uc6d0|\uc5f0\uad6c\uc6d0)/,
      );
      if (matchInst) {
        inst = matchInst[0];
        const instParts = inst.split(/\s+/).filter(Boolean);
        if (
          instParts.length >= 2 &&
          /\ub300\ud559\uad50$/.test(instParts[0]) &&
          /\ub300\ud559\uc6d0$/.test(instParts[1])
        ) {
          inst = instParts[0];
        } else if (/\ub300\ud559\uad50\ub300\ud559\uc6d0$/.test(inst)) {
          inst = inst.replace(/\ub300\ud559\uc6d0$/, '');
        }
      } else if (fallbackPub) {
        inst = fallbackPub;
      }
    }
    if (inst && /(?:학위논문|석사|박사)/.test(inst)) {
      inst = '';
    }
    next.thesisInstitution = inst;
    next.thesisDept = parsedThesis.department;
    next.thesisDegree = parsedThesis.degree;
    next.publisher = [inst, parsedThesis.department, parsedThesis.degree].filter(Boolean).join(' ');
  } else if (!next.publisher && publisher) {
    next.publisher = removeNonKoreanParen(publisher);
  }
  if (!next.year && (year || thesisInfo)) {
    next.year = parseYear(year || thesisInfo);
  }
  if (pages) {
    Object.assign(next, parsePages(pages));
  }
  if (pageFirst && !next.pageFirst) {
    next.pageFirst = normalizeSpaces(pageFirst).replace(/[^\d]/g, '');
  }
  if (pageLast && !next.pageLast) {
    next.pageLast = normalizeSpaces(pageLast).replace(/[^\d]/g, '');
  }
  if (volumeIssue) {
    const parsed = parseVolumeIssue(volumeIssue);
    next.volume = next.volume || parsed.volume;
    next.issue = next.issue || parsed.issue;
  }
  if (volume && !next.volume) {
    next.volume = normalizeSpaces(volume).replace(/[^\dA-Za-z\uac00-\ud7a3.-]/g, '');
  }
  if (issue && !next.issue) {
    next.issue = normalizeSpaces(issue).replace(/[^\dA-Za-z\uac00-\ud7a3.-]/g, '');
  }
  if (!next.titleMain && title) {
    Object.assign(next, splitTitle(title));
  }

  return next;
}

function blankMetadata(source, pageUrl) {
  return {
    authors: [],
    titleMain: '',
    titleSub: '',
    journalName: '',
    volume: '',
    issue: '',
    publisher: '',
    year: '',
    pageFirst: '',
    pageLast: '',
    originalFilename: '',
    source: source || SOURCES.UNKNOWN || 'unknown',
    pageUrl: pageUrl || '',
    thesisInstitution: '',
    thesisDept: '',
    thesisDegree: '',
    doi: '',
  };
}

function isAcademicMainPage(url) {
  if (!url) return false;
  try {
    const parsed = new URL(constants.sitePolicy.academicSourceUrl(url));
    const host = parsed.hostname;
    const path = parsed.pathname.toLowerCase();
    if (/riss/i.test(host) && (path === '/' || path === '/index.do')) return true;
    if (/dbpia/i.test(host) && (path === '/' || path === '/index.do')) return true;
    if (/kiss.*kstudy/i.test(host) && (path === '/' || path === '/index' || path === '/index.do')) return true;
    if (/kci\.go\.kr/i.test(host) && (path === '/' || path === '/kciportal/main.kci' || path === '/kciportal/land.kci'))
      return true;
    if (/earticle/i.test(host) && (path === '/' || path === '/index.html')) return true;
    if (/scholar.*kyobobook/i.test(host) && (path === '/' || path === '/main.ink')) return true;
    if (/scienceon/i.test(host) && (path === '/' || path === '/main/mainform.do')) return true;
    if (/scholar\.google/i.test(host) && (path === '/' || path === '/schhp')) return true;
    if (path === '/' || path === '/index.html' || path === '/index.do' || path === '/main.do') {
      return true;
    }
  } catch (_e) {}
  return false;
}

function isAcademicListPage(url, knownSource) {
  if (!url) return false;
  try {
    const parsed = new URL(constants.sitePolicy.academicSourceUrl(url));
    const host = parsed.hostname;
    const path = parsed.pathname.toLowerCase();
    // 불투명 프록시는 호스트로 사이트를 알 수 없으니 문서 지문으로 알아낸 출처를 쓴다.
    const is = (hostPattern, sourceKey) =>
      hostPattern.test(host) || (knownSource && knownSource === SOURCES[sourceKey]);
    if (is(/riss/i, 'RISS') && /\/search\/(?:search|result)/i.test(path)) return true;
    if (is(/dcollection/i, 'DCOLLECTION') && /^\/search(?:\/|$)/i.test(path)) return true;
    // KCI 검색 결과 화면은 페이지 전체 추출이 사이트 문구로 오염되므로
    // 목록 페이지로 간주해 행(row) 단위 파싱만 사용한다.
    // (path는 소문자화된 값이다. 논문 상세는 ciSereArtiView.kci)
    if (
      /(?:searlist|artilist|artisear|ciseresearch)\.kci$/i.test(path) &&
      (/kci\.go\.kr/i.test(host) || /\/kciportal\//.test(path))
    )
      return true;
    if (is(/dbpia/i, 'DBPIA') && /^\/search\//i.test(path)) return true;
    if (/scholar\.google/i.test(host) && /^\/scholar$/i.test(path)) return true;
  } catch (_e) {}
  return false;
}

// 학교 프록시 중에는 원래 호스트 이름을 전혀 남기지 않는 곳(불투명 프록시)이 있다.
// 그럴 때는 문서 자체의 흔적(정규 URL, 사이트 이름, 원 사이트로 남은 링크, 고유한 경로)으로
// 어느 학술 DB의 화면인지 알아낸다. URL로 알 수 있으면 이 함수는 쓰이지 않는다.
const PATH_SIGNATURES = [
  // 다른 사이트의 흔한 주소와 겹치지 않도록 대소문자와 시작 위치까지 맞춘다.
  // (경로 감싸기 프록시는 /_Lib_Proxy_Url/https://원래주소/... 형태라 시작 위치 대신 경계로 본다.)
  [/(?:^|\/)kciportal\/(?:ci|po|landing)\//, 'KCI'],
  [/(?:^|\/)search\/detail\/DetailView\.do$/, 'RISS'],
  [/(?:^|\/)journal\/articleDetail$/, 'DBPIA'],
  [/(?:^|\/)Detail\/Ar$/, 'KISS'],
  [/(?:^|\/)thesis\/thesis-view\.asp$/, 'KISS'],
  [/(?:^|\/)Article\/A\d{3,}$/, 'EARTICLE'],
  [/(?:^|\/)srch\/selectPORSrchArticle\.do$/, 'SCIENCEON'],
  [/(?:^|\/)article\/JAKO\d{6,}\.page$/, 'KOREASCIENCE'],
  [/(?:^|\/)srch\/srchDetail\/\d{6,}$/, 'DCOLLECTION'],
];
const TITLE_SIGNATURES = [
  [/\bRISS\b|학술연구정보서비스/i, 'RISS'],
  [/\bKCI\b|한국학술지\s*인용색인/i, 'KCI'],
  [/\bDBpia\b|누리미디어/i, 'DBPIA'],
  [/\bKISS\b|한국학술정보/i, 'KISS'],
  [/\beArticle\b/i, 'EARTICLE'],
  [/\bScienceON\b/i, 'SCIENCEON'],
  [/\bKoreaScience\b/i, 'KOREASCIENCE'],
  [/\bdCollection\b/i, 'DCOLLECTION'],
  [/교보\s*(?:문고\s*)?스콜라|\bScholar\s*Kyobo/i, 'SCHOLAR'],
  [/\bKRM\b|기초학문자료센터/i, 'KRM'],
];

// 경로만으로 학술 DB 화면임을 알 수 있는 고유한 주소 모양. 불투명 프록시에서 쓴다.
function pathSignatureSource(url) {
  let pathname = '';
  try {
    pathname = new URL(url || '').pathname;
  } catch (_error) {
    return '';
  }
  for (const [pattern, key] of PATH_SIGNATURES) {
    if (pattern.test(pathname) && SOURCES[key]) return SOURCES[key];
  }
  return '';
}

function detectSourceFromDocument(doc, url) {
  const unknown = SOURCES.UNKNOWN || 'unknown';
  if (!doc || typeof doc.querySelector !== 'function') return unknown;
  const fromUrl = (value) => {
    if (!value) return '';
    const source = detectSource(value);
    return source && source !== unknown ? source : '';
  };
  const attr = (selector, name) => {
    try {
      const element = doc.querySelector(selector);
      return element ? String(element.getAttribute(name) || '') : '';
    } catch (_error) {
      return '';
    }
  };
  const direct =
    fromUrl(attr('link[rel="canonical" i]', 'href')) ||
    fromUrl(attr('meta[property="og:url" i]', 'content')) ||
    fromUrl(attr('meta[name="citation_abstract_html_url" i]', 'content')) ||
    fromUrl(attr('meta[name="citation_pdf_url" i]', 'content'));
  if (direct) return direct;
  const byPath = pathSignatureSource(url || (globalThis.location && globalThis.location.href) || '');
  if (byPath) return byPath;
  const names = [
    doc.title,
    attr('meta[property="og:site_name" i]', 'content'),
    attr('meta[name="application-name" i]', 'content'),
  ].join(' ');
  for (const [pattern, key] of TITLE_SIGNATURES) {
    if (pattern.test(names) && SOURCES[key]) return SOURCES[key];
  }
  // 프록시가 미처 바꾸지 못한 원 사이트 링크(로고, 저작권 안내 등)가 남는 경우가 많다.
  try {
    const nodes = Array.from(
      doc.querySelectorAll("a[href^='http'], link[href^='http'], script[src^='http'], form[action^='http']"),
    ).slice(0, 400);
    for (const node of nodes) {
      const found = fromUrl(node.getAttribute('href') || node.getAttribute('src') || node.getAttribute('action'));
      if (found) return found;
    }
  } catch (_error) {}
  return unknown;
}

function detectSource(url) {
  let parsed;
  try {
    parsed = new URL(
      constants.sitePolicy.academicSourceUrl(url || (globalThis.location && globalThis.location.href) || ''),
    );
  } catch (_error) {
    return SOURCES.UNKNOWN || 'unknown';
  }
  const host = parsed.hostname;
  if (/riss/i.test(host)) {
    return SOURCES.RISS;
  }
  if (/kci\.go\.kr/i.test(host) && /\/kciportal\//i.test(parsed.pathname)) {
    return SOURCES.KCI;
  }
  if (/kiss.*kstudy/i.test(host)) {
    return SOURCES.KISS;
  }
  if (/dbpia/i.test(host)) {
    return SOURCES.DBPIA;
  }
  if (/earticle/i.test(host)) {
    return SOURCES.EARTICLE;
  }
  if (/scholar.*kyobobook/i.test(host)) {
    return SOURCES.SCHOLAR;
  }
  if (/koreascience/i.test(host)) {
    return SOURCES.KOREASCIENCE;
  }
  if (/scienceon/i.test(host)) {
    return SOURCES.SCIENCEON;
  }
  if (/krm\.or\.kr/i.test(host)) {
    return SOURCES.KRM;
  }
  if (/dcollection/i.test(host) || /dcollection/i.test(parsed.pathname)) {
    return SOURCES.DCOLLECTION;
  }
  if (/history\.seoul\.go\.kr/i.test(host)) {
    return SOURCES.SEOUL_HISTORY;
  }
  return SOURCES.UNKNOWN || 'unknown';
}

function extractTitle(doc, source) {
  const sourceTitleSelectors = {
    RISS: ['#thesisInfoDiv .title', '#thesisInfoDiv h3', '.thesisInfo .title'],
    // KCI는 h3/h2가 사이트 UI 문구(메뉴, 섹션 제목)인 경우가 많아 일반 헤딩 폴백을 쓰지 않는다.
    KCI: ['#artiTitle', '.article-title', "meta[name='citation_title']"],
    KISS: ['.articleTitle', '.title', 'h3', 'h2'],
    DBpia: ['.thesis__tit', '.article-title', '.title', 'h1', 'h2'],
    eArticle: ['.articleTitle', '.title', 'h3', 'h2'],
    '교보 스콜라': ['.article-title', '.title', 'h3', 'h2'],
    KoreaScience: ['.articleTitle', '.title', '.paper-title', 'h1', 'h2'],
    ScienceON: ['.title', '.tit', '.paper-title', 'h1', 'h2'],
    KRM: ['.title', '.tit', '.subject', 'h1', 'h2'],
  };
  const selectors = (sourceTitleSelectors[source] || []).concat([
    "meta[property='og:title']",
    "meta[name='title']",
    'title',
  ]);
  const metaTitle = metaContent(doc, ["meta[property='og:title']", "meta[name='title']"]);
  // 일반 헤딩(h1~h3)은 사이트 UI 문구일 수 있으므로, 소스 전용 선택자와 메타 태그보다
  // 우선하지 않게 뒤로 미룬다.
  const headingSelectors = selectors.filter((selector) => /^h[1-3]$/.test(selector));
  const scopedSelectors = selectors.filter((selector) => !selector.startsWith('meta') && !/^h[1-3]$/.test(selector));
  const candidates = scopedSelectors
    .map((selector) => firstText(doc, [selector]))
    .concat([metaTitle])
    .concat(headingSelectors.map((selector) => firstText(doc, [selector])))
    .concat([cleanValue(doc && doc.title)])
    .filter(Boolean);
  const title = candidates.find((candidate) => isUsableTitle(candidate)) || '';
  return splitTitle(
    title
      .replace(/\s*[-:]\s*(한국학술지인용색인|Korea Citation Index|한국연구재단)\s*.*$/i, '')
      .replace(/\s*-\s*(RISS|KCI|KISS|DBpia|eArticle|교보문고|스콜라|KoreaScience|ScienceON|KRM).*$/i, ''),
  );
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

function isControlLabel(value) {
  const tokens = cleanValue(value)
    .toLowerCase()
    .replace(/[\[\]()<>{}:|/·,.\-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return tokens.length > 0 && tokens.length <= 6 && tokens.every((token) => CONTROL_WORDS.has(token));
}

function isSiteNameTitle(value) {
  const text = cleanValue(value)
    .replace(/[()（）\[\]]/g, ' ')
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

function isUsableTitle(value) {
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
  if (text.length < 4 || text.length > 180) {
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

function isMetadataUiLabel(value) {
  return /^(?:논문정보|초록|키워드|참고문헌|인용현황|원문\s*찾아보기|Download|Loading)$/i.test(cleanValue(value));
}

function mergePreferExisting(base, extra) {
  const next = Object.assign({}, base || {});
  Object.entries(extra || {}).forEach(([key, value]) => {
    if (key === 'authors') {
      const authors = Array.isArray(value) ? value : splitAuthors(value);
      if ((!next.authors || next.authors.length === 0) && authors.length) {
        next.authors = authors;
      }
      return;
    }
    if ((next[key] === undefined || next[key] === '') && value) {
      next[key] = value;
    }
  });
  return next;
}

function mergePreferExtra(base, extra) {
  const next = Object.assign({}, base || {});
  Object.entries(extra || {}).forEach(([key, value]) => {
    if (key === 'authors') {
      const authors = Array.isArray(value) ? value : splitAuthors(value);
      if (authors.length) {
        next.authors = authors;
      }
      return;
    }
    if (value) {
      next[key] = value;
    }
  });
  return next;
}

function parseKciCitationText(text) {
  const source = String(text || '');
  const out = {};
  const bib = {
    author: source.match(/author=\{([^}]+)\}/i),
    title: source.match(/title=\{([^}]+)\}/i),
    journal: source.match(/journal=\{([^}]+)\}/i),
    year: source.match(/year=\{([^}]+)\}/i),
    number: source.match(/number=\{([^}]+)\}/i),
    pages: source.match(/pages=\{([^}]+)\}/i),
  };
  if (bib.author) {
    out.authors = splitAuthors(bib.author[1]);
  }
  if (bib.title) {
    Object.assign(out, splitTitle(bib.title[1]));
  }
  if (bib.journal) {
    out.journalName = cleanValue(bib.journal[1]);
  }
  if (bib.year) {
    out.year = parseYear(bib.year[1]);
  }
  if (bib.number) {
    out.issue = cleanValue(bib.number[1]);
  }
  if (bib.pages) {
    Object.assign(out, parsePages(bib.pages[1]));
  }

  const risMap = [
    ['authors', /(?:^|\n)AU\s*-\s*([^\n<]+)/i],
    ['title', /(?:^|\n)TI\s*-\s*([^\n<]+)/i],
    ['journalName', /(?:^|\n)(?:T2|JO)\s*-\s*([^\n<]+)/i],
    ['year', /(?:^|\n)PY\s*-\s*([^\n<]+)/i],
    ['issue', /(?:^|\n)IS\s*-\s*([^\n<]+)/i],
    ['publisher', /(?:^|\n)PB\s*-\s*([^\n<]+)/i],
    ['pageFirst', /(?:^|\n)SP\s*-\s*([^\n<]+)/i],
    ['pageLast', /(?:^|\n)EP\s*-\s*([^\n<]+)/i],
  ];
  risMap.forEach(([key, pattern]) => {
    const match = source.match(pattern);
    if (!match || out[key]) {
      return;
    }
    const value = cleanValue(match[1]);
    if (key === 'authors') {
      out.authors = splitAuthors(value);
    } else if (key === 'title') {
      Object.assign(out, splitTitle(value));
    } else if (key === 'year') {
      out.year = parseYear(value);
    } else {
      out[key] = value;
    }
  });

  const info = source.match(/(\d{4}),\s*vol\.,\s*no\.([0-9A-Za-z가-힣.-]+),\s*pp\.\s*([0-9]+)\s*-\s*([0-9]+)/i);
  if (info) {
    out.year = out.year || info[1];
    out.issue = out.issue || info[2];
    out.pageFirst = out.pageFirst || info[3];
    out.pageLast = out.pageLast || info[4];
  }
  const publisher = source.match(
    /발행기관\s*:\s*(.+?)(?=\s*(?:이\s*기관|연구분야|저자|초록|키워드|학술지명|발행년도|페이지|권호|원문|피인용|참고문헌|목차|음성|$))/i,
  );
  if (publisher && !out.publisher) {
    const val = cleanValue(publisher[1]);
    if (val.length <= 100) {
      out.publisher = val;
    }
  }
  return out;
}

// Google 학술검색 결과 한 줄: h3.gs_rt(제목), div.gs_a("저자1, 저자2 - 학술지, 2024 - 호스트").
function parseScholarResultRow(container, pageUrl) {
  const out = blankMetadata(SOURCES.UNKNOWN || 'unknown', pageUrl || '');
  if (!container || typeof container.querySelector !== 'function') return out;
  const titleNode = container.querySelector('.gs_rt, h3');
  const byline = container.querySelector('.gs_a');
  if (!titleNode) return out;
  const title = cleanValue(textOf(titleNode))
    .replace(/^(?:\[[^\]]{1,12}\]\s*)+/, '')
    .trim();
  if (isUsableTitle(title)) Object.assign(out, splitTitle(title));
  const parts = cleanValue(textOf(byline)).split(/\s+[-–]\s+/);
  if (parts[0]) {
    out.authors = parts[0]
      .split(/\s*,\s*/)
      .map((name) => cleanValue(name.replace(/…|\.\.\.$/g, '')))
      .filter((name) => name && name.length <= 40);
  }
  if (parts.length >= 3) {
    const venue = parts.slice(1, -1).join(' - ');
    const yearMatch = venue.match(/(?:^|[,\s])((?:19|20)\d{2})(?:$|[,\s])/);
    if (yearMatch) out.year = yearMatch[1];
    const journal = cleanValue(venue.replace(/,?\s*(?:19|20)\d{2}\s*$/, '').replace(/…$/, ''));
    if (journal && !/^(?:19|20)\d{2}$/.test(journal)) out.journalName = journal;
  } else if (parts.length === 2) {
    const yearMatch = parts[1].match(/((?:19|20)\d{2})/);
    if (yearMatch) out.year = yearMatch[1];
  }
  return normalizeMetadata(out);
}

function parseResultText(text, source, pageUrl) {
  const lines = String(text || '')
    .split(/\n|\r|\s{2,}/)
    .map(cleanValue)
    // 검색 행에 붙는 배지/버튼 문구를 제거한다 ([PDF] 아이콘, kci 배지 등).
    .map((line) => line.replace(/^\[?\s*(?:PDF|HWP|원문|초록)\s*\]?\s*:?/i, '').trim())
    // 통합검색 행은 행 번호("4.")와 배지("KCI 등재")가 한 줄로 들어온다.
    // 줄 시작의 번호/배지를 벗겨낸 뒤 남은 내용으로 판단한다.
    .map((line) => line.replace(/^\d{1,3}\s*\.\s*/, '').trim())
    .map((line) => line.replace(/^(?:KCI\s*(?:등재|후보|엑셀런스)|SCIE|SSCI|AHCI)\s+/i, '').trim())
    .filter(Boolean)
    .filter((line) => !/^(KCI등재|무료|유료|기관 내 무료|원문보기|목차검색조회|음성듣기|\d+\.?|F|M|W)$/i.test(line))
    .filter(
      (line) =>
        !/^(kci\s*(?:등재|후보|엑셀런스)?|scielo|pdf|피인용\s*횟수?|인용하기|인용|초록|미리보기|다운로드|목차|원문|저자\s*정보|논문\s*정보|공유|출력|검색|상세\s*검색|통합\s*검색)$/i.test(
          line,
        ),
    )
    .filter((line) => !/피인용\s*횟수\s*[:：]|kci\s*원문/i.test(line));

  const joined = lines.join(' | ');
  const out = blankMetadata(source, pageUrl || '');
  const title = lines.find(
    (line) =>
      isUsableTitle(line) &&
      !/^(저자|발행|학술|권호|수록|검색|결과|국내학술논문|학위논문)/.test(line) &&
      !/\s\|\s/.test(line),
  );
  if (title) {
    Object.assign(out, splitTitle(title));
  }
  let parts = [];
  const pipeLine = lines.find((line) => line.includes('|'));
  if (pipeLine) {
    parts = pipeLine.split('|').map(cleanValue).filter(Boolean);
    if (parts.length) {
      if (source === SOURCES.KCI) {
        // KCI 검색 행: 저자1 | 저자2 | 발행기관 | 학술지명 | 권호 | 페이지 | 날짜 | 분야
        // 기관명이 나오기 전까지의 항목을 저자로 본다.
        const fieldIndex = parts.findIndex((part) =>
          /(?:학회|학보|기관|협회|연구소|연구원|대학교|학술지|재단|저널|진흥원|journal)/i.test(part),
        );
        const authorParts = fieldIndex > 0 ? parts.slice(0, fieldIndex) : [parts[0]];
        out.authors = splitAuthors(authorParts.join(';'));
        // 발행기관/학술지명은 위치로 구분한다 (기관명 다음이 학술지명).
        if (fieldIndex >= 0) {
          if (!out.publisher) {
            out.publisher = parts[fieldIndex];
          }
          const journalCandidate = parts
            .slice(fieldIndex + 1)
            .find((part) => !/^\(?\d+\)?$|pp\.|\d{4}|[~\-]/.test(part));
          if (journalCandidate && !out.journalName) {
            out.journalName = journalCandidate;
          }
        }
      } else {
        out.authors = splitAuthors(parts[0]);
      }
    }
  } else if (joined.length <= 50) {
    parts = joined.split('|').map(cleanValue).filter(Boolean);
    if (parts.length) {
      out.authors = splitAuthors(parts[0]);
    }
  }
  if (source === SOURCES.RISS && (!out.authors.length || !out.year || !out.publisher)) {
    const titleIndex = title ? lines.indexOf(title) : -1;
    const metadataLine =
      lines
        .slice(titleIndex >= 0 ? titleIndex + 1 : 0)
        .find((line) => parseYear(line) && /[\uac00-\ud7a3]/.test(line)) || '';
    const year = parseYear(metadataLine);
    const beforeYear = year ? metadataLine.split(year)[0] : metadataLine;
    const tokens = beforeYear
      .split(/\s+/)
      .map(cleanValue)
      .filter((token) => token && token !== '|');
    const institutionIndex = tokens.findIndex((token) =>
      /(?:\ub300\ud559\uad50|\ub300\ud559\uc6d0|\ud559\ud68c|\uc5f0\uad6c\uc18c|\ubc15\ubb3c\uad00)/.test(token),
    );
    const suspiciousAuthors = out.authors.join(' ');
    const shouldReplaceAuthors =
      !out.authors.length ||
      /(?:RISS|\uac80\uc0c9|\ud559\uc704\ub17c\ubb38|\uad6d\ub0b4\ud559\uc220\ub17c\ubb38)/i.test(suspiciousAuthors);
    if (shouldReplaceAuthors && institutionIndex > 0) {
      out.authors = splitAuthors(tokens.slice(0, institutionIndex).join(';'));
    }
    if (!out.publisher && institutionIndex >= 0) {
      out.publisher = tokens
        .slice(institutionIndex)
        .join(' ')
        .replace(/\s*\|\s*$/g, '');
    }
    if (!out.year && year) {
      out.year = year;
    }
  }
  // KCI 통합검색 행은 파이프 없이 줄바꿈으로 필드가 나뉜다:
  // 제목 / 저자들 / 발행기관 / 학술지명 / 권호 / 페이지 / 날짜 / 분야
  if (source === SOURCES.KCI && title) {
    const titleIndex = lines.indexOf(title);
    if (titleIndex >= 0) {
      const institutionPattern = /(?:학회|학보|기관|협회|연구소|연구원|대학교|학술지|재단|저널|진흥원)/i;
      let instIndex = -1;
      for (let i = titleIndex + 1; i < Math.min(titleIndex + 9, lines.length); i++) {
        if (institutionPattern.test(lines[i])) {
          instIndex = i;
          break;
        }
      }
      if (instIndex > titleIndex + 1 && !out.authors.length) {
        out.authors = splitAuthors(lines.slice(titleIndex + 1, instIndex).join(';'));
      }
      if (instIndex > 0) {
        if (!out.publisher) {
          out.publisher = lines[instIndex];
        }
        let sawJournal = false;
        for (let i = instIndex + 1; i < Math.min(instIndex + 6, lines.length); i++) {
          const line = lines[i];
          if (/^pp/i.test(line)) {
            Object.assign(out, parsePages(line));
            continue;
          }
          if (/^\d{4}/.test(line)) {
            if (!out.year) {
              out.year = parseYear(line);
            }
            continue;
          }
          if (/^[()\d]{2,12}$/.test(line)) {
            const vi = parseVolumeIssue(line);
            out.volume = out.volume || vi.volume || '';
            out.issue = out.issue || vi.issue || '';
            continue;
          }
          if (/[\uac00-\ud7a3]/.test(line)) {
            if (sawJournal || out.journalName) {
              break;
            }
            out.journalName = line;
            sawJournal = true;
            continue;
          }
          break;
        }
      }
    }
  }
  const yearPart = parts.find((part) => parseYear(part));
  if (yearPart) {
    out.year = parseYear(yearPart);
  }
  const pagePart = parts.find((part) => /pp\.?\s*\d+|[0-9]+\s*[-~]\s*[0-9]+/.test(part));
  if (pagePart) {
    Object.assign(out, parsePages(pagePart));
  }
  const volPart = parts.find((part) => /(?:Vol\.|No\.|\(\d+\)|\d+\s*권|\d+\s*호)/i.test(part));
  if (volPart) {
    Object.assign(out, parseVolumeIssue(volPart));
  }
  if (parts.length >= 4) {
    const likelyJournal = parts.find((part) => /학보|학회지|연구|논문|저널|Journal|Review/i.test(part));
    if (!out.journalName) {
      out.journalName = likelyJournal || '';
    }
    if (!out.publisher) {
      out.publisher = parts.find((part) => /학회|대학교|대학원|연구소|박물관|기관/.test(part)) || '';
    }
  } else if (parts.length >= 2 && !out.publisher) {
    out.publisher = parts[1];
  }
  return normalizeMetadata(out);
}

function extractAuthorsBySelector(doc) {
  const selectors = ['.author', '.authors', '.writer', '.article-author', '.authorName', "[class*='author']"];
  for (const selector of selectors) {
    const elements = qAll(doc, selector);
    const joined = elements.map(textOf).filter(Boolean).join(';');
    const authors = splitAuthors(joined);
    if (authors.length) {
      return authors;
    }
  }
  return [];
}

// Positive scholarly evidence for publishers/proxies with an unknown hostname.
// A normal page title, OpenGraph tags or a DOI link alone are insufficient.
function hasScholarlyMetadata(doc) {
  if (!doc || typeof doc.querySelector !== 'function') return false;
  const content = (selectors) => {
    const element = doc.querySelector(selectors);
    return element && normalizeSpaces(element.getAttribute('content') || element.textContent);
  };
  const title = content('meta[name="citation_title" i], meta[name="dc.title" i], meta[name="dcterms.title" i]');
  const author = content('meta[name="citation_author" i], meta[name="dc.creator" i], meta[name="dcterms.creator" i]');
  const identity = content(
    'meta[name="citation_journal_title" i], meta[name="citation_doi" i], meta[name="citation_publication_date" i], meta[name="citation_date" i], meta[name="dc.date" i], meta[name="dcterms.issued" i]',
  );
  if (title && author && identity && isUsableTitle(title)) return true;
  if (typeof doc.querySelectorAll !== 'function') return false;
  const scholarly = (node) => {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some(scholarly);
    const types = [].concat(node['@type'] || []);
    if (types.some((type) => /(?:^|\/)ScholarlyArticle$/i.test(type)) && (node.headline || node.name) && node.author)
      return true;
    return Array.isArray(node['@graph']) && node['@graph'].some(scholarly);
  };
  return Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).some((script) => {
    try {
      return scholarly(JSON.parse(script.textContent || ''));
    } catch (_error) {
      return false;
    }
  });
}

// dCollection 주소에서 항목 번호를 뽑는다. 원본: legacy-paper/src/background.js(2.4에서 옮김, 본문 그대로).
function extractDcollectionId(urlText) {
  if (!urlText) {
    return '';
  }
  const raw = String(urlText);
  // 경로 패턴은 dCollection 주소에서만 본다. RISS 상세(/search/detail/DetailView.do)까지
  // "DetailView"라는 같은 ID로 묶여 서로 다른 논문이 섞이던 문제가 있었다.
  let host = '';
  try {
    host = new URL(raw).hostname;
  } catch (_error) {}
  const dcollectionHost = !host || /dcollection|dcoll/i.test(host);
  const inlineMatch =
    raw.match(/(?:streamdocsId|sItemId)[=;:'"]+([A-Za-z0-9_-]+)/i) ||
    raw.match(/orgView\(\s*['"]?([A-Za-z0-9_-]+)/i) ||
    raw.match(/\/public_resource\/pdf\/([A-Za-z0-9_-]+?)(?:[_\.]|$)/i) ||
    (dcollectionHost &&
      raw.match(/\/(?:srch\/srchDetail|common\/orgView|search\/detail|public_resource\/detail)\/([A-Za-z0-9_-]+)/i)) ||
    (dcollectionHost && raw.match(/\/handler\/[^/]+\/([A-Za-z0-9_-]+)/i));
  if (inlineMatch) {
    return inlineMatch[1];
  }
  return '';
}

function extractFromDocument(doc, url) {
  const pageUrl = url || (globalThis.location && globalThis.location.href) || '';
  let source = detectSource(pageUrl);
  if (source === (SOURCES.UNKNOWN || 'unknown') && doc) {
    source = detectSourceFromDocument(doc, pageUrl);
  }
  let meta = blankMetadata(source, pageUrl);
  if (!doc) {
    return meta;
  }
  if ((isAcademicMainPage(pageUrl) && !hasScholarlyMetadata(doc)) || isAcademicListPage(pageUrl, source)) {
    return meta;
  }

  const jsonLdMeta = parseJsonLd(doc);
  meta = mergePreferExtra(meta, jsonLdMeta);

  const universalMeta = parseUniversalMetaTags(doc);
  meta = mergePreferExtra(meta, universalMeta);

  const facts = collectFactsFromDocument(doc);
  meta = applyFactsToMetadata(meta, facts);
  if (source === SOURCES.KCI) {
    meta = mergePreferExtra(meta, parseKciDom(doc));
    meta = mergePreferExtra(meta, parseKciCitationText(textOf(doc.body || doc.documentElement || doc)));
  }
  if (source === SOURCES.DCOLLECTION) {
    meta = mergePreferExtra(meta, parseDcollectionDom(doc));
  }
  // 사이트가 "인용하기/내보내기"로 제공하는 BibTeX·RIS 블록이 페이지에 있으면
  // 가장 신뢰한다. 사이트가 스스로 만든 정규 서지 데이터라 마크업이 바뀌어도
  // 잘 깨지지 않는다. 값이 있는 필드만 덮으므로 빈 값으로 지워지지 않는다.
  meta = mergePreferExtra(meta, parseCitationExport(findCitationExportText(doc)));
  if (!meta.doi) {
    meta.doi = findDoi(doc);
  }
  // citation_* 메타 태그를 제공하는 사이트(KCI, KoreaScience, eArticle 등)는
  // 휴리스틱이 비운 칸만 출판사 제공 값으로 메운다. 덮어쓰지 않는다.
  const citationMeta = parseGoogleScholarMetaTags(doc);
  ['journalName', 'publisher', 'volume', 'issue', 'pageFirst', 'pageLast'].forEach((key) => {
    if (!meta[key] && citationMeta[key]) {
      meta[key] = citationMeta[key];
    }
  });
  if (
    (!Array.isArray(meta.authors) || !meta.authors.length) &&
    Array.isArray(citationMeta.authors) &&
    citationMeta.authors.length
  ) {
    meta.authors = citationMeta.authors;
  }
  if (!meta.titleMain) {
    Object.assign(meta, extractTitle(doc, source));
  }
  if (!meta.titleMain) {
    const docTitle = cleanValue(doc.title);
    if (isUsableTitle(docTitle)) {
      Object.assign(meta, splitTitle(docTitle));
    }
  }
  if (!meta.authors.length) {
    meta.authors = extractAuthorsBySelector(doc);
  }
  if (!meta.year) {
    // 본문에서 아무 4자리 숫자나 잡는 폴백보다 citation_publication_date가 우선.
    const dateMeta = metaContent(doc, [
      "meta[name='citation_publication_date']",
      "meta[property='citation_publication_date']",
      "meta[name='citation_date']",
    ]);
    const yearFromMeta = dateMeta ? parseYear(dateMeta) : '';
    meta.year = yearFromMeta || parseYear(textOf(doc.body || doc.documentElement || doc));
  }
  return normalizeMetadata(meta);
}

function normalizeMetadata(meta) {
  const next = Object.assign(blankMetadata(meta && meta.source, meta && meta.pageUrl), meta || {});
  next.authors = Array.isArray(next.authors)
    ? next.authors.map(cleanValue).filter(Boolean)
    : splitAuthors(next.authors);
  next.authors = uniqueValues(next.authors.map(cleanAuthorName));
  [
    'titleMain',
    'titleSub',
    'journalName',
    'volume',
    'issue',
    'publisher',
    'year',
    'pageFirst',
    'pageLast',
    'originalFilename',
    'source',
    'pageUrl',
    'thesisInstitution',
    'thesisDept',
    'thesisDegree',
  ].forEach((key) => {
    next[key] = cleanValue(next[key]);
  });
  // Thesis records have no journal section. Discard UI text or stale journal
  // metadata even if a generic parser/citation tag populated it earlier.
  if (citation.isThesis(next)) {
    next.journalName = '';
    next.volume = '';
    next.issue = '';
  }
  if (next.journalName) {
    next.journalName = stripParallelTitle(next.journalName).trim();
    next.journalName = next.journalName.replace(/\s*\([A-Za-z0-9\s,.:&'-]+\)\s*$/g, '').trim();
  }
  if (isMetadataUiLabel(next.volume)) {
    next.volume = '';
  }
  if (isMetadataUiLabel(next.issue)) {
    next.issue = '';
  }
  if (next.source === SOURCES.SEOUL_HISTORY && !next.publisher) {
    next.publisher = '서울역사편찬원';
  }
  return next;
}

function stripTags(html) {
  return cleanValue(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    });
}

function collectFactsFromHtml(html) {
  const facts = {};
  const pairs = [
    /<tr[^>]*>\s*<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>\s*<td[^>]*>([\s\S]*?)<\/td>/gi,
    /<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi,
    /<li[^>]*>\s*<(?:span|strong|b|em)[^>]*>([\s\S]*?)<\/(?:span|strong|b|em)>([\s\S]*?)<\/li>/gi,
    /<li[^>]*>[\s\S]*?<(?:span|strong|b|em)[^>]*>([\s\S]*?)<\/(?:span|strong|b|em)>\s*<(?:span|strong|b|em|p|div)[^>]*>([\s\S]*?)<\/(?:span|strong|b|em|p|div)>[\s\S]*?<\/li>/gi,
  ];
  pairs.forEach((pattern) => {
    let match;
    while ((match = pattern.exec(html))) {
      const label = cleanLabel(stripTags(decodeHtml(match[1])));
      const value = cleanValue(stripTags(decodeHtml(match[2])));
      if (label && value && value.length <= FACTS_MAX_VALUE_LENGTH && !facts[label]) {
        facts[label] = value;
      }
    }
  });
  return facts;
}

function titleFromHtml(html) {
  const source = String(html || '');
  const patterns = [
    /<[^>]+class=["'][^"']*(?:title|article-title|thesis__tit|articleTitle)[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/gi,
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["'][^>]*>/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["'][^>]*>/gi,
    /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi,
    /<title[^>]*>([\s\S]*?)<\/title>/gi,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(source))) {
      const candidate = stripTags(decodeHtml(match[1]))
        .replace(/\s*[-:]\s*(한국학술지인용색인|Korea Citation Index|한국연구재단)\s*.*$/i, '')
        .replace(/\s*-\s*(RISS|KCI|KISS|DBpia|eArticle|교보문고|스콜라|KoreaScience|ScienceON|KRM).*$/i, '')
        .trim();
      if (isUsableTitle(candidate)) {
        return candidate;
      }
    }
  }
  return '';
}

function firstHtmlText(html, patterns) {
  for (const pattern of patterns) {
    const match = String(html || '').match(pattern);
    if (match && match[1]) {
      return stripTags(decodeHtml(match[1]));
    }
  }
  return '';
}

function parseKciHtml(html) {
  const out = {};
  const title = firstHtmlText(html, [
    /<[^>]+id=["']artiTitle["'][^>]*>([\s\S]*?)<\/[^>]+>/i,
    /<[^>]+class=["'][^"']*article-title[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i,
  ]);
  if (isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }

  const authorBlocks = [];
  const authorPattern = /<[^>]+class=["'][^"']*author[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/gi;
  let authorMatch;
  while ((authorMatch = authorPattern.exec(String(html || '')))) {
    const rawAuthor = stripTags(decodeHtml(authorMatch[1]));
    const slashParts = String(rawAuthor || '').split(/\s*\/\s*/);
    if (slashParts.length > 1 && /[가-힣]/.test(slashParts[0]) && /^[A-Za-z\s.,'-]+$/.test(slashParts[1] || '')) {
      authorBlocks.push(slashParts[0]);
    } else {
      authorBlocks.push(rawAuthor);
    }
  }
  const authors = splitAuthors(authorBlocks.join(';'));
  if (authors.length) {
    out.authors = authors;
  }

  const journal = firstHtmlText(html, [
    /<[^>]+class=["'][^"']*jounal[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i,
    /<[^>]+class=["'][^"']*journal[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i,
  ]);
  if (journal) {
    out.journalName = removeNonKoreanParen(journal);
  }

  const volText = firstHtmlText(html, [/<[^>]+class=["'][^"']*vol[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i]);
  Object.assign(out, parseKciVolumeText(volText));

  const publisher = firstHtmlText(html, [/<[^>]+class=["'][^"']*pub[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i]);
  if (publisher) {
    out.publisher = removeNonKoreanParen(publisher);
  }

  return out;
}

function parseDcollectionHtml(html) {
  const out = { source: SOURCES.DCOLLECTION };
  const title = firstHtmlText(html, [/<[^>]+class=["'][^"']*bookTit[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i]);
  if (isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }

  const authorText = firstHtmlText(html, [/<li[^>]+class=["'][^"']*writer[^"']*["'][^>]*>([\s\S]*?)<\/li>/i]);
  const authors = splitAuthors(authorText);
  if (authors.length) {
    out.authors = authors;
  }

  Object.assign(
    out,
    parseDcollectionVolumeLine(
      firstHtmlText(html, [/<li[^>]+class=["'][^"']*volume[^"']*["'][^>]*>([\s\S]*?)<\/li>/i]),
    ),
  );

  const facts = {};
  const factPattern =
    /<span[^>]+class=["'][^"']*eleName[^"']*["'][^>]*>([\s\S]*?)<\/span>[\s\S]*?<span[^>]+class=["'][^"']*eleMeta[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
  let match;
  while ((match = factPattern.exec(String(html || '')))) {
    const label = cleanLabel(stripTags(decodeHtml(match[1])));
    const value = cleanValue(stripTags(decodeHtml(match[2])));
    if (label && value && value.length <= FACTS_MAX_VALUE_LENGTH && !facts[label]) {
      facts[label] = value;
    }
  }
  return applyFactsToMetadata(out, facts);
}

function parseFixtureHtml(html, url) {
  const source = detectSource(url);
  let meta = blankMetadata(source, url);
  if (isAcademicMainPage(url) || isAcademicListPage(url)) {
    return meta;
  }

  const jsonLdMeta = parseJsonLdFromHtml(html);
  meta = mergePreferExtra(meta, jsonLdMeta);

  const universalMeta = parseUniversalMetaTagsFromHtml(html);
  meta = mergePreferExtra(meta, universalMeta);
  meta = applyFactsToMetadata(meta, collectFactsFromHtml(html));
  if (source === SOURCES.KCI) {
    meta = mergePreferExtra(meta, parseKciHtml(html));
    meta = mergePreferExtra(meta, parseKciCitationText(stripTags(html)));
  }
  if (source === SOURCES.DCOLLECTION) {
    meta = mergePreferExtra(meta, parseDcollectionHtml(html));
  }
  meta = mergePreferExtra(meta, parseCitationExport(findCitationExportTextInHtml(html)));
  if (!meta.doi) {
    meta.doi = findDoiInHtml(html);
  }
  if (!meta.titleMain) {
    const htmlTitle = titleFromHtml(html);
    if (isUsableTitle(htmlTitle)) {
      Object.assign(meta, splitTitle(htmlTitle));
    }
  }
  if (!meta.year) {
    meta.year = parseYear(stripTags(html));
  }
  return normalizeMetadata(meta);
}

// ── 서지 내보내기 형식(BibTeX / RIS) 파싱 ──
//
// 학술 DB 대부분은 "인용하기 / 내보내기"에 BibTeX·RIS를 제공한다. 사이트가
// 스스로 만들어 주는 정규 서지 데이터라, 마크업이 바뀌어도 잘 깨지지 않는다.
// 전용 셀렉터보다 이쪽을 우선 신뢰한다.

// 알려진 엔트리 타입만 받는다. @[A-Za-z]+ 로 열어두면 페이지의 <style> 안에 있는
// @media / @import / @font-face 블록까지 BibTeX로 오인해, 진짜 서지 블록을 놓친다.
const BIBTEX_TYPES = [
  'article',
  'inproceedings',
  'incollection',
  'inbook',
  'book',
  'booklet',
  'phdthesis',
  'mastersthesis',
  'thesis',
  'techreport',
  'report',
  'misc',
  'proceedings',
  'conference',
  'unpublished',
  'manual',
  'online',
].join('|');
const BIBTEX_ENTRY_PATTERN = new RegExp(`@(?:${BIBTEX_TYPES})\\s*\\{`, 'i');
const RIS_ENTRY_PATTERN = /(^|\n)\s*TY\s{2}-\s*\w/;

// LaTeX 흔적을 걷어낸다. 국내 DB의 BibTeX는 한글을 그대로 담지만,
// 중괄호 보호({제목})와 이스케이프(\&, \_)는 흔하다.
// 2.14(PLAN.md S14): 왼쪽부터 한 번에 훑는다. 원래는 \{를 {로 되돌린 뒤 모든 중괄호를 지워
// 값에 들어 있던 중괄호가 사라졌다. 내보내기(escapeBibtexValue)가 쓰는 \textbackslash{} 등도 되돌린다.
const LATEX_TEXT_SYMBOLS = { textbackslash: '\\', textasciitilde: '~', textasciicircum: '^' };

function stripLatex(value) {
  return String(value || '')
    .replace(
      /\\(textbackslash|textasciitilde|textasciicircum)(?:\{\}|\s+|(?![A-Za-z]))|\\[a-zA-Z]+\s*|\\(.)|[{}]/g,
      (match, symbol, escaped) => {
        if (symbol) return LATEX_TEXT_SYMBOLS[symbol];
        if (escaped !== undefined) return escaped;
        if (match === '{' || match === '}') return '';
        return ' ';
      },
    )
    .replace(/\s+/g, ' ')
    .trim();
}

// BibTeX 값은 중첩 중괄호를 담을 수 있어 정규식 하나로는 못 자른다.
// field = { ... } / field = "..." / field = 123 을 모두 훑는다.
function parseBibtexFields(text) {
  const source = String(text || '');
  const start = source.search(BIBTEX_ENTRY_PATTERN);
  if (start < 0) {
    return {};
  }
  const fields = {};
  let index = source.indexOf('{', start) + 1;
  // 엔트리 타입(@article, @phdthesis 등)도 학위논문 판별에 쓴다
  const typeMatch = source.slice(start).match(/@([A-Za-z]+)/);
  if (typeMatch) {
    fields._type = typeMatch[1].toLowerCase();
  }
  while (index < source.length) {
    const keyMatch = /([A-Za-z][A-Za-z0-9_-]*)\s*=\s*/.exec(source.slice(index));
    if (!keyMatch) {
      break;
    }
    const key = keyMatch[1].toLowerCase();
    let cursor = index + keyMatch.index + keyMatch[0].length;
    let value = '';
    const opener = source[cursor];
    if (opener === '{') {
      let depth = 0;
      let end = cursor;
      while (end < source.length) {
        // 이스케이프한 문자(\{, \})는 깊이에 세지 않는다.
        if (source[end] === '\\') {
          end += 2;
          continue;
        }
        if (source[end] === '{') depth += 1;
        else if (source[end] === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
        end += 1;
      }
      value = source.slice(cursor + 1, end);
      cursor = end + 1;
    } else if (opener === '"') {
      const end = source.indexOf('"', cursor + 1);
      value = end < 0 ? source.slice(cursor + 1) : source.slice(cursor + 1, end);
      cursor = end < 0 ? source.length : end + 1;
    } else {
      const end = source.slice(cursor).search(/[,}\n]/);
      value = end < 0 ? source.slice(cursor) : source.slice(cursor, cursor + end);
      cursor += end < 0 ? value.length : end;
    }
    if (!fields[key]) {
      fields[key] = stripLatex(value);
    }
    index = cursor;
    // 엔트리 끝
    if (source[index] === '}' && !/[A-Za-z]\s*=/.test(source.slice(index, index + 40))) {
      break;
    }
  }
  return fields;
}

function bibtexAuthors(value) {
  const raw = String(value || '');
  if (!raw) {
    return [];
  }
  // BibTeX 저자 구분자는 " and ". 각 저자는 "성, 이름" 또는 "이름 성".
  return raw
    .split(/\s+and\s+/i)
    .map((name) => {
      const parts = String(name).split(',');
      // 한국어 이름은 "홍길동" 한 덩어리라 그대로 둔다.
      // 영문 "Hong, Gil-dong"만 뒤집어 자연 표기로 만든다.
      if (parts.length === 2 && /[A-Za-z]/.test(name) && !/[가-힣]/.test(name)) {
        return `${parts[1].trim()} ${parts[0].trim()}`.trim();
      }
      return parts[0].trim();
    })
    .map(cleanValue)
    .filter(Boolean);
}

function parseBibtex(text) {
  const fields = parseBibtexFields(text);
  if (!fields || !Object.keys(fields).length) {
    return {};
  }
  const out = {};
  const authors = bibtexAuthors(fields.author);
  if (authors.length) {
    out.authors = authors;
  }
  if (fields.title) {
    Object.assign(out, splitTitle(cleanValue(fields.title)));
  }
  const journal = fields.journal || fields.booktitle || fields.series;
  if (journal) {
    out.journalName = cleanValue(journal);
  }
  // 학위논문은 school/institution이 발행기관이다.
  const publisher = fields.publisher || fields.school || fields.institution;
  if (publisher) {
    out.publisher = cleanValue(publisher);
  }
  if (fields.volume) {
    out.volume = cleanValue(fields.volume);
  }
  if (fields.number || fields.issue) {
    out.issue = cleanValue(fields.number || fields.issue);
  }
  if (fields.year) {
    out.year = parseYear(fields.year);
  }
  if (fields.pages) {
    Object.assign(out, parsePages(fields.pages));
  }
  if (fields.doi) {
    out.doi = normalizeDoi(fields.doi);
  }
  if (fields.school || fields._type === 'phdthesis' || fields._type === 'mastersthesis') {
    out.thesisInstitution = cleanValue(fields.school || fields.institution || '');
    if (fields._type === 'phdthesis') {
      out.thesisDegree = '박사';
    } else if (fields._type === 'mastersthesis') {
      out.thesisDegree = '석사';
    }
  }
  return out;
}

function parseRis(text) {
  const source = String(text || '');
  if (!RIS_ENTRY_PATTERN.test(source)) {
    return {};
  }
  const tags = {};
  const authors = [];
  source.split(/\r?\n/).forEach((line) => {
    const match = /^\s*([A-Z][A-Z0-9])\s{2}-\s?(.*)$/.exec(line);
    if (!match) {
      return;
    }
    const tag = match[1];
    const value = cleanValue(match[2]);
    if (!value) {
      return;
    }
    if (tag === 'AU' || tag === 'A1') {
      // RIS 저자도 "성, 이름" 표기를 쓴다.
      const parts = value.split(',');
      authors.push(
        parts.length === 2 && /[A-Za-z]/.test(value) && !/[가-힣]/.test(value)
          ? `${parts[1].trim()} ${parts[0].trim()}`.trim()
          : parts[0].trim(),
      );
      return;
    }
    if (!tags[tag]) {
      tags[tag] = value;
    }
  });
  if (!Object.keys(tags).length && !authors.length) {
    return {};
  }
  const out = {};
  if (authors.length) {
    out.authors = authors.map(cleanValue).filter(Boolean);
  }
  const title = tags.TI || tags.T1;
  if (title) {
    Object.assign(out, splitTitle(title));
  }
  const journal = tags.T2 || tags.JO || tags.JF || tags.J2;
  if (journal) {
    out.journalName = journal;
  }
  if (tags.PB) {
    out.publisher = tags.PB;
  }
  if (tags.VL) {
    out.volume = tags.VL;
  }
  if (tags.IS) {
    out.issue = tags.IS;
  }
  if (tags.SP) {
    out.pageFirst = String(tags.SP).replace(/\D/g, '') || '';
  }
  if (tags.EP) {
    out.pageLast = String(tags.EP).replace(/\D/g, '') || '';
  }
  const year = tags.PY || tags.Y1 || tags.DA;
  if (year) {
    out.year = parseYear(year);
  }
  if (tags.DO) {
    out.doi = normalizeDoi(tags.DO);
  }
  return out;
}

function parseCitationExport(text) {
  const source = String(text || '');
  if (BIBTEX_ENTRY_PATTERN.test(source)) {
    return parseBibtex(source);
  }
  if (RIS_ENTRY_PATTERN.test(source)) {
    return parseRis(source);
  }
  return {};
}

// 페이지 안에 놓인 BibTeX/RIS 블록을 찾는다. 사이트가 "인용하기" 패널에
// 숨겨 두는 경우가 많아, 눈에 보이지 않아도 DOM에는 있다.
const CITATION_EXPORT_SELECTORS = [
  '#BibTex',
  '#bibtex',
  '#Bibtex',
  '.bibtex',
  "[id*='ibTex']",
  "[id*='ibtex']",
  '#RIS',
  '#ris',
  '.ris',
  "[id*='endnote']",
  "[id*='EndNote']",
  'textarea',
  'pre',
];

function findCitationExportText(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') {
    return '';
  }
  let scanned = 0;
  for (const selector of CITATION_EXPORT_SELECTORS) {
    let nodes;
    try {
      nodes = doc.querySelectorAll(selector);
    } catch (_error) {
      continue;
    }
    for (const node of Array.from(nodes || [])) {
      // 페이지 전체를 훑지 않도록 상한을 둔다.
      if (scanned > 40) {
        return '';
      }
      scanned += 1;
      const text = String((node && (node.value || node.textContent)) || '');
      if (text.length > 20000) {
        continue;
      }
      if (BIBTEX_ENTRY_PATTERN.test(text) || RIS_ENTRY_PATTERN.test(text)) {
        return text;
      }
    }
  }
  return '';
}

// 중첩 중괄호가 있어 정규식으로는 엔트리 끝을 못 찾는다. 여는 중괄호부터
// 깊이를 세어 짝이 맞는 지점까지 잘라낸다.
function sliceBibtexEntry(source, start) {
  const open = source.indexOf('{', start);
  if (open < 0) {
    return '';
  }
  let depth = 0;
  const limit = Math.min(source.length, open + 8000);
  for (let index = open; index < limit; index += 1) {
    const char = source[index];
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }
  return '';
}

function findCitationExportTextInHtml(html) {
  const source = String(html || '');
  const bibStart = source.search(BIBTEX_ENTRY_PATTERN);
  if (bibStart >= 0) {
    const entry = sliceBibtexEntry(source, bibStart);
    if (entry) {
      return decodeHtml(entry);
    }
  }
  const ris = source.match(/TY\s{2}-\s*\w[\s\S]{0,4000}?ER\s{2}-/);
  if (ris) {
    return decodeHtml(ris[0]);
  }
  return '';
}

// ── DOI ──

function normalizeDoi(value) {
  const text = String(value || '').trim();
  // https://doi.org/10.xxxx/yyy, doi:10.xxxx/yyy, 10.xxxx/yyy 모두 받는다.
  const match = text.match(/\b(10\.\d{4,9}\/[^\s"'<>]+)/i);
  if (!match) {
    return '';
  }
  return match[1].replace(/[.,;)\]]+$/, '');
}

function findDoi(doc) {
  if (!doc) {
    return '';
  }
  const fromMeta = metaContent(doc, [
    "meta[name='citation_doi']",
    "meta[property='citation_doi']",
    "meta[name='DC.Identifier.DOI']",
    "meta[name='dc.identifier']",
    "meta[name='doi']",
  ]);
  const metaDoi = normalizeDoi(fromMeta);
  if (metaDoi) {
    return metaDoi;
  }
  try {
    const link = doc.querySelector && doc.querySelector("a[href*='doi.org/10.']");
    const linkDoi = normalizeDoi(link && link.getAttribute('href'));
    if (linkDoi) {
      return linkDoi;
    }
  } catch (_error) {
    // 셀렉터 미지원 문서
  }
  return '';
}

function findDoiInHtml(html) {
  const source = String(html || '');
  const meta = source.match(/<meta[^>]+(?:citation_doi|DC\.Identifier\.DOI)[^>]*>/i);
  if (meta) {
    const content = meta[0].match(/content\s*=\s*["']([^"']+)["']/i);
    const fromMeta = normalizeDoi(content && content[1]);
    if (fromMeta) {
      return fromMeta;
    }
  }
  return normalizeDoi((source.match(/doi\.org\/(10\.\d{4,9}\/[^\s"'<>]+)/i) || [])[0] || '');
}

// ── 서지 내보내기 형식 생성 (팝업의 .bib/.ris 내보내기) ──

// BibTeX 인용 키. 국내 논문은 로마자 표기가 없어 ASCII만 남기면 전부
// "paper2025"로 충돌한다. 최근 BibTeX 도구(biber, Zotero, BibLaTeX)는 UTF-8
// 키를 그대로 받으므로, ASCII가 없으면 한글 이름을 그대로 쓴다.
function citationKey(meta) {
  const data = meta || {};
  const author = (Array.isArray(data.authors) && data.authors[0]) || '';
  const asciiAuthor = String(author)
    .replace(/[^A-Za-z]/g, '')
    .toLowerCase();
  const keyAuthor = asciiAuthor || String(author).replace(/[^A-Za-z0-9가-힣]/g, '');
  const year = String(data.year || '').replace(/\D/g, '');
  const firstWord = String(data.titleMain || '').split(/\s+/)[0] || '';
  const titleWord = firstWord.replace(/[^A-Za-z0-9가-힣]/g, '').slice(0, 12);
  return [keyAuthor || 'paper', year, titleWord].filter(Boolean).join('') || 'paper';
}

function fullTitleOf(meta) {
  const main = cleanValue(meta.titleMain);
  const sub = cleanValue(meta.titleSub);
  return sub ? `${main}: ${sub}` : main;
}

// 2.14(PLAN.md S14): BibTeX 값의 특수 문자를 이스케이프한다. 그대로 두면 짝이 안 맞는 중괄호가 엔트리를 깨뜨리고
// %는 주석, &·#·_·$는 LaTeX 오류가 된다. 가져올 때는 stripLatex가 되돌린다.
const BIBTEX_ESCAPES = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '%': '\\%',
  '&': '\\&',
  '#': '\\#',
  _: '\\_',
  $: '\\$',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

function escapeBibtexValue(value) {
  return String(value).replace(/[\\{}%&#_$~^]/g, (char) => BIBTEX_ESCAPES[char]);
}

// url·doi는 BibLaTeX가 글자 그대로 읽는다. 이스케이프하면 역슬래시가 남으므로 그대로 두고,
// 엔트리를 깨뜨릴 수 있는 중괄호와 역슬래시만 퍼센트 인코딩한다.
function verbatimBibtexValue(value) {
  return String(value).replace(/[{}\\]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function renderBibtex(meta) {
  const data = normalizeMetadata(meta);
  const isThesis = citation.isThesis(data);
  const type = isThesis
    ? String(data.thesisDegree || data.publisher || '').includes('박사')
      ? 'phdthesis'
      : 'mastersthesis'
    : 'article';
  const lines = [];
  const push = (key, value) => {
    const text = cleanValue(value);
    if (text) {
      const encoded = key === 'url' || key === 'doi' ? verbatimBibtexValue(text) : escapeBibtexValue(text);
      lines.push(`  ${key} = {${encoded}}`);
    }
  };
  push('author', (Array.isArray(data.authors) ? data.authors : []).join(' and '));
  push('title', fullTitleOf(data));
  if (isThesis) {
    push('school', data.thesisInstitution || data.publisher);
  } else {
    push('journal', data.journalName);
    push('publisher', data.publisher);
  }
  push('year', data.year);
  push('volume', data.volume);
  push('number', data.issue);
  if (data.pageFirst) {
    push('pages', data.pageLast ? `${data.pageFirst}--${data.pageLast}` : String(data.pageFirst));
  }
  push('doi', data.doi);
  push('url', data.pageUrl);
  return `@${type}{${citationKey(data)},\n${lines.join(',\n')}\n}\n`;
}

function renderRis(meta) {
  const data = normalizeMetadata(meta);
  const isThesis = citation.isThesis(data);
  const lines = [`TY  - ${isThesis ? 'THES' : 'JOUR'}`];
  const push = (tag, value) => {
    const text = cleanValue(value);
    if (text) {
      lines.push(`${tag}  - ${text}`);
    }
  };
  (Array.isArray(data.authors) ? data.authors : []).forEach((name) => push('AU', name));
  push('TI', fullTitleOf(data));
  if (isThesis) {
    push('PB', data.thesisInstitution || data.publisher);
  } else {
    push('T2', data.journalName);
    push('PB', data.publisher);
  }
  push('PY', data.year);
  push('VL', data.volume);
  push('IS', data.issue);
  push('SP', data.pageFirst);
  push('EP', data.pageLast);
  push('DO', data.doi);
  push('UR', data.pageUrl);
  lines.push('ER  - ');
  return `${lines.join('\n')}\n`;
}

// ── Crossref 응답 파싱 ──
//
// DOI만 있으면 어떤 사이트든 정확한 서지를 얻을 수 있는 최후 방어선이다.
// 다만 국내 논문은 Crossref에 영문 제목·영문 학술지명만 등록된 경우가 많아,
// 호출부에서 "비어 있는 칸만" 채우는 데 쓴다. 사이트가 준 한글 값을 덮지 않는다.
function parseCrossrefWork(payload) {
  const message = payload && (payload.message || payload);
  if (!message || typeof message !== 'object') {
    return {};
  }
  const out = {};
  const title = Array.isArray(message.title) ? message.title[0] : message.title;
  if (title) {
    Object.assign(out, splitTitle(cleanValue(String(title))));
  }
  const authors = Array.isArray(message.author) ? message.author : [];
  const names = authors
    .map((person) => {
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

export {
  extractDcollectionId,
  removeAffiliationParens,
  applyFactsToMetadata,
  blankMetadata,
  findCitationExportText,
  findCitationExportTextInHtml,
  findDoi,
  findDoiInHtml,
  normalizeDoi,
  parseBibtex,
  parseCitationExport,
  parseCrossrefWork,
  parseRis,
  renderBibtex,
  renderRis,
  cleanValue,
  cleanAuthorName,
  collectFactsFromDocument,
  collectFactsFromHtml,
  detectSource,
  detectSourceFromDocument,
  pathSignatureSource,
  isSiteNameTitle,
  extractFromDocument,
  hasScholarlyMetadata,
  fixTypography,
  isAcademicListPage,
  isUsableTitle,
  normalizeMetadata,
  normalizeSpaces,
  parseFixtureHtml,
  parseJsonLd,
  parseJsonLdFromHtml,
  parseKciCitationText,
  parseDcollectionHtml,
  parseDcollectionVolumeLine,
  parsePages,
  parseResultText,
  parseScholarResultRow,
  isControlLabel,
  parseVolumeIssue,
  parseYear,
  removeNonKoreanParen,
  splitAuthors,
  splitTitle,
  stripTags,
};
