// 파일명·인용문의 본문 글자를 새 엔진(3.3)으로 만든다 (PLAN.md 9.2, 3.4).
// 저장된 설정은 3.7까지 legacy 형식이므로 legacy 설정을 새 템플릿으로 바꿔 그린다.
// 확장자·길이·파일명 정리·폴더 접두사는 legacy filename 모듈의 renderFilename이 그대로 한다(3.12에서 core로 옮긴다).
import { fromPaperMetadata, fromReportContext, type PaperMetadataLike, type ReportContextLike } from '../model/convert';
import {
  fromLegacyPaperSettings,
  fromLegacyReportSettings,
  paperCitationTemplate,
  type LegacyPaperSettings,
} from './legacy-template';
import { renderTemplateText, type Template } from './template';

/** legacy 논문 메타데이터의 전체 인용문(legacy citation.renderFullCitation과 같다) */
export function renderPaperCitation(
  meta: PaperMetadataLike | null | undefined,
  settings: LegacyPaperSettings = {},
): string {
  return renderTemplateText(paperCitationTemplate(settings), fromPaperMetadata(meta));
}

/**
 * 논문 파일명의 본문(정리 전). legacy renderTemplate과 같다: 템플릿 결과가 비면 전체 인용문을 쓴다.
 * @param meta originalFilename에는 확장자를 뗀 원래 파일명이 들어 있다(legacy renderFilename이 넣는다).
 */
export function renderPaperText(
  meta: (PaperMetadataLike & { originalFilename?: unknown }) | null | undefined,
  settings: LegacyPaperSettings,
): string {
  const extras = { originalFilename: typeof meta?.originalFilename === 'string' ? meta.originalFilename : '' };
  const rendered = renderTemplateText(fromLegacyPaperSettings(settings).template, fromPaperMetadata(meta), extras);
  return rendered || renderPaperCitation(meta, settings);
}

/** 보고서 파일명의 본문(정리 전). 비면 빈 문자열(legacy renderFilename이 보고서 제목 등으로 대신한다). */
export function renderReportText(
  context: (ReportContextLike & { originalFilename?: unknown }) | null | undefined,
  settings: { template?: unknown },
): string {
  const extras = { originalFilename: typeof context?.originalFilename === 'string' ? context.originalFilename : '' };
  return renderTemplateText(fromLegacyReportSettings(settings).template, fromReportContext(context), extras);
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
