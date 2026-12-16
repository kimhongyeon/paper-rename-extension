// node e2e/ui.ts [--ext DIR]
// 팝업·설정 화면을 실제 크로미움에서 열어 본다. 콘솔 오류·예외가 없고, 팝업의 세 탭이 제 화면을 보이는지 확인한다.
// E2E_SCREENSHOT_DIR을 주면 팝업을 밝은·어두운 테마로 찍어 둔다(3.10, 눈으로 보는 확인용).
// (1.16에서 손으로 확인하던 것을 옮겼다.)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { launch, PORT, sleep, tlsOptions, type Browser, type Json, type Page } from './harness.ts';
import { buildPdf, type PdfText } from '../tests/helpers/pdf-builder.ts';

const argv = process.argv.slice(2);
const arg = (k: string, d: string): string => {
  const i = argv.indexOf(k);
  return i >= 0 ? (argv[i + 1] ?? d) : d;
};
const EXT = path.resolve(arg('--ext', path.join(import.meta.dirname, '../.output-e2e/chrome-mv3')));
if (!fs.existsSync(path.join(EXT, 'manifest.json'))) {
  console.error(`빌드 결과가 없다: ${EXT}. 먼저 pnpm build를 실행한다.`);
  process.exit(2);
}

function collectErrors(b: Browser, sessionId: string) {
  const errors: string[] = [];
  b.cdp.on((msg: Json) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown')
      errors.push('예외: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error')
      errors.push('console.error: ' + msg.params.args.map((a: Json) => a.value ?? a.description).join(' '));
  });
  return errors;
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-ui-'));
  const b = await launch({ extensions: [EXT], downloadDir: dir });
  const failures: string[] = [];
  const check = (ok: unknown, message: string) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
    if (!ok) failures.push(message);
  };
  try {
    // 브라우저를 막 띄운 직후에는 서비스 워커 대상이 아직 안 보일 수 있다(harness의 seedAllowedSites와 같다).
    let worker;
    for (let i = 0; i < 30 && !worker; i++) {
      worker = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
      if (!worker) await sleep(100);
    }
    if (!worker) throw new Error('확장 서비스 워커를 찾지 못했다');
    const extId = worker.url.split('/')[2];

    const popup = await b.newPage('about:blank');
    const popupErrors = collectErrors(b, popup.sessionId);
    await b.goto(popup, `chrome-extension://${extId}/popup.html`);
    await sleep(1500);
    // 3.10: React 팝업. 논문·보고서·사이트 세 탭(WAI-ARIA 탭)이고 한 번에 한 화면만 그린다.
    const state = () =>
      b
        .evalPage(
          popup,
          `JSON.stringify({
      selected: [...document.querySelectorAll('[role=tab][aria-selected=true]')].map((e) => e.textContent),
      tabs: [...document.querySelectorAll('[role=tab]')].map((e) => e.textContent),
      width: document.body.clientWidth,
      height: document.documentElement.scrollHeight,
      theme: document.documentElement.dataset.theme,
      text: (document.querySelector('[role=tabpanel]') || document.body).innerText,
      iframes: document.querySelectorAll('iframe').length })`,
        )
        .then(JSON.parse);
    const clickTab = (name: string) =>
      b.evalPage(
        popup,
        `[...document.querySelectorAll('[role=tab]')].find((e) => e.textContent.startsWith(${JSON.stringify(name)})).click()`,
      );
    const shoot = async (name: string) => {
      if (!process.env.E2E_SCREENSHOT_DIR) return;
      const shot = await b.cdp.send(
        'Page.captureScreenshot',
        { format: 'png', captureBeyondViewport: true },
        popup.sessionId,
      );
      fs.writeFileSync(path.join(process.env.E2E_SCREENSHOT_DIR, `${name}.png`), Buffer.from(shot.data, 'base64'));
    };
    // 3.13(V23): 화면 하나를 밝게·어둡게 둘 다 찍는다(찍을 때만). 끝나면 찍기 전 테마로 돌린다.
    const themeOf = (page: Page) =>
      b.evalPage(page, "chrome.storage.sync.get('settings').then((r) => (r.settings && r.settings.theme) || 'system')");
    const applyTheme = (page: Page, theme: string) =>
      b.evalPage(
        page,
        `chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, theme: '${theme}' } })).then(() => true)`,
      );
    const shootBoth = async (page: Page, name: string) => {
      if (!process.env.E2E_SCREENSHOT_DIR) return;
      const before = await themeOf(page);
      for (const theme of ['light', 'dark']) {
        await applyTheme(page, theme);
        await sleep(300);
        const shot = await b.cdp.send(
          'Page.captureScreenshot',
          { format: 'png', captureBeyondViewport: true },
          page.sessionId,
        );
        fs.writeFileSync(
          path.join(process.env.E2E_SCREENSHOT_DIR, `${name}-${theme}.png`),
          Buffer.from(shot.data, 'base64'),
        );
      }
      await applyTheme(page, before);
      await sleep(300);
    };
    let s = await state();
    check(s.tabs.join() === '논문,보고서,사이트', `팝업에 세 탭이 있다 (${s.tabs})`);
    check(s.selected.join() === '논문', `팝업 기본 탭이 논문이다 (${s.selected})`);
    check(s.width === 400, `팝업 폭 400px (${s.width})`);
    check(s.iframes === 0, 'legacy 화면(iframe)을 쓰지 않는다');
    check(s.theme === 'light' || s.theme === 'dark', `테마가 정해져 있다 (${s.theme})`);
    // 이 하네스에서는 팝업이 탭으로 열려 현재 탭이 확장 페이지라 서지가 없다(직접 입력 안내).
    check(
      s.text.includes('다운로드 이름') && s.text.includes('인용문') && s.text.includes('서지를 찾지 못했습니다'),
      '논문 화면: 서지 칸·다운로드 이름·인용문과 직접 입력 안내가 보인다',
    );
    await b.evalPage(
      popup,
      "chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, theme: 'light' } })).then(() => true)",
    );
    await sleep(300);
    check((await state()).theme === 'light', '설정을 밝게 바꾸면 팝업이 따라간다');
    await shoot('popup-paper-light');

    // 켜짐 스위치는 통합 설정(sync의 settings)에 쓴다.
    await b.evalPage(popup, "document.querySelector('[role=switch]').click()");
    await sleep(300);
    const stored = await b.evalPage(
      popup,
      "chrome.storage.sync.get('settings').then((r) => JSON.stringify(r.settings && r.settings.enabled))",
    );
    check(stored === JSON.stringify({ paper: false, report: true }), `논문 스위치가 통합 설정에 저장된다 (${stored})`);
    await b.evalPage(popup, "document.querySelector('[role=switch]').click()");
    await sleep(300);

    // 어두운 테마: 설정을 바꾸면 열린 화면이 바로 따라간다.
    await b.evalPage(
      popup,
      "chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, theme: 'dark' } })).then(() => true)",
    );
    await sleep(300);
    s = await state();
    check(s.theme === 'dark', `설정을 어둡게 바꾸면 팝업이 따라간다 (${s.theme})`);
    await shoot('popup-paper-dark');

    // M38: downloads.download가 성공해도 실제 파일이 임의 이름의 .txt일 수 있다.
    await b.evalPage(
      popup,
      `(() => {
      const title = document.querySelector('#paper-field-titleMain');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, '서지 내보내기');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    })()`,
    );
    for (const extension of ['bib', 'ris']) {
      await b.evalPage(
        popup,
        `[...document.querySelectorAll('button')].find(el => el.innerText === '.${extension} 저장').click()`,
      );
      const exported = () =>
        fs
          .readdirSync(dir)
          .find((name) => name.normalize().includes('서지 내보내기') && name.endsWith('.' + extension));
      for (let i = 0; i < 40 && !exported(); i++) await sleep(100);
      const file = exported();
      check(
        file && fs.readFileSync(path.join(dir, file), 'utf8').includes('서지 내보내기'),
        `팝업 .${extension} 저장 결과 (${fs.readdirSync(dir)})`,
      );
    }

    await clickTab('보고서');
    await sleep(500);
    s = await state();
    check(s.selected.join() === '보고서', `보고서 탭으로 바뀐다 (${s.selected})`);
    check(s.width === 400, `보고서 탭도 폭 400px (${s.width})`);
    check(s.text.includes('보고서 상세 페이지에서 열어 주세요'), '보고서 화면: 보고서 페이지가 아니라는 안내');
    await shootBoth(popup, 'popup-report');

    // 2.10(PLAN.md S8.3): 사이트 탭. 현재 탭이 확장 페이지라 "쓸 수 없음" 상태다.
    await clickTab('사이트');
    await sleep(500);
    s = await state();
    check(s.selected.join() === '사이트', `사이트 탭이 보인다 (${s.selected})`);
    check(s.text.includes('허용한 사이트') && s.text.includes('쓸 수 없습니다'), '사이트 탭에 상태와 목록이 있다');
    await b.evalPage(
      popup,
      "chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, theme: 'light' } })).then(() => true)",
    );
    await sleep(300);
    await shootBoth(popup, 'popup-site');
    if (process.env.E2E_SCREENSHOT) {
      const shot = await b.cdp.send('Page.captureScreenshot', { format: 'png' }, popup.sessionId);
      fs.writeFileSync(process.env.E2E_SCREENSHOT, Buffer.from(shot.data, 'base64'));
    }
    check(popupErrors.length === 0, `팝업에 콘솔 오류가 없다 ${JSON.stringify(popupErrors)}`);

    const options = await b.newPage('about:blank');
    const optionErrors = collectErrors(b, options.sessionId);
    await b.goto(options, `chrome-extension://${extId}/options.html`);
    await sleep(1500);
    const title = await b.evalPage(options, 'document.title');
    check(title === 'PDF 파일명 설정', `옵션 페이지가 열린다 (${title})`);
    // 3.11: React 옵션 페이지. 양식·일반·사이트 세 탭.
    const optionTabs = () =>
      b
        .evalPage(
          options,
          "JSON.stringify([...document.querySelectorAll('[role=tablist][aria-label=설정] [role=tab]')].map((e) => e.textContent))",
        )
        .then(JSON.parse);
    const clickOption = (name: string) =>
      b.evalPage(
        options,
        `[...document.querySelectorAll('[role=tab]')].find((e) => e.textContent === ${JSON.stringify(name)}).click()`,
      );
    const shootOptions = async (name: string) => {
      if (!process.env.E2E_SCREENSHOT_DIR) return;
      const shot = await b.cdp.send(
        'Page.captureScreenshot',
        { format: 'png', captureBeyondViewport: true },
        options.sessionId,
      );
      fs.writeFileSync(path.join(process.env.E2E_SCREENSHOT_DIR, `${name}.png`), Buffer.from(shot.data, 'base64'));
    };
    const setTheme = (theme: string) =>
      b.evalPage(
        options,
        `chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, theme: '${theme}' } })).then(() => true)`,
      );
    check(
      (await optionTabs()).join() === '양식,일반,AI,폴더 정리,사이트',
      '옵션 페이지에 다섯 탭이 있다(5.10: AI, 6.2: 폴더 정리)',
    );
    const optionText = () => b.evalPage(options, 'document.body.innerText');
    check(
      (await optionText()).includes('기본 확장 양식') && (await optionText()).includes('미리보기'),
      '양식 탭: 목록과 미리보기',
    );
    // 새 양식 → 저장하면 내 양식에 생긴다
    await b.evalPage(
      options,
      "[...document.querySelectorAll('button')].find((e) => e.textContent === '새 양식').click()",
    );
    await sleep(200);
    await b.evalPage(options, "[...document.querySelectorAll('button')].find((e) => e.textContent === '저장').click()");
    await sleep(500);
    const presetIndex = await b.evalPage(
      options,
      "chrome.storage.sync.get('presetIndex').then((r) => (r.presetIndex || []).length)",
    );
    check(presetIndex === 1, `새 양식을 저장하면 sync에 들어간다 (${presetIndex})`);
    await setTheme('light');
    await sleep(300);
    await shootOptions('options-presets-light');
    await setTheme('dark');
    await sleep(300);
    await shootOptions('options-presets-dark');
    await clickOption('일반');
    await sleep(300);
    check((await optionText()).includes('파일 이름 최대 길이'), '일반 탭');
    await shootBoth(options, 'options-general');
    // 5.12: 이 e2e는 LLM을 전부 끈 상태다(크롬 테스트판에는 내장 모델이 없고, 외부 모델을 연결하지 않았다).
    // 결정론적 기능(다운로드 이름·사이트)은 이 상태에서 돈다.
    const llmStatus = await b.evalPage(options, "chrome.runtime.sendMessage({ type: 'llm-status' })");
    check(
      llmStatus && llmStatus.available === false && llmStatus.externalAvailable === false,
      `LLM을 전부 끈 상태다(llm-status: ${JSON.stringify(llmStatus && { available: llmStatus.available, reason: llmStatus.reason })})`,
    );
    // 5.10: AI 탭(내장 모델 칸·외부 모델 연결). 보관소가 없으면 키 보관소 칸은 아직 없다
    await clickOption('AI');
    await sleep(500);
    // 내장 모델 상태에 따라 외부 설정이 접혀 있을 수 있다. 사용자가 보는 화면에서 펼친다.
    await b.evalPage(
      options,
      `[...document.querySelectorAll('details:not([open]) > summary')]
        .find((el) => el.textContent.includes('외부 AI 설정'))?.click()`,
    );
    check(
      (await optionText()).includes('크롬 내장 AI 모델') && (await optionText()).includes('외부 AI 모델 연결'),
      'AI 탭: 내장 모델·외부 모델 연결',
    );
    await shootBoth(options, 'options-ai');
    // 6.6b: 사용 한도 칸. 실제 서비스 워커의 IndexedDB 사용 기록을 읽고(외부 호출이 없어 0), 고친 한도가 local에 저장된다
    check(
      (await optionText()).includes('외부 AI 사용 한도') && (await optionText()).includes('0 사용'),
      'AI 탭: 사용 한도 칸(사용량 0)',
    );
    await b.evalPage(
      options,
      `(() => {
        const input = document.querySelector('[aria-label="최근 1시간 호출 수 한도"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '30');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        [...document.querySelectorAll('button')].find((e) => e.textContent === '한도 저장').click();
        return true;
      })()`,
    );
    await sleep(500);
    const savedUsage = await b.evalPage(
      options,
      "chrome.storage.local.get('llmUsageLimits').then((r) => r.llmUsageLimits)",
    );
    check(
      savedUsage?.limits?.calls?.hour === 30 &&
        savedUsage?.limits?.calls?.day === 300 &&
        savedUsage?.retentionDays === 7,
      `사용 한도: 저장하면 local에 들어간다 (${JSON.stringify(savedUsage?.limits?.calls)})`,
    );
    check((await optionText()).includes('한도를 저장했습니다.'), '사용 한도: 저장 알림');
    const usageStatus = await b.evalPage(options, "chrome.runtime.sendMessage({ type: 'llm-usage-status' })");
    check(
      usageStatus?.ok === true &&
        usageStatus.status.settings.limits.calls.hour === 30 &&
        usageStatus.status.totals.day.calls === 0 &&
        usageStatus.status.block === null,
      `사용 한도: 백그라운드가 새 한도를 읽고 기록은 비었다 (${JSON.stringify(usageStatus?.status?.totals?.day)})`,
    );
    const badUsage = await b.evalPage(
      options,
      `chrome.runtime.sendMessage({ type: 'llm-usage-save', settings: { limits: { calls: { hour: null, day: 300 }, input: { hour: null, day: null }, output: { hour: null, day: null }, cache: { hour: null, day: null } }, retentionDays: 7 } })`,
    );
    check(
      badUsage?.ok === false && badUsage.reason === 'bad-limit' && badUsage.problem?.metric === 'calls',
      `사용 한도: 호출 수를 비운 값은 백그라운드가 거절한다 (${JSON.stringify(badUsage)})`,
    );
    // 6.2: 폴더 정리 탭. 선택 창은 자동화할 수 없어(12.1 결과) 실제 핸들(OPFS)을 같은 IndexedDB에 넣어 상태를 본다.
    // 실제 크롬에서 핸들이 IndexedDB를 거쳐도 쓸 수 있는지, 서비스 워커가 같은 DB에서 읽는지도 본다.
    await clickOption('폴더 정리');
    await sleep(500);
    check((await optionText()).includes('아직 고른 폴더가 없습니다.'), '폴더 정리 탭: 고른 폴더 없음');
    const seeded = await b.evalPage(
      options,
      `(async () => {
        const root = await navigator.storage.getDirectory();
        const handle = await root.getDirectoryHandle('e2e-library', { create: true });
        const db = await new Promise((ok, no) => { const r = indexedDB.open('paper-rename-library'); r.onupgradeneeded = () => r.result.createObjectStore('folders'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
        await new Promise((ok) => { const tx = db.transaction('folders', 'readwrite'); tx.objectStore('folders').put({ handle, name: handle.name, pickedAt: 1000 }, 'root'); tx.oncomplete = ok; });
        db.close();
        return true;
      })()`,
    );
    check(seeded === true, '폴더 정리: 실제 핸들을 저장소에 넣는다');
    const swRead = await b.evalExt(
      extId as string,
      `new Promise((ok) => { const r = indexedDB.open('paper-rename-library'); r.onsuccess = () => { const g = r.result.transaction('folders').objectStore('folders').get('root'); g.onsuccess = async () => { const h = g.result && g.result.handle; ok(h ? h.kind + ':' + h.name + ':' + (await h.queryPermission({ mode: 'readwrite' })) : 'none'); r.result.close(); }; }; })`,
    );
    check(
      swRead === 'directory:e2e-library:granted',
      `폴더 정리: 서비스 워커가 같은 DB에서 핸들을 읽고 쓴다 (${swRead})`,
    );
    await clickOption('양식');
    await clickOption('폴더 정리');
    await sleep(500);
    check((await optionText()).includes('e2e-library — 지금은 쓸 수 있습니다.'), '폴더 정리: 연결된 폴더(이번 세션)');
    await b.evalPage(
      options,
      "chrome.storage.local.set({ libraryStartupAccess: { pickedAt: 1000, access: 'granted', at: 1 } }).then(() => true)",
    );
    await clickOption('양식');
    await clickOption('폴더 정리');
    await sleep(500);
    check(
      (await optionText()).includes('e2e-library — 브라우저를 다시 열어도 권한이 유지됩니다.'),
      '폴더 정리: 시작 때도 권한이 있던 폴더는 유지됨',
    );
    await shootBoth(options, 'options-library');
    const organizerClick = (name: string) =>
      b.evalPage(
        options,
        `[...document.querySelectorAll('[data-organizer] button')].find(el=>el.textContent===${JSON.stringify(name)}).click()`,
      );
    await organizerClick('새 다운로드를 e2e-library에 모으기');
    await sleep(200);
    const inboxPath = path.join(dir, 'Paper Rename Inbox');
    const guide = await b.evalPage(options, `document.querySelector('[data-organizer] dialog[open]')?.innerText`);
    check(
      guide?.includes('Paper Rename Inbox 선택') && guide.includes('다음 창에서') && !fs.existsSync(inboxPath),
      '자동 정리: 폴더를 만들기 전에 임시 폴더 이름과 선택 안내를 표시한다',
    );
    await shootBoth(options, 'options-inbox');
    await organizerClick('나중에');
    // The library handle lives outside Chrome's download directory. Only the inbox may be created here.
    await organizerClick('직접 설정');
    for (let i = 0; i < 100; i++) {
      if (fs.existsSync(inboxPath) && (await optionText()).includes('‘Paper Rename Inbox’ 접근 허용')) break;
      await sleep(100);
    }
    check(
      fs.existsSync(inboxPath) && !fs.readdirSync(inboxPath).length && !fs.existsSync(path.join(dir, 'e2e-library')),
      '자동 정리: 외부 폴더와 같은 이름의 빈 폴더를 만들지 않고 임시 폴더의 확인 파일을 지운다',
    );
    await clickOption('양식');
    await clickOption('폴더 정리');
    await sleep(500);
    await checkFolderRename(b, options, check, shootBoth);
    await checkAutoFix(b, options, extId as string, dir, check);
    await b.evalPage(
      options,
      "[...document.querySelectorAll('button')].find((e) => e.textContent === '연결 끊기').click()",
    );
    await sleep(500);
    check((await optionText()).includes('아직 고른 폴더가 없습니다.'), '폴더 정리: 연결 끊기');
    await b.evalPage(options, "chrome.storage.local.remove('libraryStartupAccess').then(() => true)");
    await clickOption('사이트');
    await sleep(300);
    check(
      (await optionText()).includes('사이트 허용하기') && (await optionText()).includes('사이트 목록'),
      '사이트 탭',
    );
    await setTheme('light');
    await sleep(300);
    await shootBoth(options, 'options-sites');
    check(optionErrors.length === 0, `옵션 페이지에 콘솔 오류가 없다 ${JSON.stringify(optionErrors)}`);
    await checkPdf(b, extId as string, check);
  } catch (error) {
    check(false, (error as Error).message);
  }
  await b.close();
  fs.rmSync(dir, { recursive: true, force: true });
  await checkEnglish(check);
  console.log(`\n${failures.length ? 'FAIL' : 'PASS'}: 화면 확인 ${failures.length}건 실패`);
  process.exit(failures.length ? 1 : 0);
}
// 6.5(PLAN.md 12.4): 폴더 정리의 이름 바꾸기를 실제 크롬에서. 고른 폴더는 OPFS 핸들(선택 창은 자동화할 수 없다). Crossref는
// 이 화면의 요청을 가로채 가짜 답을 준다(실제 api.crossref.org를 부르지 않는다. 보낸 주소에 DOI만 있는지 본다). 모델은 없다.
// 찾기(하위 폴더) → 분석 → Crossref 허락을 한 번 묻기 → 외부 모델 필요 알림 → 미리보기 → 미리보기 뒤에 같은 이름(대소문자 다름)을
// 만들어 두고 실행 → 덮어쓰지 않고 (2) → OPFS에서 결과를 읽는다.
// 6.6: 논문(Crossref type journal-article, 2024)은 `논문/2024/`로 옮기기를 제안하고(근거 Crossref), 옮길 폴더 쪽에 미리보기 뒤 같은 이름을
// 만들어 두어 (2)를 본다. 맞는 폴더가 없는 보고서는 그 자리에서 이름만 바꾼다(6.5의 같은 폴더 겹침).
async function checkFolderRename(
  b: Browser,
  options: Page,
  check: (ok: unknown, message: string) => void,
  shoot: (page: Page, name: string) => Promise<void>,
) {
  const crossrefUrls: string[] = [];
  b.cdp.on((msg: Json) => {
    if (msg.sessionId !== options.sessionId || msg.method !== 'Fetch.requestPaused') return;
    const url: string = msg.params.request.url;
    crossrefUrls.push(url);
    const body = JSON.stringify({
      message: url.endsWith('e2e.report')
        ? {
            type: 'report',
            title: ['Coastal survey report'],
            author: [{ given: 'Chul-su', family: 'Kim' }],
            issued: { 'date-parts': [[2019]] },
          }
        : {
            type: 'journal-article',
            title: ['Sediment transport on the west coast of Korea'],
            author: [{ given: 'Gil-dong', family: 'Hong' }],
            'container-title': ['Journal of Coastal Studies'],
            issued: { 'date-parts': [[2024]] },
          },
    });
    void b.cdp.send(
      'Fetch.fulfillRequest',
      {
        requestId: msg.params.requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/json' },
          { name: 'Access-Control-Allow-Origin', value: '*' },
        ],
        body: Buffer.from(body).toString('base64'),
      },
      options.sessionId,
    );
  });
  await b.cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://api.crossref.org/*' }] }, options.sessionId);
  const filler = Array.from({ length: 4 }, (_, i) => ({
    text: 'Coastal sediment transport modelling and field data',
    x: 72,
    y: 700 - i * 16,
  }));
  const files: Record<string, string> = {
    'paper-doi.pdf': Buffer.from(
      buildPdf({
        pages: [
          {
            texts: [
              { text: 'Sediment Transport on the', x: 72, y: 780 },
              { text: 'West Coast of Korea', x: 72, y: 764 },
              { text: 'DOI: 10.5555/e2e.rename', x: 72, y: 748 },
              ...filler,
            ],
          },
        ],
      }),
    ).toString('base64'),
    'report-doi.pdf': Buffer.from(
      buildPdf({
        pages: [
          {
            texts: [
              { text: 'Coastal Survey Report', x: 72, y: 780 },
              { text: 'DOI: 10.5555/e2e.report', x: 72, y: 748 },
              ...filler,
            ],
          },
        ],
      }),
    ).toString('base64'),
    'scans/scan.pdf': Buffer.from(buildPdf({ pages: [{ image: true }] })).toString('base64'),
    // 연도·자료 유형 폴더(PDF가 아닌 파일만 있어도 폴더 구조로 잡힌다)
    '논문/2024/note.txt': Buffer.from('note').toString('base64'),
  };
  const seeded = await b.evalPage(
    options,
    `(async () => {
      const files = ${JSON.stringify(files)};
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-library', { create: true });
      for (const [path, base64] of Object.entries(files)) {
        const parts = path.split('/');
        const name = parts.pop();
        let dir = root;
        for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
        const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await writable.write(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
        await writable.close();
      }
      return true;
    })()`,
  );
  check(seeded === true, '이름 바꾸기: OPFS 폴더에 PDF를 넣는다(하위 폴더 포함)');
  const until = async (expression: string, label: string, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await b.evalPage(options, expression)) return true;
      await sleep(200);
    }
    check(false, `이름 바꾸기: ${label} (시간 초과)`);
    return false;
  };
  const clickButton = (text: string) =>
    b.evalPage(
      options,
      `(() => { const e = [...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(text)}); if (e) e.click(); return !!e; })()`,
    );
  check(
    await b.evalPage(
      options,
      "document.querySelector('[data-notice=transfer]')?.textContent.includes('api.crossref.org')",
    ),
    '이름 바꾸기: 분석 전에 전송 알림',
  );
  check(await clickButton('PDF 찾고 분석하기'), '이름 바꾸기: 분석 단추');
  if (!(await until("!!document.querySelector('[data-ask=crossref]')", 'Crossref 허락을 묻는다'))) return;
  check(
    await b.evalPage(
      options,
      "document.querySelector('[data-ask=crossref]').textContent.includes('DOI가 있는 파일이 2개') && document.querySelectorAll('[data-ask=crossref]').length === 1",
    ),
    '이름 바꾸기: 허락은 한 번(파일 수와 함께)',
  );
  check(crossrefUrls.length === 0, '이름 바꾸기: 허락 전에는 Crossref에 묻지 않는다');
  check(
    await b.evalPage(options, 'document.querySelector(\'[data-row="scans/scan.pdf"] [data-source]\')?.dataset.source'),
    '이름 바꾸기: 하위 폴더의 스캔본도 찾았다',
  );
  check(
    (await b.evalPage(
      options,
      'document.querySelector(\'[data-row="scans/scan.pdf"] [data-source]\')?.dataset.source',
    )) === 'needs-external-model' && (await b.evalPage(options, "!!document.querySelector('[data-ask=external]')")),
    '이름 바꾸기: 스캔본은 외부 모델 필요(한 번 알림)',
  );
  await clickButton('Crossref 쓰기');
  if (
    !(await until(
      "[...document.querySelectorAll('button')].some((e) => e.textContent === '고른 2개 바꾸기')",
      '미리보기',
    ))
  )
    return;
  check(
    JSON.stringify([...crossrefUrls].sort()) ===
      JSON.stringify([
        'https://api.crossref.org/works/10.5555%2Fe2e.rename',
        'https://api.crossref.org/works/10.5555%2Fe2e.report',
      ]),
    `이름 바꾸기: Crossref에는 DOI만 보냈다 ${JSON.stringify(crossrefUrls)}`,
  );
  const proposed = (await b.evalPage(
    options,
    'document.querySelector(\'[data-row="paper-doi.pdf"] input[aria-label$="새 이름"]\')?.value',
  )) as string;
  check(
    typeof proposed === 'string' && proposed.includes('Sediment transport') && proposed.endsWith('.pdf'),
    `이름 바꾸기: 다운로드와 같은 양식의 새 이름 (${proposed})`,
  );
  check(
    await b.evalPage(
      options,
      "document.querySelector('[data-row=\"paper-doi.pdf\"] [data-source]')?.textContent.includes('Crossref(DOI)')",
    ),
    '이름 바꾸기: 근거 Crossref(DOI)',
  );
  // 6.6: 옮길 폴더 제안과 근거
  check(
    (await b.evalPage(options, 'document.querySelector(\'[data-row="paper-doi.pdf"] select\')?.value')) ===
      'f:논문/2024' &&
      (await b.evalPage(
        options,
        "document.querySelector('[data-row=\"paper-doi.pdf\"] [data-reason]')?.textContent === '연도 2024 · 논문(Crossref)'",
      )),
    '옮기기: 논문(Crossref)·2024는 논문/2024/로 제안',
  );
  check(
    (await b.evalPage(options, 'document.querySelector(\'[data-row="report-doi.pdf"] select\')?.value')) === '',
    '옮기기: 맞는 폴더가 없는 보고서는 그대로',
  );
  // 6.7: 주제 폴더(scans) 분류 단추와 단추 앞 전송 알림. 이 e2e는 LLM을 끈 상태라 누르면 "외부 모델 필요"로 멈추고 제안은 그대로다
  check(
    await b.evalPage(
      options,
      "document.querySelector('[data-notice=topic]')?.textContent.includes('PDF 이름 몇 개와 논문 제목·학술지·연도')",
    ),
    '주제 분류: 단추 앞에 전송 알림(폴더 안 PDF 이름 표본 포함)',
  );
  check(await clickButton('주제 폴더로 분류(AI)'), '주제 분류: 단추');
  await until(
    // 새 프로필은 환경에 따라 내장 모델을 내려받아야 하거나 아예 지원하지 않는다.
    `[...document.querySelectorAll('[role=status]')].some(({textContent: text}) =>
      (text.startsWith('주제 분류를 멈췄습니다. 내장 AI 모델을') && text.includes('내려받') && !text.includes('downloading')) ||
      (text.startsWith('내장 모델로 이 자료를 분류할 수 없습니다') && text.includes('AI 탭에서 외부 모델을 연결'))
    )`,
    '주제 분류: 쓸 수 있는 모델이 없으면 이유를 글로 알리고 멈춘다',
  );
  check(
    (await b.evalPage(options, 'document.querySelector(\'[data-row="paper-doi.pdf"] select\')?.value')) ===
      'f:논문/2024',
    '주제 분류: 멈춰도 규칙 제안은 그대로',
  );
  const reportName = (await b.evalPage(
    options,
    'document.querySelector(\'[data-row="report-doi.pdf"] input[aria-label$="새 이름"]\')?.value',
  )) as string;
  await shoot(options, 'options-library-rename-preview');
  // 미리보기 뒤에 같은 이름(대문자)이 생겼다: 실행 직전에 다시 읽어 덮어쓰지 않아야 한다. 논문은 옮길 폴더에, 보고서는 그 자리에
  const clash = proposed.toUpperCase().replace(/\.PDF$/, '.pdf');
  const reportClash = reportName.toUpperCase().replace(/\.PDF$/, '.pdf');
  await b.evalPage(
    options,
    `(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-library');
      const dest = await (await root.getDirectoryHandle('논문')).getDirectoryHandle('2024');
      for (const [dir, name] of [[dest, ${JSON.stringify(clash)}], [root, ${JSON.stringify(reportClash)}]]) {
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write('KEEP');
        await w.close();
      }
      return true;
    })()`,
  );
  await clickButton('고른 2개 바꾸기');
  if (!(await until("!!document.querySelector('[data-summary]')", '실행 결과'))) return;
  await shoot(options, 'options-library-rename-done');
  const listing = (await b.evalPage(
    options,
    `(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-library');
      const dest = await (await root.getDirectoryHandle('논문')).getDirectoryHandle('2024');
      const list = async (dir) => { const names = []; for await (const [name] of dir.entries()) names.push(name); return names.sort(); };
      const read = async (dir, name) => (await (await dir.getFileHandle(name)).getFile()).text();
      return {
        names: await list(root),
        dest: await list(dest),
        keep: await read(dest, ${JSON.stringify(clash)}),
        keepReport: await read(root, ${JSON.stringify(reportClash)}),
      };
    })()`,
  )) as { names: string[]; dest: string[]; keep: string; keepReport: string };
  // OPFS는 대소문자를 가린다(APFS와 다르다): 대문자 이름과 겹치지 않아도 우리 규칙은 같은 이름으로 보고 (2)를 붙인다
  const expected = proposed.replace(/\.pdf$/, ' (2).pdf');
  const expectedReport = reportName.replace(/\.pdf$/, ' (2).pdf');
  check(
    listing.keepReport === 'KEEP' &&
      listing.names.includes(expectedReport) &&
      !listing.names.includes('report-doi.pdf'),
    `이름 바꾸기: 덮어쓰지 않고 (2), 원래 이름은 없다 ${JSON.stringify(listing)}`,
  );
  check(
    listing.keep === 'KEEP' &&
      listing.dest.includes(expected) &&
      !listing.names.includes('paper-doi.pdf') &&
      !listing.names.includes(expected),
    `옮기기: 옮길 폴더의 같은 이름을 덮어쓰지 않고 (2), 고른 폴더에는 남지 않는다 ${JSON.stringify(listing)}`,
  );
  const journal = await b.evalPage(
    options,
    "new Promise((ok) => { const r = indexedDB.open('paper-rename-library'); r.onsuccess = () => { const g = r.result.transaction('journal').objectStore('journal').getAll(); g.onsuccess = () => { ok(g.result.map((e) => [e.state, e.from, e.to, e.toDir ?? null]).sort()); r.result.close(); }; }; })",
  );
  check(
    JSON.stringify(journal) ===
      JSON.stringify(
        [
          ['done', 'paper-doi.pdf', expected, ['논문', '2024']],
          ['done', 'report-doi.pdf', expectedReport, null],
        ].sort(),
      ),
    `이름 바꾸기: 기록(되돌리기용) ${JSON.stringify(journal)}`,
  );
  // 6.8: 되돌리기. 원래 이름 하나(report-doi.pdf)에 그 사이 다른 파일을 만들어 두고 되돌린다 → 덮어쓰지 않고 (2),
  // 옮긴 논문은 고른 폴더의 원래 이름으로, 기록이 비고 표를 비운다.
  if (!(await until("!!document.querySelector('[data-undo-latest]')", '되돌리기 단추'))) return;
  await b.evalPage(
    options,
    `(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-library');
      const w = await (await root.getFileHandle('report-doi.pdf', { create: true })).createWritable();
      await w.write('LATE');
      await w.close();
      return true;
    })()`,
  );
  check(await clickButton('이 실행 되돌리기'), '되돌리기: 최근 실행의 단추');
  if (!(await until("!!document.querySelector('[data-undo-result]')", '되돌리기 결과'))) return;
  await shoot(options, 'options-library-undo-done');
  const undone = (await b.evalPage(
    options,
    `(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-library');
      const dest = await (await root.getDirectoryHandle('논문')).getDirectoryHandle('2024');
      const list = async (dir) => { const names = []; for await (const [name] of dir.entries()) names.push(name); return names.sort(); };
      const read = async (dir, name) => (await (await dir.getFileHandle(name)).getFile()).text();
      return {
        names: await list(root),
        dest: await list(dest),
        late: await read(root, 'report-doi.pdf'),
        rows: document.querySelectorAll('[data-row]').length,
        lines: [...document.querySelectorAll('[data-undo-line]')].map((e) => e.getAttribute('data-undo-line')),
      };
    })()`,
  )) as { names: string[]; dest: string[]; late: string; rows: number; lines: string[] };
  check(
    undone.names.includes('paper-doi.pdf') &&
      !undone.dest.includes(expected) &&
      undone.dest.includes(clash) &&
      undone.late === 'LATE' &&
      undone.names.includes('report-doi (2).pdf') &&
      !undone.names.includes(expectedReport) &&
      undone.lines.length === 2 &&
      undone.lines.every((line) => line === 'restored') &&
      undone.rows === 0,
    `되돌리기: 원래 폴더·이름으로, 그 사이 생긴 같은 이름은 덮어쓰지 않고 (2), 표를 비움 ${JSON.stringify(undone)}`,
  );
  const left = await b.evalPage(
    options,
    "new Promise((ok) => { const r = indexedDB.open('paper-rename-library'); r.onsuccess = () => { const g = r.result.transaction('journal').objectStore('journal').count(); g.onsuccess = () => { ok(g.result); r.result.close(); }; }; })",
  );
  check(left === 0, `되돌리기: 기록이 빈다 (${JSON.stringify(left)})`);
  await b.cdp.send('Fetch.disable', {}, options.sessionId);
}
// 6.3: 번들한 pdf.js(워커·CMap 자원)가 확장 화면에서 도는지 e2e 빌드 전용 화면(pdf-check.html)에서 본다.
// 글·DOI·스캔본 판정, 미리 정의된 CMap 한글(자원을 확장에서 읽어야 나온다), 첫 쪽 그림, 콘솔·CSP 오류, 확장 밖 요청이 없는지.
// 6.9(PLAN.md 12.5): 다운로드 후 자동 보정을 실제 크롬에서. 저장 폴더를 고른 폴더 이름(e2e-library)으로 두고 켠 뒤, 이름을 정할 수 없는
// 등록 사이트 PDF(본 적 없는 KCI 논문)를 받는다 → 크롬이 다운로드 안 e2e-library/에 원래 이름으로 저장한다(이름 정하기 뒤 맡기).
// 고른 폴더(OPFS)에는 같은 이름·같은 바이트의 PDF를 미리 넣어 둔다(실제 디스크의 다운로드 폴더를 OPFS로 고를 수는 없다):
// 끝나면 서비스 워커가 offscreen 문서에 이름만 보내고, offscreen이 고른 폴더에서 그 파일을 열어 pdf.js로 읽는다(읽기 성공이면 읽기 실패가
// 아닌 llm-failed로 남는다). Crossref는 꺼 두고(실제 api.crossref.org를 부르지 않는다) 모델은 없으므로 그대로 두고 기록한다.
// 끄면 지금처럼(기본 위치) 저장한다.
async function checkAutoFix(
  b: Browser,
  options: Page,
  extId: string,
  dir: string,
  check: (ok: unknown, message: string) => void,
) {
  const pdf = Buffer.from(
    buildPdf({
      pages: [
        {
          texts: [
            { text: 'Shell middens of the west coast', x: 72, y: 780 },
            ...Array.from({ length: 6 }, (_, i) => ({
              text: 'Coastal shell midden excavation records and field notes',
              x: 72,
              y: 740 - i * 16,
            })),
          ],
        },
      ],
    }),
  );
  const served: string[] = [];
  let finishStaged: (() => void) | undefined;
  const server = https.createServer(tlsOptions(), (req, res) => {
    served.push(req.url ?? '');
    const name = req.url?.includes('OFF') ? 'AUTOOFF.pdf' : 'AUTOFIX.pdf';
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Content-Length': pdf.length,
    });
    if (req.url?.includes('STAGED')) {
      res.write(pdf.subarray(0, -1));
      finishStaged = () => res.end(pdf.subarray(-1));
    } else res.end(pdf);
  });
  await new Promise<void>((r) => server.listen(PORT, r));
  const url = (id: string) =>
    `https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=${id}`;
  const waitFile = async (file: string) => {
    for (let i = 0; i < 100; i++) {
      if (fs.existsSync(file) && fs.statSync(file).size === pdf.length) return true;
      await sleep(100);
    }
    return false;
  };
  try {
    const setup = await b.evalPage(
      options,
      `(async () => {
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-library', { create: true });
        const writable = await (await root.getFileHandle('AUTOFIX.pdf', { create: true })).createWritable();
        await writable.write(Uint8Array.from(atob(${JSON.stringify(pdf.toString('base64'))}), (c) => c.charCodeAt(0)));
        await writable.close();
        const { settings } = await chrome.storage.sync.get('settings');
        window.__e2ePrevSettings = settings;
        await chrome.storage.sync.set({ settings: { ...settings, downloadFolder: 'e2e-library', useCrossref: false } });
        await chrome.storage.local.set({ libraryAutoFix: { enabled: true } });
        return true;
      })()`,
    );
    check(setup === true, '자동 보정: 저장 폴더 = 고른 폴더, 켜기, 고른 폴더에 같은 PDF');
    await sleep(500);
    check(
      (await b.evalPage(options, `!!document.querySelector('[data-autofix-toggle]')?.checked`)) === true &&
        (await b.evalPage(options, `document.querySelector('[data-autofix-ready]') === null`)) === true,
      '자동 보정: 옵션 화면이 켜짐·켤 수 있음을 보인다',
    );
    const page = await b.newPage(url('AUTOFIX'));
    const routed = await waitFile(path.join(dir, 'e2e-library', 'AUTOFIX.pdf'));
    check(
      routed,
      `자동 보정: 이름을 못 정한 등록 사이트 PDF를 다운로드 안 e2e-library/에 원래 이름으로 저장한다 (${served.length}회 요청)`,
    );
    let entry: Json = null;
    for (let i = 0; i < 100 && !entry; i++) {
      await sleep(100);
      const log = await b.evalPage(
        options,
        `chrome.storage.local.get('libraryAutoFixLog').then((r) => r.libraryAutoFixLog || [])`,
      );
      entry = (log as Json[]).find((e) => e.file === 'AUTOFIX.pdf') ?? null;
    }
    check(
      entry?.status === 'skipped' &&
        ((entry.reason === 'needs-user' && entry.detail === 'needs-external-model') ||
          (entry.reason === 'unresolved' && entry.detail === 'llm-failed')),
      `자동 보정: 끝나면 offscreen이 고른 폴더의 파일을 읽고 결과를 기록한다 (${JSON.stringify(entry)})`,
    );
    check(
      fs.readFileSync(path.join(dir, 'e2e-library', 'AUTOFIX.pdf')).equals(pdf),
      '자동 보정: 쓸 수 있는 모델이 없으면 원래 이름과 PDF 내용을 보존한다',
    );
    // 기록은 고친 뒤 바로 남고, 놓기·문서 닫기는 그 뒤에 온다: 잠깐 기다리며 본다
    let contexts: Json = null;
    for (let i = 0; i < 30 && contexts !== 0; i++) {
      contexts = await b.evalExt(
        extId,
        `chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).then((c) => c.length)`,
      );
      if (contexts !== 0) await sleep(100);
    }
    check(contexts === 0, `자동 보정: 줄이 비면 offscreen 문서를 닫는다 (${contexts}개)`);
    await sleep(300);
    check(
      (await b.evalPage(options, `document.querySelectorAll('[data-autofix-line]').length`)) >= 1,
      '자동 보정: 옵션 화면에 최근 결과가 보인다',
    );
    await b.closePage(page);
    // 끄면 지금처럼: 기본 위치(다운로드 맨 위)에 원래 이름
    await b.evalPage(options, `chrome.storage.local.set({ libraryAutoFix: { enabled: false } }).then(() => true)`);
    const offPage = await b.newPage(url('AUTOOFF'));
    check(
      (await waitFile(path.join(dir, 'AUTOOFF.pdf'))) && !fs.existsSync(path.join(dir, 'e2e-library', 'AUTOOFF.pdf')),
      '자동 보정: 끄면 맡지 않는다(기본 위치)',
    );
    await b.closePage(offPage);
    // Chrome의 실제 다운로드 폴더와 OPFS는 다른 공간이다. 완료 직전에 같은 이름·바이트를
    // 시험용 OPFS 임시 폴더에도 넣고 워커의 검증, 이동과 실제 최종 경로 기록을 확인한다.
    await b.evalPage(
      options,
      `(async()=>{
      const handle=await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-inbox',{create:true});
      await new Promise((ok,no)=>{
        const r=indexedDB.open('paper-rename-library');
        r.onsuccess=()=>{
          const tx=r.result.transaction('folders','readwrite');
          tx.objectStore('folders').put({handle,name:handle.name,pickedAt:2000},'inbox');
          tx.oncomplete=()=>{r.result.close();ok(true)};tx.onerror=()=>no(tx.error);
        };
      });
      await chrome.storage.local.set({downloadOrganizer:{root:1000,inbox:2000,paper:true,report:true,mode:'flat',notify:false,external:false}});
    })()`,
    );
    const access = await b.newPage(`chrome-extension://${extId}/options.html#folder-access`);
    try {
      const status = await b.evalPage(
        access,
        `(async()=>{
          for(let i=0;i<60;i++){
            if(document.querySelector('main [role=status]')?.innerText.includes('두 폴더 모두')) return true;
            await new Promise(resolve=>setTimeout(resolve,100));
          }
          return false;
        })()`,
      );
      check(status, '폴더 권한: 두 폴더가 허용된 경우 전용 탭에서 다시 요청하지 않는다');
    } finally {
      await b.closePage(access);
    }
    for (const [target, expected] of [
      [url('STAGED'), 'AUTOFIX (2).pdf'],
      ['https://heripo.app/api/basecamp/reports/r1/files/f2/download?STAGED', 'AUTOFIX.pdf'],
    ] as const) {
      const isReport = target.includes('heripo.app');
      const folder = isReport ? 'e2e-library/보고서' : 'e2e-library';
      if (isReport) {
        await b.evalPage(
          options,
          `(async()=>{
           const dest=await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-library');
           await dest.getDirectoryHandle('논문',{create:true});
           await dest.getDirectoryHandle('보고서',{create:true});
           await chrome.storage.local.set({downloadOrganizer:{root:1000,inbox:2000,paper:false,report:true,mode:'existing',notify:false,external:false}});
          })()`,
        );
      }
      await b.evalPage(options, `chrome.storage.local.remove('organizedDownloads')`);
      const stagedPage = await b.newPage(target);
      const stage = await b.evalPage(
        options,
        `(async()=>{
      const [job]=Object.values((await chrome.storage.local.get('pendingOrganizePdfs')).pendingOrganizePdfs||{});
      if(!job)return null;
      const handle=await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-inbox');
      const out=await (await handle.getFileHandle(job.stage,{create:true})).createWritable();
      await out.write(Uint8Array.from(atob(${JSON.stringify(pdf.toString('base64'))}),c=>c.charCodeAt(0)));
      await out.close();
      return job.stage;
    })()`,
      );
      finishStaged?.();
      check(
        stage && (await waitFile(path.join(dir, 'e2e-inbox', stage))),
        '자동 정리: Chrome이 전용 임시 폴더에 PDF를 저장한다',
      );
      let saved: Json = null;
      for (let i = 0; i < 100 && !saved; i++) {
        await sleep(150);
        saved = await b.evalPage(
          options,
          `chrome.storage.local.get('organizedDownloads').then(r=>r.organizedDownloads?.[0])`,
        );
      }
      check(
        saved?.folder === folder && saved.file === expected && saved.status === 'saved',
        `자동 정리: 충돌 번호와 실제 경로를 기록한다 (${JSON.stringify(saved)})`,
      );
      const verified = await b.evalPage(
        options,
        `(async()=>{
      const root=await navigator.storage.getDirectory();
      const inbox=await root.getDirectoryHandle('e2e-inbox');
      for await(const key of inbox.keys())return false;
      let dest=root;
      for(const part of ${JSON.stringify(folder.split('/'))}) dest=await dest.getDirectoryHandle(part);
      return (await (await dest.getFileHandle(${JSON.stringify(expected)})).getFile()).size===${pdf.length};
    })()`,
      );
      check(verified, '자동 정리: 검증한 복사본은 남고 임시 파일은 사라진다');
      await b.closePage(stagedPage);
    }
  } finally {
    await b
      .evalPage(
        options,
        `(async () => {
        if (window.__e2ePrevSettings) await chrome.storage.sync.set({ settings: window.__e2ePrevSettings });
        await chrome.storage.local.remove(['libraryAutoFix', 'libraryAutoFixLog', 'downloadOrganizer','organizedDownloads','pendingOrganizePdfs']);
        return true;
      })()`,
      )
      .catch(() => undefined);
    server.close();
  }
}

async function checkPdf(b: Browser, extId: string, check: (ok: unknown, message: string) => void) {
  const page = await b.newPage('about:blank');
  const errors = collectErrors(b, page.sessionId);
  const requests: string[] = [];
  b.cdp.on((msg: Json) => {
    if (msg.sessionId === page.sessionId && msg.method === 'Network.requestWillBeSent')
      requests.push(msg.params.request.url);
  });
  await b.cdp.send('Network.enable', {}, page.sessionId);
  await b.goto(page, `chrome-extension://${extId}/pdf-check.html`);
  await sleep(500);
  const lines = (y: number): PdfText[] =>
    Array.from({ length: 5 }, (_, i) => ({ text: 'Coastal sediment transport modelling', x: 72, y: y - i * 14 }));
  const run = async (bytes: Uint8Array) =>
    b.evalPage(page, `pdfCheck(${JSON.stringify(Buffer.from(bytes).toString('base64'))})`);
  const text = await run(
    buildPdf({
      pages: [
        {
          texts: [
            { text: 'DOI: 10.1234/cel.2025.001', x: 72, y: 780 },
            { text: '한국고고학보', x: 72, y: 760, font: 'predefined' },
            ...lines(740),
          ],
        },
      ],
    }),
  );
  check(
    text?.read?.ok && text.read.doi === '10.1234/cel.2025.001' && text.read.textStatus === 'text',
    `PDF 읽기: 글·DOI (${JSON.stringify(text?.read?.doi)}, ${text?.read?.textStatus})`,
  );
  check(
    text?.read?.pages?.[0]?.includes('한국고고학보'),
    'PDF 읽기: 미리 정의된 CMap 한글을 확장 자원(/pdfjs/cmaps/)으로 읽는다',
  );
  check(
    text?.image?.type === 'image/jpeg' && text.image.size > 1000,
    `PDF 읽기: 첫 쪽 그림 ${JSON.stringify(text?.image)}`,
  );
  const good = buildPdf({ pages: [{ texts: [{ text: 'DOI: 10.5555/after.fail', x: 72, y: 780 }, ...lines(760)] }] });
  const big = buildPdf({ pages: Array.from({ length: 300 }, () => ({ texts: lines(780) })) });
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
  const sequence = await b.evalPage(
    page,
    `pdfSequence(${JSON.stringify([
      { base64: b64(buildPdf({ encrypted: true, pages: [{ texts: lines(780) }] })) },
      { base64: b64(new TextEncoder().encode('not a pdf at all')) },
      { base64: b64(big), abortMs: 1 },
      { base64: b64(good) },
    ])})`,
  );
  check(
    JSON.stringify(sequence?.map((r: Json) => r.reason ?? r.doi)) ===
      JSON.stringify(['encrypted', 'invalid', 'aborted', '10.5555/after.fail']),
    `PDF 읽기: 같은 워커로 암호·깨진 파일·도중 취소 뒤에도 다음 파일을 읽는다 ${JSON.stringify(sequence?.map((r: Json) => r.reason ?? r.doi))}`,
  );
  const scan = await run(buildPdf({ pages: [{ image: true }] }));
  check(
    scan?.read?.ok && scan.read.textStatus === 'scanned',
    `PDF 읽기: 그림만 있는 쪽은 스캔본 (${scan?.read?.textStatus})`,
  );
  // 6.4: 서지 결정 사슬. 스캔본은 첫 쪽 그림을 ocr-bib로 보낸다. 잡음 그림이라 base64가 llm-run의 보통 상한(5만 자)을 넘는다. 관문이 큰 입력을 받아 백그라운드까지 가면
  // 이미지를 처리할 모델이 없어 no-vision이 온다(관문이 막았으면 응답이 없어 llm-failed가 된다). DOI가 있으면 허락을 묻는 상태(네트워크 없음).
  const scanOutcome = await b.evalPage(
    page,
    `pdfResolve(${JSON.stringify(b64(buildPdf({ pages: [{ image: 'noise' }] })))}, 'granted')`,
  );
  check(
    scanOutcome?.status === 'needs-external-model' && scanOutcome.reason === 'no-vision',
    `PDF 서지: 스캔본 첫 쪽 그림이 메시지 관문을 지나 이미지 지원 모델이 없음을 알린다 ${JSON.stringify(scanOutcome)}`,
  );
  const consentOutcome = await b.evalPage(page, `pdfResolve(${JSON.stringify(b64(good))}, 'unknown')`);
  check(
    consentOutcome?.status === 'needs-crossref-consent' && consentOutcome.doi === '10.5555/after.fail',
    `PDF 서지: DOI가 있고 Crossref 허락 전이면 묻는다 ${JSON.stringify(consentOutcome)}`,
  );
  const outside = requests.filter(
    (url) => !url.startsWith(`chrome-extension://${extId}/`) && !url.startsWith('blob:') && !url.startsWith('data:'),
  );
  check(outside.length === 0, `PDF 읽기: 확장 밖으로 요청하지 않는다 ${JSON.stringify(outside)}`);
  check(errors.length === 0, `PDF 읽기 화면에 콘솔 오류가 없다 ${JSON.stringify(errors)}`);
}

// 4.12: 브라우저 언어가 영어면 팝업·설정 화면이 영어이고 한글이 없다(빌드한 _locales/en을 실제 크롬이 읽는지 본다).
// 팝업은 웹 페이지가 아닌 탭에서 열려 서지가 없다. 설정의 양식 미리보기 견본 서지는 한국어 데이터라 뺀다.
async function checkEnglish(check: (ok: unknown, message: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-ui-en-'));
  const b = await launch({ extensions: [EXT], downloadDir: dir, lang: 'en' });
  try {
    let worker;
    for (let i = 0; i < 30 && !worker; i++) {
      worker = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
      if (!worker) await sleep(100);
    }
    if (!worker) throw new Error('확장 서비스 워커를 찾지 못했다(en)');
    const extId = worker.url.split('/')[2];
    const page = await b.newPage('about:blank');
    const errors = collectErrors(b, page.sessionId);
    const textOf = () =>
      b.evalPage(
        page,
        `(() => { const c = document.body.cloneNode(true); c.querySelectorAll('section[aria-label=Preview] dd').forEach((d) => d.remove());
          const attrs = [...c.querySelectorAll('[aria-label],[title],[placeholder]')].map((e) => [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('placeholder')].join(' ')).join(' ');
          return document.title + ' ' + document.documentElement.lang + ' ' + c.innerText + ' ' + attrs; })()`,
      );
    const clickTab = (name: string) =>
      b.evalPage(
        page,
        `[...document.querySelectorAll('[role=tab]')].find((e) => e.textContent.startsWith(${JSON.stringify(name)})).click()`,
      );
    const texts = [];
    await b.goto(page, `chrome-extension://${extId}/popup.html`);
    await sleep(1500);
    texts.push(await textOf());
    for (const tab of ['Report', 'Site']) {
      await clickTab(tab);
      await sleep(400);
      texts.push(await textOf());
    }
    check(/Paper/.test(texts[0]) && / en /.test(texts[0]), `영어 팝업 (${texts[0].slice(0, 60)})`);
    await b.goto(page, `chrome-extension://${extId}/options.html`);
    await sleep(1500);
    const optionsTitle = await b.evalPage(page, 'document.title');
    check(optionsTitle === 'PDF filename settings', `영어 설정 화면 제목 (${optionsTitle})`);
    texts.push(await textOf());
    for (const tab of ['General', 'AI', 'Sites']) {
      await clickTab(tab);
      await sleep(400);
      texts.push(await textOf());
    }
    const hangul = texts.join('\n').match(/[^\n]{0,20}[\uac00-\ud7a3][^\n]{0,20}/g) || [];
    check(hangul.length === 0, `영어 화면에 한글이 없다 ${JSON.stringify(hangul.slice(0, 5))}`);
    check(errors.length === 0, `영어 화면에 콘솔 오류가 없다 ${JSON.stringify(errors)}`);
  } catch (error) {
    check(false, `영어 화면: ${(error as Error).message}`);
  }
  await b.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

main();
