# 원격 코드와 난독화

이 확장은 확장 파일 밖에서 가져온 코드를 실행하지 않고, 코드를 난독화하지 않는다. 운영 빌드(`pnpm build`, `.output/chrome-mv3`)를 문자열로 검사하고 크롬에서 직접 확인했다. 같은 검사를 `pnpm check:build`가 빌드마다 되풀이한다.

## 기준

- 크롬 웹 스토어가 말하는 원격 코드(RHC)는 확장 자체 파일이 아닌 곳에서 불러와 브라우저가 실행하는 모든 것이고, JavaScript와 WASM이 여기에 든다. 데이터(JSON 등)는 들지 않는다. ([Chrome for Developers, remotely hosted code](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code))
- MV3 요건: 밖에서 데이터는 가져올 수 있지만 그 안에 로직이 있으면 안 된다. ([MV3 요건](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements))
- 코드 가독성: 난독화는 금지되고, 공백 제거·이름 줄이기·파일 합치기 같은 압축(minify)은 허용된다. ([Code Readability](https://developer.chrome.com/docs/webstore/program-policies/code-readability))
- 2026-12-06에 위 세 페이지를 읽고 확인했다.

## 확장의 설정

- manifest에 `content_security_policy`가 없다. 크롬 기본 CSP가 그대로 걸려 `eval`·`new Function`과 밖의 스크립트를 막는다. 크롬 148에서 확인한 결과는 이렇다.
  - 백그라운드와 확장 화면에서 `Function('')`은 `EvalError`가 난다.
  - 옵션 화면에서는 WebAssembly 컴파일도 CSP에 막힌다.
- `sandbox`와 `web_accessible_resources`가 없다. 확장 페이지를 웹에 내주지 않는다.
- HTML(`popup`·`options`·`offscreen`)의 스크립트와 스타일은 모두 확장 안 파일(`/chunks/…`, `/theme-init.js`, `/assets/…`)이다. 인라인 스크립트도 없다.
- 콘텐츠 스크립트를 넣을 때(`scripting.executeScript`)는 번들의 콘텐츠 스크립트 파일만 넘긴다(`files:`). 글이나 함수를 넘기지 않는다.
- pdf.js 워커와 한글 CMap은 번들 파일이다(`/assets/pdf.worker…mjs`, `/pdfjs/cmaps/`). `.wasm` 파일은 없다.

## 번들에서 걸린 것과 설명

코드를 문자열이나 바이트에서 만들거나 다른 곳에서 불러오는 모양을 모든 `.js`·`.mjs`·`.html`에서 찾았다. 찾은 모양은 `eval`, `Function` 생성자, 동적 `import()`, `importScripts`, 문자열 타이머, `Worker`, JS Blob, `WebAssembly`, `<script>` 만들기, `document.write`, `executeScript`이다. 걸린 것은 모두 아래 표에 있다.

- `check:build`는 표에 없는 자리가 생기거나 개수가 달라지면 실패한다.
- 콘텐츠 스크립트에서는 하나도 걸리지 않는다.

| 걸린 것                                                               | 어디서                    | 하는 일                                                    | 원격 코드가 아닌 이유                                                                                    |
| --------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `Function('')`                                                        | zod(서지 검사 라이브러리) | eval이 되는지 시험한다                                     | 진입점이 먼저 `jitless`를 켜 시험하지 않는다(`src/core/config/zod-jitless.ts`). 켜지 않아도 CSP가 막는다 |
| `let e=Function; new e(…)`                                            | zod                       | 빠른 검사 함수를 만든다                                    | `jitless`라 부르지 않는다                                                                                |
| `import('./pdf-….js')`                                                | 이 확장                   | pdf.js 본체를 처음 쓸 때 불러온다                          | 번들 안 파일이다                                                                                         |
| `new Worker(…)`                                                       | pdf.js                    | 번들의 워커 파일을 띄운다                                  | 워커 주소는 번들 파일이다(`GlobalWorkerOptions.workerSrc`)                                               |
| `await import(this.workerSrc)`                                        | pdf.js                    | 워커를 못 띄울 때 같은 워커 파일을 불러온다                | 번들 파일이다                                                                                            |
| ``Blob([`await import("…")`])``                                       | pdf.js                    | 워커가 다른 출처일 때 감싼다                               | 워커가 확장과 같은 출처라 쓰지 않는다                                                                    |
| `import(…_noWasmFilename)`, `qcms_bg.wasm`, `WebAssembly.instantiate` | pdf.js 워커               | 그림 해독용 wasm을 불러온다                                | `wasmUrl`을 주지 않는다(기본값 없음). 파일도 없고 부르지 않는다                                          |
| `new WebAssembly.Module(n)`                                           | pdf.js 워커               | PDF 안의 PostScript 함수를 그 자리에서 wasm으로 컴파일한다 | `useWasm: false`로 끈다(`src/core/pdf/reader.ts`). pdf.js가 같은 함수를 JS로 계산한다                    |
| ``createElement(`script`)``                                           | React DOM                 | 화면에 `<script src>`를 그리면 문서 머리로 옮긴다          | 화면에 script를 그리지 않는다                                                                            |
| `executeScript({files:[…]})`                                          | 이 확장                   | 허용 사이트·한 번 읽기와 열린 PDF 확인에 사용한다          | 번들 파일만 넘긴다                                                                                       |

`new WebAssembly.Module(n)`은 PDF 내용에서 코드를 만드는 일이라 7.2에서 껐다. 확장 파일에 없는 코드를 실행하는 것으로 볼 수 있다. 끈 뒤에도 PDF 글 읽기와 첫 쪽 그리기 시험(단위·e2e)은 그대로 통과한다. PostScript 함수는 pdf.js가 JS로 계산하는데, 이 함수가 든 시험 PDF는 없어 그 길은 따로 확인하지 않았다. 이 함수는 음영·색에만 쓰여 글 읽기에는 닿지 않는다.

## 번들 안의 주소

번들에서 `http(s)://` 주소를 모두 모아 분류했다. CDN(unpkg·jsdelivr·cdnjs 등)이나 스크립트를 불러오는 주소는 없다.

- **외부 AI 제공자**(`api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com`):
  - 사용자가 연결했을 때만 그 주소 한 곳으로 요청한다(선택 호스트 권한).
  - 요청은 그 출처에만 가도록 묶었다(`secureFetch`, `src/core/llm/providers/external/provider.ts`).
- **`api.crossref.org`**: DOI로 서지를 찾는다. 기본 꺼짐이다. 받는 것은 JSON 데이터다.
- **`ai-gateway.vercel.sh`**: AI SDK의 기본 게이트웨이다.
  - 모델을 이름(문자열)으로 넘길 때만 쓰인다. 이 확장은 제공자 객체를 넘기므로 쓰이지 않는다.
  - 요청도 연결한 출처 밖으로는 나가지 않는다(`secureFetch`).
- **등록 사이트 주소**(`viewer.dcollection.net` 등)는 사이트 규칙이다. 접속하지 않는다.
- **나머지**는 접속하지 않는 글이다.
  - XML 이름공간: `w3.org`, `ns.adobe.com`, `xfa.org`, `json-schema.org`.
  - 라이브러리 오류 문구의 안내 링크: `vercel.com`, `react.dev`, `wxt.dev`, `github.com` 등.
  - 주소를 해석할 때 쓰는 자리 표시(`foo.bar`, `example.com`, `example.invalid`).

## AI가 내놓는 것은 데이터다

- 외부 AI와 크롬 내장 모델의 답은 정해진 JSON 모양으로만 받는다(외부 AI는 `Output.object`, 내장 모델은 `responseConstraint`). 확장이 그 모양을 다시 검사한 뒤(zod `safeParse`, `src/core/llm/client.ts`) 파일 이름·서지 칸의 글로만 쓴다. 실행하지 않는다.
- 사이트 학습(이 사이트 학습)에서 모델은 축약 개요의 **번호만** 고른다(`src/core/llm/tasks/learn-adapter.ts`).
  - 선택자와 표 라벨은 확장이 그 번호에서 만든다.
  - 받은 어댑터에는 정규식, 다른 사이트에 맞는 규칙(match), 다운로드 가로채기가 생길 수 없다(`src/core/sites/user-adapter.ts`).
  - 어댑터는 선언형 데이터(선택자·라벨)이고 코드가 아니다.
- 크롬 내장 모델(Prompt API)은 브라우저 기능이다. 확장이 모델 코드를 받지 않는다.

## 난독화

- 빌드는 WXT(Vite)의 기본 압축만 한다. 난독화 도구는 의존성에 없다(`check:build`가 확인).
- 소스는 이 저장소에 그대로 있다. 빌드는 파일을 합치고 이름을 줄일 뿐이며(정책이 허용하는 압축), 로직을 바꾸거나 숨기지 않는다.

## 빌드 검사

`pnpm check:build`(`scripts/check-build.mjs`)가 위 내용을 빌드마다 확인한다.

- manifest에 `content_security_policy`, `sandbox`, `web_accessible_resources`가 없다.
- HTML의 스크립트·스타일이 확장 안 파일이고 인라인 스크립트가 없다.
- 코드를 만들거나 불러오는 자리가 모두 위 표로 설명되고 개수가 같다. 콘텐츠 스크립트에는 없다.
- 백그라운드가 zod의 `jitless`를 켠다. 난독화 도구가 없다.
- 변이로 확인한 것: 콘텐츠 스크립트에 `eval`을, 백그라운드에 밖의 주소 `import()`를 넣었다. 백그라운드에서는 `jitless`도 뺐다. 세 가지 모두 실패했다.
