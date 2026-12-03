// 5.5: 학습한 어댑터는 같은 사이트의 다른 논문 페이지에서도 읽고(한 페이지에서 배워 다른 페이지에 쓴다),
// 사이트가 넣은 메타 태그를 덮지 않으며, 다른 호스트에서는 쓰지 않는다.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPaperMetadata } from '../../../src/core/extract/paper-document';
import { SOURCE_RANK } from '../../../src/core/model/merge';
import { setPageUserAdapter } from '../../../src/core/sites/user-adapter-store';

const HOST = 'journal.hanbit.example.org';
const URL_B = `https://${HOST}/article/view?id=90551`;
const page = (name: string, extraHead = '') =>
  new DOMParser().parseFromString(
    fs.readFileSync(`tests/fixtures/learn/${name}.html`, 'utf8').replace('</head>', `${extraHead}</head>`),
    'text/html',
  );

// journal-a.html에서 배운 것
const LEARNED = {
  fields: {
    title: [{ selector: 'h2.paper-heading' }],
    subtitle: [{ selector: 'p.paper-subheading' }],
    author: [{ selector: 'ul.writer-list span.writer-name', all: true }],
  },
  labels: { 간행물: 'containerTitle' },
};

afterEach(() => setPageUserAdapter('', null));

describe('학습한 어댑터로 읽기(5.5)', () => {
  it('배우기 전: 사이트 이름을 제목으로, 저자·학술지는 비어 있다', () => {
    const meta = extractPaperMetadata(page('journal-b'), URL_B);
    expect(meta.titleMain).toBe('한빛학회 전자저널');
    expect(meta.authors).toEqual([]);
    expect(meta.journalName).toBe('');
  });

  it('A에서 배운 어댑터로 B의 서지를 읽는다(선택자·표 라벨)', () => {
    setPageUserAdapter(HOST, LEARNED);
    const meta = extractPaperMetadata(page('journal-b'), URL_B);
    expect(meta).toMatchObject({
      titleMain: '고려 시대 사찰 기와의 편년 연구',
      titleSub: '',
      authors: ['박지훈'],
      journalName: '한빛사학',
      year: '2023',
      pageFirst: '101',
    });
  });

  it('사이트가 넣은 citation_* 메타 태그를 덮지 않는다(빈 칸만 채운다)', () => {
    setPageUserAdapter(HOST, LEARNED);
    const meta = extractPaperMetadata(
      page('journal-b', '<meta name="citation_title" content="메타 태그의 제목">'),
      URL_B,
    );
    expect(meta.titleMain).toBe('메타 태그의 제목');
    expect(meta.authors).toEqual(['박지훈']);
    expect(SOURCE_RANK['user-adapter']).toBeLessThan(SOURCE_RANK['dublin-core']);
    expect(SOURCE_RANK['user-adapter']).toBeGreaterThan(SOURCE_RANK.opengraph);
  });

  it('다른 호스트(하위 도메인·프록시 호스트 포함)에서는 쓰지 않는다', () => {
    setPageUserAdapter(HOST, LEARNED);
    for (const url of [
      'https://other.example.org/article/view?id=90551',
      `https://sub.${HOST}/article/view?id=90551`,
      'https://journal-hanbit-example-org.proxy.example.ac.kr/article/view?id=90551',
    ]) {
      expect(extractPaperMetadata(page('journal-b'), url).titleMain, url).toBe('한빛학회 전자저널');
    }
  });

  it('검사에 걸리는 어댑터는 두지 않는다', () => {
    setPageUserAdapter(HOST, { fields: { title: [{ selector: 'h2', pattern: '(.+)+$' }] } });
    expect(extractPaperMetadata(page('journal-b'), URL_B).titleMain).toBe('한빛학회 전자저널');
  });

  it('"권호" 칸 하나를 권으로 배워도 권·호를 나눠 읽는다(통째로 넣어 표 라벨 값을 덮지 않는다)', () => {
    setPageUserAdapter(HOST, { ...LEARNED, labels: { ...LEARNED.labels, 권호: 'volume' } });
    expect(extractPaperMetadata(page('journal-b'), URL_B)).toMatchObject({ volume: '14', issue: '1' });
  });
});
