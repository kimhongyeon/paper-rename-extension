# 실제 브라우저 검증 (E2E)

크로미움에 통합 확장의 e2e 빌드(`.output-e2e/chrome-mv3`)를 올리고, 학술·국가유산 사이트를 흉내 낸 로컬 HTTPS 서버에서 실제로 파일을 내려받아 저장된 파일명을 확인한다. 단위 테스트의 Chrome API 모의 환경으로는 잡히지 않는 크롬 고유 동작(잠든 서비스 워커, 새 탭·팝업, iframe, blob 다운로드 등)을 확인하는 용도다.

크롬은 진짜 도메인(`www.kci.go.kr`, `www-riss-kr-ssl.openlib.uos.ac.kr` 등)으로 접속한다고 생각하지만 `--host-resolver-rules`로 모두 이 컴퓨터의 테스트 서버로 연결된다. 실제 사이트에는 접속하지 않는다.

원본은 paper-rename-extension 0.2.x의 `tools/e2e`다. 두 확장을 함께 올려 설치 순서별로 확인하던 것을, 통합 확장 하나를 올리도록 바꿨다.

## 준비

- macOS 또는 리눅스. 하네스는 Windows의 크로미움 경로를 찾지 않고, 프로세스 그룹으로 브라우저를 끈다(POSIX 전용).
- Node.js 24 이상(하네스는 TypeScript이고 Node가 타입만 지워 그대로 실행한다. 따로 빌드하지 않는다)
- `openssl`(테스트용 자체 서명 인증서를 처음 한 번 만든다. `e2e/.key.pem`, `e2e/.cert.pem`, 커밋하지 않음)
- 확장을 올릴 수 있는 크로미움. 정식 Google Chrome 137 이상은 `--load-extension`을 막으므로 Chromium(Chrome for Testing)을 쓴다.
  - `CHROME=/path/to/chrome`으로 지정하거나,
  - 지정하지 않으면 프로젝트에 고정한 `playwright-core`의 브라우저를 우선 사용한다. 해당 버전이 없으면 Playwright 캐시(`~/Library/Caches/ms-playwright`, `~/.cache/ms-playwright`, `/opt/pw-browsers`)에서 찾는다. 없으면 `pnpm install:chrome`으로 설치한다.
  - CI와 같은 버전을 설치하려면 `pnpm install:chrome`을 실행한다. 버전과 경로는 `pnpm install:chrome --dry-run`으로 확인한다.

## 실행

```bash
pnpm test:e2e                          # 빌드 → 인자·화면 → 다운로드·사이트(허용/미허용)·다중 첨부·보관소
```

```bash
node e2e/ui.ts                        # 팝업 세 탭(논문·보고서·사이트)과 옵션 페이지
node e2e/run.ts                       # 다운로드 경로 47가지
node e2e/run.ts --no-allow            # 허용하지 않은 프록시·출판사는 원래 파일명이 유지되어야 성공
node e2e/run.ts --unallowed-only       # 허용 여부에 따라 결과가 달라지는 네 시나리오만
node e2e/run.ts --only kci-popup      # 이름에 kci-popup이 들어간 시나리오만
node e2e/run.ts --repeat 3            # 반복 실행. 끝에 시나리오별 실패 횟수를 보여 준다
node e2e/sites.ts                     # 지원 학술 사이트 13곳 × (직접 / 학교 프록시 호스트 / 경로 감싸기 프록시)
node e2e/sites.ts --only riss         # 한 사이트만
node e2e/sites.ts --no-allow          # 학교 프록시를 허용하지 않은 상태(프록시 경로는 이름이 바뀌지 않아야 정상)
node e2e/eminwon.ts                   # 다중 첨부 두 건을 순차 다운로드하고 내용·선택 복원을 확인
node e2e/redirect.ts                  # 리다이렉트 차단 및 시험용 키 보관소 확인
node e2e/cli-check.ts                 # 잘못된 인자가 성공으로 처리되지 않는지 확인
```

개별 스크립트는 `.output-e2e/chrome-mv3`가 있어야 한다(`pnpm build:e2e`). 다른 빌드를 쓰려면 `--ext <폴더>`.

설치 경고 문구(7.1)와 설치 확인(7.6)은 **운영 빌드**로 한다(`pnpm build` 또는 `pnpm build:zip` 뒤). 설치 확인은 다른 e2e와 달리 e2e 빌드가 아닌 운영 빌드를 실제로 올려 보는 유일한 검사다. 목표(등록 사이트 접근·다운로드 관리 두 줄)와 다르면 실패한다.

```bash
pnpm check:warnings                                  # 한국어·영어 설치 경고
pnpm check:install                                   # 새 프로필에 운영 빌드를 설치해 워커 시작·팝업·설정 화면에 오류가 없는지(7.6)
node e2e/warnings.ts --compare <다른 manifest.json>  # 비교용으로 함께 잰다(판정에는 넣지 않음)
```

e2e 빌드(`WXT_E2E=1`)는 테스트 전용 PDF 확인 화면과 가짜 학교 프록시·출판사의 호스트 권한을 포함한다(허용 창을 자동으로 누를 수 없기 때문). 콘텐츠 스크립트는 운영과 같이 등록 사이트에만 manifest로 들어가고, 하네스가 허용 목록을 넣으면 백그라운드가 실제 허용 경로(`registerContentScripts`)로 그 호스트에 스크립트를 등록한다. 운영 빌드에 시험용 호스트가 섞이지 않았는지는 `pnpm check:build`가 확인한다.

포트는 기본 8443이며 `E2E_PORT`로 바꿀 수 있다.
Chrome 디버깅 포트는 운영체제가 고르며, 새 시험 프로필의 `DevToolsActivePort`로 해당 브라우저에만 연결한다.
시작할 때 지정한 확장의 ID로 서비스 워커를 확인한다. Chrome에 다른 확장의 워커가 있어도 대신 세지 않는다.

## 결과 판정

- 페이지를 연 직후 바로 내려받는 시나리오는 시스템 부하가 높을 때 간헐적으로 원래 이름(`ART1.pdf`, `FullText.pdf`)으로 저장된다(PLAN.md B14). 실패한 시나리오는 `--only <이름> --repeat 3`으로 다시 돌린다.
- 실행 전에 `uptime`으로 부하를, `pgrep -f e2e-profile-`로 남은 크로미움이 없는지 확인한다. 하네스는 끝날 때(예외·Ctrl+C 포함) 브라우저를 프로세스 그룹째 정리한다.

## 시나리오가 다루는 것

- 같은 탭 링크, 새 탭, 원문보기 팝업(window.open), 지연된 JS 이동, 숨은 iframe, blob, POST 양식, PDF 주소 직접 입력
- 상세페이지를 오래 읽은 뒤 받기, 탭 두 개에 다른 논문, 같은 탭에서 논문 이동
- 서비스 워커가 잠든 상태에서 받기
- RISS 검색 목록 행, RISS 상세 → 원문보기(DBpia 창) → 받기
- 학교 프록시: 호스트 인코딩(서울시립대 openlib 형식), 경로 감싸기(`/_Lib_Proxy_Url/https://...`), 원 주소를 숨기는 불투명 프록시
- 지원 학술 사이트 13곳: 제목뿐 아니라 저자·연도·학술지·권호·발행기관을 포함한 전체 파일명과 내려받은 PDF 바이트를 확인한다. 허용하지 않은 프록시에서는 원래 파일명을 확인한다.
- 구글 학술검색 [PDF] 링크
- 국가유산 보고서(nrich, heritage)와 논문을 번갈아 받기
- e-minwon 다중 첨부: Chrome 다중 다운로드가 허용된 시험 프로필에서 두 PDF가 순서대로 저장되고 파일명과 내용이 일치하며 체크 상태가 복원되는지 확인한다. 실제 권한 창은 별도 수동 시험이다.
- 시험용 키 보관소: 동시 저장, 평문 미저장, 잠금·해제 및 저장 중 초기화를 확인한다. 실제 외부 AI는 호출하지 않는다.
- 잘못된 시험 인자나 Chrome 디버깅 연결 실패가 성공으로 처리되거나 시험 프로세스·프로필을 남기지 않는지 확인한다.
- 관련 없는 사이트의 파일은 손대지 않는지(같은 탭·새 탭에서 다른 사이트로 옮겨 간 경우 포함)

## 참고

- 리눅스에서 크로미움을 C 로캘로 띄우면 한글 파일명 제안이 모두 거부된다. 하네스는 `LANG=C.UTF-8`로 띄운다.
- 두 확장이 따로 있던 시절 확인한 크롬 동작: `downloads.onDeterminingFilename` 리스너를 가진 확장이 둘 이상이면 나중에 설치된 확장의 결정(이름을 제안하지 않아도)이 이긴다. 통합 확장은 리스너가 하나라 이 문제가 없다.
