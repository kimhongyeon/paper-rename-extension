// B13(PLAN.md 8절, 2.17): 지운 미사용 코드가 다시 들어오지 않는다.
import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs';
import { createWorker } from '../legacy/helpers/worker';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 헬퍼가 @ts-nocheck 파일이라 타입이 없다
let worker: any;
afterEach(() => worker?.dispose());

it('removed report background helpers stay removed', () => {
  worker = createWorker();
  for (const name of [
    'armDownloadFilenameListener',
    'refreshDownloadFilenameListener',
    'unregisterDownloadFilenameListener',
    'handleDownloadFilenameDetermination',
    'chooseContext',
  ]) {
    expect(worker.report[name], name).toBeUndefined();
  }
});

it('no toolbar click listener is registered (the popup handles clicks)', () => {
  worker = createWorker();
  expect(worker.chrome.action.onClicked.listeners).toHaveLength(0);
});

it('removed paper metadata helpers stay removed', () => {
  // 내보내지 않던 내부 함수라 모듈 객체로는 볼 수 없어 소스에서 확인한다.
  // 4.14: legacy metadata를 core로 나눠 옮겼다. src 전체에서 확인한다.
  const source = (fs.readdirSync('src', { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => fs.readFileSync(`src/${file}`, 'utf8'))
    .join('\n');
  expect(source).not.toMatch(/function\s+formatThesisPublisher\b/);
  expect(source).not.toMatch(/function\s+mergePreferExisting\b/);
});
