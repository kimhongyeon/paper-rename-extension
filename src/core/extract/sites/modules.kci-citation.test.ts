import { expect, it } from 'vitest';
import { parseDcollectionDom, parseDcollectionVolumeLine, parseKciCitationText, parseKciDom } from './modules';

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

it('KCI 저자의 슬래시 뒤가 비어 있어도 저자를 읽는다', () => {
  const document = new DOMParser().parseFromString('<div class="author">홍길동 /</div>', 'text/html');
  expect(parseKciDom(document).authors).toEqual(['홍길동']);
});

it('KCI 저자 영역이 비어 있으면 저자를 만들어내지 않는다', () => {
  const document = new DOMParser().parseFromString('<div class="author"><a></a></div>', 'text/html');
  expect(parseKciDom(document)).not.toHaveProperty('authors');
});

it('dCollection 권호에 학술지나 연도가 없으면 해당 값을 만들지 않는다', () => {
  const parsed = parseDcollectionVolumeLine('Vol. 12, No. 3, 12-18');
  expect(parsed).toMatchObject({ volume: '12', issue: '3', pageFirst: '12', pageLast: '18' });
  expect(parsed).not.toHaveProperty('journalName');
  expect(parsed).not.toHaveProperty('year');
});

it('dCollection 저자 링크가 없으면 저자 영역의 텍스트를 읽는다', () => {
  const document = new DOMParser().parseFromString(
    '<div class="bookBriefInfo"><p class="bookTit">백제 고고학 연구</p><p class="writer">홍길동</p></div>',
    'text/html',
  );
  expect(parseDcollectionDom(document)).toMatchObject({ titleMain: '백제 고고학 연구', authors: ['홍길동'] });
  document.querySelector('.writer')?.remove();
  expect(parseDcollectionDom(document)).not.toHaveProperty('authors');
});

it('dCollection 상세 정보는 빈 값과 긴 값을 건너뛰고 같은 라벨의 첫 유효한 값을 쓴다', () => {
  const document = new DOMParser().parseFromString(
    `<div class="bookDetailInfo">
      <li><span class="eleName">발행기관</span><span class="eleMeta"></span></li>
      <li><span class="eleName">발행기관</span><span class="eleMeta">${'가'.repeat(101)}</span></li>
      <li><span class="eleName">발행기관</span><span class="eleMeta">한국고고학회</span></li>
      <li><span class="eleName">발행기관</span><span class="eleMeta">다른기관</span></li>
      <li><span class="eleMeta">라벨 없음</span></li>
    </div>`,
    'text/html',
  );
  expect(parseDcollectionDom(document).publisher).toBe('한국고고학회');
});

it('인용문에 이미 있는 정보는 뒤따르는 화면 요약으로 덮어쓰지 않는다', () => {
  const text = [
    'year={2023} number={2} pages={10--20}',
    '2024, vol., no.3, pp. 30-40',
    'PB  - 한국고고학회',
    '발행기관: 다른 학회',
  ].join('\n');
  expect(parseKciCitationText(text)).toMatchObject({
    year: '2023',
    issue: '2',
    pageFirst: '10',
    pageLast: '20',
    publisher: '한국고고학회',
  });
});

it('KCI의 지나치게 긴 발행기관 문구는 서지에 넣지 않는다', () => {
  expect(parseKciCitationText('발행기관: ' + '가'.repeat(101))).not.toHaveProperty('publisher');
});
