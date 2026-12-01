// 옵션 페이지의 이름표·견본 (PLAN.md 9.5, 3.11).
import type { SaveResult } from '../../core/storage/user-presets';
import { USER_PRESETS_MAX } from '../../core/storage/user-presets';
import type { BibItem } from '../../core/model/bib-item';
import type { FieldKey, Token, Wrap } from '../../core/format/template';

export const FIELD_LABELS: Record<FieldKey, string> = {
  authors: '저자',
  year: '연도',
  title: '제목',
  journal: '학술지',
  volumeIssue: '권호',
  publisher: '발행기관',
  pages: '쪽',
  originalFilename: '원래 파일명',
  department: '학과',
  genre: '학위',
  doi: 'DOI',
  permitNumber: '허가번호',
  siteName: '유적명',
  province: '시도',
  district: '시군구',
  submittedDate: '제출일',
  sequenceNumber: '순번',
  attachmentTitle: '첨부 제목',
};

/** 팔레트에 보이는 순서: 논문에 흔한 것 → 보고서용 */
export const PAPER_PALETTE: FieldKey[] = [
  'authors',
  'year',
  'title',
  'journal',
  'volumeIssue',
  'publisher',
  'pages',
  'department',
  'genre',
  'doi',
  'originalFilename',
];
export const REPORT_PALETTE: FieldKey[] = [
  'permitNumber',
  'siteName',
  'province',
  'district',
  'submittedDate',
  'sequenceNumber',
  'attachmentTitle',
];

export const TEXT_CHOICES = [', ', ' ', ' - ', '_', '. '] as const;

export const WRAP_LABELS: Record<Wrap | 'default', string> = {
  default: '기본',
  none: '없음',
  'single-corner': '「 」',
  'double-corner': '『 』',
  angle: '〈 〉',
  'double-angle': '≪ ≫',
  quotes: '“ ”',
  parens: '( )',
};

/** 칩에 보일 글자. 공백은 보이게 바꾼다. */
export function visibleText(text: string): string {
  return text.replace(/ /g, '␣') || '(빈 글자)';
}

export function tokenLabel(token: Token): string {
  switch (token.kind) {
    case 'field': {
      const wrap = token.options?.wrap;
      const label = FIELD_LABELS[token.field];
      return wrap && wrap !== 'none' ? `${WRAP_LABELS[wrap].replace(' ', label)}` : label;
    }
    case 'text':
      return visibleText(token.text);
    case 'literal':
      return `“${token.text}”`;
    case 'group':
      return `${token.prefix ?? ''}…${token.suffix ?? ''}`;
  }
}

export function saveFailureMessage(result: Extract<SaveResult, { ok: false }>): string {
  switch (result.reason) {
    case 'invalid':
      return '양식이 올바르지 않습니다. 이름(1~40자)과 칸마다 항목이 하나 이상 있는지 확인해 주세요.';
    case 'limit':
      return `내 양식은 ${USER_PRESETS_MAX}개까지 저장할 수 있습니다. 쓰지 않는 양식을 지워 주세요.`;
    case 'too-large':
      return '양식이 너무 커서 저장할 수 없습니다. 항목을 줄여 주세요.';
    case 'quota':
      return '브라우저 동기화 저장 공간이 부족합니다. 쓰지 않는 양식을 지워 주세요.';
    case 'storage':
      return `저장하지 못했습니다${result.message ? `: ${result.message}` : ''}.`;
  }
}

/** 미리보기 견본(실제 논문이 아니다) */
export const SAMPLES: Array<{ id: string; label: string; side: 'paper' | 'report'; item: BibItem }> = [
  {
    id: 'article',
    label: '일반 논문',
    side: 'paper',
    item: {
      type: 'article-journal',
      title: '근대 문학의 매체성과 독자',
      subtitle: '잡지 문화를 중심으로',
      author: [{ literal: '김영희' }, { literal: '박철수' }],
      issued: { year: 2025 },
      containerTitle: '한국문학연구',
      volume: '42',
      issue: '3',
      publisher: '한국문학회',
      page: '15-42',
    },
  },
  {
    id: 'many-authors',
    label: '여러 저자',
    side: 'paper',
    item: {
      type: 'article-journal',
      title: 'Settlement Patterns in the Bronze Age',
      author: [
        { family: 'Kim', given: 'Minji' },
        { family: 'Lee', given: 'Jun' },
        { family: 'Park', given: 'Sora' },
        { family: 'Choi', given: 'Hyun' },
      ],
      issued: { year: 2023 },
      containerTitle: 'Journal of Korean Archaeology',
      volume: '12',
      page: '101-130',
    },
  },
  {
    id: 'thesis',
    label: '학위논문',
    side: 'paper',
    item: {
      type: 'thesis',
      title: '백제 한성기 토기의 편년',
      author: [{ literal: '이수민' }],
      issued: { year: 2024 },
      publisher: '서울대학교 대학원',
      department: '고고미술사학과',
      genre: '석사학위논문',
    },
  },
  {
    id: 'report',
    label: '보고서',
    side: 'report',
    item: {
      type: 'report',
      title: '경주 월성 발굴조사 보고서',
      publisher: '국립문화유산연구원',
      issued: { year: 2021 },
      siteName: '경주 월성',
      permitNumber: '2019-0123',
      province: '경상북도',
      district: '경주시',
    },
  },
];
