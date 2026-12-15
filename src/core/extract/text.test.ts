import assert from 'node:assert/strict';
import { it } from 'vitest';
import { isUsableTitle } from './text';

it('site tagline sentences are not usable titles', () => {
  assert.equal(isUsableTitle('KCI 국내학술지 인용색인 정보 포털입니다.'), false);
  assert.equal(isUsableTitle('논문 검색'), false);
  assert.equal(isUsableTitle('백제 한성기 몽촌토성의 성격과 기능'), true);
});

it('site names and button labels are never used as paper titles', () => {
  for (const value of [
    '한국학술지인용색인',
    'RISS 상세보기',
    'DBpia',
    'KCI 원문 미리보기',
    '원문 PDF 다운로드',
    'PDF 다운로드',
    'Full Text 보기',
    '서울시립대학교 도서관',
    'dCollection 디지털 학술정보 유통시스템',
    'Google 학술 검색',
  ]) {
    assert.equal(isUsableTitle(value), false, value);
  }
  for (const value of [
    '백제 한성기 토기의 편년',
    'KCI 등재지의 인용 구조 분석',
    'PDF 문서 보존 전략 연구',
    'RISS 이용자 행태 연구',
    '지방대학 도서관 이용 실태 연구',
    '서울대학교 도서관 소장 고문헌 연구',
    '국립대학 도서관의 장서 개발',
  ]) {
    assert.equal(isUsableTitle(value), true, value);
  }
});
