// 테스트 전용(3.12). 지운 legacy 논문 citation 모듈의 이름 그대로 core를 부른다(규칙은 없다).
import { presetFromLegacyPaper, normalizeLegacyPaperSettings } from '../../src/core/config/legacy-settings';
import { formatAuthors } from '../../src/core/format/authors';
import { wrapFromBracketMode } from '../../src/core/format/legacy-template';
import { renderPaperPresetCitation } from '../../src/core/format/render';
import { fieldValue } from '../../src/core/format/template';
import { fromPaperMetadata, namesFrom, type PaperMetadataLike } from '../../src/core/model/convert';

type Settings = Record<string, unknown>;

export function joinAuthors(authors: unknown): string {
  return formatAuthors(namesFrom(authors));
}

/** 전체 인용문: legacy 설정 → 마이그레이션과 같은 변환 → 프리셋의 인용문 */
export function renderFullCitation(meta: PaperMetadataLike, settings?: Settings): string {
  const active = normalizeLegacyPaperSettings(settings);
  return renderPaperPresetCitation(meta, presetFromLegacyPaper(active, active).template);
}

export function titleText(meta: PaperMetadataLike, settings: Settings = {}): string {
  const item = fromPaperMetadata(meta);
  const mode = item.type === 'thesis' ? settings.thesisTitleBracketMode : settings.titleBracketMode;
  const wrap = wrapFromBracketMode(mode);
  return fieldValue(item, 'title', wrap ? { wrap } : {});
}

export function journalText(meta: PaperMetadataLike, settings: Settings = {}): string {
  const wrap = wrapFromBracketMode(settings.journalBracketMode);
  return fieldValue(fromPaperMetadata(meta), 'journal', wrap ? { wrap } : {});
}

export function volumeIssueText(meta: PaperMetadataLike): string {
  return fieldValue(fromPaperMetadata(meta), 'volumeIssue');
}
