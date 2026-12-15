import assert from 'node:assert/strict';
import { it } from 'vitest';
import { normalizeMetadata } from './paper-metadata';

it('normalizeMetadata cleans journal english full names and parenthesized english titles', () => {
  const meta = {
    journalName: '한국측량학회지 = Journal of the Korean Society of Surveying, Geodesy, Photogrammetry and Cartography',
  };
  const parsed = normalizeMetadata(meta);
  assert.equal(parsed.journalName, '한국측량학회지');
});

it('비어 있거나 비정상적인 입력은 빈 서지로 정리한다', () => {
  for (const input of [null, undefined, 'invalid', 42]) {
    const parsed = normalizeMetadata(input);
    assert.equal(parsed.titleMain, '');
    assert.deepEqual(parsed.authors, []);
  }
});

it('문자열로 받은 저자를 나누고 학술지 이름을 정리한다', () => {
  const parsed = normalizeMetadata({ authors: '홍길동; 김철수', journalName: '  한국고고학보  ' });
  assert.deepEqual(parsed.authors, ['홍길동', '김철수']);
  assert.equal(parsed.journalName, '한국고고학보');
});

it('권과 호에 화면 안내 문구가 들어오면 서지에서 제외한다', () => {
  const parsed = normalizeMetadata({ titleMain: '토기 연구', volume: 'Loading', issue: '원문 찾아보기' });
  assert.equal(parsed.titleMain, '토기 연구');
  assert.equal(parsed.volume, '');
  assert.equal(parsed.issue, '');
});

it('사이트 기본 발행기관은 빈 칸만 채우고 문서의 발행기관은 보존한다', () => {
  assert.equal(normalizeMetadata({ source: '서울역사', publisher: '' }).publisher, '서울역사편찬원');
  assert.equal(normalizeMetadata({ source: '서울역사', publisher: '문서 발행기관' }).publisher, '문서 발행기관');
});
