// 6.3: e2e가 부르는 확인 함수. base64로 받은 PDF를 읽고(앞 두 쪽 글·DOI·상태), 첫 쪽 그림의 크기를 돌려준다.
import { createBrowserPdfReader } from '../../core/pdf/browser-pdf';

const decode = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

Object.assign(globalThis, {
  pdfCheck: async (base64: string) => {
    const reader = await createBrowserPdfReader();
    try {
      const bytes = decode(base64);
      const read = await reader.read(bytes);
      const image = await reader.renderFirstPage(bytes, 800);
      return { read, image: image ? { type: image.type, size: image.size } : null };
    } finally {
      reader.dispose();
    }
  },
  // 워커 하나로 차례로 읽는다(6.5의 폴더 읽기). 실패한 문서(암호·깨짐·도중 취소) 뒤에도 같은 워커로 다음 파일을 읽는지 본다.
  // abortMs가 있는 항목은 그 시간 뒤 취소한다(시간 상한과 같은 정리 경로).
  pdfSequence: async (items: { base64: string; abortMs?: number }[]) => {
    const reader = await createBrowserPdfReader();
    try {
      const results = [];
      for (const item of items)
        results.push(
          await reader.read(
            decode(item.base64),
            item.abortMs === undefined ? undefined : AbortSignal.timeout(item.abortMs),
          ),
        );
      return results;
    } finally {
      reader.dispose();
    }
  },
});
