// 6.5(PLAN.md 12.4): 새 이름 정하기. 같은 이름은 NFC + 대소문자 무시로 보고 ` (2)`를 붙인다. 자기 자신은 비교에서 뺀다.
import { describe, expect, it } from 'vitest';
import { nameKey, normalizeNewName, planNames, uniqueName, withCounter, type NameLimits } from './rename-plan';

const LIMITS: NameLimits = { maxChars: 180, maxBytes: 235 };
const NFD = '논문'.normalize('NFD');

it('번호를 붙여 현재 이름이 되면 미리보기에서도 변경하지 않는다', () => {
  const existing = new Map([['root', ['논문.pdf', '논문 (2).pdf']]]);
  const item = { id: 'a', dirKey: 'root', current: '논문 (2).pdf', desired: '논문.pdf' };
  expect(planNames([item], existing, LIMITS)).toEqual([{ id: 'a', status: 'unchanged' }]);
});

describe('nameKey·uniqueName', () => {
  it('대소문자·NFC/NFD가 달라도 같은 이름으로 본다', () => {
    expect(nameKey('Paper.PDF')).toBe(nameKey('paper.pdf'));
    expect(nameKey(`${NFD}.pdf`)).toBe(nameKey('논문.pdf'));
  });

  it('겹치면 (2)·(3)…, 겹침도 대소문자·정규화 무시', () => {
    const taken = new Set(['paper.pdf', 'paper (2).pdf'].map(nameKey));
    expect(uniqueName('Paper.pdf', taken, LIMITS)).toBe('Paper (3).pdf');
    expect(uniqueName(`${NFD}.pdf`, new Set([nameKey('논문.pdf')]), LIMITS)).toBe(`${NFD} (2).pdf`);
    expect(uniqueName('free.pdf', taken, LIMITS)).toBe('free.pdf');
  });

  it('번호를 붙여 상한을 넘으면 본문을 줄인다(문자·바이트)', () => {
    const long = `${'가'.repeat(77)}.pdf`; // 231+4 = 235바이트
    const counted = withCounter(long, 2, LIMITS);
    expect(counted.endsWith(' (2).pdf')).toBe(true);
    expect(new TextEncoder().encode(counted).length).toBeLessThanOrEqual(235);
    const chars = withCounter(`${'a'.repeat(176)}.pdf`, 12, { maxChars: 180, maxBytes: 0 });
    expect(chars).toHaveLength(180);
    expect(chars.endsWith(' (12).pdf')).toBe(true);
  });
});

describe('normalizeNewName', () => {
  it('금지 문자를 정리하고 .pdf를 하나만 붙인다', () => {
    expect(normalizeNewName('제목: 부제/2024', LIMITS)).toBe('제목 부제 2024.pdf');
    expect(normalizeNewName('Title.PDF', LIMITS)).toBe('Title.pdf');
    expect(normalizeNewName(`${NFD}`, LIMITS)).toBe('논문.pdf');
  });

  it('비거나 점·구분자뿐인 이름은 쓸 수 없다(폴더 탈출 없음)', () => {
    for (const bad of ['', '   ', '..', '.pdf', '/', '\\..\\']) expect(normalizeNewName(bad, LIMITS)).toBeNull();
    expect(normalizeNewName('../../etc/passwd', LIMITS)).toBe('etc passwd.pdf');
  });

  it('예약 이름은 앞에 _를 붙인다', () => {
    expect(normalizeNewName('CON', LIMITS)).toBe('_CON.pdf');
  });

  it('바이트 상한(확장자 포함)', () => {
    const name = normalizeNewName('가'.repeat(200), LIMITS) as string;
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(235);
  });
});

describe('planNames', () => {
  const existing = new Map([['', ['a.pdf', 'b.pdf', 'Target.pdf', 'sub']]]);

  it('있는 이름과 앞 줄에서 정한 이름을 피하고, 자기 지금 이름은 뺀다', () => {
    const plan = planNames(
      [
        { id: '1', dirKey: '', current: 'a.pdf', desired: 'target.pdf' },
        { id: '2', dirKey: '', current: 'b.pdf', desired: 'New.pdf' },
        { id: '3', dirKey: '', current: 'Target.pdf', desired: 'new.pdf' },
      ],
      existing,
      LIMITS,
    );
    expect(plan).toEqual([
      { id: '1', status: 'rename', name: 'target (2).pdf', counter: true },
      { id: '2', status: 'rename', name: 'New.pdf', counter: false },
      { id: '3', status: 'rename', name: 'new (2).pdf', counter: true },
    ]);
  });

  it('폴더 이름과도 겹치지 않는다', () => {
    expect(planNames([{ id: '1', dirKey: '', current: 'a.pdf', desired: 'SUB' }], existing, LIMITS)[0]).toMatchObject({
      name: 'SUB (2)',
    });
  });

  it('대소문자·정규화만 다르면 바꾸지 않고, 자기 이름이면 (2)를 붙이지 않는다', () => {
    const plan = planNames(
      [
        { id: '1', dirKey: '', current: 'a.pdf', desired: 'A.PDF' },
        { id: '2', dirKey: 'x', current: `${NFD}.pdf`, desired: '논문.pdf' },
        { id: '3', dirKey: '', current: 'b.pdf', desired: null },
      ],
      new Map([...existing, ['x', [`${NFD}.pdf`]]]),
      LIMITS,
    );
    expect(plan.map((p) => p.status)).toEqual(['unchanged', 'unchanged', 'skip']);
  });

  it('폴더가 다르면 같은 이름을 써도 된다', () => {
    const plan = planNames(
      [
        { id: '1', dirKey: 'x', current: 'a.pdf', desired: 'Same.pdf' },
        { id: '2', dirKey: 'y', current: 'a.pdf', desired: 'Same.pdf' },
      ],
      new Map([
        ['x', ['a.pdf']],
        ['y', ['a.pdf']],
      ]),
      LIMITS,
    );
    expect(plan.map((p) => (p.status === 'rename' ? p.name : p.status))).toEqual(['Same.pdf', 'Same.pdf']);
  });

  describe('다른 폴더로 옮기기(6.6)', () => {
    const dirs = new Map([
      ['', ['a.pdf', 'b.pdf', 'c.pdf', '2024']],
      ['2024', ['A.pdf', 'Other.pdf']],
    ]);
    const show = (plan: ReturnType<typeof planNames>) =>
      plan.map((p) => (p.status === 'rename' ? `${p.toKey ?? '.'}:${p.name}` : p.status));

    it('옮길 폴더의 이름과 견준다. 자기 이름도 거기서는 겹친다. 이름이 같아도 옮기면 바꾸기로 본다', () => {
      expect(
        show(
          planNames(
            [
              { id: '1', dirKey: '', current: 'a.pdf', desired: 'a.pdf', toKey: '2024' },
              { id: '2', dirKey: '', current: 'b.pdf', desired: 'b.pdf', toKey: '2024' },
              { id: '3', dirKey: '', current: 'c.pdf', desired: 'OTHER.pdf', toKey: '2024' },
            ],
            dirs,
            LIMITS,
          ),
        ),
      ).toEqual(['2024:a (2).pdf', '2024:b.pdf', '2024:OTHER (2).pdf']);
    });

    it('같은 폴더로 옮기면 이름 바꾸기와 같다. 앞 줄에서 옮겨 넣기로 한 이름을 피한다', () => {
      expect(
        show(
          planNames(
            [
              { id: '1', dirKey: '', current: 'a.pdf', desired: 'a.pdf', toKey: '' },
              { id: '2', dirKey: '', current: 'b.pdf', desired: 'New.pdf', toKey: '2024' },
              { id: '3', dirKey: '2024', current: 'Other.pdf', desired: 'new.pdf' },
            ],
            dirs,
            LIMITS,
          ),
        ),
      ).toEqual(['unchanged', '2024:New.pdf', '.:new (2).pdf']);
    });

    it('떠나는 파일의 이름은 비워 주지 않는다. 새로 만들 폴더(목록에 없음)는 빈 폴더로 본다', () => {
      expect(
        show(
          planNames(
            [
              { id: '1', dirKey: '', current: 'a.pdf', desired: 'a.pdf', toKey: '2024' },
              { id: '2', dirKey: '2024', current: 'Other.pdf', desired: 'a.pdf', toKey: '' },
              { id: '3', dirKey: '', current: 'c.pdf', desired: 'c.pdf', toKey: '2025' },
            ],
            dirs,
            LIMITS,
          ),
        ),
      ).toEqual(['2024:a (2).pdf', ':a (2).pdf', '2025:c.pdf']);
    });
  });
});

it('Windows에서 잘못된 길이는 기본 문자 상한으로 대체한다', () => {
  expect(normalizeNewName('가'.repeat(200), { maxChars: NaN, maxBytes: 0 })).toBe('가'.repeat(176) + '.pdf');
});
it('모든 순번이 사용 중이면 이름을 덮어쓰지 않고 중단한다', () => {
  const taken = new Set(['a.pdf', ...Array.from({ length: 9998 }, (_, i) => 'a (' + (i + 2) + ').pdf')]);
  expect(() => uniqueName('a.pdf', taken, LIMITS)).toThrow('no free name');
});
