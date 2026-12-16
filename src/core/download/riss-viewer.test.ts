import { expect, it } from 'vitest';
import { campusPdfId, findRissListViewer, matchesRissThesisLaunch, thesisResourceId } from './riss-viewer';
import type { TabGraph } from '../match/tab-graph';

it.each([
  'https://dcollection.korea.ac.kr/public_resource/pdf/123_456.pdf',
  'https://hanyang.dcollection.net/public_resource/pdf/123_456.pdf',
])('목록에서 연 유일한 대학 PDF만 연결하고 다른 자료나 이전 창은 제외한다 (%s)', (pdf) => {
  const rissThesisDetailUrl =
    'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=abc';
  const launch = 'https://www.riss.kr/search/download/FullTextDownload.do?p_mat_type=be54d9b8bc7cdb09&control_no=abc';
  const graph: TabGraph = {
    parents: { '2': { parent: 1, at: 1000 } },
    tops: { '2': { url: pdf, at: 2000, firstSite: 'riss.kr', firstUrl: launch, firstCampusPdfUrl: pdf } },
  };
  const context = { capturedAt: 1000, rissThesisDetailUrl };
  expect(findRissListViewer(graph, 1, context)).toEqual({ id: 2, url: pdf });
  expect(findRissListViewer(graph, 3, context)).toBeUndefined();
  expect(findRissListViewer(graph, 1, { ...context, capturedAt: 20000 })).toBeUndefined();
  graph.tops['2']!.firstUrl = launch.replace('abc', 'other');
  expect(findRissListViewer(graph, 1, context)).toBeUndefined();
  graph.tops['2']!.firstUrl = launch;
  graph.tops['2']!.url = pdf.replace('/123_', '/124_');
  expect(findRissListViewer(graph, 1, context)).toBeUndefined();
  graph.tops['2']!.url = pdf;
  graph.parents['3'] = { parent: 1, at: 1000 };
  graph.tops['3'] = { ...graph.tops['2']! };
  expect(findRissListViewer(graph, 1, context)).toBeUndefined();
});

it('허용된 dCollection PDF 경로와 자료 번호만 인식한다', () => {
  expect(campusPdfId('https://hanyang.dcollection.net/public_resource/pdf/200000411095_20261216.pdf')).toBe(
    '200000411095',
  );
  expect(
    campusPdfId('https://hanyang.dcollection.net.evil.example/public_resource/pdf/200000411095.pdf'),
  ).toBeUndefined();
  expect(campusPdfId('http://hanyang.dcollection.net/public_resource/pdf/200000411095.pdf')).toBeUndefined();
  expect(campusPdfId('https://hanyang.dcollection.net/other/200000411095.pdf')).toBeUndefined();
});

it('목록에서 누른 학위논문과 원문 창의 RISS 자료 번호가 같을 때만 연결한다', () => {
  const detail = 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=abc';
  const launch = 'https://www.riss.kr/search/download/FullTextDownload.do?p_mat_type=be54d9b8bc7cdb09&control_no=abc';
  expect(matchesRissThesisLaunch(detail, launch)).toBe(true);
  expect(matchesRissThesisLaunch(detail, undefined)).toBe(false);
  expect(matchesRissThesisLaunch(undefined, launch)).toBe(false);
  expect(matchesRissThesisLaunch(detail, launch.replace('abc', 'other'))).toBe(false);
  expect(matchesRissThesisLaunch(detail, launch.replace('www.riss.kr', 'riss.kr.example.com'))).toBe(false);
  expect(matchesRissThesisLaunch(detail, launch.replace('FullTextDownload.do', 'other.do'))).toBe(false);
  expect(matchesRissThesisLaunch(detail, 'invalid')).toBe(false);
});

it('참고문헌이나 다른 식별자 대신 상세의 유일한 UCI에서 앞자리 0을 보존한다', () => {
  const row = '<li class="on"><span class="strong">UCI식별코드</span><div><p>I804:11035-000000033819</p></div></li>';
  const doc = new DOMParser().parseFromString('<p>I804:11035-000000033818</p><ul>' + row + '</ul>', 'text/html');
  expect(thesisResourceId(doc)).toBe('000000033819');
  doc.querySelector('ul')!.append(doc.querySelector('li')!.cloneNode(true));
  expect(thesisResourceId(doc)).toBeUndefined();
});
