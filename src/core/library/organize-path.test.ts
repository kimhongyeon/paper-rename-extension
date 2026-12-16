import { it, expect, vi } from 'vitest';
import { createFakeFs } from '../../../tests/helpers/fake-fs';
import { planDestination, createDestination, choosePath } from './organize-path';
const answer = (parent = '0', add: string[] = []) =>
  vi.fn(async () => ({ ok: true as const, value: { parent, add }, provider: 'builtin' }));
it('최상위에서 여러 단계 아래의 실재 폴더를 고르며 파일명 표본을 보내지 않는다', async () => {
  const fs = createFakeFs();
  fs.put('논문/백제/토기/개인.pdf');
  fs.dir('발굴조사보고서/충남/부여');
  fs.dir('보고서');
  fs.dir('.hidden');
  const run = answer('7');
  const plan = await planDestination(fs.root, '부여 발굴조사', 'existing', run);
  expect(plan.parent.dirPath).toEqual(['발굴조사보고서', '충남', '부여']);
  const input = vi.mocked(run).mock.calls[0] as unknown as [unknown];
  const prompt = choosePath.buildPrompt(input[0]);
  expect(prompt).not.toMatch(/개인|hidden/);
  expect(prompt).toContain('부여');
  expect(choosePath.builtinConstraint!(input[0]).safeParse({ parent: '8', add: [] }).success).toBe(false);
});
it('여러 단계의 새 폴더를 검증 후 만들고 빈 경로·잘못된 제안은 루트로 보낸다', async () => {
  const fs = createFakeFs();
  const run = answer('0', ['발굴조사보고서', '충남', '부여']);
  expect((await planDestination(fs.root, 'a', 'flat', run)).fallback).toBe(false);
  expect((await planDestination(fs.root, 'a', 'existing', run)).fallback).toBe(true);
  expect(run).not.toHaveBeenCalled();
  const plan = await planDestination(fs.root, 'a', 'create', run);
  expect(fs.list()).toEqual([]);
  const destination = await createDestination(plan);
  expect(destination.dirPath).toEqual(['발굴조사보고서', '충남', '부여']);
  expect(fs.list('발굴조사보고서/충남')).toEqual(['부여']);
  for (const bad of [
    answer('999'),
    answer('00'),
    answer('1', ['..']),
    answer('0', ['a/b']),
    answer('1', ['발굴조사보고서']),
    answer('0', ['a', 'b', 'c', 'd']),
    answer(),
  ]) {
    expect((await planDestination(fs.root, 'a', 'create', bad)).fallback).toBe(true);
  }
  expect((await planDestination(fs.root, 'a', 'existing', answer('1', ['new']))).fallback).toBe(true);
  expect(
    (await planDestination(fs.root, 'a', 'existing', async () => ({ ok: false, reason: 'locked' }))).fallback,
  ).toBe(true);
});
it('발굴조사보고서 아래 일반 명칭을 반복하지 않고 구체적인 지역만 추가한다', async () => {
  const fs = createFakeFs();
  fs.dir('발굴조사보고서'.normalize('NFD'));
  const plan = await planDestination(fs.root, '상주 유적', 'create', answer('1', ['보고서', '상주']));
  expect(plan.add).toEqual(['상주']);
  expect(plan.fallback).toBe(false);
});
it('깊은 경로와 폴더 수·문자 예산을 제한한다', async () => {
  const fs = createFakeFs();
  fs.dir('a/b/c/d/e/f/g/h/i');
  expect((await planDestination(fs.root, 'a', 'create', answer('8', ['j']))).fallback).toBe(true);
  for (let i = 0; i < 130; i++) fs.dir(String(i));
  await planDestination(fs.root, 'a', 'create', async (input) => {
    expect(input.paths.length).toBe(120);
    return { ok: false, reason: 'quota' };
  });
  const long = createFakeFs();
  for (let i = 0; i < 100; i++) long.dir('a'.repeat(200) + i);
  await planDestination(long.root, 'a', 'create', async (input) => {
    expect(input.paths.length).toBeLessThan(70);
    return { ok: false, reason: 'quota' };
  });
});
it('보고서는 논문 경로를 제외하고 내장 모델이 없어도 기존 보고서에 보관한다', async () => {
  const fs = createFakeFs();
  fs.dir('논문/백제');
  fs.dir('보고서'.normalize('NFD'));
  fs.dir('발굴조사보고서/충남');
  fs.dir('사진');
  const alone = answer();
  expect((await planDestination(fs.root, '보고서', 'existing', alone, undefined, true)).parent.dirPath).toEqual([
    '보고서'.normalize('NFD'),
  ]);
  expect(alone).not.toHaveBeenCalled();
  fs.dir('보고서/연구'.normalize('NFD'));
  const plan = await planDestination(
    fs.root,
    '연구 성과',
    'existing',
    async (input) => {
      expect(input.paths).toEqual(['', '보고서', '보고서/연구']);
      return { ok: false, reason: 'locked' };
    },
    undefined,
    true,
  );
  expect(plan.parent.dirPath).toEqual(['보고서'.normalize('NFD')]);
  expect(plan.fallback).toBe(false);
  const excavation = await planDestination(fs.root, '백제 유적', 'create', answer('0', ['논문']), undefined, true);
  expect(excavation.parent.dirPath).toEqual(['발굴조사보고서']);
  expect(excavation.add).toEqual([]);
});

it('지역이 있는 일반 보고서도 발굴 경로를 제시하지 않고 반대 분류 생성을 거부한다', async () => {
  const fs = createFakeFs();
  fs.dir('발굴 조사 보고서/충남');
  fs.dir('일반 보고서/충남');
  const result = await planDestination(
    fs.root,
    '충남 / 수질 조사 보고서.pdf',
    'create',
    async (input) => {
      expect(input.paths).toEqual(['', '일반 보고서', '일반 보고서/충남']);
      expect(choosePath.buildPrompt(input)).toContain('Category: general report');
      return { ok: true, value: { parent: '1', add: ['발굴조사보고서'] }, provider: 'builtin' };
    },
    '충남',
    true,
  );
  expect(result.parent.dirPath).toEqual(['일반 보고서']);
  expect(result.add).toEqual([]);
});
it('일반 보고서 폴더만 있을 때 유적명 보고서를 그 안에 섞지 않는다', async () => {
  const fs = createFakeFs();
  fs.dir('Reports');
  const run = answer('1');
  const result = await planDestination(fs.root, '부여 화지산 유적.pdf', 'existing', run, undefined, true);
  expect(result.fallback).toBe(true);
  expect(run).not.toHaveBeenCalled();
  const plan = await planDestination(
    fs.root,
    '부여 화지산 유적.pdf',
    'create',
    async (input) => {
      expect(input.paths).toEqual(['']);
      expect(choosePath.buildPrompt(input)).toContain('Category: excavation report');
      return { ok: true, value: { parent: '0', add: ['Excavation Reports', 'Reports'] }, provider: 'builtin' };
    },
    undefined,
    true,
  );
  expect(plan.add).toEqual(['Excavation Reports']);
});
