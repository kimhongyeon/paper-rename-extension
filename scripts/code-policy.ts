// 코드를 문자열·바이트에서 만들거나 다른 곳에서 불러오는 자리. 걸린 것은 모두 아래 표의 하나로 설명돼야 하고(주변 글로 알아본다),
// 표의 개수와 정확히 같아야 한다(같은 라이브러리라도 새 자리가 생기면 사람이 다시 본다). 콘텐츠 스크립트에는 하나도 없어야 한다.
export const CODE_PATTERNS: [string, RegExp][] = [
  ['eval', /\beval\s*\(/g],
  ['Function 생성자', /\bnew\s+Function\b|\bFunction\s*\(|=\s*Function\s*[,;)]/g],
  ['동적 import', /\bimport\s*\(/g],
  ['importScripts', /\bimportScripts\b/g],
  ['문자열 타이머', /\bset(?:Timeout|Interval)\s*\(\s*["'`]/g],
  ['Worker', /\bnew\s+(?:Shared)?Worker\s*\(/g],
  ['JS Blob', /type\s*:\s*[`"']text\/javascript/g],
  ['WebAssembly', /\bWebAssembly\.(?:Module|Instance|instantiate|instantiateStreaming|compile|compileStreaming)\b/g],
  ['script 요소', /createElement\s*\(\s*[`"']script[`"']\s*\)/g],
  ['document.write', /\bdocument\.write(?:ln)?\s*\(/g],
  ['executeScript', /\bexecuteScript\s*\(/g],
];
// [이름, 걸린 종류, 주변(앞뒤 200자)에 있어야 할 글, 개수, 걸려도 되는 파일]
// 빌드가 줄인 이름은 [\w$]+로 둔다(다른 곳을 고치면 바뀐다). pdf.js 워커는 pdf.js가 줄여 내보낸 파일이라 그 판에서는 이름이 그대로다.
export const KNOWN_CODE: [string, string, RegExp, number, (keyof typeof KNOWN_FILE)?][] = [
  [
    'zod: eval이 되는지 시험(jitless라 부르지 않음)',
    'Function 생성자',
    /jitless\|\|.{0,160}try\{return Function\(``\),!0\}/,
    2,
  ],
  [
    'zod: 빠른 검사 함수 만들기(jitless라 부르지 않음)',
    'Function 생성자',
    /compile\(\)\{let ([\w$]+)=Function,[^;]{0,80};return new \1\(/,
    2,
  ],
  ['팝업 첫 화면 뒤 UI 모듈 로드(번들 파일)', '동적 import', /import\(`\.\/mount-[\w-]+\.js`\)/, 1, 'popup'],
  ['pdf.js 본체를 처음 쓸 때 불러옴(번들 파일)', '동적 import', /import\(`\.\/pdf-[\w-]+\.js`\)/, 1],
  [
    'pdf.js: 워커가 다른 출처일 때의 감싸기(워커는 번들 파일이라 쓰지 않음)',
    '동적 import',
    /let [\w$]+=`await import\("\$\{new URL\([\w$]+,window\.location\)\.href\}"\);`/,
    1,
    'pdf',
  ],
  ['pdf.js: 워커 없이 돌 때 워커 파일 불러오기(번들 파일)', '동적 import', /await import\(this\.workerSrc\)/, 1, 'pdf'],
  [
    'pdf.js 워커: wasm 대체 파일(wasmUrl이 없어 쓰지 않음)',
    '동적 import',
    /`\$\{WasmImage\.#\w+\}\$\{this\._noWasmFilename\}`/,
    1,
    'worker',
  ],
  ['pdf.js: 워커·렌더러 띄우기(번들 파일)', 'Worker', /new Worker\([\w$]+\([\w$]+\),\{type:`module`\}\)/, 2, 'pdf'],
  [
    'pdf.js: 다른 출처 워커 감싸기(쓰지 않음)',
    'JS Blob',
    /await import\("\$\{new URL\([\w$]+,window\.location\)\.href\}"\);`;return URL\.createObjectURL\(new Blob/,
    1,
    'pdf',
  ],
  [
    'pdf.js 워커: wasm 디코더(wasmUrl이 없어 쓰지 않음)',
    'WebAssembly',
    /qcms_bg\.wasm|-sASSERTIONS|FetchBinaryData/,
    4,
    'worker',
  ],
  [
    'pdf.js 워커: PostScript 함수 wasm 컴파일(useWasm: false라 쓰지 않음)',
    'WebAssembly',
    /_makeWrapper|new WebAssembly\.Instance\(new WebAssembly\.Module\(n\),\w+\)\.exports/,
    2,
    'worker',
  ],
  [
    'React DOM: <script> 자원 끌어올리기(화면에 script를 그리지 않아 쓰지 않음)',
    'script 요소',
    /\.head\.appendChild\([\w$]+\)/,
    3,
  ],
  [
    'scripting.executeScript: 팝업에서 번들의 PDF 문서 확인 파일만',
    'executeScript',
    /executeScript\(\{target:\{tabId:[\w$.]+\},files:\[`\/pdf-viewer\.js`\]\}\)/,
    1,
    'mount',
  ],
  [
    'scripting.executeScript: 설치 시 기존 탭에 번들 콘텐츠 스크립트 연결',
    'executeScript',
    /executeScript\(\{target:\{tabId:[\w$.]+,allFrames:!0\},files:\[`\/\$\{[\w$]+\}`\]\}\)/,
    1,
    'background',
  ],
  [
    'scripting.executeScript: 번들의 콘텐츠 스크립트 파일만',
    'executeScript',
    /executeScript\(\{target:\{tabId:[\w$.]+(?:,allFrames:!0)?\},files:\[[\w$]+\]\}\)/,
    3,
  ],
];
export const KNOWN_FILE = {
  background: (_: string, file: string) => file === 'background.js',
  mount: (_: string, file: string) => /^chunks[\\/]mount-[\w-]+\.js$/.test(file),
  popup: (_: string, file: string) => /^chunks[\\/]popup-[^\\/]*\.js$/.test(file),
  pdf: (code: string) => code.includes('PDFWorker'),
  worker: (_: string, file: string) => /^assets[\\/]pdf\.worker[^\\/]*\.mjs$/.test(file),
};
