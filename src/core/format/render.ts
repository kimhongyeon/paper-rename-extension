// 파일명·인용문의 본문 글자를 새 엔진(3.3)으로 만든다 (PLAN.md 9.2, 3.4).
// 프리셋(새 템플릿)으로 그린다. 확장자·길이·파일명 정리·폴더 접두사는 core/format/filename이 붙인다(3.12).
// legacy 설정을 받던 함수(renderPaperText·renderReportText·legacy 설정판 renderPaperCitation)는 3.12에서 지웠다.
import { fromPaperMetadata, fromReportContext, type PaperMetadataLike, type ReportContextLike } from '../model/convert';
import { paperCitationTemplate } from './legacy-template';
import { renderTemplateText, type Template } from './template';

/**
 * 프리셋의 인용문 토큰. 프리셋에 citation이 없으면 legacy 전체 인용문과 같은 기본 템플릿.
 * 4.4: 기본 템플릿도 프리셋의 출력 로케일로 그린다(en 프리셋이 "외 N명"·"쪽"으로 쓰지 않게).
 */
function paperCitationOf(preset: Template): Template {
  return preset.citation
    ? { ...preset, byType: preset.citation }
    : { ...paperCitationTemplate({}), locale: preset.locale };
}

/** 3.10: 프리셋(새 템플릿)으로 논문 인용문을 만든다 */
export function renderPaperPresetCitation(meta: PaperMetadataLike | null | undefined, preset: Template): string {
  return renderTemplateText(paperCitationOf(preset), fromPaperMetadata(meta));
}

/** 3.10: 프리셋으로 논문 파일명의 본문을 만든다. 비면 인용문(renderPaperText와 같은 폴백). */
export function renderPaperPresetText(
  meta: (PaperMetadataLike & { originalFilename?: unknown }) | null | undefined,
  preset: Template,
): string {
  const extras = { originalFilename: typeof meta?.originalFilename === 'string' ? meta.originalFilename : '' };
  const item = fromPaperMetadata(meta);
  return renderTemplateText(preset, item, extras) || renderTemplateText(paperCitationOf(preset), item);
}

/** 3.10: 프리셋으로 보고서 파일명의 본문을 만든다. 비면 빈 문자열. */
export function renderReportPresetText(
  context: (ReportContextLike & { originalFilename?: unknown }) | null | undefined,
  preset: Template,
): string {
  const extras = { originalFilename: typeof context?.originalFilename === 'string' ? context.originalFilename : '' };
  return renderTemplateText(preset, fromReportContext(context), extras);
}

/** 보고서 팝업의 인용문: "발행기관, 연도, 『보고서 제목』"(legacy options.formatCitation과 같다) */
export const REPORT_CITATION_TEMPLATE: Template = {
  id: 'builtin:report-citation',
  name: 'report citation',
  locale: 'ko',
  byType: {
    default: [
      { kind: 'field', field: 'publisher' },
      { kind: 'text', text: ', ' },
      { kind: 'field', field: 'year' },
      { kind: 'text', text: ', ' },
      { kind: 'field', field: 'title', options: { wrap: 'double-corner' } },
    ],
  },
};

export function renderReportCitation(context: ReportContextLike | null | undefined): string {
  return renderTemplateText(REPORT_CITATION_TEMPLATE, fromReportContext(context));
}
