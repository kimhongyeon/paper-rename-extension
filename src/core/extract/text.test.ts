import assert from 'node:assert/strict';
import { it } from 'vitest';
import { isUsableTitle, parsePages, qAll, splitTitleText } from './text';

it('site tagline sentences are not usable titles', () => {
  assert.equal(isUsableTitle('KCI 국내학술지 인용색인 정보 포털입니다.'), false);
  assert.equal(isUsableTitle('논문 검색'), false);
  assert.equal(isUsableTitle('백제 한성기 몽촌토성의 성격과 기능'), true);
});

it('잘못된 CSS 선택자는 추출을 중단하지 않고 빈 결과를 돌려준다', () => {
  const doc = new DOMParser().parseFromString('<p>본문</p>', 'text/html');
  assert.deepEqual(qAll(doc, '[[invalid'), []);
});

it('페이지 숫자가 없는 값은 쪽수를 만들지 않는다', () => {
  assert.deepEqual(parsePages('쪽수 미상'), {});
  assert.deepEqual(parsePages('pp. 11–25'), { pageFirst: '11', pageLast: '25' });
  assert.deepEqual(parsePages('p. 42'), { pageFirst: '42', pageLast: '' });
});

it('열기 버튼 문구는 논문 제목으로 쓰지 않되 실제 제목의 숫자 범위는 유지한다', () => {
  assert.equal(isUsableTitle('인용 열기 버튼'), false);
  assert.deepEqual(splitTitleText('조사 2010-2020: 유적의 변화'), {
    titleMain: '조사 2010-2020',
    titleSub: '유적의 변화',
  });
});

it('짧은 UI 문구를 제외하고 숫자와 낱말 사이의 붙임표를 제목에 보존한다', () => {
  for (const label of [
    '구분',
    '순서',
    '번호',
    '목록',
    '선택',
    '기능',
    '열기',
    '닫기',
    '보기',
    '상세',
    '정보',
    '검색',
  ]) {
    assert.equal(isUsableTitle(label), false, label);
  }
  assert.deepEqual(splitTitleText('기원전 1-2세기 토기 - 제작 기법'), {
    titleMain: '기원전 1-2세기 토기',
    titleSub: '제작 기법',
  });
  assert.deepEqual(splitTitleText('고대-중세 토기의 변화'), {
    titleMain: '고대-중세 토기의 변화',
    titleSub: '',
  });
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
