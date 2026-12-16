// 옵션 페이지의 이름표·견본 (PLAN.md 9.5, 3.11).
import type { SaveResult } from '../../core/storage/user-presets';
import { USER_PRESETS_MAX } from '../../core/storage/user-presets';
import type { BibItem } from '../../core/model/bib-item';
import type { FieldKey, Token, Wrap } from '../../core/format/template';
import { t, uiLanguage } from '../i18n';

/** 양식 편집기의 항목 이름(화면 언어로) */
export function fieldLabel(field: FieldKey): string {
  return t(`options.fields.${field}`);
}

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

/** 괄호 고르기에 보이는 순서와 글자. 기본·없음만 화면 언어로 보인다. */
export const WRAPS: ReadonlyArray<Wrap | 'default'> = [
  'default',
  'none',
  'single-corner',
  'double-corner',
  'angle',
  'double-angle',
  'quotes',
  'parens',
];
const WRAP_MARKS: Record<Exclude<Wrap, 'none'>, string> = {
  'single-corner': '「 」',
  'double-corner': '『 』',
  angle: '〈 〉',
  'double-angle': '≪ ≫',
  quotes: '“ ”',
  parens: '( )',
};

export function wrapLabel(wrap: Wrap | 'default'): string {
  if (wrap === 'default') return t('options.tokens.wrapDefault');
  if (wrap === 'none') return t('options.tokens.wrapNone');
  return WRAP_MARKS[wrap];
}

/** 칩에 보일 글자. 공백은 보이게 바꾼다. */
export function visibleText(text: string): string {
  return text.replace(/ /g, '␣') || t('options.tokens.emptyText');
}

export function tokenLabel(token: Token): string {
  switch (token.kind) {
    case 'field': {
      const wrap = token.options?.wrap;
      const label = fieldLabel(token.field);
      return wrap && wrap !== 'none' ? WRAP_MARKS[wrap].replace(' ', label) : label;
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
      return t('options.presets.invalid');
    case 'limit':
      return t('options.presets.limit', { max: USER_PRESETS_MAX });
    case 'too-large':
      return t('options.presets.tooLarge');
    case 'quota':
      return t('options.presets.quota');
    case 'storage':
      return result.message
        ? t('options.presets.storageFailedDetail', { message: result.message })
        : t('options.presets.storageFailed');
  }
}

// 예시 서지만 화면 언어로 고른다. 괄호와 구분자 등은 실제 선택한 양식대로 보여 준다.
export function previewSamples(): Array<{ id: string; labelKey: string; side: 'paper' | 'report'; item: BibItem }> {
  const en = uiLanguage() === 'en';
  return [
    {
      id: 'article',
      labelKey: 'options.presets.sampleArticle',
      side: 'paper',
      item: {
        type: 'article-journal',
        ...(en
          ? {
              title: 'Readers and Modern Literature',
              subtitle: 'The Rise of Literary Magazines',
              author: [
                { given: 'Avery', family: 'Miller' },
                { given: 'Robin', family: 'Chen' },
              ],
              containerTitle: 'Journal of Literary Studies',
              publisher: 'Literary Studies Society',
            }
          : {
              title: '근대 문학의 매체성과 독자', // i18n-exempt
              subtitle: '잡지 문화를 중심으로', // i18n-exempt
              author: [{ literal: '김영희' }, { literal: '박철수' }], // i18n-exempt
              containerTitle: '문학연구', // i18n-exempt
              publisher: '문학연구회', // i18n-exempt
            }),
        issued: { year: 2025 },
        volume: '42',
        issue: '3',
        page: '15-42',
      },
    },
    {
      id: 'many-authors',
      labelKey: 'options.presets.sampleManyAuthors',
      side: 'paper',
      item: {
        type: 'article-journal',
        title: 'Urban Growth and Public Transit',
        author: [
          { family: 'Kim', given: 'Minji' },
          { family: 'Lee', given: 'Jun' },
          { family: 'Park', given: 'Sora' },
          { family: 'Choi', given: 'Hyun' },
        ],
        issued: { year: 2023 },
        containerTitle: 'Journal of Urban Studies',
        volume: '12',
        issue: en ? '2' : undefined,
        page: '101-130',
      },
    },
    {
      id: 'thesis',
      labelKey: 'options.presets.sampleThesis',
      side: 'paper',
      item: {
        type: 'thesis',
        issued: { year: 2024 },
        ...(en
          ? {
              title: 'Urban Green Spaces and Air Temperature',
              author: [{ given: 'Taylor', family: 'Brooks' }],
              publisher: 'Westbridge University',
              department: 'Department of Environmental Science',
              genre: 'Master’s thesis',
            }
          : {
              title: '도시 녹지가 기온에 미치는 영향', // i18n-exempt
              author: [{ literal: '이수민' }], // i18n-exempt
              publisher: '서울대학교 대학원', // i18n-exempt
              department: '환경과학과', // i18n-exempt
              genre: '석사학위논문', // i18n-exempt
            }),
      },
    },
    {
      id: 'report',
      labelKey: 'options.presets.sampleReport',
      side: 'report',
      item: {
        type: 'report',
        issued: { year: 2021 },
        permitNumber: '2019-0123',
        ...(en
          ? {
              title: 'Willow Creek Water Quality Report',
              publisher: 'Water Research Institute',
              siteName: 'Willow Creek',
              province: 'Ontario',
              district: 'Norfolk County',
            }
          : {
              title: '하천 수질 조사 보고서', // i18n-exempt
              publisher: '수자원연구원', // i18n-exempt
              siteName: '금강', // i18n-exempt
              province: '충청남도', // i18n-exempt
              district: '공주시', // i18n-exempt
            }),
      },
    },
  ];
}
