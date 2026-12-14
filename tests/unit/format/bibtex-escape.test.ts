// 2.14(PLAN.md S14): BibTeX로 내보낼 때 특수 문자를 이스케이프하고, 가져올 때 되돌린다.
import { describe, expect, it } from 'vitest';
import { parseBibtex } from '../../../src/core/extract/standard/citation-export';
import { renderPaperBibtex } from '../../../src/core/format/paper-export';

type Parsed = Record<string, unknown>;
const parse = (text: string) => parseBibtex(text) as Parsed;

const tricky = {
  authors: ['Smith_J', '김영희'],
  titleMain: 'C++ & 100% {중괄호} \\path_x #1 $5 ~ ^',
  journalName: 'R&D 연구 {특집}',
  publisher: '학회 #2',
  year: '2024',
  volume: '3',
  issue: '1',
  pageFirst: '10',
  pageLast: '20',
};

describe('renderBibtex escaping', () => {
  it('값의 특수 문자를 이스케이프해 중괄호가 짝을 이룬다', () => {
    const bib = renderPaperBibtex(tricky);
    expect(bib).toContain('title = {C++ \\& 100\\% \\{중괄호\\} \\textbackslash{}path\\_{}x \\#1 \\$5');
    expect(bib).toContain('journal = {R\\&D 연구 \\{특집\\}}');
    expect(bib).toContain('author = {Smith\\_{}J and 김영희}');
    // 이스케이프하지 않은 중괄호의 깊이가 0으로 끝나고 음수가 되지 않는다.
    let depth = 0;
    for (let i = 0; i < bib.length; i++) {
      if (bib[i] === '\\') {
        i++;
        continue;
      }
      if (bib[i] === '{') depth++;
      if (bib[i] === '}') depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
  });

  it('JabRef에서 숫자·한글 앞과 연속 밑줄이 남도록 구분하고 다시 읽는다', () => {
    const titleMain = 'R&D 100% {test}_1__한글_';
    const bib = renderPaperBibtex({ ...tricky, titleMain });
    expect(bib).toContain('R\\&D 100\\% \\{test\\}\\_{}1\\_{}\\_{}한글\\_{}');
    expect(parse(bib).titleMain).toBe(titleMain);
  });

  it('url은 그대로 두되 중괄호와 역슬래시만 퍼센트 인코딩한다', () => {
    const bib = renderPaperBibtex({ ...tricky, pageUrl: 'https://x.example/a_b?c=1%20&d={e}\\f' });
    expect(bib).toContain('url = {https://x.example/a_b?c=1%20&d=%7Be%7D%5Cf}');
  });
});

describe('BibTeX round trip', () => {
  it('내보낸 것을 다시 가져오면 같은 값이 나온다', () => {
    const parsed = parse(renderPaperBibtex(tricky));
    expect(parsed.titleMain).toBe(tricky.titleMain);
    expect(parsed.journalName).toBe(tricky.journalName);
    expect(parsed.publisher).toBe(tricky.publisher);
    expect(parsed.authors).toEqual(tricky.authors);
    expect(parsed.year).toBe('2024');
    expect(parsed.pageFirst).toBe('10');
    expect(parsed.pageLast).toBe('20');
  });

  it('다른 도구가 만든 이스케이프도 되돌린다', () => {
    const parsed = parse(
      '@article{k, title = {{Deep} Learning \\& 50\\% of \\{data\\} \\textbackslash{} end}, journal = {J\\_X}, year = {2020}}',
    );
    expect(parsed.titleMain).toBe('Deep Learning & 50% of {data} \\ end');
    expect(parsed.journalName).toBe('J_X');
    expect(parsed.year).toBe('2020');
  });
});
