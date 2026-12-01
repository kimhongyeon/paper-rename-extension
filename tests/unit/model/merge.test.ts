import { describe, expect, it } from 'vitest';
import { fromSourced, toSourced } from '../../../src/core/model/bib-item';
import { mergeSourced, outranks } from '../../../src/core/model/merge';

describe('mergeSourced (PLAN.md 9.1)', () => {
  const site = toSourced({ type: 'article-journal', title: '사이트 제목', publisher: '학회' }, 'site-adapter', 0.9);
  const og = toSourced({ type: 'webpage', title: 'OG 제목', containerTitle: '학술지' }, 'opengraph', 1);
  const llm = toSourced({ type: 'unknown', title: 'AI 제목', DOI: '10.1/x' }, 'llm', 1);
  const user = toSourced({ type: 'thesis', title: '사용자 제목' }, 'user', 0.1);

  it('순위가 높은 출처가 이기고, 빈 필드는 낮은 출처가 채운다', () => {
    const merged = fromSourced(mergeSourced(og, site));
    expect(merged).toEqual({
      type: 'article-journal',
      title: '사이트 제목',
      publisher: '학회',
      containerTitle: '학술지',
    });
  });

  it('llm은 결정론적 값을 덮어쓰지 않고 빈 필드만 채운다', () => {
    const merged = mergeSourced(site, llm);
    expect(merged.title?.source).toBe('site-adapter');
    expect(merged.DOI).toEqual({ value: '10.1/x', source: 'llm', confidence: 1 });
  });

  it('user는 확신도와 상관없이 최상위다', () => {
    const merged = fromSourced(mergeSourced(site, og, llm, user));
    expect(merged.title).toBe('사용자 제목');
    expect(merged.type).toBe('thesis');
  });

  it('같은 순위면 확신도가 높은 값, 같으면 먼저 있던 값', () => {
    const a = { value: 'a', source: 'bibtex' as const, confidence: 0.5 };
    const b = { value: 'b', source: 'ris' as const, confidence: 0.7 };
    expect(outranks(b, a)).toBe(true);
    expect(outranks({ ...b, confidence: 0.5 }, a)).toBe(false);
  });

  it('toSourced는 빈 값을 빼고 확신도를 0~1로 자른다', () => {
    expect(toSourced({ type: 'unknown', title: '', author: [] }, 'heuristic', 3)).toEqual({
      type: { value: 'unknown', source: 'heuristic', confidence: 1 },
    });
  });
});
