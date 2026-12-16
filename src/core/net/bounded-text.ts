// 쿠키를 싣고 가져오는 같은 출처 상세 페이지 응답을 안전하게 읽는다 (PLAN.md S10, 2.11).
// - 크기 상한을 넘으면 본문을 끝까지 메모리에 올리기 전에 멈춘다(Content-Length를 먼저 보고, 스트림으로 읽으며 센다)
// - 리디렉션 끝의 주소가 다른 출처면 버린다
// - Content-Type이 있으면 HTML일 때만 읽는다

/** 상세 페이지 응답 바이트 상한. 실제 RISS·dCollection 상세는 수백 KB다. */
export const DETAIL_RESPONSE_MAX_BYTES = 2_000_000;

export function isHtmlContentType(value: string | null | undefined): boolean {
  if (!value) return true; // 헤더가 없으면 막지 않는다(DOMParser는 스크립트를 실행하지 않는다)
  return /^\s*(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/i.test(value);
}

/** 응답이 다른 출처로 리디렉션됐는가 */
export function redirectedToOtherOrigin(response: Pick<Response, 'url'>, origin: string): boolean {
  if (!response.url) return false;
  try {
    return new URL(response.url).origin !== origin;
  } catch {
    return true;
  }
}

type BodyLike = {
  headers?: { get(name: string): string | null } | null;
  body?: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
};

/** 본문을 UTF-8 문자열로 읽는다. maxBytes를 넘으면 읽기를 멈추고 null. */
export async function readBoundedText(response: BodyLike, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers?.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.().catch(() => undefined);
    return null;
  }
  const reader = response.body && typeof response.body.getReader === 'function' ? response.body.getReader() : null;
  if (!reader) {
    // 스트림이 없는 환경(일부 모의 객체): 읽은 뒤 크기를 본다.
    const text = await response.text();
    return new TextEncoder().encode(text).length > maxBytes ? null : text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(bytes);
}
