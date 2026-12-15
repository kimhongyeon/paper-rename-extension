import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPaperBackground } from './paper-background';

afterEach(() => vi.unstubAllGlobals());

describe('논문 백그라운드의 서지와 다운로드 검증', () => {
  it('제목과 저자가 없거나 지나치게 긴 저자 목록은 사용하지 않는다', () => {
    const background = createPaperBackground();
    expect(background.hasContextMetadata(null)).toBe(false);
    expect(background.hasContextMetadata({ capturedAt: 1, metadata: { year: '2024' } })).toBe(false);
    expect(
      background.hasContextMetadata({
        capturedAt: 1,
        metadata: { titleMain: '논문', authors: Array(81).fill('저자') },
      }),
    ).toBe(false);
    expect(
      background.hasContextMetadata({
        capturedAt: 1,
        metadata: { titleMain: '논문', authors: Array(50).fill('홍길동'.repeat(6)) },
      }),
    ).toBe(false);
    expect(
      background.hasContextMetadata({ capturedAt: 1, metadata: { titleMain: '논문', authors: ['홍길동', '김영희'] } }),
    ).toBe(true);
  });

  it('다른 확장과 보고서의 다운로드, 확장이 직접 시작한 내보내기는 건너뛴다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createPaperBackground();
    expect(background.isBlacklistedDownload({ byExtensionName: '국가유산 보고서 파일명 정리' })).toBe(true);
    expect(
      background.isPotentialPaperDownload({ url: 'https://www.riss.kr/paper.pdf', byExtensionId: 'our-extension' }),
    ).toBe(false);
    expect(background.isPotentialPaperDownload({ url: 'https://www.riss.kr/paper.pdf' })).toBe(true);
    expect(
      background.isPotentialPaperDownload({ url: 'https://www.riss.kr/citation.ris', filename: 'citation.ris' }),
    ).toBe(false);
  });

  it('Crossref는 빈 서지만 채우고 기존 제목과 저자를 유지한다', () => {
    const background = createPaperBackground();
    const metadata = { titleMain: '원래 제목', authors: ['홍길동'], crossrefFields: ['year'] };
    const changed = background.mergeCrossrefIntoMetadata(metadata, {
      titleMain: '다른 제목',
      authors: ['다른 저자'],
      year: '2024',
      journalName: '고고학보',
    });
    expect(changed).toBe(true);
    expect(metadata).toEqual({
      titleMain: '원래 제목',
      authors: ['홍길동'],
      year: '2024',
      journalName: '고고학보',
      crossrefFields: ['year', 'journalName'],
    });
    expect(background.mergeCrossrefIntoMetadata(metadata, { titleMain: '또 다른 제목' })).toBe(false);
  });

  it('진단 기록은 사용자가 켰을 때만 남기고 긴 값을 잘라 보관한다', () => {
    const background = createPaperBackground();
    background._state.reset();
    expect(background.recordDownloadDiagnostic({ status: 'skipped', downloadItem: { filename: 'a.pdf' } })).toBeNull();
    background._state.setDiagnosticsEnabled(true);
    const result = background.recordDownloadDiagnostic({
      status: 'renamed',
      reason: 'matched',
      downloadItem: { url: 'https://example.org/' + 'a'.repeat(300), filename: 'a'.repeat(200) + '.pdf' },
      suggestedFilename: 'b'.repeat(300),
    });
    expect(result?.download.url).toHaveLength(240);
    expect(result?.download.filename).toHaveLength(180);
    expect(result?.suggestedFilename).toHaveLength(220);
    expect(background._state.recentDiagnostics).toHaveLength(1);
    const done = vi.fn();
    background.clearDownloadDiagnostics(done);
    expect(done).toHaveBeenCalledOnce();
    expect(background._state.recentDiagnostics).toEqual([]);
  });
});
