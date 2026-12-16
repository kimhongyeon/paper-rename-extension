// e-minwon의 다중 PDF를 실제 Chrome 다운로드와 확장 서비스 워커를 거쳐 순차 저장한다.
// 사이트는 로컬 HTTPS 시험 서버이며 실제 정부 사이트에는 요청하지 않는다.
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { launch, sleep, tlsOptions } from './harness.ts';

const extIndex = process.argv.indexOf('--ext');
const extArgument = extIndex < 0 ? undefined : process.argv[extIndex + 1];
if (extIndex >= 0 && (!extArgument || extArgument.startsWith('--'))) {
  console.error('--ext 다음에 빌드 폴더를 지정해야 한다.');
  process.exit(2);
}
const EXT = path.resolve(extArgument ?? path.join(import.meta.dirname, '../.output-e2e/chrome-mv3'));
if (!fs.existsSync(path.join(EXT, 'manifest.json'))) {
  console.error(`빌드 결과가 없다: ${EXT}. 먼저 pnpm build:e2e를 실행한다.`);
  process.exit(2);
}
const requests: string[] = [];
const server = https.createServer(tlsOptions(), (req, res) => {
  const url = new URL(req.url ?? '/', 'https://www.e-minwon.go.kr');
  if (url.pathname === '/file') {
    const volume = url.searchParams.get('volume') ?? '';
    requests.push(volume);
    res.writeHead(200, {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="raw-${volume}.pdf"`,
    });
    res.end(`%PDF-1.4\n% volume-${volume}\n%%EOF\n`);
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>발굴조사 보고서</title>
    <table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr>
    <tr><th>발간기관</th><td>시험문화유산연구원</td></tr><tr><th>제출일</th><td>2024-01-01</td></tr></table>
    <table><tr><td><input type="checkbox" checked>왕궁리 발굴조사 보고서 1권.pdf</td></tr>
    <tr><td><input type="checkbox">왕궁리 발굴조사 보고서 2권.pdf</td></tr></table>
    <script type="text/plain">RAONKUPLOAD.AddUploadedFile('1', "왕궁리 발굴조사 보고서 1권.pdf", "id1", "1");
    RAONKUPLOAD.AddUploadedFile('2', "왕궁리 발굴조사 보고서 2권.pdf", "id2", "1");</script>
    <button id="button_download" onclick="downloadSelected()">다운로드</button>
    <button id="button_download_all" onclick="location.href='/file?volume=zip'">전체 다운로드</button>
    <script>function downloadSelected() {
      const selected = [...document.querySelectorAll('input[type=checkbox]')].findIndex(box => box.checked);
      if (selected < 0) return;
      const link = document.createElement('a'); link.href = '/file?volume=' + (selected + 1);
      document.body.append(link); link.click(); link.remove();
    }</script></html>`);
});

async function main() {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('시험 서버 포트를 찾을 수 없다');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-eminwon-'));
  const failures: string[] = [];
  const check = (ok: unknown, message: string) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
    if (!ok) failures.push(message);
  };
  const b = await launch({
    extensions: [EXT],
    downloadDir: dir,
    hostRules: `MAP www.e-minwon.go.kr 127.0.0.1:${address.port}`,
    // 실제 사용자가 Chrome의 다중 다운로드 허용 창에서 승인한 상태를 재현한다.
    allowAutomaticDownloads: true,
  });
  try {
    const page = await b.newPage('https://www.e-minwon.go.kr/ge/ee/getLinkGrndsRptp.do?id=e2e');
    await sleep(1000);
    await b.click(page, '#button_download_all');
    let files: string[] = [];
    let checked: boolean[] = [];
    for (let i = 0; i < 150; i++) {
      files = fs.readdirSync(dir).filter((name) => name.endsWith('.pdf'));
      checked = await b.evalPage(page, "[...document.querySelectorAll('input[type=checkbox]')].map(e => e.checked)");
      if (files.length === 2 && checked.length === 2 && checked[0] && !checked[1]) break;
      await sleep(100);
    }
    check(requests.join(',') === '1,2', `전체 다운로드가 PDF 두 건을 순서대로 요청한다 (${requests})`);
    const worker = (await b.targets()).find(
      (target) => target.type === 'service_worker' && target.url.endsWith('/background.js'),
    );
    const downloads = worker
      ? await b.evalIn(
          worker.targetId,
          'chrome.downloads.search({}).then(items => items.map(({state, error, filename}) => ({state, error, filename})))',
        )
      : [];
    check(files.length === 2, `두 PDF가 저장된다 (${files}; ${JSON.stringify(downloads)})`);
    check(
      files.some((name) => name.includes('왕궁리') && / 1\.pdf$/.test(name)) &&
        files.some((name) => name.includes('왕궁리') && / 2\.pdf$/.test(name)),
      `각 PDF에 해당 권의 인용식 이름을 붙인다 (${files})`,
    );
    check(
      [1, 2].every((volume) => {
        const file = files.find((name) => name.endsWith(` ${volume}.pdf`));
        return file && fs.readFileSync(path.join(dir, file), 'utf8').includes(`% volume-${volume}`);
      }),
      '파일 이름의 권 번호가 실제 내용과 일치한다',
    );
    check(checked.length === 2 && checked[0] && !checked[1], `원래 선택 상태를 복원한다 (${checked})`);
  } finally {
    await b.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  server.close();
  process.exitCode = 1;
});
