// Open a report before installing. No extension page, popup or page reload can supply its metadata.
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import { server } from './server.ts';
import { PORT } from './harness.ts';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-install-'));
const dir = path.join(profile, 'Downloads');
fs.mkdirSync(path.join(profile, 'Default'));
fs.mkdirSync(dir);
fs.writeFileSync(
  path.join(profile, 'Default', 'Preferences'),
  JSON.stringify({
    download: { default_directory: dir, prompt_for_download: false },
    savefile: { default_directory: dir },
  }),
);
const context = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.CHROME || chromium.executablePath(),
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [
    '--enable-unsafe-extension-debugging',
    '--no-proxy-server',
    `--host-resolver-rules=MAP heripo.app 127.0.0.1:${PORT}`,
  ],
  ignoreHTTPSErrors: true,
  acceptDownloads: true,
});
try {
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  const page = await context.newPage();
  await page.goto('https://heripo.app/basecamp?reportId=4038a7c8-2073-4b8e-b268-54b27d141cfe');
  const cdp = await context.browser()!.newBrowserCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
  await cdp.send('Extensions.loadUnpacked', { path: path.resolve('.output-e2e/chrome-mv3') });
  // Wait for the extension's isolated world on the existing document.
  const tab = await context.newCDPSession(page);
  const attached = new Promise<void>((resolve) => {
    tab.on('Runtime.executionContextCreated', ({ context }) => {
      if (context.origin.startsWith('chrome-extension://')) resolve();
    });
  });
  await tab.send('Runtime.enable');
  await Promise.race([
    attached,
    page.waitForTimeout(5000).then(() => {
      throw new Error('Content script missing');
    }),
  ]);
  await page.bringToFront();
  await page.click('#heripo-report-pdf');
  for (let i = 0; i < 100 && !fs.readdirSync(dir).some((f) => f.endsWith('.pdf')); i++) await page.waitForTimeout(100);
  const files = fs.readdirSync(dir);
  console.log(files);
  assert.equal(files.length, 1);
  assert.match(files[0]!.normalize('NFC'), /백제문화재단.*부여 화지산/);
  for (let i = 0; i < 50; i++) {
    if ((await cdp.send('Target.getTargets')).targetInfos.some((t) => t.url.endsWith('/popup.html'))) break;
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(600);
  const worker = context.serviceWorkers()[0]!;
  assert.deepEqual(await worker.evaluate("chrome.storage.local.get('organizerInvite')"), { organizerInvite: true });
  assert.ok(
    (await cdp.send('Target.getTargets')).targetInfos.some((t) => t.url.endsWith('/popup.html')),
    'Expected toolbar popup after rename',
  );
  console.log('Toolbar popup opened automatically');
} finally {
  await context.close();
  server.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
