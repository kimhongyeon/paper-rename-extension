// 2.11: DOI → Crossref 보강 요청은 쿠키 없이, 응답 크기 상한(1MB) 안에서만 읽는다.
import assert from 'node:assert/strict';
import { afterEach, it, vi } from 'vitest';
import { createPaperBackground } from '../../src/core/background/paper-background';

afterEach(() => {
  vi.unstubAllGlobals();
});

const work = {
  message: {
    title: ['고구려 산성의 축조 기법'],
    'container-title': ['고구려발해연구'],
    issued: { 'date-parts': [[2023]] },
    volume: '75',
    page: '1-20',
    author: [{ family: '이', given: '영희' }],
  },
};

function entryWithDoi() {
  return {
    tabId: 1,
    context: {
      metadata: { titleMain: '고구려 산성의 축조 기법', doi: '10.1234/abc', authors: [] as string[] },
      pageUrl: 'https://www.kci.go.kr/x',
      capturedAt: Date.now(),
    },
  };
}

function reply(body: string) {
  return { ok: true, headers: new Headers(), text: async () => body, json: async () => JSON.parse(body) };
}

async function enrich(response: Record<string, unknown>) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetchMock);
  const background = createPaperBackground();
  background._state.setSettings({ useCrossref: true });
  const entry = entryWithDoi();
  background.enrichContextWithCrossref(entry);
  await vi.waitFor(() => assert.ok(fetchMock.mock.calls.length > 0));
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { entry, fetchMock };
}

it('fills empty fields from a normal Crossref response without cookies', async () => {
  const body = JSON.stringify(work);
  const { entry, fetchMock } = await enrich(reply(body));
  const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
  assert.equal(calls[0]?.[1].credentials, 'omit');
  assert.equal((entry.context.metadata as Record<string, unknown>).journalName, '고구려발해연구');
});

it('ignores an oversized Crossref response', async () => {
  const body = JSON.stringify({ ...work, padding: 'x'.repeat(1_000_001) });
  const { entry } = await enrich(reply(body));
  assert.equal((entry.context.metadata as Record<string, unknown>).journalName, undefined);
});

it('ignores a Crossref response that is not JSON', async () => {
  const { entry } = await enrich(reply('<html>error</html>'));
  assert.equal((entry.context.metadata as Record<string, unknown>).journalName, undefined);
});
