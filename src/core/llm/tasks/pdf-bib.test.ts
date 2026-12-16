// 6.4(PLAN.md 12.3): PDF 서지 작업(pdf-bib)과 스캔본 첫 쪽 OCR 작업(ocr-bib).
import { describe, expect, it } from 'vitest';
import { LLM_IMAGE_TASKS, PAYLOAD_LIMITS } from '../../messaging/guard';
import { LLM_TASKS } from '.';
import { groundExtraction } from './extract-bib';
import { cleanOcr, OCR_IMAGE_MAX_CHARS, ocrBib, OcrBibInput, pdfBib, PdfBibOutput } from './pdf-bib';
import { docKindFromCrossref } from '../../model/doc-kind';

const TEXT = '한국고고학보 제120집\\n백제 한성기 토기의 편년 연구\\n김연구·이조사\\n2021';

describe('pdf-bib', () => {
  it.each(['Ⅱ. 조사 경위', '2. 조사 경위', '제2장 조사 경위'])(
    '본문의 %s만 근거인 제목은 서명까지 함께 거절한다',
    (heading) => {
      const value = { title: '조사경위', authors: ['김연구'] };
      const text = '문화유산 보고서\n김연구\n' + heading + '\n1969년 조사하였다.';
      expect(pdfBib.postProcess?.(value, { text })).toBeNull();
      expect(pdfBib.postProcess?.(value, { text: '조사 경위\n' + text })).toMatchObject({ title: '조사경위' });
    },
  );

  it('목차 뒤의 한영 표제는 보존하고 둘째 쪽의 인용 각주와 본문은 근거에서 뺀다', () => {
    const input = {
      text: '김 용 민 문화재청매장문화재과\nⅠ. 머리말\nⅡ. 자료소개\n(1) 출토 사례\nⅢ. 맺음말\n백제 煙家에 대하여\nA study on YEON-GA\n1) 정양모·이훈석, 1991,『옹기』, 대원사.\nⅠ. 머리말\n최근 조사에 따르면',
    };
    const prompt = pdfBib.buildPrompt(input);
    expect(prompt).toContain('백제 煙家에 대하여\nA study on YEON-GA\n김 용 민\n문화재청매장문화재과');
    expect(prompt).not.toMatch(/자료소개|출토 사례|정양모|1991|최근 조사/);
    const result = pdfBib.postProcess?.(
      { title: '백제 煙家에 대하여', authors: ['김 용 민', '정양모'], year: '1991', publisher: '대원사' },
      input,
    );
    expect(result).toMatchObject({ title: '백제 煙家에 대하여', authors: ['김용민'] });
    const missing = pdfBib.postProcess?.(
      { title: '백제 煙家에 대하여', authors: [], publisher: '문화재청매장문화재과' },
      input,
    );
    expect(missing).toMatchObject({ authors: ['김용민'] });
    expect(missing).not.toHaveProperty('publisher');
    expect(result).not.toHaveProperty('year');
    expect(result).not.toHaveProperty('publisher');
  });

  it('PDF 제목이나 부제 끝에 붙인 초록 표제만 제거하고 원문을 대조한다', () => {
    const title = '백제 개로왕대 토목공사 기사에 대한 새로운 접근';
    const input = { text: title + '\n임영재 · 전세원\n【국문초록】\n본 연구는' };
    const result = pdfBib.postProcess?.(
      { title: title + ' 【국문초록】', subtitle: '【국문초록】', authors: ['임영재'] },
      input,
    );
    expect(result).toMatchObject({ title, authors: ['임영재'] });
    expect(result).not.toHaveProperty('subtitle');
    expect(pdfBib.postProcess?.({ title: '지어낸 논문 【국문초록】', authors: [] }, input)).toBeNull();
    const literal = '【국문초록】 작성법의 변화';
    expect(pdfBib.postProcess?.({ title: literal, authors: [] }, { text: literal })).toMatchObject({ title: literal });
  });

  it('한국어 목차와 소속·연구비 각주는 부제·발행처·연도 근거에서 제외한다', () => {
    const input = {
      text: '토기 편년 연구\n김연구*\nⅠ. 머리말\nⅡ. 분석\nⅢ. 맺음말\n* 이 연구는 2024년도 연구 사업의 지원을\n받아 수행되었다.\n** 가상대학교 연구원\n* 교신저자, 토기박물관 학예사\n한국고고학보',
    };
    const prompt = pdfBib.buildPrompt(input);
    expect(prompt).not.toMatch(/머리말|맺음말|가상대학교|2024|토기박물관/);
    expect(prompt).toContain('한국고고학보');
    const result = pdfBib.postProcess?.(
      { title: '토기 편년 연구', authors: ['김연구'], subtitle: 'Ⅰ. 머리말', year: '2024', publisher: '가상대학교' },
      input,
    );
    expect(result).toMatchObject({ title: '토기 편년 연구', authors: ['김연구'] });
    expect(result).not.toHaveProperty('publisher');
    expect(result).not.toHaveProperty('year');
    expect(result).not.toHaveProperty('subtitle');
  });

  it('PDF 글에 있는 값만 남기고(대조), 프롬프트에 글을 구분자 안에 넣는다', () => {
    const value = pdfBib.postProcess?.(
      {
        title: '백제 한성기 토기의 편년 연구',
        authors: ['김연구', '지어낸이'],
        year: '2021',
        containerTitle: '한국고고학보',
      },
      { text: TEXT },
    );
    expect(value).toMatchObject({
      title: '백제 한성기 토기의 편년 연구',
      authors: ['김연구'],
      year: '2021',
      containerTitle: '한국고고학보',
      ungrounded: ['authors'],
    });
    expect(pdfBib.buildPrompt({ text: TEXT })).toContain('백제 한성기 토기의 편년 연구');
    expect(pdfBib.provider).toBeUndefined();
    expect(pdfBib.images).toBeUndefined();
  });

  it('자간을 벌린 표지(pdf.js가 글자마다 띄움)에서도 띄어쓰기를 빼고 맞춘다. 웹 페이지 추출(extract-bib)은 그대로', () => {
    const spaced = '백 제 한 성 기 토 기 의 편 년 연 구\n김 연 구';
    expect(
      pdfBib.postProcess?.({ title: '백제 한성기 토기의 편년 연구', authors: ['김연구'] }, { text: spaced }),
    ).toMatchObject({
      title: '백제 한성기 토기의 편년 연구',
      authors: ['김연구'],
      ungrounded: [],
    });
    expect(groundExtraction({ title: '백제 한성기 토기의 편년 연구', authors: [] }, spaced)).toBeNull();
  });

  it('글에 없는 제목·저자뿐이면 쓸 수 없는 출력(null)', () => {
    expect(pdfBib.postProcess?.({ title: '지어낸 제목', authors: ['홍길동'] }, { text: TEXT })).toBeNull();
  });
});

describe('ocr-bib', () => {
  const image = { mediaType: 'image/jpeg' as const, base64: '/9j/4AAQSkZJRg==' };

  it('외부 모델로 고정하지 않고, 그림을 이미지로 넘기며, 프롬프트에는 그림을 넣지 않는다', () => {
    expect(ocrBib.provider).toBeUndefined();
    expect(ocrBib.images?.({ image })).toEqual([image]);
    expect(ocrBib.buildPrompt({ image })).not.toContain(image.base64);
  });

  it('입력은 JPEG·PNG의 base64만, 상한까지', () => {
    expect(OcrBibInput.safeParse({ image }).success).toBe(true);
    expect(OcrBibInput.safeParse({ image: { ...image, mediaType: 'image/gif' } }).success).toBe(false);
    expect(OcrBibInput.safeParse({ image: { ...image, base64: 'data:image/jpeg;base64,AAAA' } }).success).toBe(false);
    expect(OcrBibInput.safeParse({ image: { ...image, base64: 'A'.repeat(OCR_IMAGE_MAX_CHARS + 1) } }).success).toBe(
      false,
    );
  });

  it('메시지 관문은 이미지 작업에만 큰 입력을 받고, 그 상한은 그림 상한을 담는다', () => {
    const imageTasks = LLM_TASKS.filter((task) => task.images).map((task) => task.name);
    expect([...LLM_IMAGE_TASKS]).toEqual(imageTasks);
    const largest = JSON.stringify({ image: { mediaType: 'image/jpeg', base64: 'A'.repeat(OCR_IMAGE_MAX_CHARS) } });
    expect(largest.length).toBeLessThanOrEqual(PAYLOAD_LIMITS.LLM_IMAGE_INPUT);
    expect(PAYLOAD_LIMITS.LLM_INPUT).toBeLessThan(PAYLOAD_LIMITS.LLM_IMAGE_INPUT);
  });

  it('스캔 보고서에서 총서 번호와 일반 명칭을 제외하고, 다른 자료의 이름은 보존한다', () => {
    const report = { title: '가상 유적 발굴조사 보고서', authors: [], type: 'report' as const };
    expect(cleanOcr({ ...report, containerTitle: '가상문화재단 학술조사총서 제58책' })?.containerTitle).toBe(
      '가상문화재단 학술조사총서',
    );
    expect(cleanOcr({ ...report, containerTitle: '학술조사보고서 ; 제9책' })?.containerTitle).toBeUndefined();
    expect(cleanOcr({ ...report, type: 'article', containerTitle: '연구총서 2' })?.containerTitle).toBe('연구총서 2');
  });

  it('결과 정리: 공백을 줄이고 연도 모양만 남기며, 제목·저자가 없으면 null', () => {
    expect(
      cleanOcr({ title: '  조선 후기  궁궐 의례 ', authors: [' 김연구 ', ''], year: '2019년 3월', publisher: '' }),
    ).toEqual({ title: '조선 후기 궁궐 의례', authors: ['김연구'], year: '2019', ungrounded: [] });
    expect(cleanOcr({ title: '', authors: [], year: '2019' })).toBeNull();
    expect(cleanOcr({ title: '삼국시대 고분의 연구', authors: [], year: 'unknown' })).not.toHaveProperty('year');
  });
});

describe('자료 유형(6.6)', () => {
  it.each(['other', 'report', 'book', 'thesis', undefined])(
    '권호와 한영 표제·서명이 있는 학술논문을 %s로 오분류하면 교정한다',
    (type) => {
      const title = '백제 煙家에 대하여';
      const text =
        '김 용 민 문화재청매장문화재과\nⅠ. 머리말\nⅡ. 자료소개\nⅢ. 맺음말\n' +
        title +
        '\nA study on YEON-GA\n59삼십오호\nⅠ. 머리말\n조사';
      const value = { title, authors: ['김용민'], type };
      for (const issue of ['59삼십오호', '제35호', '59 제 35 호']) {
        expect(pdfBib.postProcess?.(value, { text: text.replace('59삼십오호', issue) })).toMatchObject({
          type: 'article',
        });
      }
      expect(
        pdfBib.postProcess?.({ ...value, type: 'report' }, { text: text.replace('59삼십오호', '') }),
      ).toMatchObject({ type: 'report' });
    },
  );

  it.each([
    ['文學碩士學位論文', '서울市立大學校 大學院', '國 史 學 科'],
    ['석사학위논문', '가상대학교 일반대학원', '고고학과'],
    ['박사 학위 논문', '가상대학교', '역사학부'],
    ['박사학위논문', '가상대학교 대학원', '한국사전공'],
  ])('학위 표지 %s는 학교와 대학원까지만 남긴다', (degree, school, dept) => {
    const title = '백제 한성기의 고분 연구';
    const text = [degree, title, school, dept, '김연구'].join('\n');
    const result = pdfBib.postProcess?.(
      { title, authors: ['김연구'], type: 'article', publisher: school + ' ' + dept, containerTitle: school },
      { text },
    );
    expect(result).toMatchObject({ type: 'thesis', publisher: school });
    expect(result).not.toHaveProperty('containerTitle');
    expect(
      pdfBib.postProcess?.(
        { title, authors: [], type: 'report', publisher: school + ' ' + dept },
        { text: text.replace(degree, '조사보고서') },
      ),
    ).toMatchObject({ type: 'report', publisher: school + ' ' + dept });
  });

  it('근거가 부족하면 모델 유형을 남긴다. 목록 밖 값은 없는 것으로 보고 서지는 버리지 않는다', () => {
    const good = PdfBibOutput.parse({ title: '백제 한성기 토기의 편년 연구', authors: [], type: 'thesis' });
    expect(pdfBib.postProcess?.(good, { text: TEXT })).toMatchObject({ type: 'thesis' });
    const bad = PdfBibOutput.parse({ title: '백제 한성기 토기의 편년 연구', authors: [], type: 'banana' });
    expect(bad.type).toBeUndefined();
    const result = pdfBib.postProcess?.(bad, { text: TEXT });
    expect(result).toMatchObject({ title: '백제 한성기 토기의 편년 연구' });
    expect(result).not.toHaveProperty('type');
    expect(cleanOcr({ title: '조선 후기 궁궐', authors: [], type: 'report' })).toMatchObject({ type: 'report' });
  });

  it('프롬프트(영어)에 유형 목록을 적고, 출력 스키마는 enum이다. extract-bib(5.4)은 그대로', async () => {
    expect(pdfBib.system).toContain('"thesis"');
    expect(ocrBib.system).toContain('"report"');
    const { z } = await import('zod');
    expect(JSON.stringify(z.toJSONSchema(pdfBib.output))).toContain(
      '"enum":["article","thesis","report","book","other"]',
    );
    const extract = LLM_TASKS.find((t) => t.name === 'extract-bib');
    expect(JSON.stringify(z.toJSONSchema(extract!.output))).not.toContain('thesis');
  });

  it('Crossref type 대응', () => {
    expect(
      ['journal-article', 'proceedings-article', 'dissertation', 'report', 'book-chapter', 'dataset', '', null].map(
        docKindFromCrossref,
      ),
    ).toEqual(['article', 'article', 'thesis', 'report', 'book', 'other', undefined, undefined]);
  });
});

describe('한국어 학술지 PDF의 각주', () => {
  it.each(['국문초록', '토기 편년 연구*'])('저자 줄과 잘못된 학술지명 %s를 버린다', (containerTitle) => {
    const record = pdfBib.postProcess?.(
      {
        title: '토기 편년 연구',
        subtitle: '22)김연구* ･ 이조사',
        authors: ['김연구', '이조사'],
        containerTitle,
        type: 'article',
      },
      { text: '토기 편년 연구*\n22)김연구* ･ 이조사**\n【국문초록】' },
    );
    expect(record).toMatchObject({ title: '토기 편년 연구' });
    expect(record).not.toHaveProperty('subtitle');
    expect(record).not.toHaveProperty('containerTitle');
  });

  it('주제어 다음 본문에서 인용한 책의 출판사와 연도를 제외한다', () => {
    const input = {
      text: '토기 편년 연구\n김연구\n한국고고학보\n주제어 : 토기, 편년\n\nⅠ. 머리말\n1) 홍길동, 2010, 고고학, 가상출판사',
    };
    expect(pdfBib.buildPrompt(input)).not.toContain('가상출판사');
    const record = pdfBib.postProcess?.(
      { title: '토기 편년 연구', authors: ['김연구'], year: '2010', publisher: '가상출판사' },
      input,
    );
    expect(record).not.toHaveProperty('publisher');
    expect(record).not.toHaveProperty('year');
  });

  it.each(['', '－경기지역을 중심으로－'])('학술지에 중복된 논문 제목을 보존한다 (%s)', (subtitle) => {
    const title = '토기 편년 연구';
    const input = { text: title + '\n' + subtitle };
    const result = pdfBib.postProcess?.(
      { title, subtitle, authors: [], containerTitle: title + subtitle, type: 'article' },
      input,
    );
    expect(result).toMatchObject({ title });
    expect(result).not.toHaveProperty('containerTitle');
  });

  it('별표와 벌어진 자간을 정리하고 각주 번호는 발행 연도로 쓰지 않는다', () => {
    const input = { text: '토기 편년 연구*\n22)이 차 원**' };
    const record = pdfBib.postProcess?.({ title: '토기 편년 연구*', authors: ['이 차 원'], year: '22' }, input);
    expect(record).toMatchObject({ title: '토기 편년 연구', authors: ['이차원'] });
    expect(record).not.toHaveProperty('year');
  });

  it('원 논문을 소개하는 각주를 학술지명·발행처로 쓰지 않는다', () => {
    const input = {
      text: '토기 편년 연구*\n김연구\n* 이 논문은 필자의 석사학위논문(김연구, 2020, 「백제 토기의 제작」,\n가상대학교 대학원 석사학위논문)을 수정·보완한 것이다.\n한국고고학보',
    };
    const prompt = pdfBib.buildPrompt(input);
    expect(prompt).not.toContain('가상대학교 대학원');
    expect(prompt).toContain('한국고고학보');
    const record = pdfBib.postProcess?.(
      {
        title: '토기 편년 연구',
        authors: ['김연구'],
        containerTitle: '백제 토기의 제작',
        publisher: '가상대학교 대학원',
        type: 'thesis',
      },
      input,
    );
    expect(record).not.toHaveProperty('containerTitle');
    expect(record).not.toHaveProperty('publisher');
    expect(record).not.toHaveProperty('type');
  });

  it('학위논문의 수여 학교를 학술지로 중복 표시하지 않는다', () => {
    const publisher = '서울市立大學校 大學院';
    const title = '백제 한성기 횡혈식 석실묘 수용과 확산';
    const result = pdfBib.postProcess?.(
      { title, authors: [], type: 'thesis', containerTitle: publisher, publisher },
      { text: title + '\n' + publisher },
    );
    expect(result).toMatchObject({ title, publisher });
    expect(result).not.toHaveProperty('containerTitle');
  });

  it('학위논문 자체의 대학원과 정상 연도는 보존한다', () => {
    const input = { text: '2021년 석사학위논문\n토기 편년 연구\n가상대학교 대학원\n김연구' };
    expect(
      pdfBib.postProcess?.(
        {
          title: '토기 편년 연구',
          authors: ['김연구'],
          year: '2021년',
          publisher: '가상대학교 대학원',
          type: 'thesis',
        },
        input,
      ),
    ).toMatchObject({ year: '2021', publisher: '가상대학교 대학원', type: 'thesis' });
  });
});

it('보고서 PDF에서 발행기관을 저자와 구분하되 논문에는 적용하지 않는다', () => {
  const input = { text: '백제 성곽 조사\n발행기관: 백제연구원' };
  const value = { title: '백제 성곽 조사', authors: ['백제연구원'], publisher: '백제연구원' };
  expect(pdfBib.postProcess?.({ ...value, type: 'report' }, input)).toMatchObject({
    authors: [],
    publisher: '백제연구원',
  });
  expect(pdfBib.postProcess?.({ ...value, type: 'article' }, input)).toMatchObject({ authors: ['백제연구원'] });
});

it('학위논문 발행기관이 학교명이 아니면 그대로 두고 별개의 총서명도 보존한다', () => {
  const title = '고대 토기의 편년 연구';
  const publisher = '한국학술연구재단';
  const containerTitle = '고고학 연구총서';
  const result = pdfBib.postProcess?.(
    { title, authors: ['김연구'], type: 'thesis', publisher, containerTitle },
    { text: [title, '김연구', publisher, containerTitle].join('\n') },
  );
  expect(result).toMatchObject({ title, authors: ['김연구'], type: 'thesis', publisher, containerTitle });
});

it('학위 수여 학교가 총서명에도 중복되면 정리하고 별도 학교는 보존한다', () => {
  const title = '고대 토기의 편년 연구';
  const publisher = '가상대학교 대학원 고고학과';
  const text = [title, '김연구', publisher, '다른대학교 대학원'].join('\n');
  const value = { title, authors: ['김연구'], type: 'thesis' as const, publisher };
  expect(pdfBib.postProcess?.({ ...value, containerTitle: '가상대학교 대학원' }, { text })).not.toHaveProperty(
    'containerTitle',
  );
  expect(pdfBib.postProcess?.({ ...value, containerTitle: '다른대학교 대학원' }, { text })).toMatchObject({
    publisher: '가상대학교 대학원',
    containerTitle: '다른대학교 대학원',
  });
});

it('PDF에서 보고서 총서 번호만 떼고 논문의 같은 문자열은 유지한다', () => {
  const title = '신라 성곽의 조사';
  const containerTitle = '영남 조사총서 제7집';
  const value = { title, containerTitle, authors: [] };
  const input = { text: title + '\n' + containerTitle };
  expect(pdfBib.postProcess?.({ ...value, type: 'report' }, input)).toMatchObject({ containerTitle: '영남 조사총서' });
  expect(pdfBib.postProcess?.({ ...value, type: 'article' }, input)).toMatchObject({ containerTitle });
});

it('논문 제목과 부제 전체가 학술지명으로 중복된 경우만 제거한다', () => {
  const title = '백제 토기 연구';
  const subtitle = '제작 기법을 중심으로';
  const fullTitle = `${title} ${subtitle}`;
  const input = { text: `${fullTitle}\n한국고고학보` };
  const value = { title, subtitle, authors: [], type: 'article' as const };
  expect(pdfBib.postProcess?.({ ...value, containerTitle: fullTitle }, input)).not.toHaveProperty('containerTitle');
  expect(pdfBib.postProcess?.({ ...value, containerTitle: '한국고고학보' }, input)).toMatchObject({
    title,
    subtitle,
    containerTitle: '한국고고학보',
  });
});

it('서명과 다른 실제 부제는 저자가 있어도 보존한다', () => {
  const title = '백제 토기 연구';
  const subtitle = '제작 기법을 중심으로';
  const result = pdfBib.postProcess?.(
    { title, subtitle, authors: ['김연구'], type: 'article' },
    { text: `${title}\n${subtitle}\n김연구` },
  );
  expect(result).toMatchObject({ title, subtitle, authors: ['김연구'] });
});

it('OCR이 읽은 부제와 발행기관은 공백을 정리해 보존한다', () => {
  expect(
    cleanOcr({
      title: ' 백제 토기 연구 ',
      subtitle: ' 제작   기술 ',
      authors: [' 김연구 '],
      publisher: ' 가상 문화재단 ',
      year: '2024년',
    }),
  ).toMatchObject({
    title: '백제 토기 연구',
    subtitle: '제작 기술',
    authors: ['김연구'],
    publisher: '가상 문화재단',
    year: '2024',
  });
});

it('영어 PDF 제목은 한국어 소제목 검사 때문에 제거하지 않는다', () => {
  const title = 'Excavation of Ancient Pottery';
  expect(pdfBib.postProcess?.({ title, authors: [] }, { text: title + '\nField survey report' })).toMatchObject({
    title,
  });
});
