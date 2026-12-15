import assert from 'node:assert/strict';
import { it } from 'vitest';
import * as citation from '../../../../tests/helpers/paper-citation-adapter';
import { cleanAuthorName, splitAuthors, splitTitle } from './text';

it('author cleanup removes romanization and duplicate affiliation numbers', () => {
  assert.deepEqual(splitAuthors('이차원 Lee ChaWon 1·이차원 Lee ChaWon 1'), ['이차원']);
});

it('저작권과 서비스 안내는 저자 이름으로 사용하지 않는다', () => {
  assert.equal(cleanAuthorName('Copyright 2024 All rights reserved'), '');
  assert.equal(cleanAuthorName('KERIS 대국민 서비스'), '');
  assert.equal(cleanAuthorName('홍길동 (서울대학교)'), '홍길동');
});

it('구분자만 있거나 저작권 문구뿐인 값은 저자를 만들지 않는다', () => {
  assert.deepEqual(splitAuthors(', ; ·'), []);
  assert.deepEqual(splitAuthors('Copyright 2024; KERIS 대국민 서비스'), []);
  assert.deepEqual(splitAuthors('Copyright 2024; 홍길동, KERIS 대국민 서비스; 김영희'), ['홍길동', '김영희']);
  assert.deepEqual(splitAuthors('홍길동, 김연구'), ['홍길동', '김연구']);
});

it('전각 세미콜론으로 구분된 공동 저자를 모두 보존한다', () => {
  assert.deepEqual(splitAuthors('홍길동；김영희；John Smith'), ['홍길동', '김영희', 'John Smith']);
});

it('splitTitle removes brackets paper prefixes like [논문]', () => {
  const parsed = splitTitle('[논문]장기간 조위관측자료 분석과 GPS 수준측량 수준원점 성과 재정의');
  assert.equal(parsed.titleMain, '장기간 조위관측자료 분석과 GPS 수준측량 수준원점 성과 재정의');
});

it('Korean-foreign co-authorship preserves foreign authors while dropping same-person romanizations', () => {
  assert.equal(citation.joinAuthors(['이차원', 'Lee ChaWon']), '이차원');
  assert.equal(citation.joinAuthors(['김영희', 'Younghee Kim']), '김영희');
  assert.equal(citation.joinAuthors(['홍길동', 'Gil-dong Hong']), '홍길동');
  assert.equal(citation.joinAuthors(['김철수', 'John Smith']), '김철수·John Smith');
  assert.equal(citation.joinAuthors(['정민수', 'James Miller']), '정민수·James Miller');
});

it('author cleanup preserves spaced Korean/foreign names and strips Korean affiliation from western authors', () => {
  assert.deepEqual(splitAuthors('장 폴 사르트르'), ['장 폴 사르트르']);
  assert.deepEqual(splitAuthors('홍 길동'), ['홍 길동']);
  assert.deepEqual(splitAuthors('John Smith (서울대학교)'), ['John Smith']);
  assert.deepEqual(splitAuthors('홍길동 (서울대학교 국사학과)'), ['홍길동']);
});

it('parallel title stripping preserves equation equals signs while removing English parallel titles', () => {
  assert.equal(splitTitle('P = NP 문제에 관한 고찰').titleMain, 'P = NP 문제에 관한 고찰');
  assert.equal(splitTitle('α = 0.05 유의수준에서의 검정').titleMain, 'α = 0.05 유의수준에서의 검정');
  assert.equal(splitTitle('백제 토기 연구 = A Study on Baekje Pottery').titleMain, '백제 토기 연구');
});
