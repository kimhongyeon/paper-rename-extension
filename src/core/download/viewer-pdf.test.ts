import { it, expect } from 'vitest';
import { matchesCollectionViewer, viewerKey, viewerSuggestion, collectionViewerId } from './viewer-pdf';

const url = 'https://scholar.dcollection.net/public_resource/pdf/000001_20261214.pdf';
it('상세 페이지와 원문의 출처와 자료 번호를 모두 대조한다', () => {
  const page = 'https://scholar.dcollection.net/srch/srchDetail/000001';
  expect(matchesCollectionViewer(page, url)).toBe(true);
  expect(matchesCollectionViewer(page + '?searchWhere1=all', url)).toBe(true);
  expect(matchesCollectionViewer(page + '2', url)).toBe(false);
  expect(matchesCollectionViewer(page, url.replace('scholar', 'other'))).toBe(false);
  expect(matchesCollectionViewer(page.replace('scholar.', 'bad'), url.replace('scholar.', 'bad'))).toBe(false);
});
it('최근 요청과 같은 PDF에만 안전한 미리보기 경로를 제안한다', () => {
  const pending = { time: Date.now(), filename: '논문/시험.pdf' };
  expect(viewerSuggestion(pending, 'application/pdf')).toEqual({
    filename: pending.filename,
    conflictAction: 'uniquify',
  });
  expect(viewerSuggestion(pending, 'text/html')).toBeNull();

  expect(viewerSuggestion({ ...pending, time: 0 }, 'application/pdf')).toBeNull();
  expect(viewerSuggestion({ ...pending, filename: '../시험.pdf' }, 'application/pdf')).toBeNull();
});

it('원문 주소별로 구분하며 원래 주소를 키에 남기지 않는다', async () => {
  expect(await viewerKey(url)).not.toEqual(await viewerKey(url + 'x'));
  expect(await viewerKey(url)).not.toContain('dcollection');
});

it('잘못된 뷰어 주소와 상세 페이지 주소는 무시한다', () => {
  expect(collectionViewerId('invalid')).toBeUndefined();
  expect(matchesCollectionViewer('invalid', 'https://test.dcollection.net/public_resource/pdf/123.pdf')).toBe(false);
});
