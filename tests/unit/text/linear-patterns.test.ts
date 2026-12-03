// PLAN.md 2.5 (S3, B3): 페이지 텍스트를 받는 정규식을 선형으로 바꾼 뒤에도
// 1) 원본 정규식과 결과가 같은지(무작위 입력 비교), 2) 큰 공격 입력에서 빨리 끝나는지 본다.
import { describe, expect, it } from 'vitest';
import { PAGE_TEXT_MAX_CHARS, capText } from '../../../src/core/config/limits';
import { findPdfName, isFilenameForbidden, isLineBreak } from '../../../src/core/text/pdf-name';
import { normalizeSpaces } from '../../../src/core/extract/text';
import {
  removeAffiliationParens,
  removeNonKoreanParen,
  splitAuthors,
  splitTitle,
} from '../../../src/core/locale/ko/text';
import * as extractors from '../../../src/core/extract/report/page-extractors';

const ORIGINAL = {
  pdfFilename: /([^\\/:*?"<>|\r\n]+?\.pdf)\b/i,
  pdfLine: /([^\n\r]+?\.pdf)\b/i,
  affiliation:
    /\([^)]*(?:대학교?|대학원|학과|학부|전공|연구소|연구원|연구단|박물관|학회|센터|병원|교수|강사|박사|석사|과정|학예|국립|시립|도립)[^)]*\)/g,
  nonKoreanParen: /\([^가-힣]*\)/g,
};

// 재현 가능한 의사 난수(mulberry32)
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PIECES = [
  '(',
  ')',
  '(',
  ')',
  '가',
  '홍길동',
  'a',
  'B',
  ' ',
  '대학',
  '교수',
  '.pdf',
  '.PDF',
  '.',
  'p',
  'df',
  '/',
  '\n',
  ':',
  '|',
  '1',
  'x',
];
function randomText(next: () => number): string {
  const length = Math.floor(next() * 14);
  let text = '';
  for (let i = 0; i < length; i += 1) text += PIECES[Math.floor(next() * PIECES.length)];
  return text;
}
function forEachRandom(check: (text: string) => void) {
  const next = rng(20261130);
  for (let i = 0; i < 20000; i += 1) check(randomText(next));
}

function timed(fn: () => unknown): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}
const FAST_MS = 200;

describe('원본 정규식과 같은 결과', () => {
  it('findPdfName = 원본 PDF 파일명 정규식 (파일명 금지 문자, 줄바꿈)', () => {
    forEachRandom((text) => {
      expect(findPdfName(text, isFilenameForbidden), JSON.stringify(text)).toBe(
        text.match(ORIGINAL.pdfFilename)?.[1] ?? '',
      );
      expect(findPdfName(text, isLineBreak), JSON.stringify(text)).toBe(text.match(ORIGINAL.pdfLine)?.[1] ?? '');
    });
  });

  it('removeAffiliationParens = 원본 소속 괄호 치환', () => {
    forEachRandom((text) => {
      expect(removeAffiliationParens(text), JSON.stringify(text)).toBe(text.replace(ORIGINAL.affiliation, ' '));
    });
  });

  it('removeNonKoreanParen = 원본 비한글 괄호 제거', () => {
    forEachRandom((text) => {
      const normalized = normalizeSpaces(text);
      expect(removeNonKoreanParen(text), JSON.stringify(text)).toBe(normalized.replace(ORIGINAL.nonKoreanParen, ''));
    });
  });
});

describe('발행기관 추출 (B3)', () => {
  it('다음 라벨이 한글이어도 거기서 멈춘다', () => {
    expect(extractors.extractAgencyFromText('발행기관 : 국립경주문화유산연구소 발행년도 2025 조회수 10')).toBe(
      '국립경주문화유산연구소',
    );
    expect(extractors.extractAgencyFromText('조사기관 한국문화유산협회 | 등록일 2024-01-01')).toBe('한국문화유산협회');
  });

  it('띄어 쓴 다른 기관 라벨 앞에서 멈춘다', () => {
    expect(extractors.extractAgencyFromText('발행기관 국립문화유산연구원 생산자 홍길동')).toBe('국립문화유산연구원');
  });

  it('라벨처럼 시작하지만 다른 낱말인 경우(보고서명)에서는 멈추지 않는다', () => {
    expect(extractors.extractAgencyFromText('발행기관 가야문화재연구소 보고서명 없음')).toBe('가야문화재연구소');
  });

  it('값이 80자를 넘으면 버린다', () => {
    expect(extractors.extractAgencyFromText(`발행기관 ${'가'.repeat(120)}`)).toBe('');
  });
});

describe('큰 공격 입력에서 빨리 끝난다', () => {
  const big = (unit: string) => unit.repeat(Math.ceil(PAGE_TEXT_MAX_CHARS / unit.length));

  it('발행기관 라벨 반복', () => {
    expect(timed(() => extractors.extractAgencyFromText(`${big('발행기관 ')}|`))).toBeLessThan(FAST_MS);
    expect(timed(() => extractors.extractAgencyFromText(big('저작권자 a ')))).toBeLessThan(FAST_MS);
  });

  it('.pdf 없는 긴 텍스트', () => {
    expect(timed(() => findPdfName(big('a'), isFilenameForbidden))).toBeLessThan(FAST_MS);
    expect(timed(() => findPdfName(big('/.pdf'), isFilenameForbidden))).toBeLessThan(FAST_MS);
  });

  it('닫히지 않은 괄호가 많은 저자·기관 문자열', () => {
    expect(timed(() => splitAuthors(`${big('(')}대학`))).toBeLessThan(FAST_MS);
    expect(timed(() => removeNonKoreanParen(big('(a')))).toBeLessThan(FAST_MS);
    expect(timed(() => splitTitle(`${big('a = ')}x`))).toBeLessThan(FAST_MS);
  });

  it('capText는 상한에서 자른다', () => {
    expect(capText('abcdef', 3)).toBe('abc');
    expect(capText(undefined, 3)).toBe('');
  });
});
