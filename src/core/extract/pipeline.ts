// 추출기 실행과 병합 (PLAN.md 10.1, 4.1).
// - 추출기 하나가 실패해도(예외) 나머지는 돈다. 실패는 결과의 runs에 남는다.
// - 병합은 core/model/merge의 순위로 한다(출처 순위 → 확신도). 순위와 확신도가 모두 같으면 출처 이름 순으로 정해,
//   추출기 목록의 순서를 바꿔도 결과가 같다(지금 legacy metadata는 "나중에 실행된 것이 덮어쓰기"라 순서에 묻혀 있다).
// - 한 출처에는 추출기 하나만 둔다. 같은 출처의 추출기가 둘이면 그 둘의 동점은 목록 순서에 기대게 되므로 받지 않는다(예외).
import { fromSourced, type BibItem, type SourcedBibItem } from '../model/bib-item';
import { mergeSourced } from '../model/merge';
import type { ExtractInput, Extractor, ExtractorRun } from './types';

export interface ExtractResult {
  /** 필드마다 이긴 값과 그 출처 */
  sourced: SourcedBibItem;
  /** 출처를 뗀 서지(type이 없으면 'unknown') */
  item: BibItem;
  runs: ExtractorRun[];
}

function errorMessage(error: unknown): string {
  return String((error as { message?: unknown })?.message ?? error).slice(0, 200);
}

export function runExtractors(input: ExtractInput, extractors: readonly Extractor[]): ExtractResult {
  const ids = extractors.map((extractor) => extractor.id);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) throw new Error(`같은 출처의 추출기가 둘 이상이다: ${duplicate}`);
  const outputs: Array<{ id: Extractor['id']; item: SourcedBibItem }> = [];
  const runs: ExtractorRun[] = [];
  for (const extractor of extractors) {
    try {
      const item = extractor.extract(input) || {};
      outputs.push({ id: extractor.id, item });
      runs.push({ id: extractor.id, fields: Object.keys(item).filter((key) => item[key as keyof SourcedBibItem]) });
    } catch (error) {
      runs.push({ id: extractor.id, fields: [], error: errorMessage(error) });
    }
  }
  // 같은 순위·확신도일 때의 결과가 목록 순서에 기대지 않도록 출처 이름 순으로 합친다(mergeSourced는 먼저 있던 값을 남긴다).
  const ordered = [...outputs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const sourced = mergeSourced(...ordered.map((output) => output.item));
  return { sourced, item: fromSourced(sourced), runs };
}
