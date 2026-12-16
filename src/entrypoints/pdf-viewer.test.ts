import { expect, it, vi } from 'vitest';
import viewer from './pdf-viewer';
it('일반 페이지에서는 주소를 노출하지 않고 PDF 문서만 반환한다', () => {
  expect(viewer.main()).toBeNull();
  const content = vi.spyOn(document, 'contentType', 'get').mockReturnValue('application/pdf');
  try {
    expect(viewer.main()).toBe(location.href);
  } finally {
    content.mockRestore();
  }
});
