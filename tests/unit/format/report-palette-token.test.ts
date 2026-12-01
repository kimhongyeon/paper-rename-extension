import { describe, expect, it } from 'vitest';
import * as filename from '../../../src/legacy/report/filename';

describe('paletteTokenFromDropData (PLAN.md S12)', () => {
  it('팔레트의 필드·구분자 토큰은 필요한 속성만 담아 받는다', () => {
    expect(filename.paletteTokenFromDropData(JSON.stringify({ kind: 'field', value: 'reportTitle' }))).toEqual({
      kind: 'field',
      value: 'reportTitle',
    });
    expect(
      filename.paletteTokenFromDropData(JSON.stringify({ kind: 'separator', value: 'commaSpace', label: ', ' })),
    ).toEqual({ kind: 'separator', value: 'commaSpace' });
  });
  it('알 수 없는 필드·구분자, 자유 텍스트, 원형의 이름, JSON이 아닌 값은 버린다', () => {
    const rejected = [
      { kind: 'field', value: 'toString' },
      { kind: 'field', value: '__proto__' },
      { kind: 'field', value: 'password' },
      { kind: 'separator', value: 'custom', text: '/../' },
      { kind: 'text', value: '페이지가 넣은 글' },
      { kind: 'field', value: ['reportTitle'] },
      [{ kind: 'field', value: 'year' }],
      null,
      'reportTitle',
    ];
    for (const value of rejected) {
      expect(filename.paletteTokenFromDropData(JSON.stringify(value))).toBeNull();
    }
    expect(filename.paletteTokenFromDropData('{not json')).toBeNull();
    expect(filename.paletteTokenFromDropData('')).toBeNull();
    expect(filename.paletteTokenFromDropData(`{"kind":"field","value":"year","x":"${'a'.repeat(2000)}"}`)).toBeNull();
  });
});
