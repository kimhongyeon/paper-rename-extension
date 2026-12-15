// 검색 결과 행에서 서지 읽기: 학술 DB 목록 행의 글(parseResultText)과 구글 스칼라 결과 행(parseScholarResultRow).
// 원본: legacy-paper/src/metadata.js(4.14에 src/legacy에서 타입을 붙여 옮김, 본문 그대로). 목록 행 문구는 절차라 코드로 둔다(PLAN.md 10.3 4.6).
import { PAPER_SOURCES } from '../../config/sources';
import { builtinAdapters } from '../../sites/adapters';
import { splitAuthors, splitTitle } from '../../locale/ko/text';
import { blankMetadata, normalizeMetadata, type PaperMetadata } from '../paper-metadata';
import { cleanValue, isUsableTitle, parsePages, parseVolumeIssue, parseYear } from '../text';
import { textRulesFor } from '../text-rules';
import { readScholarRow, scholarRowLanguage, type ListRowRule } from './scholar-row';

// 4.8: 행 읽기는 사이트 어댑터의 코드 모듈(core/extract/sites/scholar-row)로 옮겼다. 여기서는 언어를 정하고 제목을 나누고 정리만 한다.
// rule이 없으면 구글 스칼라 어댑터의 listRow를 쓴다.
const SCHOLAR_LIST_ROW = builtinAdapters().find((adapter) => adapter.id === 'google-scholar')?.spec.listRow;
const KCI_INSTITUTION = /(?:학회|학보|기관|협회|연구소|연구원|대학교|학술지|재단|저널|진흥원|journal)/i;
export function parseScholarResultRow(
  container: Element | null | undefined,
  pageUrl?: string,
  rule: ListRowRule | undefined = SCHOLAR_LIST_ROW,
): PaperMetadata {
  const out = blankMetadata(PAPER_SOURCES.UNKNOWN, pageUrl || '');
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

export function parseResultText(text: unknown, source?: string, pageUrl?: string): PaperMetadata {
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
    .filter(
      (line) =>
        /^(?:19|20)\d{2}$/.test(line) ||
        !/^(KCI등재|무료|유료|기관 내 무료|원문보기|목차검색조회|음성듣기|\d+\.?|F|M|W)$/i.test(line),
    )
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
  let parts: string[] = [];
  const pipeLine = lines.find((line) => line.includes('|'));
  if (pipeLine) {
    parts = pipeLine.split('|').map(cleanValue).filter(Boolean);
    if (parts.length) {
      if (source === PAPER_SOURCES.KCI) {
        // KCI 검색 행: 저자1 | 저자2 | 발행기관 | 학술지명 | 권호 | 페이지 | 날짜 | 분야
        // 기관명이 나오기 전까지의 항목을 저자로 본다.
        const fieldIndex = parts.findIndex((part) => KCI_INSTITUTION.test(part));
        const authorParts = fieldIndex > 0 ? parts.slice(0, fieldIndex) : fieldIndex === 0 ? [] : [parts[0]];
        out.authors = splitAuthors(authorParts.join(';'));
        // 발행기관/학술지명은 위치로 구분한다 (기관명 다음이 학술지명).
        if (fieldIndex >= 0) {
          if (!out.publisher) {
            out.publisher = parts[fieldIndex] ?? '';
          }
          const journalCandidate = parts
            .slice(fieldIndex + 1)
            .find((part) => !/^\(?\d+\)?$|pp\.|\d{4}|[~-]/.test(part));
          if (journalCandidate && !out.journalName) {
            out.journalName = journalCandidate;
          }
        }
      } else {
        out.authors = splitAuthors(parts[0]);
      }
    }
  } else if (joined.length <= 50) {
    // RISS·KCI 단일 행은 제목 앞의 자료 유형과 제목을 저자·발행기관으로 오인하지 않는다.
    const shortText =
      (source === PAPER_SOURCES.RISS || source === PAPER_SOURCES.KCI) && title
        ? lines.slice(lines.indexOf(title) + 1).join(' | ')
        : joined;
    parts = shortText.split('|').map(cleanValue).filter(Boolean);
    if (parts.length && !(source === PAPER_SOURCES.KCI && KCI_INSTITUTION.test(parts[0] ?? ''))) {
      out.authors = splitAuthors(parts[0]);
    }
  }
  if (source === PAPER_SOURCES.RISS && (!out.authors.length || !out.year || !out.publisher)) {
    const titleIndex = title ? lines.indexOf(title) : -1;
    const metadataLine =
      lines
        .slice(titleIndex >= 0 ? titleIndex + 1 : 0)
        .find((line) => parseYear(line) && /[\uac00-\ud7a3]/.test(line)) || '';
    const year = parseYear(metadataLine);
    const beforeYear = (year ? metadataLine.split(year)[0] : metadataLine) ?? '';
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
    // 학교로 시작하는 연도 행만 저자 후보로 읽은 경우에는 발행기관을 저자로 중복하지 않는다.
    if (institutionIndex === 0 && out.authors.join(';') === splitAuthors(metadataLine).join(';')) {
      out.authors = [];
    }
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
  if (source === PAPER_SOURCES.KCI && title) {
    const titleIndex = lines.indexOf(title);
    if (titleIndex >= 0) {
      const institutionPattern = /(?:학회|학보|기관|협회|연구소|연구원|대학교|학술지|재단|저널|진흥원)/i;
      let instIndex = -1;
      for (let i = titleIndex + 1; i < Math.min(titleIndex + 9, lines.length); i++) {
        if (institutionPattern.test(lines[i] ?? '')) {
          instIndex = i;
          break;
        }
      }
      if (instIndex > titleIndex + 1 && !out.authors.length) {
        out.authors = splitAuthors(lines.slice(titleIndex + 1, instIndex).join(';'));
      }
      if (instIndex > 0) {
        if (!out.publisher) {
          out.publisher = lines[instIndex] ?? '';
        }
        let sawJournal = false;
        for (let i = instIndex + 1; i < Math.min(instIndex + 6, lines.length); i++) {
          const line = lines[i] ?? '';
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
  } else if (parts.length >= 2 && !out.publisher && source !== PAPER_SOURCES.KCI) {
    out.publisher = parts[1] ?? '';
  }
  return normalizeMetadata(out);
}
