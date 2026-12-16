import { describe, expect, it } from 'vitest';
import { doisInText, meaningfulChars, pageText, pickDoi, textStatus } from './pdf-text';

const item = (str: string, y: number, width = str.length * 5, hasEOL = false) => ({
  str,
  width,
  hasEOL,
  transform: [10, 0, 0, 10, 72, y],
});

describe('쪽 글 만들기(6.3)', () => {
  it('Chrome 인쇄 PDF의 공백 글리프를 제목과 기관명에서 복원한다', () => {
    const page = pageText([
      item('한국', 700),
      item('\u0001', 700),
      item('고전 서사', 700),
      item('가상대학교\u0001대학원', 680),
    ]);
    expect(page.text).toBe('한국 고전 서사\n가상대학교 대학원');
  });

  it('줄 바꿈 표시와 높이 변화로 줄을 나누고, 빈 조각의 폭은 읽지 못한 글자로 센다', () => {
    const page = pageText([item('제목', 700), item(' 입니다', 700, 30, true), item('둘째 줄', 680), item('', 660, 50)]);
    expect(page.text).toBe('제목 입니다\n둘째 줄');
    expect(page.unreadableWidth).toBe(50);
    expect(page.readableWidth).toBe(10 + 30 + 20);
  });

  it('위치 정보가 없어도 이어 붙이고, 이상한 값은 무시한다', () => {
    expect(pageText([{ str: 'a' }, { str: 'b', hasEOL: true }, { str: 'c', width: Number.NaN }]).text).toBe('ab\nc');
  });
});

describe('글에서 DOI 찾기(6.3)', () => {
  it.each([
    ['DOI: 10.1234/abcd.2024.001', '10.1234/abcd.2024.001', true],
    ['https://doi.org/10.5555/x-1.', '10.5555/x-1', true],
    ['doi:10.1000/182)', '10.1000/182', true],
    // pdf.js가 조각 사이에 넣은 공백
    ['DOI: 10.1234/ abcd.2024.001', '10.1234/abcd.2024.001', true],
    // 라벨 뒤 띄어쓰기
    ['DOI : 10. 1234 / ab.9', '10.1234/ab.9', true],
    ['see 10.4321/zzz for data', '10.4321/zzz', false],
    // 라벨 없이 조각 사이 공백으로 띄어진 경우
    ['available at 10.4321/ zzz.1 now', '10.4321/zzz.1', false],
  ])('%s', (text, doi, labelled) => {
    expect(doisInText(text, 1)).toEqual([{ doi, source: 'text', page: 1, labelled }]);
  });

  it('줄 끝에서 잘린 DOI는 다음 줄의 첫 덩어리를 잇고, 그 밖의 줄은 잇지 않는다', () => {
    expect(doisInText('https://doi.org/10.1234/jkas.\n2024.55.1.001 본문', 1)[0]?.doi).toBe(
      '10.1234/jkas.2024.55.1.001',
    );
    expect(doisInText('DOI 10.1234/jkas-\n2024 본문', 1)[0]?.doi).toBe('10.1234/jkas-2024');
    expect(doisInText('DOI 10.1234/abc\n2024 본문', 1)[0]?.doi).toBe('10.1234/abc');
  });

  it('접두부만 있는 것은 DOI로 치지 않는다', () => {
    expect(doisInText('10.1234/', 1)).toEqual([]);
  });
});

describe('DOI 고르기(6.3)', () => {
  it('XMP → 문서 속성 → 1쪽 라벨 → 1쪽 → 2쪽 라벨 → 2쪽 순서이고, 중복은 대소문자 무시로 뺀다', () => {
    const pages = ['참고 10.1111/cited\nDOI: 10.2222/own', 'doi.org/10.3333/p2 10.4444/plain'];
    expect(pickDoi({ pages }).candidates.map((c) => c.doi)).toEqual([
      '10.2222/own',
      '10.1111/cited',
      '10.3333/p2',
      '10.4444/plain',
    ]);
    expect(pickDoi({ pages, info: ['doi:10.5555/INFO'] }).doi).toBe('10.5555/INFO');
    const both = pickDoi({ pages, xmp: ['10.9999/xmp'], info: ['10.5555/info', '10.2222/OWN'] });
    expect(both.doi).toBe('10.9999/xmp');
    expect(both.candidates.map((c) => c.doi)).toEqual([
      '10.9999/xmp',
      '10.5555/info',
      '10.2222/OWN',
      '10.1111/cited',
      '10.3333/p2',
      '10.4444/plain',
    ]);
  });

  it('없으면 빈 문자열', () => {
    expect(pickDoi({ pages: ['DOI 없음'], xmp: [undefined, 3], info: [''] })).toEqual({ doi: '', candidates: [] });
  });
});

describe('글자 층 상태(6.3)', () => {
  const page = (text: string, unreadableWidth = 0, readableWidth = text.length) => ({
    text,
    unreadableWidth,
    readableWidth,
  });
  const enough = '가'.repeat(40);

  it('뜻 있는 글자가 충분하면 글자 층', () => {
    expect(textStatus([page(enough)])).toBe('text');
    expect(textStatus([page('가'.repeat(20)), page('a'.repeat(20))])).toBe('text');
  });

  it('글자가 거의 없으면 스캔본', () => {
    expect(textStatus([page('가'.repeat(39))])).toBe('scanned');
    expect(textStatus([page(''), page('')])).toBe('scanned');
  });

  it('유니코드를 모르는 글리프(빈 조각)나 개인 영역·U+FFFD가 더 많으면 깨진 글자 층', () => {
    expect(textStatus([page('', 500, 0)])).toBe('garbled');
    expect(textStatus([page('\uE001\uE002\uFFFD')])).toBe('garbled');
    expect(textStatus([page(enough, 1000, 40)])).toBe('garbled');
    expect(textStatus([page(enough + '\uE000'.repeat(41))])).toBe('garbled');
    expect(textStatus([page('\u0001\u0002\u0003 \u0004')])).toBe('garbled');
  });

  it('뜻 있는 글자는 한글·라틴·한자·가나·숫자만 센다', () => {
    expect(meaningfulChars('가a漢かカ1 -.,\uE000')).toBe(6);
  });
});

it('문자열이 아닌 글자 조각은 글로 취급하지 않고 읽지 못한 폭으로 센다', () => {
  const page = pageText([
    { str: null as unknown as string, width: 12 },
    { str: '제목', width: 10 },
  ]);
  expect(page).toEqual({ text: '제목', unreadableWidth: 12, readableWidth: 10 });
});

it('줄 뒤에 공백만 있거나 DOI 접미부가 슬래시로 끝나면 유효한 식별자로 쓰지 않는다', () => {
  expect(doisInText('DOI: 10.1234/abc/\n   ', 1)).toEqual([]);
  expect(doisInText('DOI: 10.1234/abc/\n123', 1)).toEqual([
    { doi: '10.1234/abc/123', source: 'text', page: 1, labelled: true },
  ]);
});
