import assert from 'node:assert/strict';
import { it } from 'vitest';
import {
  applyFactsToMetadata,
  collectFactsFromDocument,
  parseThesisDetails,
  splitJournalAndTrailingVolume,
  valueByLabels,
} from './table-labels';
import { blankMetadata } from '../paper-metadata';

it('applyFactsToMetadata falls back to publisher institution if thesisInfo lack university', () => {
  const facts = {
    학위논문사항: '학위논문(석사), 2025',
    발행기관: '서울시립대학교 일반대학원',
  };
  const parsed = applyFactsToMetadata(blankMetadata(), facts);
  assert.equal(parsed.thesisInstitution, '서울시립대학교');
  assert.equal(parsed.thesisDegree, '석사학위논문');
  assert.equal(parsed.publisher, '서울시립대학교 석사학위논문');
});

it('표·정의 목록·목록의 라벨과 값을 읽되 지나치게 긴 값은 무시한다', () => {
  const doc = new DOMParser().parseFromString(
    `
    <table><tr><th>저자</th><td>홍길동</td></tr><tr><th>초록</th><td>${'가'.repeat(101)}</td></tr>
    <tr><td>단일 셀</td></tr></table>
    <dl><dt>발행연도</dt><script></script><dd>2024</dd><dt>빈 항목</dt><style></style></dl>
    <ul><li><strong>학술지명</strong> 한국고고학보 <span>제1권</span><div>설명</div></li>
    <li><strong>출판사</strong><div>한국연구원</div></li><li>라벨 없음</li></ul>`,
    'text/html',
  );
  assert.deepEqual(collectFactsFromDocument(doc), {
    저자: '홍길동',
    발행연도: '2024',
    학술지명: '한국고고학보 제1권',
    출판사: '한국연구원',
  });
});

it('필드 라벨은 메타 안내와 짧은 영문 부분 일치를 제외한다', () => {
  assert.equal(valueByLabels({ 발행기관메타: '안내', 발행기관: '연구원' }, ['발행기관']), '연구원');
  assert.equal(valueByLabels({ Notice: '잘못된 값', NO: '4' }, ['No']), '4');
  assert.equal(valueByLabels({ 'Article Title': '유적 조사 연구' }, ['Title']), '유적 조사 연구');
  assert.equal(valueByLabels({ '': '값' }, ['']), '');
});

it('예상치 못한 빈 표 정보가 들어와도 기존 서지를 유지한다', () => {
  const missingFacts = null as unknown as Record<string, string>;
  assert.equal(valueByLabels(missingFacts, ['저자']), '');
  assert.deepEqual(applyFactsToMetadata({ titleMain: '기존 제목' }, missingFacts), { titleMain: '기존 제목' });
});

it('학위사항에서 기관, 학과와 학위를 구분한다', () => {
  assert.deepEqual(parseThesisDetails(''), { institution: '', department: '', degree: '' });
  assert.deepEqual(parseThesisDetails('서울대학교 일반대학원, 고고학과, 박사, 2023'), {
    institution: '서울대학교',
    department: '고고학과',
    degree: '박사학위논문',
  });
  assert.deepEqual(parseThesisDetails('문화연구소; 학위논문'), {
    institution: '문화연구소',
    department: '',
    degree: '학위논문',
  });
});

it('학위사항의 학교와 학과가 한 칸에 붙어 있어도 학과에 학교를 중복하지 않는다', () => {
  assert.deepEqual(parseThesisDetails('서울대학교 대학원 고고학과, 석사, 2024'), {
    institution: '서울대학교',
    department: '고고학과',
    degree: '석사학위논문',
  });
  assert.deepEqual(parseThesisDetails('서울대학교 일반대학원 문화재학과, 박사'), {
    institution: '서울대학교',
    department: '문화재학과',
    degree: '박사학위논문',
  });
  assert.deepEqual(parseThesisDetails('서울대학교 고고학과, 석사'), {
    institution: '서울대학교',
    department: '고고학과',
    degree: '석사학위논문',
  });
  assert.deepEqual(parseThesisDetails('서울대학교 대학원 고고학과 석사학위논문'), {
    institution: '서울대학교',
    department: '고고학과',
    degree: '석사학위논문',
  });
  const metadata = applyFactsToMetadata(null, { 학위논문사항: '서울대학교 대학원 고고학과, 석사, 2024' });
  assert.equal(metadata.thesisInstitution, '서울대학교');
  assert.equal(metadata.thesisDept, '고고학과');
});

it('분리된 페이지와 기존 서지값을 함께 적용한다', () => {
  const result = applyFactsToMetadata(
    { titleMain: '기존 제목', authors: ['기존 저자'] },
    {
      저자: '새 저자',
      제목: '새 제목',
      시작페이지: 'p.12',
      끝페이지: 'p.19',
      권: '3',
      호: '2',
      발행연도: '2024',
    },
  );
  assert.deepEqual(result, {
    titleMain: '기존 제목',
    authors: ['기존 저자'],
    pageFirst: '12',
    pageLast: '19',
    volume: '3',
    issue: '2',
    year: '2024',
  });
});

it('학위사항에 기관이 없으면 발행기관에서 대학 이름만 가져온다', () => {
  const combined = applyFactsToMetadata(null, { 학위논문사항: '석사학위논문, 2024', 발행기관: '서울대학교대학원' });
  assert.equal(combined.thesisInstitution, '서울대학교');
  const spaced = applyFactsToMetadata(null, { 학위논문사항: '석사학위논문, 2024', 발행기관: '서울대학교 대학원' });
  assert.equal(spaced.thesisInstitution, '서울대학교');
  const other = applyFactsToMetadata(null, { 학위논문사항: '박사학위논문, 2024', 발행기관: '문화연구재단' });
  assert.equal(other.thesisInstitution, '문화연구재단');
  assert.equal(other.thesisDegree, '박사학위논문');
});

it('발행기관이 학위명뿐이면 기관으로 쓰지 않는다', () => {
  const result = applyFactsToMetadata(null, { 학위논문사항: '석사학위논문, 2024', 발행기관: '박사학위논문' });
  assert.equal(result.thesisInstitution, '');
  assert.equal(result.publisher, '석사학위논문');
});

it('시작 페이지 라벨에서 숫자만 추출한다', () => {
  assert.equal(applyFactsToMetadata(null, { 시작페이지: 'p.12' }).pageFirst, '12');
  assert.equal(applyFactsToMetadata({ pageFirst: '3' }, { 시작페이지: 'p.12' }).pageFirst, '3');
  assert.deepEqual(applyFactsToMetadata(null, { 끝페이지: 'p.19' }), { pageLast: '19' });
  assert.deepEqual(applyFactsToMetadata(null, { 'End Page': 'p.19' }), { pageLast: '19' });
  assert.deepEqual(applyFactsToMetadata(null, { 페이지: '12-19' }), { pageFirst: '12', pageLast: '19' });
});

it('표 라벨의 빈 값은 다음 요소가 없어도 서지로 만들지 않는다', () => {
  const doc = new DOMParser().parseFromString(
    '<ul><li><strong>발행기관</strong></li><li><strong>저자</strong>홍길동</li></ul>',
    'text/html',
  );
  assert.deepEqual(collectFactsFromDocument(doc), { 저자: '홍길동' });
});

it('목록 값 사이의 주석과 빈 인라인 요소는 무시한다', () => {
  const doc = new DOMParser().parseFromString(
    '<ul><li><strong>저자</strong><!-- 설명 --><span></span>홍길동</li></ul>',
    'text/html',
  );
  assert.deepEqual(collectFactsFromDocument(doc), { 저자: '홍길동' });
});

it('학위 종류가 없는 학위사항에서 종류를 만들어내지 않는다', () => {
  assert.deepEqual(parseThesisDetails('서울대학교, 고고학과'), {
    institution: '서울대학교',
    department: '고고학과',
    degree: '',
  });
});

it('총서와 학술지 이름에 권 숫자만 있으면 호를 만들어내지 않는다', () => {
  assert.deepEqual(splitJournalAndTrailingVolume('한국고고학보 12'), {
    journalName: '한국고고학보',
    volume: '12',
    issue: '',
  });
});
