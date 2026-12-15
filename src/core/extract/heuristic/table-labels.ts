// 표 라벨 추출 (PLAN.md 10.1, 4.3): 상세 페이지의 "라벨 | 값" 표·정의 목록·강조 목록에서 서지를 읽는다.
// legacy metadata의 collectFactsFromDocument·applyFactsToMetadata와 그 도우미를 그대로 옮겼다(동작은 같다).
// 라벨 사전은 한국어·영어가 섞여 있다. 로케일별로 나누는 일은 4.4. 값은 legacy 논문 메타데이터의 모양.
// 보고서 쪽 표 읽기(page-extractors.extractTableFactsFromDocument)는 라벨과 값 모양이 달라 아직 합치지 않았다(4.7에서 어댑터로 옮길 때 본다).
// 모양이 정해지지 않은 사실 묶음을 다뤄 이 파일은 any를 쓴다.
/* eslint-disable @typescript-eslint/no-explicit-any -- 위 이유 */
import {
  cleanLabel,
  cleanValue,
  normalizeSpaces,
  parsePages,
  parseVolumeIssue,
  parseYear,
  q,
  qAll,
  textOf,
  type ParentNodeLike,
} from '../text';
import { koTextRules } from '../../locale/ko/rules';
import type { TextRules } from '../text-rules';
import type { PaperFields } from '../standard/meta-tags';

/** 라벨 → 값 */
export type TableFacts = Record<string, string>;

export function splitJournalAndTrailingVolume(value: unknown): { journalName: string; volume: string; issue: string } {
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

function looksLikeFieldLabel(label: string, names: readonly string[]): boolean {
  const normalized = cleanLabel(label);
  // DBpia의 "발행기관 메타" 등은 제공 항목을 나열한 안내 표다.
  if (/메타(?:데이터)?$/.test(normalized)) return false;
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

function nextValueElement(element: Element | null): Element | null {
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

function directTextAfter(element: Element | null): string {
  if (!element) {
    return '';
  }
  const parts = [];
  let next: any = element.nextSibling;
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
export const FACTS_MAX_VALUE_LENGTH = 100;

export function collectFactsFromDocument(doc: ParentNodeLike): TableFacts {
  const facts: TableFacts = {};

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

export function valueByLabels(facts: TableFacts, labels: readonly string[]): string {
  for (const [label, value] of Object.entries(facts || {})) {
    if (looksLikeFieldLabel(label, labels) && value) {
      return cleanValue(value);
    }
  }
  return '';
}

export function parseThesisDetails(value: unknown): { institution: string; department: string; degree: string } {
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
    /\ub300\ud559\uad50$/.test(institutionParts[0] as string) &&
    (/\ub300\ud559\uc6d0$/.test(institutionParts[1] as string) ||
      /(?:학과|전공|학부|계열)/.test(institutionParts.slice(1).join(' ')))
  ) {
    institution = institutionParts[0] as string;
  }
  let department =
    parts.find(
      (part) =>
        part !== institution &&
        !parseYear(part) &&
        /(?:\ud559\uacfc|\uc804\uacf5|\ud559\ubd80|\uacc4\uc5f4)/.test(part),
    ) || '';
  if (institution && department.startsWith(`${institution} `)) {
    department = department
      .slice(institution.length)
      .replace(/^\s*[^\s]*대학원\s*/, '')
      .trim();
  }
  department = department.replace(/\s+(?:석사|박사)(?:학위\s*논문)?\s*$/, '').trim();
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

export function applyFactsToMetadata(
  meta: PaperFields | null | undefined,
  facts: TableFacts,
  rules: TextRules = koTextRules,
): PaperFields {
  const next: any = Object.assign({}, meta || {});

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
  const firstPageLabels = [
    '\uc2dc\uc791\ud398\uc774\uc9c0',
    '\uc2dc\uc791 \ud398\uc774\uc9c0',
    'Start Page',
    'First Page',
  ];
  const lastPageLabels = ['\ub05d\ud398\uc774\uc9c0', '\ub05d \ud398\uc774\uc9c0', 'End Page', 'Last Page'];
  // 일반 페이지 라벨의 부분 일치가 시작·끝 페이지를 범위로 잘못 해석하지 않게 한다.
  const pageRangeFacts = Object.fromEntries(
    Object.entries(facts || {}).filter(
      ([label]) => !looksLikeFieldLabel(label, [...firstPageLabels, ...lastPageLabels]),
    ),
  );
  const pages = valueByLabels(pageRangeFacts, [
    '\uc218\ub85d\uba74',
    '\ud398\uc774\uc9c0',
    '\ucabd\uc218',
    'Pages',
    'Page',
  ]);
  const pageFirst = valueByLabels(facts, firstPageLabels);
  const pageLast = valueByLabels(facts, lastPageLabels);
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
    next.authors = rules.splitAuthors(authors);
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
          /\ub300\ud559\uad50$/.test(instParts[0] as string) &&
          /\ub300\ud559\uc6d0$/.test(instParts[1] as string)
        ) {
          inst = instParts[0] as string;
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
    next.publisher = rules.cleanName(publisher);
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
    Object.assign(next, rules.splitTitle(title));
  }

  return next;
}
