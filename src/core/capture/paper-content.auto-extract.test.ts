// 5.4(PLAN.md 11.6의 1): 콘텐츠 스크립트는 제목이나 저자를 얻지 못한 상세 페이지의 글만 넘긴다(LLM은 부르지 않는다).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPaperContent } from './paper-content';
import * as paperDocument from '../extract/paper-document';
import { blankMetadata } from '../extract/paper-metadata';
import type { Loose } from '../../../tests/helpers/worker';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function run(html: string, url: string, disabledBuiltinSites: string[] = [], failAutoExtract = false): Loose[] {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.head.replaceChildren(...[...parsed.head.childNodes].map((node) => document.importNode(node, true)));
  document.body.replaceChildren(...[...parsed.body.childNodes].map((node) => document.importNode(node, true)));
  const messages: Loose[] = [];
  vi.stubGlobal('chrome', {
    storage: { sync: { get: (_keys: string[], cb: (items: unknown) => void) => cb({ disabledBuiltinSites }) } },
    runtime: {
      id: 'ext',
      sendMessage(message: Loose, cb?: () => void) {
        messages.push(message);
        if (message.type === 'llm-auto-extract' && failAutoExtract) throw new Error('temporary messaging failure');
        cb?.();
      },
      onMessage: { addListener() {} },
    },
  });
  vi.useFakeTimers();
  startPaperContent();
  vi.advanceTimersByTime(5000);
  return messages.filter((m) => m.type === 'llm-auto-extract');
}

const KCI =
  'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART001';

describe('자동 실행 글 넘기기', () => {
  it('제목·저자를 읽지 못한 등록 사이트 상세 페이지는 글을 한 번 넘긴다(주소·제목·글)', () => {
    const sent = run(
      '<html><head><title>KCI</title></head><body><p>백제 한성기 몽촌토성의 축조 목적과 기능</p><p>김영희</p></body></html>',
      KCI,
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ pageUrl: KCI, title: '' });
    expect(sent[0].text).toContain('백제 한성기 몽촌토성의 축조 목적과 기능');
  });

  it('잘못된 DOI 값은 자동 분석에 넘기지 않고 본문은 보낸다', () => {
    vi.spyOn(paperDocument, 'extractPaperMetadata').mockReturnValue({
      ...blankMetadata('KCI', KCI),
      doi: 123 as unknown as string,
      year: '2024',
    });
    const sent = run('<html><body><p>백제 고고학 연구 본문</p></body></html>', KCI);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ doi: '', text: '백제 고고학 연구 본문' });
  });

  it('제목이나 저자가 없어도 확인된 DOI는 자동 분석 요청에 보존한다', () => {
    vi.spyOn(paperDocument, 'extractPaperMetadata').mockReturnValue({
      ...blankMetadata('KCI', KCI),
      doi: '10.1234/example',
    });
    const sent = run('<html><body><p>백제 고고학 연구 본문</p></body></html>', KCI);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ doi: '10.1234/example', text: '백제 고고학 연구 본문' });
  });

  it('제목 값이 빠진 부분 서지도 자동 분석 요청에 빈 제목으로 전달한다', () => {
    vi.spyOn(paperDocument, 'extractPaperMetadata').mockReturnValue({
      ...blankMetadata('KCI', KCI),
      titleMain: undefined as unknown as string,
      year: '2024',
    });
    const sent = run('<html><body><p>백제 고고학 연구 본문</p></body></html>', KCI);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ title: '', text: '백제 고고학 연구 본문' });
  });

  it('자동 추정 요청 전송이 실패해도 같은 페이지에서 반복하지 않는다', () => {
    const html = '<html><body><p>백제 고고학 연구와 저자 정보가 들어 있는 논문 본문</p></body></html>';
    expect(run(html, KCI, [], true)).toHaveLength(1);
  });

  it('이 사이트에서 끄면 자동 추정을 요청하지 않는다', () => {
    const html = '<html><head><title>KCI</title></head><body><p>학술 논문 자료</p></body></html>';
    expect(run(html, KCI, ['kci'])).toHaveLength(0);
    expect(run(html, KCI, ['riss'])).toHaveLength(1);
  });
  it('제목과 저자를 다 읽은 페이지는 넘기지 않는다', () => {
    const html = `<html><head><title>논문</title><meta name="citation_title" content="고려 청자 상감 기법"><meta name="citation_author" content="정해인"><meta name="citation_publication_date" content="2023"><meta name="citation_journal_title" content="미술사학연구"></head><body><p>본문</p></body></html>`;
    expect(run(html, KCI)).toHaveLength(0);
  });

  it('목록 화면은 넘기지 않는다', () => {
    expect(
      run(
        '<html><body><p>검색 결과 1</p><p>검색 결과 2</p></body></html>',
        'https://www.riss.kr/search/Search.do?query=x',
      ),
    ).toHaveLength(0);
  });

  it('상세 주소라도 본문이 비어 있으면 빈 글을 자동 분석에 보내지 않는다', () => {
    expect(run('<html><head><title>KCI</title></head><body>  \n  </body></html>', KCI)).toHaveLength(0);
    expect(run('<html><head><title>KCI</title></head><body></body></html>', KCI)).toHaveLength(0);
  });

  it('화면에 표시된 글을 읽지 못해도 본문 텍스트가 있으면 자동 분석에 전달한다', () => {
    Object.defineProperty(document.body, 'innerText', { configurable: true, value: '' });
    try {
      const sent = run('<html><body><p>고려 청자의 제작 기법에 관한 연구</p></body></html>', KCI);
      expect(sent).toHaveLength(1);
      expect(sent[0].text).toContain('고려 청자의 제작 기법에 관한 연구');
    } finally {
      delete (document.body as unknown as { innerText?: string }).innerText;
    }
  });
});
