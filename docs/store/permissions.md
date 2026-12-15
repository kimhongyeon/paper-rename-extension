# 권한과 설치 경고

이 확장이 요청하는 권한, 각 권한을 쓰는 곳, 설치할 때 크롬이 보여 주는 경고를 정리했다. 등록을 정하면 제출 양식의 "권한 사유"에 각 항목의 **사유** 줄을 그대로 옮겨 쓸 수 있다.

## 설치 경고

운영 빌드(`pnpm build`)를 크롬에 넣었을 때 크롬이 보여 주는 경고는 아래 두 줄이 전부다.

| 언어   | 경고                                                                      |
| ------ | ------------------------------------------------------------------------- |
| 한국어 | 여러 웹사이트의 데이터를 읽고 변경 · 다운로드 관리                        |
| 영어   | Read and change your data on a number of websites · Manage your downloads |

- 잰 방법: `pnpm check:warnings`. 크롬이 설치 창에 쓰는 것과 같은 문구를 돌려주는 `chrome.management.getPermissionWarningsByManifest`에 운영 manifest를 넣는다. 이 두 줄과 다르면 실패한다.
- 잰 곳: Chrome for Testing 148, 2026-12-06.
- "여러 웹사이트"를 펼치면 아래 등록 사이트 목록(도메인 48개)이 나온다.

### 0.2.1과 비교

같은 방법으로 두 확장의 기준 커밋(계획서 V1) manifest도 쟀다. 스토어에 지금 올라가 있는 것과 같은지는 확인하지 않았다.

|                                                                    | 권한                                                        | 필수 호스트                                                      | 한국어 경고                                                          |
| ------------------------------------------------------------------ | ----------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| 논문 확장, 기준 커밋 `cdbd7ff`의 manifest(버전 0.2.1)              | downloads, storage, tabs, webNavigation                     | 18개 + 콘텐츠 스크립트가 모든 사이트(`https://*/*`·`http://*/*`) | **모든 웹사이트에 있는 전체 내 데이터 읽기 및 변경** · 다운로드 관리 |
| 보고서 확장, archreport 기준 커밋 `873d919`의 manifest(버전 0.2.1) | downloads, storage                                          | 8개                                                              | 여러 웹사이트의 데이터를 읽고 변경 · 다운로드 관리                   |
| 통합 확장(지금)                                                    | downloads, storage, activeTab, scripting, alarms, offscreen | 99개(도메인 48개)                                                | 여러 웹사이트의 데이터를 읽고 변경 · 다운로드 관리                   |

- 논문 확장과 비교하면 "모든 웹사이트"가 "여러 웹사이트"로 줄었다.
- 보고서 확장과 경고 문구는 같지만, 필수 호스트는 늘었다(두 확장의 사이트를 합치고 새 사이트를 더했다).
- 경고 문구가 같다고 해서 기존 항목을 업데이트할 때 다시 승인받지 않아도 된다는 뜻은 아니다. 크롬은 호스트 목록이 늘어난 것도 권한이 늘어난 것으로 볼 수 있다. 어느 항목을 업데이트할지는 원작자가 정한다(계획서 D1).

## 권한별 사용처

### `downloads` — 경고: "다운로드 관리"

- 쓰는 곳:
  - 등록 사이트에서 PDF를 받을 때 파일 이름을 서지로 정한다(`onDeterminingFilename`, `src/core/background/start.ts`).
  - 팝업의 BibTeX·RIS·인용문을 파일로 저장한다(`downloads.download`, `src/ui/popup/api.ts`).
  - 고고학 보고서: 국가유산 민원(e-minwon)에서 "선택 파일 ZIP으로 받기"를 누르면 파일을 하나씩 받게 하고, 시작되면 ZIP을 취소하고 지운다(`cancel`·`erase`·`removeFile`, `src/core/sites/modules/eminwon-zip.ts`). 하나씩 받아야 파일마다 이름을 붙일 수 있다. 보고서 다운로드의 상태를 본다(`onCreated`·`onChanged`·`search`, `src/core/background/report-background.ts`).
  - 다운로드 후 자동 보정(기본 꺼짐): 받기가 끝났는지와 최종 경로를 본다(`onChanged`·`search`, `src/core/background/auto-fix-background.ts`).
- 사유: 학술 사이트에서 받은 PDF의 파일 이름을 인용식으로 바꾸는 것이 이 확장의 핵심 기능이다.

### `storage` — 경고 없음

- 쓰는 곳:
  - sync: 설정, 내 양식, 허용한 사이트.
  - local: 학습한 사이트 규칙, AI 설정과 키 보관소(암호화), 외부 AI 사용 한도, 자동 보정 설정·결과.
  - session: 탭마다 모은 서지(다운로드 이름을 정할 때 씀), 고친 서지, 보관소 잠금 해제 상태, 자동 보정이 맡은 다운로드. 브라우저를 닫으면 사라진다.
  - 키마다의 내용은 `docs/store/data-use.md`에 있다.
  - 웹 페이지 안에서 도는 코드(콘텐츠 스크립트)는 local을 읽지 못한다(`setAccessLevel`로 막음, `src/core/background/vault-background.ts`). session은 크롬 기본값으로 읽지 못한다.
- 사유: 사용자 설정과, 다운로드 이름을 정하는 데 필요한 서지를 저장한다.
- 폴더 정리의 고른 폴더, 이름 바꾸기 기록, AI 사용 기록은 IndexedDB에 둔다. IndexedDB에는 권한이 필요 없다.

### `activeTab` — 경고 없음

- 쓰는 곳: 등록하지 않은 사이트에서 사용자가 확장 아이콘을 눌러 팝업을 열었을 때, 그 탭 하나에만 서지를 읽는 코드를 한 번 넣는다(`src/core/ui/one-shot.ts`). 부르는 API는 따로 없다(팝업을 열면 그 탭에 `scripting.executeScript`를 쓸 수 있게 된다).
- 사유: 모든 사이트에 접근하는 권한 없이, 사용자가 지금 보고 있는 탭만 처리하기 위해서다.

### `scripting` — 경고 없음

- 쓰는 곳:
  - 사용자가 허용한 사이트(학교 프록시·출판사)에 콘텐츠 스크립트를 등록하고 지운다(`registerContentScripts`, `src/core/sites/allowed-registration.ts`).
  - 팝업에서 원문을 받을 때 열려 있는 문서가 PDF인지와 주소가 일치하는지 확인한다(`src/entrypoints/pdf-viewer.ts`). RISS 학위논문은 원문을 연 탭과 UCI 자료 번호가 모두 일치하는 대학 dCollection PDF만 연결한다. RISS 쪽에서 별도 창을 찾으려면 해당 대학 사이트 접근 권한이 필요하다.
  - 위 `activeTab`의 한 번 읽기(`executeScript`).
- 사유: 사용자가 고른 사이트에서만 동작하게 하기 위해서다.

### `alarms` — 경고 없음

- 쓰는 곳: AI 키 보관소의 자동 잠금. 정한 시간이 지나면 메모리의 복호화 키를 지운다(`src/core/background/vault-background.ts`).
- 사유: 사용자가 정한 시간 뒤에 키 보관소를 잠그기 위해서다.

### `offscreen` — 경고 없음

- 쓰는 곳: 다운로드 후 자동 보정(기본 꺼짐). 백그라운드에서는 PDF 읽기 도구(pdf.js)가 돌지 않아, 보이지 않는 확장 문서를 잠깐 띄워 고른 폴더의 PDF를 읽는다(이유 `WORKERS`, `src/entrypoints/offscreen`). 줄이 비면 닫는다.
- 사유: 받은 PDF의 앞 두 쪽을 읽어 서지를 찾기 위해서다. PDF 파일 자체는 보내지 않는다. 서지를 못 찾으면 설정에 따라 앞 두 쪽 글(스캔본은 첫 쪽 그림)을 사용자가 연결한 외부 AI로, DOI를 Crossref로 보낼 수 있다(자세히는 `docs/store/data-use.md`).

### 필수 호스트 권한(도메인 48개, 패턴 99개) — 경고: "여러 웹사이트의 데이터를 읽고 변경"

- 쓰는 곳: 지원하는 사이트의 논문·보고서 화면에서 서지를 읽고, 다운로드 단추를 알아본다. 콘텐츠 스크립트도 이 사이트에만 들어간다.
- 사이트:
  - 국내 학술 DB: RISS, DBpia(.co.kr·.com), KISS, KCI, earticle, 교보 스콜라, KoreaScience(.or.kr·.kr), ScienceON, KRM, 국회도서관, 국립중앙도서관, 서울역사아카이브, dCollection.
  - 해외 학술: Google 학술 검색(나라별 주소 24개), ResearchGate, Academia.edu.
  - 헤리포(heripo.app).
  - 국가유산 보고서: heritage.go.kr, khs.go.kr(국가유산청), nrich.go.kr, e-minwon.go.kr, cihc.or.kr, iha.go.kr.
  - 대부분 `https://<사이트>/*`와 `https://*.<사이트>/*` 두 패턴이다. `http://riss.kr`·`http://www.riss.kr`·`http://portal.nrich.go.kr`은 그 사이트가 http를 https로 넘겨 주지 않아 함께 둔다.
- 사유: 지원하는 학술·국가유산 사이트에서만 서지를 읽기 위해서다.

### 선택 호스트 권한 `https://*/*`, `http://*/*` — 설치 때 경고 없음

- 설치할 때는 주어지지 않는다. 사용자가 필요할 때 사이트마다 크롬의 허용 창에서 허용한다.
- 쓰는 곳:
  - 학교 프록시나 등록하지 않은 출판사 사이트를 팝업의 "사이트" 탭에서 허용할 때.
  - AI 설정에서 외부 AI 제공자(OpenAI·Anthropic·Google·OpenAI 호환 서버)를 연결할 때, 그 주소 하나(`src/core/sites/llm-permission.ts`).
- 사유: 사용자가 고른 사이트와 AI 주소만 그때그때 허용받기 위해서다.

### 권한 없이 부르는 곳

- `api.crossref.org`: DOI로 서지를 찾는 선택 기능(기본 꺼짐. 일반 탭에서 켜거나, 폴더 정리에서 처음 쓸 때 묻는다). Crossref가 모든 출처의 요청을 허용(CORS)하므로 호스트 권한을 넣지 않았다. DOI만 보내고 쿠키·식별 정보는 보내지 않는다.

## 요청하지 않는 권한

0.2.1의 논문 확장이 쓰던 `tabs`·`webNavigation`("방문 기록 확인" 경고)을 뺐다. 모든 사이트 접근(`<all_urls>`), `management`, `cookies`, `history`, `bookmarks`, `notifications`도 요청하지 않는다.

## 빌드 검사

`pnpm check:build`는 아래를 확인한다.

- 권한 목록이 위와 정확히 같다.
- 필수 호스트가 등록 사이트 목록과 같고 모든 사이트 패턴이 없다. AI 제공자 주소는 필수 권한에 없다.
- 권한마다 그 API를 백그라운드가 실제로 쓴다(쓰지 않는 권한이 남지 않게). `activeTab`은 부르는 API가 없어 이 문서로 대신한다.
