import { describe, expect, it, vi } from 'vitest';
import { createReportMatcher, hostFromUrl, normalizeReportUrl, type ReportEntry } from './report-match';

const now = 100_000;
const entry = (context: ReportEntry['context'], tabId = 1): ReportEntry => ({ context, tabId });
function setup(pendingContexts: ReportEntry[] = []) {
  const state = { pendingContexts };
  const matcher = createReportMatcher(state, {
    contextTtlMs: 30_000,
    eminwonSource: 'eminwon',
    cleanupContexts: vi.fn(),
    hasEminwonUrl: (item) => Boolean(item.url?.includes('e-minwon')),
    hasEminwonTabEvidence: (id) => id === 1,
    filenameFromUrl: (url) => String(url).split('/').pop() ?? '',
  });
  return { state, ...matcher };
}

describe('보고서 다운로드 연결', () => {
  it('주소 오류를 안전하게 처리한다', () => {
    expect(normalizeReportUrl(null)).toBe('');
    expect(normalizeReportUrl('%broken')).toBe('%broken');
    expect(hostFromUrl(null)).toBe('');
    expect(hostFromUrl('file:///a')).toBe('');
    expect(hostFromUrl('https://')).toBe('');
  });

  it('주소, 파일명, 파일 번호와 출처가 맞으면 점수를 더한다', () => {
    const { urlScore } = setup();
    expect(
      urlScore(
        {
          capturedAt: now,
          downloadUrl: 'https://a.example/file.pdf',
          originalFilename: 'file.pdf',
          fileIdx: 'file',
          pageUrl: 'https://a.example/',
        },
        { finalUrl: 'https://a.example/file.pdf', filename: '/tmp/file.pdf' },
      ),
    ).toBe(25);
    expect(urlScore({ capturedAt: now }, null)).toBe(0);
    expect(urlScore({ capturedAt: now, fileTitle: 'report.pdf' }, { filename: '/tmp/report.pdf' })).toBe(4);
  });

  it('오래된 정보는 감점하고 동일 점수에는 더 최근 정보를 고른다', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(now);
      const old = entry({ capturedAt: now - 10_000, downloadUrl: 'https://www.khs.go.kr/file.pdf' });
      const recent = entry({ capturedAt: now - 8_000, downloadUrl: 'https://www.khs.go.kr/file.pdf' });
      const { contextScore, chooseContextEntry, state } = setup([old, recent]);
      const item = { url: 'https://www.khs.go.kr/file.pdf' };
      expect(contextScore(old, item, now)).toBeGreaterThan(0);
      expect(chooseContextEntry(item)).toBe(recent);
      expect(state.pendingContexts).toEqual([old]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('e-minwon 대기는 순서와 수집 시간대로 한 건씩 소비한다', () => {
    const late = entry({ capturedAt: 2, source: 'eminwon', queueBatchId: 'batch', queueOrder: 2 });
    const first = entry({ capturedAt: 1, source: 'eminwon', queueBatchId: 'batch', queueOrder: 1 });
    const same = entry({ capturedAt: 3, source: 'eminwon', queueBatchId: 'batch', queueOrder: 1 });
    const { chooseContextEntry, state } = setup([late, same, first]);
    expect(chooseContextEntry({ url: 'https://e-minwon.go.kr/file' })).toBe(first);
    expect(chooseContextEntry({ tabId: 1 })).toBe(same);
    expect(state.pendingContexts).toEqual([late]);
  });
});

it('주소가 한쪽에 포함된 경우만 관련 점수를 부여한다', () => {
  const { urlScore } = setup();
  const base = 'https://example.org/files/report.pdf';
  expect(urlScore({ capturedAt: now, downloadUrl: base }, { url: base + '?download=1' })).toBeGreaterThanOrEqual(8);
  expect(urlScore({ capturedAt: now, downloadUrl: base + '?download=1' }, { url: base })).toBeGreaterThanOrEqual(8);
  expect(urlScore({ capturedAt: now, downloadUrl: base }, { url: 'https://unrelated.org/other.pdf' })).toBe(0);
});

it('오래된 보고서 정보와 무관한 다운로드는 연결하지 않는다', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(now);
    const context = entry({ capturedAt: now - 31_000, downloadUrl: 'https://www.khs.go.kr/file.pdf' });
    const { contextScore, chooseContextEntry, state } = setup([context]);
    expect(contextScore(context, { url: 'https://www.khs.go.kr/file.pdf' }, now)).toBeGreaterThan(0);
    expect(chooseContextEntry({ url: 'https://example.org/unrelated.pdf' })).toBeNull();
    expect(state.pendingContexts).toEqual([context]);
  } finally {
    vi.useRealTimers();
  }
});

it('e-minwon 순서가 없으면 수집 시간이 빠른 순서대로 연결한다', () => {
  const later = entry({ capturedAt: 20, source: 'eminwon', queueBatchId: 'batch' });
  const earlier = entry({ capturedAt: 10, source: 'eminwon', queueBatchId: 'batch' });
  const { chooseContextEntry } = setup([later, earlier]);
  expect(chooseContextEntry({ url: 'https://e-minwon.go.kr/file' })).toBe(earlier);
  expect(chooseContextEntry({ url: 'https://e-minwon.go.kr/file' })).toBe(later);
});

it('동점인 오래된 보고서 정보가 뒤에 있어도 먼저 찾은 최신 정보를 유지한다', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(now);
    const recent = entry({ capturedAt: now - 8_000, downloadUrl: 'https://www.khs.go.kr/file.pdf' });
    const old = entry({ capturedAt: now - 10_000, downloadUrl: 'https://www.khs.go.kr/file.pdf' });
    const { chooseContextEntry, state } = setup([recent, old]);
    expect(chooseContextEntry({ url: 'https://www.khs.go.kr/file.pdf' })).toBe(recent);
    expect(state.pendingContexts).toEqual([old]);
  } finally {
    vi.useRealTimers();
  }
});
