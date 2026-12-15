// 5.7: 한국어 논문 페이지에 함께 적힌 영어 서지를 따로 담는다(영어 인용문용). 한국어 값은 그대로다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { englishParallel, englishTail } from './english-parallel';
import { extractPaperMetadata } from './paper-document';
import { PAPER_SOURCES } from '../config/sources';

// ko-romanized-authors는 5.7에 더한 픽스처라 tests/fixtures/english에 둔다(4.14에 얼린 legacy 결과와 견주는 폴더 밖).
const page = (name: string) => {
  const dir = name === 'ko-romanized-authors' ? 'english' : 'standard';
  return new DOMParser().parseFromString(fs.readFileSync(`tests/fixtures/${dir}/${name}.html`, 'utf8'), 'text/html');
};
const URL = 'https://journal.example.org/article/1';

describe('englishParallel', () => {
  it('KCI 영문란에 한글만 있으면 제목으로 쓰지 않고, 로마자 이외의 공동 저자는 빈칸으로 둔다', () => {
    const doc = new DOMParser().parseFromString(
      '<strong id="artiTitle">한국어 제목</strong><small class="eng">잘못된 제목</small>' +
        '<div class="author"><a>김민수 / Kim Minsu</a></div>',
      'text/html',
    );
    expect(
      englishParallel(doc, { source: PAPER_SOURCES.KCI, titleMain: '한국어 제목', authors: ['김민수', 'Иван'] }),
    ).toEqual({
      authorsEn: ['Kim Minsu', ''],
    });
  });

  it('제목이나 저자 정보가 빠진 입력도 안전하게 처리한다', () => {
    const doc = new DOMParser().parseFromString('<title>한국어 제목</title>', 'text/html');
    expect(englishParallel(doc, {})).toEqual({});
    expect(englishParallel(doc, { titleMain: '한국어 제목' })).toEqual({});
    expect(englishParallel({}, { titleMain: '한국어 제목', authors: ['김철수'] })).toEqual({});
  });

  it('KCI 상세의 영문 제목과 저자별 링크에서 각주 번호 없이 로마자 이름을 읽는다', () => {
    const doc = new DOMParser().parseFromString(
      `<meta name="citation_title" content="백제 한성기 몽촌토성의 성격과 기능">
       <meta name="citation_author" content="이차원">
       <h4 class="content-h4"><strong id="artiTitle">백제 한성기 몽촌토성의 성격과 기능</strong>
         <small class="eng">The Nature and Functions of Mongchontoseong</small></h4>
       <div class="author"><a>이차원 /Lee ChaWon</a><sup>1</sup></div>`,
      'text/html',
    );
    expect(
      extractPaperMetadata(
        doc,
        'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003238959',
      ),
    ).toMatchObject({
      titleMain: '백제 한성기 몽촌토성의 성격과 기능',
      authors: ['이차원'],
      titleEn: 'The Nature and Functions of Mongchontoseong',
      authorsEn: ['Lee ChaWon'],
    });
  });

  it('대등제목·학술지 괄호 병기·한 값에 함께 적힌 로마자 이름', () => {
    const meta = extractPaperMetadata(page('ko-parallel-title'), URL);
    expect(meta).toMatchObject({
      titleMain: '한국 고대 성곽의 축조 기법',
      authors: ['김철수', '이영희'],
      titleEn: 'A Study on Construction Techniques of Ancient Korean Fortresses',
      journalEn: 'Journal of Korean Fortress Studies',
      authorsEn: ['', 'Lee Younghee'],
    });
  });

  it('DC.title.alternative, 따로 된 로마자 저자 값(같은 사람만), 이미 로마자인 저자는 그대로', () => {
    const meta = extractPaperMetadata(page('ko-romanized-authors'), URL);
    expect(meta.titleMain).toBe('삼국시대 토기 가마의 구조 변화');
    expect(meta.titleEn).toBe('Structural Changes of Pottery Kilns in the Three Kingdoms Period');
    expect(meta.journalEn).toBe('Journal of Korean Archaeology');
    const authors = meta.authors as string[];
    expect(meta.authorsEn).toEqual(authors.map((a) => (a === '홍길동' ? 'Hong Gildong' : a)));
  });

  it('영어 논문은 찾지 않고, 영어 병기가 없으면 아무 칸도 두지 않는다', () => {
    expect(
      englishParallel(page('ko-journal-english-title'), { titleMain: 'Iron Age Fortifications', authors: [] }),
    ).toEqual({});
    const doc = new DOMParser().parseFromString(
      '<title>한국어 제목</title><meta name="citation_author" content="김철수">',
      'text/html',
    );
    expect(englishParallel(doc, { titleMain: '한국어 제목', authors: ['김철수'] })).toEqual({});
  });

  it('다른 사람의 로마자 이름을 한국어 저자에 붙이지 않는다(공동 저자 John Smith는 김철수의 로마자가 아니다)', () => {
    const doc = new DOMParser().parseFromString(
      '<title>한국어 제목 = An English Title</title><meta name="citation_author" content="김철수"><meta name="citation_author" content="John Smith">',
      'text/html',
    );
    const found = englishParallel(doc, { titleMain: '한국어 제목', authors: ['김철수', 'John Smith'] });
    expect(found.titleEn).toBe('An English Title');
    expect(found.authorsEn).toBeUndefined();
  });

  it('englishTail: = 꼬리, 두 낱말 이상의 괄호 꼬리, 사이트 이름 꼬리 떼기', () => {
    expect(englishTail('한국고고학보 = Journal of Korean Archaeology')).toBe('Journal of Korean Archaeology');
    expect(englishTail('한국성곽학회 (KFS)')).toBe('');
    expect(englishTail('제목 = A Title | 학회지')).toBe('A Title');
    expect(englishTail('P = NP 문제')).toBe('');
  });
});
