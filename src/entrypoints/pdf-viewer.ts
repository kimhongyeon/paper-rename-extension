import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';

// executeScript의 실행 결과로 현재 문서가 PDF일 때만 그 주소를 돌려준다.
export default defineUnlistedScript(() => (document.contentType === 'application/pdf' ? location.href : null));
