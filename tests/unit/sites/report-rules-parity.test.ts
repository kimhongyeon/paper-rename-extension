// 4.7(PLAN.md 10.3): 보고서 사이트 판정이 4.7 전 legacy와 같은가.
// 기준은 tests/helpers/legacy-report-rules(얼려 둔 사본)다. 살아 있는 함수가 어댑터를 부르게 된 뒤에도 legacy와 견준다.
// 컨트롤은 실제 DOM(happy-dom)으로 만들고, 호스트는 인수로 넘긴다(DOMParser 문서에는 호스트가 없다).
import { describe, expect, it } from 'vitest';
import {
  isDownloadControl,
  parseDownloadControl,
  reportSourceForHost,
} from '../../../src/core/extract/report/page-extractors';
import {
  legacyIsDownloadControl,
  legacyParseDownloadControl,
  legacySourceName,
} from '../../helpers/legacy-report-rules';

const HOSTS = [
  'heritage.go.kr',
  'www.heritage.go.kr',
  'khs.go.kr',
  'www.khs.go.kr',
  'digital.khs.go.kr',
  'nrich.go.kr',
  'portal.nrich.go.kr',
  'e-minwon.go.kr',
  'www.e-minwon.go.kr',
  'cihc.or.kr',
  'www.cihc.or.kr',
  'iha.go.kr',
  'www.iha.go.kr',
  '116.67.83.213',
  'nihc.go.kr',
  'www.gogung.go.kr',
  'www.kci.go.kr',
  'example.com',
  '',
];

/** 이름 → 컨트롤 HTML. 컨트롤은 id="c"인 요소다(li 안에 두면 li의 글자가 파일 이름 후보가 된다). */
const CONTROLS: Record<string, string> = {
  'heritage data + fn': `<a id="c" href="javascript:fn_getDownLode('http://116.67.83.213/NEW_PDF/경주 월성 1권(시굴조사).pdf')" data-info="1" data-url="http://116.67.83.213/NEW_PDF/경주 월성 1권(시굴조사).pdf" data-filename="경주 월성 1권(시굴조사).pdf">다운로드</a>`,
  'heritage fn only': `<a id="c" href="javascript:fn_getDownLode('http://116.67.83.213/NEW_PDF/서울 유적 보고서.pdf')">다운로드</a>`,
  'heritage data-url only': `<a id="c" data-url="http://116.67.83.213/NEW_PDF/부여 유적.pdf">받기</a>`,
  'heritage data-filename only': `<button id="c" data-filename="공주 유적.pdf" data-info="2">파일</button>`,
  'data-info only': `<a id="c" href="#" data-info="3">자료</a>`,
  'data-info only download button': `<button id="c" data-info="1">다운로드</button>`,
  'heritage fn in onclick': `<a id="c" href="#" onclick="fn_getDownLode(&quot;/files/a b.pdf&quot;); return false;">보기</a>`,
  'nrich ori in li': `<ul><li>경주 월성 발굴조사 보고서 - C지구 가구역.pdf (50.59MB) <a href="#">바로보기</a> <a id="c" onclick="fnOriFileDownload('/kor/includeFileDownLoad.do', '714686', '1046', '');">다운로드</a></li></ul>`,
  'nrich preview in li': `<ul><li>경주 월성 발굴조사 보고서 - C지구 가구역.pdf (50.59MB) <a id="c" onclick="fnFileDownload('/kor/includeFileDownLoad.do', '714686', '1046', '');">바로보기</a> <a>다운로드</a></li></ul>`,
  'nrich bracket title': `<a id="c" title="[부여 왕릉원 보고서.pdf] 다운로드" onclick="fnOriFileDownload('/kor/includeFileDownLoad.do', '1', '2', '');">다운로드</a>`,
  'nrich bracket title and li pdf': `<ul><li>논산 보고서-부록.pdf <a id="c" title="선택 시 [논산 보고서.pdf] 새창" onclick="fnOriFileDownload('/kor/includeFileDownLoad.do', '3', '4', '');">다운로드</a></li></ul>`,
  'nrich no li': `<div>익산 보고서.pdf <a id="c" onclick="fnOriFileDownload('/kor/includeFileDownLoad.do', '9', '8');">원문 다운로드 (익산 보고서.pdf)</a></div>`,
  'nrich no pdf': `<a id="c" onclick="fnFileDownload('/kor/includeFileDownLoad.do')">다운로드</a>`,
  'text selected download': `<a id="c" href="#">선택된 자료 다운로드</a>`,
  'button file download': `<button id="c" type="button">파일 다운로드</button>`,
  'input download': `<input id="c" type="button" value="다운로드">`,
  'image alt download': `<a id="c" href="#"><img src="/img/btn.png" alt="다운로드"></a>`,
  'title download': `<a id="c" href="#" title="다운로드"></a>`,
  'my box': `<a id="c" href="#">마이 Box 담기</a>`,
  'my download': `<button id="c">마이 다운로드</button>`,
  'span download': `<span id="c">다운로드</span>`,
  'div download': `<div id="c" onclick="downloadFile('1')">다운로드</div>`,
  'iha chapter': `<a id="c" href="javascript:getDownloadDataFile('96456');">1. 표지</a>`,
  'iha chapter onclick': `<a id="c" href="#" onclick="getDownloadDataFile('96457')">2. 목차</a>`,
  'iha chapter in my': `<a id="c" href="javascript:getDownloadDataFile('1');">마이 목차</a>`,
  'plain chapter': `<a id="c" href="#">1. 표지</a>`,
  'generic downloadFile': `<a id="c" onclick="downloadFile('x')">받기</a>`,
  'generic fileDownload': `<a id="c" href="/fileDownload.do?id=3">받기</a>`,
  'generic fn_file_download': `<a id="c" onclick="fn_file_download(1)">받기</a>`,
  'generic text + file href': `<a id="c" href="/attach/file.do?id=1">다운로드</a>`,
  'generic text + includeFileDownLoad': `<a id="c" href="/kor/includeFileDownLoad.do">다운로드</a>`,
  'class btn_download': `<a id="c" class="btn_download" href="#"></a>`,
  'empty link': `<a id="c" href="#"></a>`,
};

function control(html: string): Element {
  return new DOMParser().parseFromString(html, 'text/html').getElementById('c') as Element;
}

describe('보고서 다운로드 컨트롤 판정이 4.7 전과 같다', () => {
  for (const [name, html] of Object.entries(CONTROLS)) {
    it(name, () => {
      for (const host of HOSTS) {
        const element = control(html);
        expect(parseDownloadControl(element, host), `${name} @ ${host || '(빈 호스트)'}`).toEqual(
          legacyParseDownloadControl(element, host),
        );
        expect(isDownloadControl(element, host), `${name} @ ${host || '(빈 호스트)'}`).toBe(
          legacyIsDownloadControl(element, host),
        );
      }
    });
  }

  it('비교 모음이 판정의 갈래를 모두 지난다', () => {
    const kinds = new Set<string>();
    let notControl = 0;
    for (const html of Object.values(CONTROLS))
      for (const host of HOSTS) {
        const parsed = legacyParseDownloadControl(control(html), host);
        if (parsed) kinds.add(parsed.sourceKind);
        else if (!legacyIsDownloadControl(control(html), host)) notControl += 1;
      }
    expect([...kinds].sort()).toEqual(['cihc', 'digital-heritage', 'heritage', 'iha', 'nrich']);
    expect(notControl).toBeGreaterThan(0);
  });
});

describe('보고서 출처 이름이 4.7 전과 같다', () => {
  it.each(HOSTS)('%s', (host) => {
    expect(reportSourceForHost(host)).toBe(legacySourceName(host));
  });
});
