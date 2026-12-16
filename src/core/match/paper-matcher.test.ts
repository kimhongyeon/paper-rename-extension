import { describe, expect, it } from 'vitest';
import { createContextStore, type ContextEntry } from './context-store';
import { createPaperMatcher, KNOWN_HOST_PATTERNS } from './paper-matcher';
import { setAllowedSites } from '../sites/site-policy';

const paper: ContextEntry = {
  tabId: 1,
  frameId: 0,
  context: {
    capturedAt: 1000,
    pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?id=1',
    downloadUrl: 'https://www.riss.kr/files/paper.pdf',
    metadata: { titleMain: '한국 고고학 연구' },
  },
};

function setup() {
  const store = createContextStore(60_000);
  store.pendingContexts = [paper];
  const matcher = createPaperMatcher(store, {
    hasContextMetadata: (context) => Boolean(context?.metadata?.titleMain),
    knownHostPatterns: KNOWN_HOST_PATTERNS,
    extractDcollectionId: () => '',
    filenameFromUrl: (url) => String(url).split('/').pop() ?? '',
  });
  return { store, ...matcher };
}

describe('다운로드와 논문 탭 연결', () => {
  it('뷰어 다운로드는 활성 탭의 최신 서지만 연결하고 다른 탭의 서지는 사용하지 않는다', () => {
    const { store, selectContextMatch } = setup();
    const earlier = { ...paper, context: { ...paper.context, capturedAt: 1000 } };
    const latest = { ...paper, tabId: 2, context: { ...paper.context, capturedAt: 1500 } };
    store.pendingContexts = [earlier, latest];
    const download = { url: 'https://files.example.org/document.pdf', referrer: 'https://viewer.example.org/viewer' };
    expect(selectContextMatch(download, 2000, { activeTabIds: [1, 2] })?.entry).toBe(latest);
    expect(selectContextMatch(download, 2000, { activeTabIds: [1] })?.entry).toBe(earlier);
    expect(selectContextMatch(download, 2000, { activeTabIds: [3] })).toBeNull();
  });

  it('명시된 출처와 활성 탭을 검사한다', () => {
    const matcher = setup();
    expect(matcher.hasExplicitContextMatch(null, null)).toBe(false);
    expect(matcher.hasExplicitContextMatch(paper.context, { url: paper.context.downloadUrl })).toBe(true);
    expect(matcher.isActiveTabEntry(paper, { activeTabIds: [2] })).toBe(false);
    expect(matcher.isActiveTabEntry({ ...paper, tabId: -1 }, { activeTabIds: [] })).toBe(true);
    expect(matcher.referrerFitsContext(paper, { referrer: paper.context.pageUrl })).toBe(true);
    expect(matcher.referrerFitsContext(paper, { referrer: 'https://www.kci.go.kr/' })).toBe(true);
    expect(matcher.referrerFitsContext(paper, { referrer: 'https://other.example/' })).toBe(false);
  });

  it('다운로드 주소나 이전 문맥이 빠져도 논문 번호와 경과 시간을 안전하게 계산한다', () => {
    const { contextScore, contextAge, isFreshContextEntry, itemIdForDownload } = setup();
    expect(itemIdForDownload({})).toBe('');
    expect(contextScore(paper, {}, 2000)).toBe(3);
    expect(contextAge(null, 2000)).toBe(2000);
    expect(isFreshContextEntry(null, 6000)).toBe(false);
  });

  it('호스트 패턴 설정이 빠지면 같은 학술 사이트라는 근거를 만들지 않는다', () => {
    const matcher = createPaperMatcher(createContextStore(60_000), {
      hasContextMetadata: () => true,
      knownHostPatterns: undefined as unknown as readonly RegExp[],
      extractDcollectionId: () => '',
      filenameFromUrl: () => '',
    });
    expect(matcher.sameKnownPaperHost('https://www.riss.kr/a', 'https://www.riss.kr/b')).toBe(false);
  });

  it('주소가 없는 다운로드 탭을 뷰어 주소로 찾아낸다', () => {
    const { store, resolveDownloadTabId, withResolvedTab, withFocusedTab } = setup();
    store.graph.tops['2'] = {
      url: 'https://example.org/file.pdf',
      at: 3000,
      firstUrl: 'https://example.org/file.pdf',
      firstSite: 'example.org',
    };
    expect(resolveDownloadTabId(null)).toBe(-1);
    expect(resolveDownloadTabId({ tabId: 7 })).toBe(7);
    expect(resolveDownloadTabId({ url: 'https://example.org/file.pdf' })).toBe(2);
    expect(withResolvedTab({ url: 'https://example.org/file.pdf' })).toMatchObject({ tabId: 2, tabIdResolved: true });
    expect(withFocusedTab({ referrer: 'https://example.org/' }, {})).toEqual({ referrer: 'https://example.org/' });
  });

  it('다른 곳으로 이동한 탭의 이전 서지를 새 다운로드에 사용하지 않는다', () => {
    const { store, navigatedAwayFrom } = setup();
    store.graph.tops['1'] = {
      url: 'https://other.example/',
      at: 2000,
      firstSite: 'riss.kr',
      firstUrl: paper.context.pageUrl!,
    };
    expect(navigatedAwayFrom(null, null)).toBe(false);
    expect(navigatedAwayFrom(paper, { tabId: 1 })).toBe(true);
    expect(navigatedAwayFrom(paper, { tabId: 1, referrer: paper.context.pageUrl })).toBe(false);
    expect(navigatedAwayFrom(paper, { tabId: 1, referrer: 'https://other.example/' })).toBe(true);
  });

  it('시간이 지난 자식 탭이 다른 사이트로 이동했는지 판단한다', () => {
    const { store, childStayedOnViewer, childLooksLikeViewer } = setup();
    store.graph.tops['2'] = {
      url: 'https://other.example/',
      at: 20_000,
      firstSite: 'riss.kr',
      firstUrl: 'https://www.riss.kr/viewer',
    };
    expect(childStayedOnViewer({ tabId: 2 }, { at: 1000 })).toBe(false);
    store.graph.tops['2']!.hidden = true;
    expect(childStayedOnViewer({ tabId: 2, referrer: 'https://www.riss.kr/' }, { at: 1000 })).toBe(true);
    expect(childStayedOnViewer({ tabId: 2, referrer: 'https://other.example/' }, { at: 1000 })).toBe(false);
    store.graph.tops['2']!.firstUrl = 'https://www.riss.kr/search/';
    expect(childLooksLikeViewer({ tabId: 2 }, paper)).toBe(true);
    store.graph.tops['2']!.firstUrl = 'invalid';
    expect(childLooksLikeViewer({ tabId: 2 }, paper)).toBe(false);
  });

  it('다운로드의 논문 번호가 다르면 같은 탭이어도 기존 서지를 거부한다', () => {
    const { contextScore, selectContextMatch, store } = setup();
    const entry = {
      ...paper,
      context: { ...paper.context, pageUrl: 'https://www.kci.go.kr/article?artiId=ART1234567' },
    };
    store.pendingContexts = [entry];
    const download = { tabId: 1, url: 'https://www.kci.go.kr/download?artiId=ART9876543' };
    expect(contextScore(entry, download, 2000)).toBe(-100);
    expect(selectContextMatch(download, 2000)).toBeNull();
    expect(contextScore(null, download, 2000)).toBe(0);
    expect(contextScore(entry, null, 2000)).toBe(0);
  });

  it('자식 뷰어의 출처를 보며 탭이 숨겨진 경우와 같은 사이트 이동을 판별한다', () => {
    const { store, childStayedOnViewer, childLooksLikeViewer } = setup();
    store.graph.tops['3'] = {
      url: 'https://example.org/page2',
      firstUrl: 'https://example.org/viewer',
      firstSite: 'example.org',
      at: 20_000,
    };
    expect(childStayedOnViewer({ tabId: 3 }, { at: 1000 })).toBe(true);
    expect(childLooksLikeViewer({ tabId: 3 }, paper)).toBe(true);
    store.graph.tops['3'] = { url: '', firstUrl: '', firstSite: '', at: 20_000, hidden: true };
    expect(childStayedOnViewer({ tabId: 3 }, { at: 1000 })).toBe(true);
    expect(childLooksLikeViewer({ tabId: 3 }, paper)).toBe(true);
  });

  it('두 단계로 열린 원문 뷰어는 직접 열린 뷰어보다 탭 연결 점수를 낮게 준다', () => {
    const { store, contextScore } = setup();
    const viewer = 'https://www.riss.kr/viewer/document';
    store.graph.parents['2'] = { parent: 1, at: 1100 };
    store.graph.parents['3'] = { parent: 2, at: 1200 };
    for (const id of ['2', '3']) {
      store.graph.tops[id] = { url: viewer, firstUrl: viewer, firstSite: 'riss.kr', at: 1200 };
    }
    const download = { url: 'https://www.riss.kr/files/other.pdf' };
    const direct = contextScore(paper, { ...download, tabId: 2 }, 1500);
    const indirect = contextScore(paper, { ...download, tabId: 3 }, 1500);
    expect(indirect).toBe(direct - 2);
  });

  it('등록되지 않은 사이트에서도 자식 페이지가 부모와 같은 사이트인지 확인한다', () => {
    const { store, childLooksLikeViewer } = setup();
    const entry = { ...paper, context: { ...paper.context, pageUrl: 'https://archive.example.org/paper/1' } };
    store.graph.tops['2'] = {
      url: 'https://archive.example.org/reading/1',
      firstUrl: 'https://archive.example.org/reading/1',
      firstSite: 'example.org',
      at: 2000,
    };
    expect(childLooksLikeViewer({ tabId: 2, url: 'https://cdn.example.org/document.bin' }, entry)).toBe(true);
    store.graph.tops['2']!.firstUrl = 'https://unrelated.example.net/reading/1';
    expect(childLooksLikeViewer({ tabId: 2, url: 'https://cdn.example.org/document.bin' }, entry)).toBe(false);
  });

  it('허용한 외부 뷰어는 논문을 읽은 뒤 직접 연 경우에만 부모 서지를 연결한다', () => {
    setAllowedSites([{ origin: 'https://reader.example.org', kind: 'site' }]);
    const { store, selectContextMatch } = setup();
    const viewer = 'https://reader.example.org/viewer/123';
    store.graph.tops['1'] = {
      url: paper.context.pageUrl!,
      firstUrl: paper.context.pageUrl!,
      firstSite: 'riss.kr',
      at: 1000,
    };
    store.graph.tops['2'] = { url: viewer, firstUrl: viewer, firstSite: 'example.org', at: 1200 };
    const download = {
      tabId: 2,
      referrer: viewer,
      url: 'https://reader.example.org/file/123.pdf',
      mime: 'application/pdf',
    };
    expect(selectContextMatch(download, 1500)).toBeNull();
    store.graph.parents['2'] = { parent: 1, at: 900 };
    expect(selectContextMatch(download, 1500)).toBeNull();
    store.graph.parents['2'] = { parent: 1, at: 1100 };
    expect(selectContextMatch(download, 1500)?.entry).toBe(paper);
    store.graph.tops['2']!.url = 'https://reader.example.org/another-page';
    expect(selectContextMatch(download, 1500)).toBeNull();
  });

  it('상세 화면 밖에서는 다운로드 주소가 명확히 일치하는 경우에만 서지를 연결한다', () => {
    const { store, selectContextMatch } = setup();
    const work = 'https://www.academia.edu/150000001/Archaeology';
    const file = 'https://www.academia.edu/attachments/131000001/download_file';
    const entry = { ...paper, context: { ...paper.context, pageUrl: work, downloadUrl: file } };
    store.pendingContexts = [entry];
    expect(selectContextMatch({ url: file, referrer: 'https://independent.academia.edu/Scholar' }, 2000)?.entry).toBe(
      entry,
    );
    expect(
      selectContextMatch(
        {
          url: 'https://www.academia.edu/attachments/other/download_file',
          referrer: 'https://independent.academia.edu/Scholar',
        },
        2000,
      ),
    ).toBeNull();
  });

  it('연구자 프로필에서 받은 파일은 논문 번호가 일치할 때만 해당 서지와 연결한다', () => {
    const { store, selectContextMatch } = setup();
    const entry = {
      ...paper,
      context: {
        ...paper.context,
        pageUrl: 'https://www.researchgate.net/publication/384279905_Archaeology',
        downloadUrl: undefined,
      },
    };
    store.pendingContexts = [entry];
    const profile = 'https://www.researchgate.net/profile/Researcher';
    const download = (id: string) => ({
      referrer: profile,
      url: `https://www.researchgate.net/publication/${id}_Archaeology/links/file.pdf`,
    });
    expect(selectContextMatch(download('384279905'), 2000)?.entry).toBe(entry);
    expect(selectContextMatch(download('378913807'), 2000)).toBeNull();
    store.pendingContexts = [{ ...entry, context: { ...entry.context, pageUrl: 'https://www.researchgate.net/' } }];
    expect(selectContextMatch(download('384279905'), 2000)).toBeNull();
  });

  it('논문 페이지에서 PDF 자체로 이동하면 기존 서지를 유지한다', () => {
    const { store, navigatedAwayFrom, withResolvedTab, contextIdForEntry } = setup();
    store.graph.tops['1'] = {
      url: paper.context.downloadUrl!,
      at: 2000,
      firstSite: 'riss.kr',
      firstUrl: paper.context.pageUrl!,
    };
    const download = { tabId: 1, url: paper.context.downloadUrl };
    expect(navigatedAwayFrom(paper, download)).toBe(false);
    expect(withResolvedTab(download)).toBe(download);
    expect(contextIdForEntry(null)).toBe('');
  });
});
