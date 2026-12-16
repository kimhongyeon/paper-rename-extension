// 6.9(PLAN.md 12.5, V32 (가)): 서비스 워커가 보낸 이름의 파일을 고른 폴더에서 직접 열어 pdf.js로 읽는다.
// 이 종류의 메시지만 받고, 탭에서 온 것(콘텐츠 스크립트)·다른 확장에서 온 것은 받지 않는다.
import '../../core/config/zod-jitless';
import { browser } from 'wxt/browser';
import { createFolderStore } from '../../core/library/folder-store';
import { createOffscreenPdfHandler, isOffscreenPdfRequest } from '../../core/library/offscreen-pdf';
import { createBrowserPdfReader } from '../../core/pdf/browser-pdf';

const folders = createFolderStore();
const handle = createOffscreenPdfHandler({
  loadFolder: (inbox) => (inbox ? createFolderStore(indexedDB, 'inbox').load() : folders.load()),
  createReader: () => createBrowserPdfReader({ offscreen: true }),
});

browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isOffscreenPdfRequest(message)) return false;
  if (sender.tab || sender.id !== browser.runtime.id) return false;
  void handle(message).then(sendResponse, () => sendResponse(null));
  return true;
});
