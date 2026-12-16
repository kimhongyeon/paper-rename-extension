// 2.11(PLAN.md S10): 쿠키를 싣고 가져온 상세 페이지 응답을 상한 안에서만 읽는다.
import { describe, expect, it, vi } from 'vitest';
import { isHtmlContentType, readBoundedText, redirectedToOtherOrigin } from './bounded-text';

function streamOf(chunks: Uint8Array[]) {
  const cancel = vi.fn();
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(chunks[i++] as Uint8Array);
      else controller.close();
    },
    cancel,
  });
  return { body, cancel, pulled: () => i };
}
const headers = (values: Record<string, string> = {}) => ({
  get: (name: string) => values[name.toLowerCase()] ?? null,
});

describe('readBoundedText', () => {
  it('reads a small UTF-8 body, Korean included', async () => {
    const { body } = streamOf([new TextEncoder().encode('<p>백제 '), new TextEncoder().encode('토기</p>')]);
    expect(await readBoundedText({ headers: headers(), body, text: async () => '' }, 1000)).toBe('<p>백제 토기</p>');
  });

  it('refuses before reading when Content-Length is over the limit', async () => {
    const text = vi.fn(async () => 'x');
    const getReader = vi.fn();
    const body = { getReader } as unknown as ReadableStream<Uint8Array>;
    expect(await readBoundedText({ headers: headers({ 'content-length': '5000' }), body, text }, 1000)).toBeNull();
    expect(text).not.toHaveBeenCalled();
    expect(getReader).not.toHaveBeenCalled();
  });

  it('stops reading and cancels the stream once the limit is passed', async () => {
    const chunks = Array.from({ length: 100 }, () => new Uint8Array(400));
    const stream = streamOf(chunks);
    expect(await readBoundedText({ headers: headers(), body: stream.body, text: async () => '' }, 1000)).toBeNull();
    expect(stream.pulled()).toBeLessThan(10);
    expect(stream.cancel).toHaveBeenCalled();
  });

  it('크기 헤더만으로 거부해도 응답 스트림을 취소한다', async () => {
    const { body, cancel } = streamOf([new Uint8Array(100)]);
    expect(
      await readBoundedText({ headers: headers({ 'content-length': '100' }), body, text: vi.fn() }, 10),
    ).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('falls back to text() and still enforces the limit without a stream', async () => {
    expect(await readBoundedText({ text: async () => 'abc' }, 10)).toBe('abc');
    expect(await readBoundedText({ text: async () => '가'.repeat(5) }, 10)).toBeNull(); // 15바이트
  });
});

describe('response checks', () => {
  it('accepts HTML or a missing type, rejects others', () => {
    expect(isHtmlContentType('text/html; charset=UTF-8')).toBe(true);
    expect(isHtmlContentType('application/xhtml+xml')).toBe(true);
    expect(isHtmlContentType(null)).toBe(true);
    expect(isHtmlContentType('application/pdf')).toBe(false);
    expect(isHtmlContentType('application/json')).toBe(false);
    expect(isHtmlContentType('text/html-patch')).toBe(false);
    expect(isHtmlContentType('application/xhtml+xml.zip')).toBe(false);
  });

  it('detects a redirect to another origin', () => {
    expect(redirectedToOtherOrigin({ url: 'https://www.riss.kr/a' }, 'https://www.riss.kr')).toBe(false);
    expect(redirectedToOtherOrigin({ url: '' }, 'https://www.riss.kr')).toBe(false);
    expect(redirectedToOtherOrigin({ url: 'https://login.example/sso' }, 'https://www.riss.kr')).toBe(true);
  });
});

it('깨진 리다이렉트 주소와 취소가 실패한 초과 응답을 거부한다', async () => {
  expect(redirectedToOtherOrigin({ url: 'invalid' }, 'https://example.org')).toBe(true);
  const failedCancel = () =>
    new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(2));
      },
      cancel() {
        throw new Error('closed');
      },
    });
  expect(await readBoundedText({ body: failedCancel(), text: vi.fn() }, 1)).toBeNull();
  expect(
    await readBoundedText({ headers: headers({ 'content-length': '2' }), body: failedCancel(), text: vi.fn() }, 1),
  ).toBeNull();
});
