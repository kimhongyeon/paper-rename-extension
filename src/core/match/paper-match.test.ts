// 4.9(PLAN.md 10.4): 리서치게이트 논문 번호. 한 화면에 다른 논문의 "Download" 링크가 여럿 있어서(V12),
// 다운로드 주소와 화면의 논문 번호가 다르면 그 화면의 서지를 쓰지 않는다(conflictingPaperIds).
import { describe, expect, it } from 'vitest';
import {
  conflictingPaperIds,
  downloadUrlMatches,
  downloadValues,
  extractDcollectionId,
  extractPaperId,
  hostnameOf,
  isDocumentDownload,
  isLikelyViewerDownload,
  normalizeUrl,
  siteKey,
} from './paper-match';

const id = (url: string) => extractPaperId(url, () => '');

describe('다운로드 주소와 파일 판정', () => {
  it('같은 출처의 구체적인 다운로드 경로만 부분 일치를 허용한다', () => {
    expect(downloadUrlMatches('https://example.org/a.pdf', 'https://example.org/a.pdf?download=1')).toBe(true);
    expect(downloadUrlMatches('https://example.org/', 'https://example.org/other.pdf')).toBe(false);
    expect(downloadUrlMatches('https://example.org/a.pdf', 'https://other.example/a.pdf')).toBe(false);
    expect(downloadUrlMatches('bad', 'bad-url')).toBe(false);
  });
  it('파일명과 MIME으로 문서와 뷰어를 판별한다', () => {
    expect(isDocumentDownload(null)).toBe(false);
    expect(isDocumentDownload({ mime: 'application/pdf' })).toBe(true);
    expect(isDocumentDownload({ filename: '보고서.hwpx' })).toBe(true);
    expect(isDocumentDownload({ url: 'https://example.org/file.zip?x=1' })).toBe(true);
    expect(isDocumentDownload({ filename: 'image.png' })).toBe(false);
    expect(isLikelyViewerDownload({ referrer: 'https://example.org/viewer' })).toBe(true);
    expect(downloadValues(null)).toEqual([]);
  });
  it('손상된 인코딩과 주소를 안전하게 처리한다', () => {
    expect(normalizeUrl('%broken')).toBe('%broken');
    expect(normalizeUrl('%E0%A4%A')).toBe('%E0%A4%A');
    expect(normalizeUrl(null)).toBe('');
    expect(hostnameOf('invalid')).toBe('');
    expect(siteKey('https://lib.example.ac.kr/path')).toBe('example.ac.kr');
    expect(siteKey('http://localhost/path')).toBe('localhost');
    expect(siteKey('not-a-url')).toBe('');
  });
  it('dCollection 항목 번호와 다른 종류의 번호를 구분한다', () => {
    expect(extractDcollectionId('https://uos.dcollection.net/search/detail/123456')).toBe('123456');
    expect(extractDcollectionId('https://example.org/search/detail/123456')).toBe('');
    expect(extractDcollectionId("javascript:orgView('123456')")).toBe('123456');
    expect(extractDcollectionId('https://uos.dcollection.net/public_resource/pdf/ABC_1.pdf')).toBe('ABC');
    expect(extractPaperId('https://www.riss.kr/detail?control_no=ABC123', () => '')).toBe('control_no:ABC123');
    expect(extractPaperId('broken?artiId=ART123', () => '')).toBe('ART123');
    expect(conflictingPaperIds('control_no:A', 'control_no:B')).toBe(true);
    expect(conflictingPaperIds('dcollection:A', 'dcollection:B')).toBe(false);
    expect(conflictingPaperIds('control_no:A', 'artiId:B')).toBe(false);
  });
});

describe('리서치게이트 논문 번호', () => {
  it('상세 화면과 전문 링크에서 같은 번호를 읽는다', () => {
    expect(
      id('https://www.researchgate.net/publication/384279905_Deep_learning_methods_for_protein_structure_prediction'),
    ).toBe('researchgate:384279905');
    expect(
      id(
        'https://www.researchgate.net/journal/MedComm-Future-Medicine-2769-6456/publication/384279905_Deep_learning_methods_for_protein_structure_prediction/links/66f2618097a75a4b484328a4/Deep-learning-methods-for-protein-structure-prediction.pdf?origin=publication_detail',
      ),
    ).toBe('researchgate:384279905');
    expect(id('https://www.researchgate.net/publication/384279905_Deep_learning/citations')).toBe(
      'researchgate:384279905',
    );
  });

  it('상대 주소가 풀려 앞에 붙은 /publication/(숫자 아님)은 건너뛴다', () => {
    expect(
      id(
        'https://www.researchgate.net/publication/journal/Biomolecules-2218-273X/publication/378913807_Advances/links/abc/Advances.pdf',
      ),
    ).toBe('researchgate:378913807');
  });

  it('논문이 아닌 화면·다른 사이트에서는 번호가 없다', () => {
    expect(id('https://www.researchgate.net/profile/Some-Person')).toBe('');
    expect(id('https://www.researchgate.net/search/publication?q=x')).toBe('');
    expect(id('https://example.org/publication/123_x')).toBe('');
    // 4.14: 규칙은 어댑터(download.idPath)에 있고 그 사이트 도메인 주소에서만 본다(전과 같다). 학교 프록시 주소에서는 읽지 않는다.
    expect(id('https://www-researchgate-net.proxy.univ.ac.kr/publication/384279905_Deep')).toBe('');
    expect(id('https://researchgate.net.example.org/publication/384279905_Deep')).toBe('');
  });

  it('다른 논문의 다운로드 링크는 화면의 논문과 부딪힌다', () => {
    const page = id('https://www.researchgate.net/publication/384279905_Deep_learning');
    const other = id('https://www.researchgate.net/journal/X/publication/378913807_Advances/links/abc/Advances.pdf');
    const same = id('https://www.researchgate.net/journal/X/publication/384279905_Deep/links/abc/Deep.pdf');
    expect(conflictingPaperIds(other, page)).toBe(true);
    expect(conflictingPaperIds(same, page)).toBe(false);
  });
});

it('dCollection의 빈 주소와 잘못된 상대 주소를 안전하게 판정한다', () => {
  expect(extractDcollectionId(null)).toBe('');
  expect(extractDcollectionId('/search/detail/abc123')).toBe('abc123');
  expect(extractDcollectionId('/unrelated/path')).toBe('');
});

it('교보 스콜라 경로의 논문 번호를 읽고 다른 경로의 번호와 구분한다', () => {
  expect(id('https://scholar.kyobobook.co.kr/article/detail/12345')).toBe('scholar:12345');
  expect(id('https://www.earticle.net/Article/A335000')).toBe('earticle:A335000');
  expect(id('https://scholar.kyobobook.co.kr/search/12345')).toBe('');
  expect(conflictingPaperIds('scholar:12345', 'scholar:54321')).toBe(true);
});

it('식별자 없는 주소나 빈 매개변수는 임의의 논문 번호로 취급하지 않는다', () => {
  expect(hostnameOf(null)).toBe('');
  expect(id('https://example.org/article?control_no=&artiId=')).toBe('');
  expect(id('not-a-url-without-paper-id')).toBe('');
  expect(isDocumentDownload({ finalUrl: '', url: 'https://example.org/download/report.pdf' })).toBe(true);
  expect(isDocumentDownload({ url: 'https://example.org/download/readme.txt' })).toBe(false);
});
