// 논문 팝업의 .bib·.ris 내보내기 (PLAN.md 3.4). legacy 메타데이터를 정리(normalizeMetadata)해 BibItem으로 바꾼 뒤
// core/format/bibliography로 그린다. 4단계에서 추출 결과가 처음부터 BibItem이 되면 정리 단계는 빠진다.
import { fromPaperMetadata, type PaperMetadataLike } from '../model/convert';
import * as legacyMetadata from '../../legacy/paper/metadata';
import { renderBibtex, renderRis } from './bibliography';

const metadata = legacyMetadata as unknown as { normalizeMetadata(meta: unknown): PaperMetadataLike };

export function renderPaperBibtex(meta: unknown): string {
  return renderBibtex(fromPaperMetadata(metadata.normalizeMetadata(meta)));
}

export function renderPaperRis(meta: unknown): string {
  return renderRis(fromPaperMetadata(metadata.normalizeMetadata(meta)));
}
