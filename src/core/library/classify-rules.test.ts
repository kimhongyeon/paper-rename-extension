// 6.6(PLAN.md 12.4 4번): 규칙 분류. 연도·자료 유형 폴더, 가장 깊은 후보, 같은 깊이 둘이면 고르지 않음, 주제 폴더는 대상이 아님,
// 주제 폴더에 있던 파일은 기본으로 고르지 않음, 새 연도 폴더는 이미 연도 폴더가 있는 곳에만.
import { describe, expect, it } from 'vitest';
import { classifyByRules, segmentOf, type FolderRef } from './classify-rules';

const tree = (...paths: string[]): FolderRef[] =>
  ['', ...paths].map((key) => ({ key, dirPath: key ? key.split('/') : [] }));

describe('segmentOf', () => {
  it.each([
    ['2024', { kind: 'year', year: '2024' }],
    ['2024년', { kind: 'year', year: '2024' }],
    ['1899', { kind: 'other' }],
    ['논문', { kind: 'type', type: 'article' }],
    ['Papers', { kind: 'type', type: 'article' }],
    ['학위 논문', { kind: 'type', type: 'thesis' }],
    ['THESES', { kind: 'type', type: 'thesis' }],
    ['발굴보고서', { kind: 'type', type: 'excavation' }],
    ['단행본', { kind: 'type', type: 'book' }],
    ['고고학', { kind: 'other' }],
    ['2024 학회', { kind: 'other' }],
  ])('%s', (name, expected) => expect(segmentOf(name)).toEqual(expected));

  it('NFD 이름도 같다', () => expect(segmentOf('보고서'.normalize('NFD'))).toEqual({ kind: 'type', type: 'report' }));
});

describe('classifyByRules', () => {
  const folders = tree('2023', '2024', '논문', '논문/2024', '보고서', '고고학', '고고학/2024');

  it('가장 깊은 후보(유형/연도)로, 맞춘 것을 적는다', () => {
    expect(classifyByRules(folders, { dirPath: [], year: '2024', kind: 'article' })).toEqual({
      status: 'move',
      key: '논문/2024',
      by: ['type', 'year'],
      preselect: true,
    });
    expect(classifyByRules(folders, { dirPath: [], year: '2023', kind: 'report' })).toEqual({
      status: 'ambiguous',
      keys: ['2023', '보고서'],
    });
    expect(classifyByRules(folders, { dirPath: [], year: '2021', kind: 'report' })).toMatchObject({
      status: 'move',
      key: '보고서',
      by: ['type'],
    });
    expect(classifyByRules(folders, { dirPath: [], year: '2023' })).toMatchObject({
      status: 'move',
      key: '2023',
      by: ['year'],
    });
  });

  it('주제 폴더(그 밖 조각이 있는 경로)는 대상이 아니다', () => {
    expect(classifyByRules(tree('고고학', '고고학/2024'), { dirPath: [], year: '2024', kind: 'article' })).toEqual({
      status: 'none',
    });
  });

  it('연도·유형을 모르면 맞는 폴더가 없다', () => {
    expect(classifyByRules(tree('2024', '논문'), { dirPath: [] })).toEqual({ status: 'none' });
    expect(classifyByRules(tree('논문/2024'), { dirPath: [], year: '2024' })).toEqual({ status: 'none' });
  });

  it('이미 맞는 폴더에 있으면 그대로, 덜 깊으면 더 깊은 곳으로, 틀린 연도 폴더면 옮긴다', () => {
    expect(classifyByRules(folders, { dirPath: ['논문', '2024'], year: '2024', kind: 'article' })).toEqual({
      status: 'stay',
    });
    expect(classifyByRules(folders, { dirPath: ['논문'], year: '2024', kind: 'article' })).toMatchObject({
      key: '논문/2024',
    });
    expect(classifyByRules(folders, { dirPath: ['2023'], year: '2024' })).toMatchObject({
      status: 'move',
      key: '2024',
    });
    expect(classifyByRules(folders, { dirPath: ['2023'], year: '2023', kind: 'report' })).toEqual({ status: 'stay' });
  });

  it('모르는 값은 어긋남이 아니다: 맞을 수 있는 폴더에 있으면 그 아래로만 옮기고, 아니면 그대로', () => {
    expect(classifyByRules(tree('2024', '논문'), { dirPath: ['논문'], year: '2024' })).toEqual({ status: 'stay' });
    expect(classifyByRules(tree('2023', '논문'), { dirPath: ['2023'], kind: 'article' })).toEqual({ status: 'stay' });
    expect(classifyByRules(tree('2024', '논문', '논문/2024'), { dirPath: ['논문'], year: '2024' })).toMatchObject({
      status: 'move',
      key: '논문/2024',
    });
    // 확실히 어긋나면(다른 연도) 밖으로도 옮긴다
    expect(classifyByRules(tree('2023', '논문'), { dirPath: ['2023'], year: '2024', kind: 'article' })).toMatchObject({
      status: 'move',
      key: '논문',
    });
  });

  it('맞을 수 있는 폴더 안에서 새 연도 폴더는 그 폴더 아래에 만든다', () => {
    expect(
      classifyByRules(tree('논문', '논문/2022'), { dirPath: ['논문'], year: '2024' }, { createYearFolders: true }),
    ).toMatchObject({ status: 'create', parentKey: '논문', name: '2024' });
  });

  it('서지의 연도가 네 자리 연도 모양이 아니면 새 폴더를 만들지 않는다(폴더 탈출·이상한 이름 없음, 6.10)', () => {
    for (const year of ['../2024', '2024/x', '..', '2024.', '12024', '2024년 봄']) {
      expect(
        classifyByRules(tree('논문', '논문/2022'), { dirPath: ['논문'], year }, { createYearFolders: true }),
        year,
      ).not.toMatchObject({ status: 'create' });
    }
  });

  it('주제 폴더에 있던 파일은 제안하되 기본으로 고르지 않는다', () => {
    expect(classifyByRules(folders, { dirPath: ['고고학'], year: '2024', kind: 'article' })).toMatchObject({
      status: 'move',
      key: '논문/2024',
      preselect: false,
    });
  });

  it('폴더 목록의 경로가 일치하지 않아도 현재 폴더 키가 후보에 있으면 이동을 제안하지 않는다', () => {
    const current = { key: '주제', dirPath: ['2024'] };
    const other = { key: '다른 폴더', dirPath: ['2024년'] };
    expect(classifyByRules([current], { dirPath: ['주제'], year: '2024' })).toEqual({ status: 'stay' });
    expect(classifyByRules([other, current], { dirPath: ['주제'], year: '2024' })).toEqual({ status: 'stay' });
  });

  describe('새 연도 폴더(기본 꺼짐)', () => {
    const years = tree('2022', '2023', '논문');
    it('꺼져 있으면 만들지 않는다', () => {
      expect(classifyByRules(years, { dirPath: [], year: '2024' })).toEqual({ status: 'none' });
    });
    it('연도 폴더가 있는 곳에 그 연도만 없으면 만든다', () => {
      expect(classifyByRules(years, { dirPath: [], year: '2024' }, { createYearFolders: true })).toEqual({
        status: 'create',
        parentKey: '',
        name: '2024',
        preselect: true,
      });
      expect(
        classifyByRules(
          tree('논문', '논문/2022'),
          { dirPath: [], year: '2024', kind: 'article' },
          { createYearFolders: true },
        ),
      ).toMatchObject({ status: 'create', parentKey: '논문', name: '2024' });
    });
    it('연도 폴더를 쓰지 않는 곳에는 만들지 않는다(없는 규칙을 지어내지 않는다)', () => {
      expect(
        classifyByRules(tree('논문'), { dirPath: [], year: '2024', kind: 'article' }, { createYearFolders: true }),
      ).toMatchObject({ status: 'move', key: '논문' });
      expect(classifyByRules(tree('고고학'), { dirPath: [], year: '2024' }, { createYearFolders: true })).toEqual({
        status: 'none',
      });
    });
    it('연도 폴더 안에는 연도 폴더를 만들지 않는다', () => {
      expect(
        classifyByRules(tree('2023', '2023/2022'), { dirPath: [], year: '2023' }, { createYearFolders: true }),
      ).toMatchObject({ status: 'move', key: '2023' });
    });
    it('그 연도 폴더가 있으면 만들지 않고 그리로', () => {
      expect(
        classifyByRules(tree('2023', '2024'), { dirPath: [], year: '2024' }, { createYearFolders: true }),
      ).toMatchObject({ status: 'move', key: '2024' });
    });
  });
});

it('잘못된 연도 아래 있으면 최상위 폴더에 새 연도를 제안한다', () => {
  expect(classifyByRules(tree('2022'), { dirPath: ['2022'], year: '2024' }, { createYearFolders: true })).toMatchObject(
    { status: 'create', name: '2024', parentKey: '' },
  );
});

it('유적명과 발굴·시굴 보고서를 다른 조사·연구보고서와 분리한다', () => {
  const folders = tree('보고서', '발굴 조사 보고서', '발굴 조사 보고서/2024');
  for (const title of ['부여 화지산 유적', '상주 유적 Ⅱ', '평택 시굴조사 보고서', 'Excavations at the River Site']) {
    expect(
      classifyByRules(folders, { dirPath: [], kind: 'report', title: title.normalize('NFD'), year: '2024' }),
    ).toMatchObject({ key: '발굴 조사 보고서/2024' });
  }
  for (const title of ['부여 수질 조사 보고서', '유적 보존 정책 연구', '고고학 연구 성과 보고서']) {
    expect(classifyByRules(folders, { dirPath: [], kind: 'report', title, year: '2024' })).toMatchObject({
      key: '보고서',
    });
  }
  expect(
    classifyByRules(tree('논문', '발굴보고서'), { dirPath: [], kind: 'article', title: '부여 유적' }),
  ).toMatchObject({ key: '논문' });
});
