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
});
