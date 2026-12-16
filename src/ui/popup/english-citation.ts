// 영어 인용문(5.7, PLAN.md 11.6의 4). 페이지에 함께 적힌 영어 정보(core/extract/english-parallel)로만 만든다(사용자 결정:
// 번역·로마자 표기를 모델에 맡기지 않는다). 다운로드 이름에는 쓰지 않는다(복사용 출력만).
// 영어 제목이 있고, 모든 저자의 로마자 이름을 알 때만 만든다(한글과 로마자를 섞은 인용문은 만들지 않는다).
import type { Template } from '../../core/format/template';
import { renderPaperPresetCitation } from '../../core/format/render';
import type { PaperMeta } from './format';

const HANGUL = /[가-힣]/; // i18n-exempt: 한글 판별용 정규식

export type EnglishCitation = { ok: true; text: string } | { ok: false; reason: 'no-title' | 'authors' };

/** 페이지에 영어 제목이 있는가(단추를 보일지) */
export function hasEnglishTitle(meta: PaperMeta): boolean {
  return typeof meta.titleEn === 'string' && meta.titleEn.trim() !== '';
}

/** 영어 값으로 바꾼 서지. 만들 수 없으면 이유 */
export function englishMeta(
  meta: PaperMeta,
): { ok: true; meta: PaperMeta } | { ok: false; reason: 'no-title' | 'authors' } {
  if (!hasEnglishTitle(meta)) return { ok: false, reason: 'no-title' };
  const authorsEn = Array.isArray(meta.authorsEn) ? (meta.authorsEn as unknown[]) : [];
  const authors = (meta.authors ?? []).map((author, index) => {
    const latin = typeof authorsEn[index] === 'string' ? (authorsEn[index] as string).trim() : '';
    return latin || (HANGUL.test(author) ? '' : author);
  });
  if (authors.some((name) => !name)) return { ok: false, reason: 'authors' };
  const latinOnly = (value: unknown) => (typeof value === 'string' && !HANGUL.test(value) ? value : '');
  return {
    ok: true,
    meta: {
      ...meta,
      authors,
      titleMain: String(meta.titleEn).trim(),
      titleSub: '',
      journalName: latinOnly(meta.journalEn) || latinOnly(meta.journalName),
      publisher: latinOnly(meta.publisher),
      thesisInstitution: latinOnly(meta.thesisInstitution),
      thesisDept: latinOnly(meta.thesisDept),
      thesisDegree: '',
    },
  };
}

/** 고른 양식의 인용문을 영어 출력 규칙(et al., 영어 괄호)으로 */
export function englishCitation(meta: PaperMeta, preset: Template): EnglishCitation {
  const english = englishMeta(meta);
  if (!english.ok) return english;
  return { ok: true, text: renderPaperPresetCitation(english.meta, { ...preset, locale: 'en' }) };
}
