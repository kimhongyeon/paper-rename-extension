import assert from 'node:assert/strict';
import { it, vi } from 'vitest';
import {
  detectSourceFromDocument,
  isAcademicMainPage,
  detectSource,
  isAcademicListPage,
  pathSignatureSource,
} from './paper-source';

it('dCollection detectSource detects dCollection urls', () => {
  assert.equal(
    detectSource('https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=000001234567'),
    'dCollection',
  );
  assert.equal(
    detectSource('https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568'),
    'dCollection',
  );
});

it('kci unified search result page is treated as a list page', () => {
  assert.ok(
    isAcademicListPage(
      'https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci?searchText=%EC%A0%9C%EC%B2%A0%EC%9C%A0%EC%A0%81',
    ),
  );
  assert.ok(
    !isAcademicListPage(
      'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART002729695',
    ),
  );
});

it('kci search pages are treated as list pages', () => {
  assert.ok(isAcademicListPage('https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereSearch.kci?query=x'));
  assert.ok(
    !isAcademicListPage(
      'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART002729695',
    ),
  );
});

it('detectSource recognizes viewer and print pages on known hosts', () => {
  assert.equal(detectSource('https://www.kiss.kstudy.com/Viewer/Pdf/12345'), 'KISS');
  assert.equal(detectSource('https://www.dbpia.co.kr/pdf/inner?nodeId=NODE1'), 'DBpia');
  assert.equal(detectSource('https://www.earticle.net/Article/Print/338888'), 'eArticle');
});

it('KCI detail pages are not mistaken for search lists', () => {
  const detail =
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003168264';
  assert.equal(isAcademicListPage(detail), false);
  assert.equal(isAcademicListPage('https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci'), true);
  assert.equal(isAcademicListPage('https://www.riss.kr/search/detail/DetailView.do?control_no=1'), false);
  assert.equal(isAcademicListPage('https://www.riss.kr/search/Search.do?query=x'), true);
});

it('opaque proxies are recognised by distinctive academic paths', () => {
  assert.equal(pathSignatureSource('https://lib.any-univ.ac.kr/search/detail/DetailView.do?control_no=1'), 'RISS');
  assert.equal(
    pathSignatureSource('https://lib.any-univ.ac.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci'),
    'KCI',
  );
  assert.equal(pathSignatureSource('https://www.example.com/blog/post'), '');
  assert.equal(pathSignatureSource('https://news.example.com/news/detail/article/123'), '');
  assert.equal(
    pathSignatureSource('https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://www.riss.kr/search/detail/DetailView.do'),
    'RISS',
  );
});
it('주소와 문서가 없거나 손상되면 출처를 추정하지 않는다', () => {
  assert.equal(isAcademicMainPage(null), false);
  assert.equal(isAcademicMainPage('bad'), false);
  assert.equal(isAcademicListPage(undefined), false);
  assert.equal(pathSignatureSource(null), '');
  assert.equal(detectSourceFromDocument(null), 'unknown');
  try {
    vi.stubGlobal('location', { href: 'https://snu.dcollection.net/' });
    assert.equal(detectSource(), 'dCollection');
    vi.stubGlobal('location', undefined);
    assert.equal(detectSource(), 'unknown');
  } finally {
    vi.unstubAllGlobals();
  }
});
