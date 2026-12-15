import { expect, it } from 'vitest';
import { parseDcollectionVolumeLine, parseKciCitationText, parseKciDom } from './modules';

it.each(['PDF 다운로드', 'PDF내려받기', '원문'])('KCI 발행기관 뒤의 %s 단추를 제외한다', (button) => {
  expect(parseKciCitationText(`발행기관: 한국고고학회 ${button}`).publisher).toBe('한국고고학회');
});

it('RIS 인용문에서 저자·제목·학술지와 발행 정보를 읽는다', () => {
  const text =
    'AU  - 홍길동\nTI  - 백제 고고학 연구\nJO  - 한국고고학보\nPY  - 2024\nIS  - 3\nPB  - 한국고고학회\nSP  - 12\nEP  - 18';
  expect(parseKciCitationText(text)).toMatchObject({
    authors: ['홍길동'],
    titleMain: '백제 고고학 연구',
    journalName: '한국고고학보',
    year: '2024',
    issue: '3',
    publisher: '한국고고학회',
    pageFirst: '12',
    pageLast: '18',
  });
});

it('dCollection 권호 줄에서 학술지와 연도를 읽는다', () => {
  expect(parseDcollectionVolumeLine('한국고고학보, 2024, Vol. 12, No. 3, 12-18')).toMatchObject({
    journalName: '한국고고학보',
    year: '2024',
    volume: '12',
    issue: '3',
    pageFirst: '12',
    pageLast: '18',
  });
  expect(parseDcollectionVolumeLine('')).toEqual({});
});

it('KCI 한글 저자에 병기된 로마자 이름을 중복 저자로 읽지 않는다', () => {
  const document = new DOMParser().parseFromString(
    '<h1 id="artiTitle">백제 고고학 연구</h1><div class="author">홍길동 /Hong Gil-dong</div>',
    'text/html',
  );
  expect(parseKciDom(document)).toMatchObject({ titleMain: '백제 고고학 연구', authors: ['홍길동'] });
});
