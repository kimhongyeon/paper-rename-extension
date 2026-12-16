# 논문 다운로드 진단

논문 PDF가 예상과 다른 이름으로 저장될 때 사용합니다. 진단은 기본적으로 꺼져 있습니다. 켜면 이 기기에 최근 20건을 저장합니다. 기록에 페이지 주소와 다운로드 주소가 포함될 수 있으니 공유 전에 민감한 정보를 지우세요.

확장 프로그램의 **설정 화면**을 열고 해당 탭의 개발자 도구에서 **콘솔**을 선택하세요. 아래 명령은 모두 이 콘솔에서 실행합니다.

## 1. 진단 켜기

```js
await chrome.runtime.sendMessage({ type: 'paper-rename-set-download-diagnostics-enabled', enabled: true });
```

응답이 `enabled: true`이면 논문 사이트에서 문제를 재현하세요. 확장을 다시 로드할 필요가 없습니다.

## 2. 최근 기록 확인하기

```js
await chrome.runtime.sendMessage({ type: 'paper-rename-get-download-diagnostics' });
```

`diagnostics`의 첫 항목이 가장 최근 기록입니다. 처리 결과(`status`), 사유(`reason`), 연결된 서지 정보(`context`), 제안한 파일명(`suggestedFilename`)을 확인하세요.

진단을 켜 둔 채 기록만 비우려면 다음 명령을 실행하세요.

```js
await chrome.runtime.sendMessage({ type: 'paper-rename-clear-download-diagnostics' });
```

## 3. 진단 끄기

```js
await chrome.runtime.sendMessage({ type: 'paper-rename-set-download-diagnostics-enabled', enabled: false });
```

진단을 끄면 기록도 삭제됩니다. 2단계의 조회 명령으로 `enabled: false`와 `diagnostics: []`를 확인하세요.
