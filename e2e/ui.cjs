// node e2e/ui.cjs [--ext DIR]
// 팝업·설정 화면을 실제 크로미움에서 열어 본다. 콘솔 오류·예외가 없고, 팝업의 두 탭이 제 화면을 보이는지 확인한다.
// (1.16에서 손으로 확인하던 것을 옮겼다.)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, sleep } = require('./harness.cjs');

const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const EXT = path.resolve(arg('--ext', path.join(__dirname, '../.output-e2e/chrome-mv3')));
if (!fs.existsSync(path.join(EXT, 'manifest.json'))) {
  console.error(`빌드 결과가 없다: ${EXT}. 먼저 pnpm build를 실행한다.`);
  process.exit(2);
}

function collectErrors(b, sessionId) {
  const errors = [];
  b.cdp.on((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown')
      errors.push('예외: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error')
      errors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  return errors;
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-ui-'));
  const b = await launch({ extensions: [EXT], downloadDir: dir });
  const failures = [];
  const check = (ok, message) => {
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
    const state = () =>
      b
        .evalPage(
          popup,
          `JSON.stringify({
      selected: [...document.querySelectorAll('[aria-selected=true]')].map(e => e.dataset.panel),
      width: document.body.clientWidth,
      frames: [...document.querySelectorAll('iframe')].map(f => ({ panel: f.dataset.panel, loaded: !!f.getAttribute('src'), visible: !f.hidden && f.offsetHeight > 0, title: f.contentDocument && f.contentDocument.title })) })`,
        )
        .then(JSON.parse);
    let s = await state();
    check(s.selected.join() === 'paper', `팝업 기본 탭이 논문이다 (${s.selected})`);
    check(s.width === 400, `논문 탭 폭 400px (${s.width})`);
    const paper = s.frames.find((f) => f.panel === 'paper');
    check(
      paper && paper.loaded && paper.visible && paper.title === '논문 PDF 인용식 파일명',
      `논문 화면이 보인다 (${JSON.stringify(paper)})`,
    );
    check(!s.frames.find((f) => f.panel === 'report').visible, '보고서 화면은 숨겨져 있다');

    await b.evalPage(popup, "document.querySelector('button[data-panel=report]').click()");
    await sleep(1500);
    s = await state();
    check(s.selected.join() === 'report', `보고서 탭으로 바뀐다 (${s.selected})`);
    check(s.width === 480, `보고서 탭 폭 480px (${s.width})`);
    const report = s.frames.find((f) => f.panel === 'report');
    check(
      report && report.loaded && report.visible && report.title === '국가유산 보고서 파일명 설정',
      `보고서 화면이 보인다 (${JSON.stringify(report)})`,
    );
    check(!s.frames.find((f) => f.panel === 'paper').visible, '논문 화면은 숨겨진다');

    // 2.10(PLAN.md S8.3): 사이트 탭. 이 하네스에서는 팝업이 탭으로 열려 현재 탭이 확장 페이지라 "쓸 수 없음" 상태다.
    await b.evalPage(popup, "document.querySelector('button[data-panel=site]').click()");
    await sleep(500);
    const site = await b
      .evalPage(
        popup,
        `JSON.stringify({ selected: document.querySelector('[aria-selected=true]').dataset.panel,
          visible: !document.querySelector('.site-panel').hidden && document.querySelector('.site-panel').offsetHeight > 0,
          text: document.querySelector('.site-panel').innerText,
          framesHidden: [...document.querySelectorAll('iframe')].every((f) => f.hidden) })`,
      )
      .then(JSON.parse);
    check(site.selected === 'site' && site.visible && site.framesHidden, `사이트 탭이 보인다 (${site.selected})`);
    check(
      site.text.includes('허용한 사이트') && site.text.includes('쓸 수 없습니다'),
      '사이트 탭에 상태와 목록이 있다',
    );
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
    check(title === '국가유산 보고서 파일명 설정', `옵션 페이지가 열린다 (${title})`);
    check(optionErrors.length === 0, `옵션 페이지에 콘솔 오류가 없다 ${JSON.stringify(optionErrors)}`);
  } catch (error) {
    check(false, error.message);
  }
  await b.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${failures.length ? 'FAIL' : 'PASS'}: 화면 확인 ${failures.length}건 실패`);
  process.exit(failures.length ? 1 : 0);
}
main();
