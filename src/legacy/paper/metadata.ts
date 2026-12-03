// @ts-nocheck -- 1단계 이식 코드. 타입은 해당 코드를 다시 쓰는 단계에서 붙인다(PLAN.md 6.4).
// 원본: legacy-paper/src/metadata.js. 1단계 이식: 본문 로직은 그대로 두고 모듈 형식만 바꿨다.
import { PAPER_SOURCES } from '../../core/config/sources';
import { academicSourceUrl } from '../../core/sites/site-policy';
import {
  cleanValue,
  fixTypography,
  isControlLabel,
  isMetadataUiLabel,
  isSiteNameTitle,
  isUsableTitle,
  normalizeSpaces,
  parsePages,
  parseVolumeIssue,
  parseYear,
  uniqueValues,
} from '../../core/extract/text';
import {
  cleanAuthorName,
  removeAffiliationParens,
  removeNonKoreanParen,
  splitAuthors,
  splitTitle,
} from '../../core/locale/ko/text';
import { parseJsonLd } from '../../core/extract/standard/json-ld';
import {
  findCitationExportText,
  parseBibtex,
  parseCitationExport,
  parseRis,
} from '../../core/extract/standard/citation-export';
import { findDoi, normalizeDoi } from '../../core/extract/standard/doi';
import { parseCrossrefWork } from '../../core/extract/standard/crossref';
import { textRulesFor } from '../../core/extract/text-rules';
import {
  adapterByLegacySource,
  adapterFromDocument,
  findAdapter,
  isAdapterPage,
  isOutsideDetailPages,
  legacySourceOf,
  matchAdapter,
} from '../../core/sites/adapter-match';
import { builtinAdapters } from '../../core/sites/adapters';
import { extractPaper } from '../../core/extract/paper';
import { readScholarRow, scholarRowLanguage } from '../../core/extract/sites/scholar-row';
import { isScholarlyPage } from '../../core/extract/scholarly';
import { toPaperMetadata } from '../../core/model/convert';
import { applyFactsToMetadata, collectFactsFromDocument } from '../../core/extract/heuristic/table-labels';
import { parseDcollectionVolumeLine, parseKciCitationText } from '../../core/extract/sites/modules';

const SOURCES = PAPER_SOURCES;

// 3.12: legacy citation 모듈을 지우면서 쓰던 isThesis를 그대로 옮겼다(같은 동작). 4.2: 글자 규칙은 core/extract/ko-text로 옮겼다.
// 4.3: 표 라벨·제목·저자·연도 폴백·KCI·dCollection DOM 파서는 core/extract/heuristic·sites로 옮겼다.
function isThesis(meta) {
  return Boolean(
    meta &&
    (normalizeSpaces(meta.thesisInstitution) ||
      normalizeSpaces(meta.thesisDegree) ||
      /학위\s*논문/.test(normalizeSpaces(meta.publisher))),
  );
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

// 4.6(PLAN.md 10.3): 사이트별 첫 화면 경로는 사이트 어댑터의 pages.main이다. 여기에는 어느 사이트에나 쓰는 공통 첫 화면 경로만 남는다.
const COMMON_MAIN_PATHS = ['/', '/index.html', '/index.do', '/main.do'];
function isAcademicMainPage(url) {
  if (!url) return false;
  if (isAdapterPage('main', url)) return true;
  try {
    const path = new URL(academicSourceUrl(url)).pathname.toLowerCase();
    return COMMON_MAIN_PATHS.includes(path);
  } catch (_e) {
    // 주소를 해석할 수 없으면 첫 화면이 아닌 것으로 본다.
    return false;
  }
}

// 4.6: 목록 화면은 사이트 어댑터의 pages.list다(주소로 찾은 사이트와, 불투명 프록시에서 문서로 알아낸 출처의 사이트를 본다).
// 4.9: 상세 화면 규칙(pages.detail)을 적은 사이트의 상세 아닌 화면도 목록처럼 페이지 서지를 담지 않는다.
function isAcademicListPage(url, knownSource) {
  if (!url) return false;
  return isAdapterPage('list', url, knownSource) || isOutsideDetailPages(url);
}

// 4.6(PLAN.md 10.3): 출처 판정은 사이트 어댑터 찾기(core/sites/adapter-match)로 한다. 호스트 규칙·경로 지문·제목 지문은 각 어댑터의
// match에 있다. legacy 출처 이름이 있는 어댑터만 본다(구글 스칼라 등 이름 없는 어댑터가 남은 링크 훑기를 가로막지 않게).
// 학교 프록시 중에는 원래 호스트 이름을 전혀 남기지 않는 곳(불투명 프록시)이 있다. 그럴 때는 문서 자체의 흔적
// (정규 URL, 사이트 이름, 원 사이트로 남은 링크, 고유한 경로)으로 어느 학술 DB의 화면인지 알아낸다.
function legacySourceAdapters() {
  // 4.7: 보고서 어댑터에도 legacy 출처 이름이 생겼다. 논문 출처 판정은 논문 어댑터만 본다.
  return builtinAdapters().filter((adapter) => adapter.spec.kind === 'paper' && adapter.spec.legacySource);
}

// 경로만으로 학술 DB 화면임을 알 수 있는 고유한 주소 모양(어댑터의 match.paths). 불투명 프록시에서 쓴다.
function pathSignatureSource(url) {
  let pathname = '';
  try {
    pathname = new URL(url || '').pathname;
  } catch (_error) {
    return '';
  }
  const adapter = legacySourceAdapters().find((candidate) => candidate.paths.some((re) => re.test(pathname)));
  return (adapter && adapter.spec.legacySource) || '';
}

function detectSourceFromDocument(doc, url) {
  const unknown = SOURCES.UNKNOWN || 'unknown';
  if (!doc || typeof doc.querySelector !== 'function') return unknown;
  const pageUrl = url || (globalThis.location && globalThis.location.href) || '';
  const adapter = adapterFromDocument(doc, pageUrl, legacySourceAdapters());
  return (adapter && adapter.spec.legacySource) || unknown;
}

function detectSource(url) {
  const pageUrl = url || (globalThis.location && globalThis.location.href) || '';
  return legacySourceOf(matchAdapter(pageUrl, null, legacySourceAdapters()));
}

// 4.8: 행 읽기는 사이트 어댑터의 코드 모듈(core/extract/sites/scholar-row)로 옮겼다. 여기서는 언어를 정하고 제목을 나누고 정리만 한다.
// rule이 없으면 구글 스칼라 어댑터의 listRow를 쓴다.
const SCHOLAR_LIST_ROW = builtinAdapters().find((adapter) => adapter.id === 'google-scholar')?.spec.listRow;
function parseScholarResultRow(container, pageUrl, rule = SCHOLAR_LIST_ROW) {
  const out = blankMetadata(SOURCES.UNKNOWN || 'unknown', pageUrl || '');
  if (!container || typeof container.querySelector !== 'function' || !rule) return out;
  const row = readScholarRow(container, rule);
  if (!row) return out;
  // 4.8: 행마다 언어를 정해 그 언어의 글자 규칙으로 나누고 정리한다(영어 논문의 괄호·등호를 한국어 규칙으로 떼지 않는다).
  out.language = scholarRowLanguage(row);
  const rules = textRulesFor(out.language);
  if (isUsableTitle(row.title)) Object.assign(out, rules.splitTitle(row.title));
  if (row.authors.length) out.authors = row.authors;
  if (row.year) out.year = row.year;
  if (row.journal) out.journalName = row.journal;
  const next = normalizeMetadata(out);
  // 4.8: 스칼라가 줄여 보인 칸. 팝업이 "일부만"으로 보이고 사용자에게 확인을 맡긴다(파일명에는 잘린 표시를 넣지 않는다).
  const truncated = row.truncated.filter((field) =>
    field === 'authors' ? next.authors.length > 0 : Boolean(next.journalName),
  );
  if (truncated.length) next.truncatedFields = truncated;
  return next;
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
  } catch (_error) {
    // 상대 주소 등 해석할 수 없는 값은 호스트 없이(dCollection일 수도 있는 것으로) 본다.
  }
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

// 4.3(PLAN.md 10.1): 추출 파이프라인(core/extract/paper)으로 돈다. 출처 판정·첫 화면/목록 화면 거르기·빈 메타데이터·정리(normalizeMetadata)는
// extractFromDocument와 같고, 그 사이의 "정해진 순서로 덮어쓰기"만 출처 순위 병합으로 바뀐다.
function extractFromDocumentPipeline(doc, url) {
  const pageUrl = url || (globalThis.location && globalThis.location.href) || '';
  let source = detectSource(pageUrl);
  if (source === (SOURCES.UNKNOWN || 'unknown') && doc) {
    source = detectSourceFromDocument(doc, pageUrl);
  }
  const meta = blankMetadata(source, pageUrl);
  if (!doc) {
    return meta;
  }
  if ((isAcademicMainPage(pageUrl) && !isScholarlyPage(doc)) || isAcademicListPage(pageUrl, source)) {
    return meta;
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(pageUrl);
  } catch (_error) {
    parsedUrl = new URL('about:blank');
  }
  // 4.5: 사이트 어댑터를 넘긴다(지금은 언어만 쓴다). legacy가 출처를 알면 그 이름의 어댑터, 모르면 주소·등록 도메인으로 찾는다.
  // 문서 흔적은 위 detectSourceFromDocument가 이미 봤으므로 다시 보지 않는다(같은 판정이다, tests/unit/sites/adapter-match).
  const adapter =
    source !== (SOURCES.UNKNOWN || 'unknown')
      ? builtinAdapters().find((candidate) => candidate.spec.legacySource === source)
      : findAdapter(pageUrl);
  const result = extractPaper({ document: doc, url: parsedUrl, adapter: adapter && adapter.spec }, source);
  return normalizeMetadata(Object.assign(meta, toPaperMetadata(result.item)));
}

// 4.4(PLAN.md 10.2): 저자 정리와 학술지 이름 정리는 페이지 글의 언어(language)의 규칙을 쓴다.
// language가 없으면(4.4 전에 만든 메타데이터, legacy 파서) 한국어 규칙이다.
function normalizeMetadata(meta) {
  const next = Object.assign(blankMetadata(meta && meta.source, meta && meta.pageUrl), meta || {});
  const rules = textRulesFor((meta && meta.language) || 'ko');
  next.authors = Array.isArray(next.authors)
    ? next.authors.map(cleanValue).filter(Boolean)
    : rules.splitAuthors(next.authors);
  next.authors = uniqueValues(next.authors.map(rules.cleanAuthorName));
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
  if (isThesis(next)) {
    next.journalName = '';
    next.volume = '';
    next.issue = '';
  }
  if (next.journalName) {
    next.journalName = rules.normalizeJournalName(next.journalName);
  }
  if (isMetadataUiLabel(next.volume)) {
    next.volume = '';
  }
  if (isMetadataUiLabel(next.issue)) {
    next.issue = '';
  }
  applyAdapterDefaults(next);
  return next;
}

// 4.6: 사이트 어댑터의 defaults(사이트 고정값)는 정리를 마친 뒤 비어 있는 칸만 채운다(출처 순위로 겨루지 않는다).
const DEFAULT_FIELD_KEYS = { publisher: 'publisher', containerTitle: 'journalName', year: 'year' };
function applyAdapterDefaults(next) {
  const adapter = adapterByLegacySource(next.source);
  const defaults = (adapter && adapter.spec.defaults) || {};
  Object.entries(defaults).forEach(([field, value]) => {
    const key = DEFAULT_FIELD_KEYS[field];
    if (key && !next[key]) next[key] = value;
  });
}

// ── 서지 내보내기 형식(BibTeX / RIS) 파싱 ──
//
// 학술 DB 대부분은 "인용하기 / 내보내기"에 BibTeX·RIS를 제공한다. 사이트가
// 스스로 만들어 주는 정규 서지 데이터라, 마크업이 바뀌어도 잘 깨지지 않는다.
// 전용 셀렉터보다 이쪽을 우선 신뢰한다.

// ── DOI ──

// ── 서지 내보내기 형식 생성 (팝업의 .bib/.ris 내보내기) ──

// 3.4: .bib·.ris 내보내기는 새 서지 모델에서 만든다(core/format/bibliography, core/format/paper-export).

// ── Crossref 응답 파싱 ──
//
// DOI만 있으면 어떤 사이트든 정확한 서지를 얻을 수 있는 최후 방어선이다.
// 다만 국내 논문은 Crossref에 영문 제목·영문 학술지명만 등록된 경우가 많아,
// 호출부에서 "비어 있는 칸만" 채우는 데 쓴다. 사이트가 준 한글 값을 덮지 않는다.

export {
  extractDcollectionId,
  removeAffiliationParens,
  applyFactsToMetadata,
  blankMetadata,
  findCitationExportText,
  findDoi,
  normalizeDoi,
  parseBibtex,
  parseCitationExport,
  parseCrossrefWork,
  parseRis,
  cleanValue,
  cleanAuthorName,
  collectFactsFromDocument,
  detectSource,
  detectSourceFromDocument,
  pathSignatureSource,
  isSiteNameTitle,
  extractFromDocumentPipeline,
  fixTypography,
  isAcademicListPage,
  isAcademicMainPage,
  isUsableTitle,
  normalizeMetadata,
  normalizeSpaces,
  parseJsonLd,
  parseKciCitationText,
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
};
