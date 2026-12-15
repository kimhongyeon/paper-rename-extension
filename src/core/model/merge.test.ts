import { describe, expect, it } from 'vitest';
import { fromSourced, toSourced } from './bib-item';
import { mergeSourced, outranks, SOURCE_RANK } from './merge';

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

  it('4.1: 순위는 10.1의 순서와 같다', () => {
    const order = [
      'user',
      'bibtex',
      'site-adapter',
      'highwire',
      'json-ld',
      'dublin-core',
      'coins',
      'table-label',
      'opengraph',
      'heuristic',
      'crossref',
      'llm',
    ] as const;
    for (let i = 1; i < order.length; i++) {
      expect(SOURCE_RANK[order[i - 1]!]).toBeGreaterThan(SOURCE_RANK[order[i]!]);
    }
    expect(SOURCE_RANK.ris).toBe(SOURCE_RANK.bibtex);
  });

  it('4.1: crossref는 페이지에서 얻은 어떤 값도 덮어쓰지 않고 빈 칸만 채운다', () => {
    const crossref = toSourced(
      { type: 'article-journal', title: 'English Title', containerTitle: 'Journal' },
      'crossref',
      1,
    );
    for (const source of ['heuristic', 'opengraph', 'table-label', 'highwire'] as const) {
      const page = toSourced({ type: 'article-journal', title: '한글 제목' }, source, 0.1);
      const merged = mergeSourced(page, crossref);
      expect(merged.title?.value).toBe('한글 제목');
      expect(merged.containerTitle?.source).toBe('crossref');
    }
  });

  it("4.1: 자료 유형을 모르는 값('unknown')은 순위가 높아도 아는 유형을 지우지 않고, 아는 유형은 'unknown'을 바꾼다", () => {
    const unknownHigh = toSourced({ type: 'unknown', title: '제목' }, 'bibtex', 1);
    const thesisLow = toSourced({ type: 'thesis' }, 'highwire', 0.5);
    expect(mergeSourced(unknownHigh, thesisLow).type?.value).toBe('thesis');
    expect(mergeSourced(thesisLow, unknownHigh).type?.value).toBe('thesis');
    // 아는 유형끼리는 순위대로
    const articleHigh = toSourced({ type: 'article-journal' }, 'bibtex', 1);
    expect(mergeSourced(thesisLow, articleHigh).type?.value).toBe('article-journal');
  });

  it('4.2: 부제는 제목을 낸 출처를 따른다(다른 출처의 부제를 붙이지 않는다)', () => {
    const highwire = toSourced({ type: 'unknown', title: '고구려 산성' }, 'highwire', 0.9);
    const dc = toSourced({ type: 'unknown', title: '다른 제목', subtitle: '다른 부제' }, 'dublin-core', 0.9);
    const merged = fromSourced(mergeSourced(dc, highwire));
    expect(merged.title).toBe('고구려 산성');
    expect(merged.subtitle).toBeUndefined();
    const withSub = toSourced({ type: 'unknown', title: '고구려 산성', subtitle: '축조 기법' }, 'highwire', 0.9);
    expect(fromSourced(mergeSourced(withSub, dc))).toMatchObject({ title: '고구려 산성', subtitle: '축조 기법' });
    // 제목을 낸 출처가 없으면 부제도 없다
    const onlySub = { subtitle: { value: '홀로 부제', source: 'opengraph' as const, confidence: 1 } };
    expect(mergeSourced(onlySub).subtitle).toBeUndefined();
  });

  it('4.3: 학위논문의 발행기관·학과·학위는 학위논문임을 알아본 출처를 따른다(사용자 값은 그래도 이긴다)', () => {
    const highwire = toSourced({ type: 'unknown', title: '읍성', publisher: '한국대학교 대학원' }, 'highwire', 0.9);
    const table = toSourced(
      { type: 'thesis', publisher: '한국대학교', department: '사학과', genre: '석사학위논문' },
      'table-label',
      0.6,
    );
    expect(fromSourced(mergeSourced(highwire, table))).toMatchObject({
      type: 'thesis',
      title: '읍성',
      publisher: '한국대학교',
      department: '사학과',
    });
    // 학위논문 출처에 발행기관이 없으면 다른 출처가 채운다
    const noInstitution = toSourced({ type: 'thesis', genre: '석사학위논문' }, 'table-label', 0.6);
    expect(fromSourced(mergeSourced(highwire, noInstitution)).publisher).toBe('한국대학교 대학원');
    // 학위논문이 아니면 순위대로
    const article = toSourced({ type: 'unknown', publisher: '표 발행처' }, 'table-label', 0.6);
    expect(fromSourced(mergeSourced(highwire, article)).publisher).toBe('한국대학교 대학원');
    const userEdit = toSourced({ type: 'unknown', publisher: '고친 기관' }, 'user', 1);
    expect(fromSourced(mergeSourced(highwire, table, userEdit)).publisher).toBe('고친 기관');
  });

  it('toSourced는 빈 값을 빼고 확신도를 0~1로 자른다', () => {
    expect(toSourced({ type: 'unknown', title: '', author: [] }, 'heuristic', 3)).toEqual({
      type: { value: 'unknown', source: 'heuristic', confidence: 1 },
    });
  });
});

it('없는 출처와 빈 후보는 이전 제목을 지우지 않는다', () => {
  const item = toSourced({ type: 'unknown', title: '원제' }, 'highwire', 1);
  expect(mergeSourced(null, item, undefined, { title: undefined })).toEqual(item);
});
