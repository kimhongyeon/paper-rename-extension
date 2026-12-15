// 6.4(PLAN.md 12.3): PDF 서지 결정 사슬의 갈래. Crossref·모델·첫 쪽 그림은 가짜로 넣는다.
import { describe, expect, it, vi } from 'vitest';
import { LLM_PAGE_TEXT_MAX_CHARS } from '../messaging/messages';
import type { CrossrefFetchResult } from '../net/crossref-fetch';
import type { DoiCandidate } from './pdf-text';
import type { PdfReadResult } from './reader';
import {
  createCrossrefSession,
  fieldsFromTask,
  MAX_CROSSREF_CANDIDATES,
  resolveBib,
  titleInText,
  type ResolveDeps,
  type TaskResponse,
} from './resolve-bib';

const work = (title: string, extra: Record<string, unknown> = {}): CrossrefFetchResult => ({
  ok: true,
  payload: { message: { title: [title], author: [{ given: 'Gil-dong', family: 'Hong' }], ...extra } },
});

const PAGE1 = [
  'Journal of Coastal Studies 12(3)',
  'Sediment Transport on the',
  'West Coast of Korea',
  'DOI: 10.1234/jcs.2024.1',
  'References 10.9999/other.ref',
].join('\n');

function read(over: Partial<Extract<PdfReadResult, { ok: true }>> = {}): PdfReadResult {
  return {
    ok: true,
    info: { title: '', author: '' },
    numPages: 10,
    pages: [PAGE1, 'second page'],
    doi: '10.1234/jcs.2024.1',
    doiCandidates: [
      { doi: '10.1234/jcs.2024.1', source: 'text', page: 1, labelled: true },
      { doi: '10.9999/other.ref', source: 'text', page: 1, labelled: false },
    ],
    textStatus: 'text',
    ...over,
  };
}

const LLM_VALUE = { title: 'Sediment Transport on the West Coast of Korea', authors: ['Hong Gil-dong'], year: '2024' };

function deps(over: Partial<ResolveDeps> = {}) {
  const crossref = vi.fn(async (_doi: string): Promise<CrossrefFetchResult> =>
    work('Sediment Transport on the West Coast of Korea'),
  );
  const runTask = vi.fn(async (_task: string, _input: unknown): Promise<TaskResponse> => ({
    ok: true,
    value: LLM_VALUE,
    provider: 'openai',
  }));
  const renderFirstPage = vi.fn(async () => ({ mediaType: 'image/jpeg' as const, base64: 'AAAA' }));
  const d: ResolveDeps = { crossrefConsent: 'granted', crossref, runTask, renderFirstPage, ...over };
  return { d, crossref, runTask, renderFirstPage };
}

describe('resolveBib: DOI → Crossref', () => {
  it('첫 후보의 Crossref 제목이 PDF 글에 있으면 그것으로 정하고 모델은 부르지 않는다', async () => {
    const { d, crossref, runTask } = deps();
    expect(await resolveBib(read(), d)).toEqual({
      status: 'resolved',
      source: 'crossref',
      via: 'doi',
      checked: true,
      fields: expect.objectContaining({
        titleMain: 'Sediment Transport on the West Coast of Korea',
        authors: ['Gil-dong Hong'],
        doi: '10.1234/jcs.2024.1',
      }),
    });
    expect(crossref).toHaveBeenCalledTimes(1);
    expect(runTask).not.toHaveBeenCalled();
  });

  it('제목이 글에 없으면 다음 후보를 본다(1쪽의 참고문헌 DOI가 앞에 온 경우)', async () => {
    const { d } = deps({
      crossref: vi.fn(async (doi: string) =>
        doi === '10.9999/first'
          ? work('Some Cited Paper About Rivers')
          : work('Sediment Transport on the West Coast of Korea'),
      ),
    });
    const candidates: DoiCandidate[] = [
      { doi: '10.9999/first', source: 'text', page: 1, labelled: false },
      { doi: '10.1234/jcs.2024.1', source: 'text', page: 1, labelled: false },
    ];
    const outcome = await resolveBib(read({ doiCandidates: candidates }), d);
    expect(outcome).toMatchObject({ status: 'resolved', checked: true, fields: { doi: '10.1234/jcs.2024.1' } });
    expect(vi.mocked(d.crossref).mock.calls.map((c) => c[0])).toEqual(['10.9999/first', '10.1234/jcs.2024.1']);
  });

  it('어느 후보도 글과 맞지 않으면 믿는 후보(1쪽 라벨)를 "확인 안 됨"으로 쓰고, 라벨 없는 것만이면 모델로 간다', async () => {
    // 한국 논문: Crossref에는 영어 제목만, PDF 앞쪽에는 한글 제목만
    const korean = read({ pages: ['백제 한성기 토기의 편년 연구\nDOI: 10.1234/jcs.2024.1', ''] });
    const english = deps({ crossref: vi.fn(async () => work('Chronology of Baekje Pottery')) });
    expect(await resolveBib(korean, english.d)).toMatchObject({
      status: 'resolved',
      source: 'crossref',
      checked: false,
      fields: { titleMain: 'Chronology of Baekje Pottery', doi: '10.1234/jcs.2024.1' },
    });
    expect(english.runTask).not.toHaveBeenCalled();

    const unlabelled = deps({ crossref: vi.fn(async () => work('Chronology of Baekje Pottery')) });
    const outcome = await resolveBib(
      read({ doiCandidates: [{ doi: '10.9999/other.ref', source: 'text', page: 1, labelled: false }] }),
      unlabelled.d,
    );
    expect(outcome).toMatchObject({ status: 'resolved', source: 'llm', via: 'text' });
    expect(unlabelled.runTask).toHaveBeenCalledTimes(1);
  });

  it('맞지 않는 믿는 후보가 여럿이면 앞의 것을 쓰고, 제목 없는 Crossref 기록은 건너뛴다', async () => {
    const candidates: DoiCandidate[] = [
      { doi: '10.7777/xmp.1', source: 'xmp', labelled: true },
      { doi: '10.1234/jcs.2024.1', source: 'text', page: 1, labelled: true },
    ];
    const both = deps({ crossref: vi.fn(async (doi: string) => work(`Unmatched English Title ${doi}`)) });
    expect(await resolveBib(read({ doiCandidates: candidates }), both.d)).toMatchObject({
      checked: false,
      fields: { doi: '10.7777/xmp.1' },
    });
    const untitled = deps({
      crossref: vi.fn(async (doi: string) =>
        doi === '10.7777/xmp.1'
          ? ({ ok: true, payload: { message: { DOI: doi } } } as const)
          : work('Sediment Transport on the West Coast of Korea'),
      ),
    });
    expect(await resolveBib(read({ doiCandidates: candidates }), untitled.d)).toMatchObject({
      checked: true,
      fields: { doi: '10.1234/jcs.2024.1' },
    });
  });

  it('2쪽의 라벨 붙은 DOI는 글과 맞지 않으면 믿지 않는다', async () => {
    const { d, runTask } = deps({ crossref: vi.fn(async () => work('Unrelated Title Entirely')) });
    const outcome = await resolveBib(
      read({ doiCandidates: [{ doi: '10.5555/p2', source: 'text', page: 2, labelled: true }] }),
      d,
    );
    expect(outcome).toMatchObject({ source: 'llm' });
    expect(runTask).toHaveBeenCalled();
  });

  it('XMP·문서 속성의 DOI는 글이 없어도(스캔본) 믿는다', async () => {
    const { d, runTask, renderFirstPage } = deps({ crossref: vi.fn(async () => work('Chronology of Baekje Pottery')) });
    const outcome = await resolveBib(
      read({
        pages: ['', ''],
        textStatus: 'scanned',
        doi: '10.7777/xmp.1',
        doiCandidates: [{ doi: '10.7777/xmp.1', source: 'xmp', labelled: true }],
      }),
      d,
    );
    expect(outcome).toMatchObject({ status: 'resolved', source: 'crossref', checked: false });
    expect(runTask).not.toHaveBeenCalled();
    expect(renderFirstPage).not.toHaveBeenCalled();
  });

  it('후보는 최대 MAX_CROSSREF_CANDIDATES개까지만 묻는다', async () => {
    const candidates: DoiCandidate[] = Array.from({ length: 5 }, (_, i) => ({
      doi: `10.1000/c${i}`,
      source: 'text',
      page: 2,
      labelled: false,
    }));
    const { d } = deps({ crossref: vi.fn(async () => ({ ok: false, reason: 'not-found' }) as const) });
    await resolveBib(read({ doiCandidates: candidates }), d);
    expect(vi.mocked(d.crossref).mock.calls).toHaveLength(MAX_CROSSREF_CANDIDATES);
  });

  it('Crossref 허락을 아직 묻지 않았으면 묻는 상태를 돌려주고 아무것도 부르지 않는다. 거절이면 Crossref 없이 모델로', async () => {
    const unknown = deps({ crossrefConsent: 'unknown' });
    expect(await resolveBib(read(), unknown.d)).toEqual({
      status: 'needs-crossref-consent',
      doi: '10.1234/jcs.2024.1',
    });
    expect(unknown.crossref).not.toHaveBeenCalled();
    expect(unknown.runTask).not.toHaveBeenCalled();

    const denied = deps({ crossrefConsent: 'denied' });
    expect(await resolveBib(read(), denied.d)).toMatchObject({
      status: 'resolved',
      source: 'llm',
      fields: { doi: '10.1234/jcs.2024.1' },
    });
    expect(denied.crossref).not.toHaveBeenCalled();

    // DOI가 없으면 묻지 않는다
    const noDoi = deps({ crossrefConsent: 'unknown' });
    expect(await resolveBib(read({ doi: '', doiCandidates: [] }), noDoi.d)).toMatchObject({ source: 'llm' });
  });

  it('요청 한도에 걸리면 남은 후보를 묻지 않고 모델로 간다', async () => {
    const { d } = deps({ crossref: vi.fn(async () => ({ ok: false, reason: 'rate-limited' }) as const) });
    expect(await resolveBib(read(), d)).toMatchObject({ source: 'llm' });
    expect(vi.mocked(d.crossref).mock.calls).toHaveLength(1);
  });
});

describe('resolveBib: 모델', () => {
  it.each(['발 간 사 (發 刊 辭)', '발간사', '발간의 글'])(
    '표지 없이 %s로 시작하면 조사 경위·서명으로 이름을 짓지 않는다',
    async (heading) => {
      const { d, runTask } = deps();
      const pages = [
        heading + '\n우리의 문화유산을 조사하였다.\n1969年\n文化公報部',
        '조 사 경 위 (調 査 經 緯)\n1. 1967年',
      ];
      expect(await resolveBib(read({ pages, doiCandidates: [], doi: '' }), d)).toEqual({
        status: 'unresolved',
        reason: 'no-result',
      });
      expect(runTask).not.toHaveBeenCalled();
    },
  );

  it.each(['한국민속종합조사보고서\n발간사', '발간사의 역사적 의미'])(
    '첫 표제에 책이나 논문의 제목이 있으면 분석한다',
    async (title) => {
      const { d, runTask } = deps();
      await resolveBib(read({ pages: [title], doiCandidates: [], doi: '' }), d);
      expect(runTask).toHaveBeenCalledOnce();
    },
  );

  it('글이 있으면 앞 두 쪽 글로 pdf-bib, 결과를 논문 메타데이터 이름으로', async () => {
    const { d, runTask } = deps({ crossrefConsent: 'denied' });
    const outcome = await resolveBib(read({ doi: '', doiCandidates: [] }), d);
    expect(runTask).toHaveBeenCalledWith('pdf-bib', { text: `${PAGE1}\nsecond page` }, undefined);
    expect(outcome).toEqual({
      status: 'resolved',
      source: 'llm',
      via: 'text',
      checked: true,
      provider: 'openai',
      fields: { titleMain: LLM_VALUE.title, authors: ['Hong Gil-dong'], year: '2024' },
    });
  });

  it('글이 아주 많으면 작업이 쓰는 만큼(LLM_PAGE_TEXT_MAX_CHARS)만 보낸다', async () => {
    const { d, runTask } = deps({ crossrefConsent: 'denied' });
    await resolveBib(read({ pages: ['가'.repeat(30_000), '나'.repeat(30_000)], doiCandidates: [] }), d);
    const input = runTask.mock.calls[0]?.[1] as { text: string };
    expect(input.text).toHaveLength(LLM_PAGE_TEXT_MAX_CHARS);
  });

  it.each(['scanned', 'garbled'] as const)('%s이면 첫 쪽 그림으로 ocr-bib(확인 안 됨)', async (textStatus) => {
    const { d, runTask, renderFirstPage } = deps({ crossrefConsent: 'denied' });
    const outcome = await resolveBib(read({ textStatus, doi: '', doiCandidates: [] }), d);
    expect(renderFirstPage).toHaveBeenCalledTimes(1);
    expect(runTask).toHaveBeenCalledWith('ocr-bib', { image: { mediaType: 'image/jpeg', base64: 'AAAA' } }, undefined);
    expect(runTask).not.toHaveBeenCalledWith('pdf-bib', expect.anything(), undefined);
    expect(outcome).toMatchObject({ status: 'resolved', source: 'llm', via: 'ocr', checked: false });
  });

  it('첫 쪽을 그리지 못하면 건드리지 않는다', async () => {
    const { d, runTask } = deps({ crossrefConsent: 'denied', renderFirstPage: vi.fn(async () => null) });
    expect(await resolveBib(read({ textStatus: 'scanned', doiCandidates: [] }), d)).toEqual({
      status: 'unresolved',
      reason: 'render-failed',
    });
    expect(runTask).not.toHaveBeenCalled();
  });

  it.each([
    ['not-configured', { status: 'needs-external-model', reason: 'not-configured' }],
    ['no-permission', { status: 'needs-external-model', reason: 'no-permission' }],
    ['unsupported-language', { status: 'needs-external-model', reason: 'unsupported-language' }],
    ['unsupported', { status: 'needs-external-model', reason: 'unsupported' }],
    ['no-vision', { status: 'needs-external-model', reason: 'no-vision' }],
    ['locked', { status: 'locked' }],
    ['aborted', { status: 'unresolved', reason: 'aborted' }],
    ['invalid-output', { status: 'unresolved', reason: 'llm-failed', detail: 'invalid-output' }],
    ['auth-failed', { status: 'unresolved', reason: 'llm-failed', detail: 'auth-failed' }],
    ['quota', { status: 'unresolved', reason: 'quota' }],
  ])('모델 실패 %s → %o', async (reason, expected) => {
    const { d } = deps({ crossrefConsent: 'denied', runTask: vi.fn(async () => ({ ok: false, reason }) as const) });
    expect(await resolveBib(read({ doiCandidates: [] }), d)).toEqual(expected);
  });

  it('모델이 제목·저자를 못 내면 건드리지 않는다', async () => {
    const { d } = deps({
      crossrefConsent: 'denied',
      runTask: vi.fn(
        async () => ({ ok: true, value: { title: '', authors: [], year: '2020' }, provider: 'x' }) as const,
      ),
    });
    expect(await resolveBib(read({ doiCandidates: [] }), d)).toEqual({ status: 'unresolved', reason: 'no-result' });
    expect(await resolveBib(read({ doiCandidates: [], textStatus: 'scanned' }), d)).toEqual({
      status: 'unresolved',
      reason: 'no-result',
    });
  });

  it.each([null, '제목만 있는 문자열', 42, []])('모델의 비객체 결과 %j는 서지로 저장하지 않는다', async (value) => {
    const { d } = deps({
      crossrefConsent: 'denied',
      runTask: vi.fn(async () => ({ ok: true, value, provider: 'x' }) as const),
    });
    expect(await resolveBib(read({ doiCandidates: [] }), d)).toEqual({ status: 'unresolved', reason: 'no-result' });
    expect(await resolveBib(read({ doiCandidates: [], textStatus: 'scanned' }), d)).toEqual({
      status: 'unresolved',
      reason: 'no-result',
    });
  });
});

describe('resolveBib: 읽기 실패·취소', () => {
  it('읽지 못한 PDF는 이유를 붙여 건드리지 않는다', async () => {
    const { d, crossref, runTask } = deps();
    expect(await resolveBib({ ok: false, reason: 'encrypted' }, d)).toEqual({
      status: 'unresolved',
      reason: 'read-failed',
      detail: 'encrypted',
    });
    expect(await resolveBib({ ok: false, reason: 'aborted' }, d)).toEqual({ status: 'unresolved', reason: 'aborted' });
    expect(crossref).not.toHaveBeenCalled();
    expect(runTask).not.toHaveBeenCalled();
  });

  it('취소되면 다음 단계로 가지 않는다', async () => {
    const controller = new AbortController();
    const { d, runTask } = deps({
      crossref: vi.fn(async () => {
        controller.abort();
        return { ok: false, reason: 'not-found' } as const;
      }),
    });
    expect(await resolveBib(read(), d, controller.signal)).toEqual({ status: 'unresolved', reason: 'aborted' });
    expect(runTask).not.toHaveBeenCalled();
    const scanned = deps({
      crossrefConsent: 'denied',
      renderFirstPage: vi.fn(async () => {
        controller.abort();
        return { mediaType: 'image/jpeg' as const, base64: 'AAAA' };
      }),
    });
    expect(
      await resolveBib(read({ textStatus: 'scanned', doiCandidates: [] }), scanned.d, new AbortController().signal),
    ).toMatchObject({ status: 'resolved' });
    const second = new AbortController();
    const scanned2 = deps({
      crossrefConsent: 'denied',
      renderFirstPage: vi.fn(async () => {
        second.abort();
        return { mediaType: 'image/jpeg' as const, base64: 'AAAA' };
      }),
    });
    expect(await resolveBib(read({ textStatus: 'scanned', doiCandidates: [] }), scanned2.d, second.signal)).toEqual({
      status: 'unresolved',
      reason: 'aborted',
    });
    expect(scanned2.runTask).not.toHaveBeenCalled();
    expect(await resolveBib(read(), deps().d, second.signal)).toEqual({ status: 'unresolved', reason: 'aborted' });
  });

  it('마지막 Crossref 조회 중 취소되면 모델 요청을 시작하지 않는다', async () => {
    const controller = new AbortController();
    const { d, runTask } = deps({
      crossref: vi.fn(async () => {
        controller.abort();
        return { ok: false, reason: 'rate-limited' } as const;
      }),
    });
    expect(await resolveBib(read(), d, controller.signal)).toEqual({ status: 'unresolved', reason: 'aborted' });
    expect(runTask).not.toHaveBeenCalled();
  });

  it('Crossref가 중단되면 aborted', async () => {
    const { d } = deps({ crossref: vi.fn(async () => ({ ok: false, reason: 'aborted' }) as const) });
    expect(await resolveBib(read(), d)).toEqual({ status: 'unresolved', reason: 'aborted' });
  });
});

describe('도우미', () => {
  it('titleInText: 줄 바꿈·문장부호·대소문자·태그를 무시하고, 짧은 제목은 맞춰 보지 않는다', () => {
    expect(titleInText('Sediment Transport on the West Coast of Korea', PAGE1)).toBe(true);
    expect(titleInText('<i>Sediment</i> transport: on the west-coast of Korea', PAGE1)).toBe(true);
    expect(titleInText('Sediment Transport in Japan', PAGE1)).toBe(false);
    expect(titleInText('Korea', PAGE1)).toBe(false);
  });

  it('fieldsFromTask: 빈 칸은 넣지 않는다', () => {
    expect(
      fieldsFromTask({ title: 'T', subtitle: '', authors: ['', 'A'], containerTitle: 'J', publisher: 'P' }),
    ).toEqual({
      titleMain: 'T',
      authors: ['A'],
      journalName: 'J',
      publisher: 'P',
    });
    expect(fieldsFromTask(null)).toEqual({});
    expect(fieldsFromTask({ title: 'Title', subtitle: 'Subtitle' })).toEqual({
      titleMain: 'Title',
      titleSub: 'Subtitle',
    });
  });

  it('Crossref 요청이 예외로 끝나도 다음 요청을 처리한다', async () => {
    const fetchWork = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(work('Next title'));
    const session = createCrossrefSession(fetchWork);
    await expect(session('10.1000/first')).rejects.toThrow('offline');
    await expect(session('10.1000/next')).resolves.toMatchObject({ ok: true });
    expect(fetchWork).toHaveBeenCalledTimes(2);
  });

  it('createCrossrefSession: 같은 DOI는 한 번만, 429 뒤에는 묻지 않고, 하나씩 보낸다', async () => {
    let active = 0;
    let maxActive = 0;
    const calls: string[] = [];
    const fetchWork = vi.fn(async (doi: string): Promise<CrossrefFetchResult> => {
      calls.push(doi);
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      if (doi === '10.1000/limit') return { ok: false, reason: 'rate-limited' };
      if (doi === '10.1000/slow') return { ok: false, reason: 'timeout' };
      return work('T');
    });
    const session = createCrossrefSession(fetchWork);
    const results = await Promise.all([
      session('10.1000/a'),
      session('10.1000/A'),
      session('10.1000/slow'),
      session('10.1000/slow'),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(calls).toEqual(['10.1000/a', '10.1000/slow', '10.1000/slow']);
    expect(maxActive).toBe(1);
    expect(await session('10.1000/limit')).toEqual({ ok: false, reason: 'rate-limited' });
    expect(await session('10.1000/b')).toEqual({ ok: false, reason: 'rate-limited' });
    expect(await session('10.1000/a')).toMatchObject({ ok: true });
    expect(calls).toEqual(['10.1000/a', '10.1000/slow', '10.1000/slow', '10.1000/limit']);
  });
});

describe('resolveBib: 자료 유형(6.6)', () => {
  it('Crossref type을 자료 유형으로(확인 안 됨인 믿는 후보도), 서지 칸에는 넣지 않는다', async () => {
    const { d } = deps({
      crossref: vi.fn(async () => work('Sediment Transport on the West Coast of Korea', { type: 'dissertation' })),
    });
    const outcome = await resolveBib(read(), d);
    expect(outcome).toMatchObject({ status: 'resolved', checked: true, kind: 'thesis' });
    expect(outcome.status === 'resolved' && 'kind' in outcome.fields).toBe(false);
    const other = deps({ crossref: vi.fn(async () => work('Unrelated English Title Here', { type: 'report' })) });
    expect(await resolveBib(read(), other.d)).toMatchObject({ checked: false, kind: 'report' });
    const none = deps({ crossref: vi.fn(async () => work('Sediment Transport on the West Coast of Korea')) });
    expect('kind' in (await resolveBib(read(), none.d))).toBe(false);
  });

  it('모델 답의 type(목록 안)을 자료 유형으로, 목록 밖이면 없다', async () => {
    const text = deps({
      crossrefConsent: 'denied',
      runTask: vi.fn(async (): Promise<TaskResponse> => ({
        ok: true,
        value: { ...LLM_VALUE, type: 'article' },
        provider: 'x',
      })),
    });
    expect(await resolveBib(read(), text.d)).toMatchObject({ via: 'text', kind: 'article' });
    const bad = deps({
      crossrefConsent: 'denied',
      runTask: vi.fn(async (): Promise<TaskResponse> => ({
        ok: true,
        value: { ...LLM_VALUE, type: 'banana' },
        provider: 'x',
      })),
    });
    expect('kind' in (await resolveBib(read(), bad.d))).toBe(false);
    const ocr = deps({
      runTask: vi.fn(async (): Promise<TaskResponse> => ({
        ok: true,
        value: { ...LLM_VALUE, type: 'thesis' },
        provider: 'x',
      })),
    });
    expect(
      await resolveBib(read({ textStatus: 'scanned', pages: ['', ''], doi: '', doiCandidates: [] }), ocr.d),
    ).toMatchObject({ via: 'ocr', kind: 'thesis' });
  });
});
