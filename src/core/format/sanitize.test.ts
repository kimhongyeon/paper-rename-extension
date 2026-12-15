// 2.8(PLAN.md S6, B8): 파일명 정리. 보이지 않는 문자는 실제 문자 대신 이스케이프로 적는다.
import { describe, expect, it } from 'vitest';
import {
  byteLength,
  cleanFilenameText,
  fitFilenameBase,
  isWindowsReservedName,
  sanitizeFilenameBase,
  truncateToByteLength,
  truncateToUnits,
} from './sanitize';
import * as paperFilename from '../../../tests/helpers/paper-filename-adapter';
import * as reportFilename from '../../../tests/helpers/report-filename-adapter';

const base = (value: string) => sanitizeFilenameBase(value, { maxChars: 180 });
const EMOJI = '\u{1F4D6}'; // 서로게이트 페어 하나(UTF-16 2단위, UTF-8 4바이트)

describe('cleanFilenameText', () => {
  it('방향 재정의 문자로 확장자를 숨기지 못한다', () => {
    expect(base('a\u202Efdp.exe')).toBe('afdp.exe');
    expect(base('x\u2066y\u2069z\u200E\u200F')).toBe('xyz');
  });

  it('제로폭·BOM·C1 제어 문자를 지운다', () => {
    expect(base('a\u200Bb\u200Cc\u200Dd\u2060e\uFEFFf')).toBe('abcdef');
    expect(base('a\u0085b\u009Fc\u007Fd')).toBe('abcd');
  });

  it('경로 조각과 숨김 파일 이름을 만들지 않는다', () => {
    expect(base('..\\..\\x/CON')).toBe('x CON');
    expect(sanitizeFilenameBase('..\\..\\x/CON', { maxChars: 180, replacement: '' })).toBe('xCON');
    expect(base('.htaccess')).toBe('htaccess');
    expect(base('  . . 제목. . ')).toBe('제목');
  });

  it('NFD로 분해된 한글을 NFC로 합친다', () => {
    const nfd = '\u1112\u1161\u11AB\u1100\u1173\u11AF'; // "한글"을 자모로 분해
    expect(base(nfd)).toBe('한글');
  });

  it('제어·금지 문자는 지정한 문자로 바꾼다', () => {
    expect(cleanFilenameText('a\tb:c', { replacement: ' ' })).toBe('a b c');
    expect(cleanFilenameText('a\tb:c', { replacement: '' })).toBe('abc');
    expect(cleanFilenameText(undefined)).toBe('');
    expect(cleanFilenameText('a:b', { afterReplace: (text) => `(${text})` })).toBe('(a b)');
  });
});

describe('Windows 예약 이름', () => {
  it.each(['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9', 'CON.pdf', 'com1.pdf'])(
    '%s는 예약 이름이다',
    (name) => expect(isWindowsReservedName(name)).toBe(true),
  );
  it.each(['CONTEXT', 'COM0', 'COM10', 'LPT', 'NULL', 'xCON', '_CON'])('%s는 예약 이름이 아니다', (name) =>
    expect(isWindowsReservedName(name)).toBe(false),
  );

  it('예약 이름이면 앞에 _를 붙인다', () => {
    expect(base('CON')).toBe('_CON');
    expect(base('com1.pdf')).toBe('_com1.pdf');
  });

  it('자른 결과가 예약 이름이 되어도 _를 붙인다', () => {
    expect(fitFilenameBase('CONTEXT', { maxChars: 3 })).toBe('_CO');
  });
});

describe('자르기(B8)', () => {
  it('비어 있거나 잘못된 입력과 길이 제한을 안전하게 처리한다', () => {
    expect(byteLength(null)).toBe(0);
    expect(truncateToByteLength(undefined, 10)).toBe('');
    expect(truncateToByteLength('abc', Number.NaN)).toBe('');
    expect(truncateToUnits(undefined, 10)).toBe('');
    expect(truncateToUnits('abc', Number.NaN)).toBe('');
  });
  it('UTF-16 단위로 자르되 서로게이트 페어를 쪼개지 않는다', () => {
    const text = `ab${EMOJI}cd`;
    expect(truncateToUnits(text, 3)).toBe('ab');
    expect(truncateToUnits(text, 4)).toBe(`ab${EMOJI}`);
    expect(truncateToUnits(text, 10)).toBe(text);
  });

  it('긴 문자열의 경계에 서로게이트 페어가 걸려도 반쪽이 남지 않는다', () => {
    const long = `${'가'.repeat(179)}${EMOJI}${'나'.repeat(10)}`;
    const result = base(long);
    expect(result).toBe('가'.repeat(179));
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(result)).toBe(false);
  });

  it('바이트 상한도 코드포인트 경계를 지킨다', () => {
    expect(sanitizeFilenameBase(`a${EMOJI}`, { maxChars: 180, maxBytes: 4 })).toBe('a');
  });
});

describe('논문·보고서 쪽 sanitizeFilenameBase가 공통 규칙을 쓴다', () => {
  // 보고서 쪽은 알려진 문서 확장자를 뗀 뒤 정리한다. 논문 쪽은 B4(2.16)부터 확장자를 떼지 않는다(원래 파일명에서만
  // renderFilename이 문서 확장자를 뗀다). 원래는 '.영숫자 1~8자' 꼬리를 모두 떼 '.htaccess'가 빈 이름이 됐다.
  it.each([
    [
      '논문',
      (v: string, max: number) => paperFilename.sanitizeFilenameBase(v, max, 0),
      { hiddenExe: 'afdp.exe', reserved: '_CON.pdf', dotFile: 'htaccess', hangul: '한글.pdf' },
    ],
    [
      '보고서',
      (v: string, max: number) => reportFilename.sanitizeFilenameBase(v, max, 0),
      { hiddenExe: 'afdp.exe', reserved: '_CON', dotFile: 'htaccess', hangul: '한글' },
    ],
  ])('%s', (_label, sanitize, expected) => {
    expect(sanitize('a\u202Efdp.exe', 180)).toBe(expected.hiddenExe);
    expect(sanitize('CON.pdf', 180)).toBe(expected.reserved);
    expect(sanitize('.htaccess', 180)).toBe(expected.dotFile);
    expect(sanitize('\u1112\u1161\u11AB\u1100\u1173\u11AF.pdf', 180)).toBe(expected.hangul);
    expect(sanitize(`${'가'.repeat(9)}${EMOJI}`, 10)).toBe('가'.repeat(9));
  });

  it('논문 쪽 폴더 이름 조각도 같은 규칙을 쓴다', () => {
    expect(paperFilename.sanitizeFolderSegment('\u202Eabc')).toBe('abc');
    expect(paperFilename.sanitizeFolderSegment('aux')).toBe('_aux');
    expect(paperFilename.sanitizeFolderSegment('..')).toBe('');
  });
});

describe('길이 제한에 걸린 괄호', () => {
  it('학술지 끝을 줄여 닫는 괄호 자리를 남긴다', () => {
    expect(fitFilenameBase('제목, 『백제학보』 제53호', { maxChars: 9 })).toBe('제목, 『백제학』');
    expect(fitFilenameBase('제목, 『백제학보』', { maxChars: 6 })).toBe('제목');
  });
  it('중첩된 괄호와 이모지에도 바이트·글자 상한을 모두 지킨다', () => {
    expect(fitFilenameBase('「가(나라마)」', { maxChars: 6 })).toBe('「가(나)」');
    expect(fitFilenameBase('『📖한국사』', { maxChars: 10, maxBytes: 13 })).toBe('『📖한』');
  });
  it('잘리지 않은 이름이나 원래 짝이 없는 기호를 바꾸지 않는다', () => {
    expect(fitFilenameBase('연구 (상)', { maxChars: 6 })).toBe('연구 (상)');
    expect(fitFilenameBase('1) 제목 (부제', { maxChars: 8 })).toBe('1) 제목 (부');
  });
});
