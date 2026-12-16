// 3.11: 프리셋 편집기의 토큰 목록 편집.
import { describe, expect, it } from 'vitest';
import type { Token } from './template';
import {
  insertToken,
  listAt,
  MAX_TOKENS_PER_LIST,
  moveToken,
  nudgeToken,
  removeToken,
  replaceToken,
  tokenAt,
} from './token-edit';

const f = (field: string): Token => ({ kind: 'field', field }) as Token;
const t = (text: string): Token => ({ kind: 'text', text });
const g = (tokens: Token[]): Token => ({ kind: 'group', prefix: '(', suffix: ')', tokens });
const names = (tokens: readonly Token[]): string[] =>
  tokens.map((token) =>
    token.kind === 'field'
      ? token.field
      : token.kind === 'group'
        ? `[${names(token.tokens).join(' ')}]`
        : `'${token.text}'`,
  );

const BASE: Token[] = [f('authors'), t(', '), g([f('year'), t(' '), f('volumeIssue')]), f('title')];

describe('토큰 목록 편집', () => {
  it('자리로 찾는다(맨 위, 그룹 안)', () => {
    expect(tokenAt(BASE, [3])).toEqual(f('title'));
    expect(tokenAt(BASE, [2, 2])).toEqual(f('volumeIssue'));
    expect(tokenAt(BASE, [0, 1])).toBeUndefined();
    expect(listAt(BASE, [0])).toBeNull();
  });

  it('넣기: 맨 위·그룹 안, 그룹 안에는 그룹을 넣지 않는다, 원본은 그대로', () => {
    expect(names(insertToken(BASE, [], 1, f('journal')))).toEqual([
      'authors',
      'journal',
      "', '",
      "[year ' ' volumeIssue]",
      'title',
    ]);
    expect(names(insertToken(BASE, [2], 0, f('pages')))[2]).toBe("[pages year ' ' volumeIssue]");
    expect(insertToken(BASE, [2], 0, g([]))).toEqual(BASE);
    expect(names(BASE)).toHaveLength(4);
  });

  it('넣기: 가득 찬 목록에는 넣지 않는다', () => {
    const full = Array.from({ length: MAX_TOKENS_PER_LIST }, () => f('year'));
    expect(insertToken(full, [], 0, f('title'))).toHaveLength(MAX_TOKENS_PER_LIST);
  });

  it('지우기·바꾸기', () => {
    expect(names(removeToken(BASE, [2, 1]))[2]).toBe('[year volumeIssue]');
    expect(names(replaceToken(BASE, [1], t(' - ')))[1]).toBe("' - '");
    expect(removeToken(BASE, [9])).toEqual(BASE);
  });

  it('같은 목록에서 옮기기(끼울 자리는 옮기기 전 기준)', () => {
    expect(names(moveToken(BASE, [0], [], 4))).toEqual(["', '", "[year ' ' volumeIssue]", 'title', 'authors']);
    expect(names(moveToken(BASE, [3], [], 0))[0]).toBe('title');
    expect(moveToken(BASE, [1], [], 2)).toEqual(BASE);
  });

  it('그룹 안으로·밖으로 옮기기', () => {
    expect(names(moveToken(BASE, [0], [2], 0))).toEqual(["', '", "[authors year ' ' volumeIssue]", 'title']);
    expect(names(moveToken(BASE, [2, 0], [], 0))).toEqual(['year', 'authors', "', '", "[' ' volumeIssue]", 'title']);
    expect(names(moveToken(BASE, [3], [2], 3))[2]).toBe("[year ' ' volumeIssue title]");
  });

  it('그룹은 그룹 안으로 옮기지 않는다', () => {
    const two = [...BASE, g([f('pages')])];
    expect(moveToken(two, [4], [2], 0)).toEqual(two);
  });

  it('한 칸씩 옮기기(키보드)', () => {
    expect(names(nudgeToken(BASE, [0], 1)).slice(0, 2)).toEqual(["', '", 'authors']);
    expect(names(nudgeToken(BASE, [3], -1)).slice(2)).toEqual(['title', "[year ' ' volumeIssue]"]);
    expect(nudgeToken(BASE, [0], -1)).toEqual(BASE);
    expect(names(nudgeToken(BASE, [2, 2], -1))[2]).toBe("[year volumeIssue ' ']");
  });
});

it('잘못된 위치의 조회와 교체는 기존 토큰을 보존한다', () => {
  expect(tokenAt(BASE, [])).toBeUndefined();
  expect(replaceToken(BASE, [9], f('year'))).toEqual(BASE);
  expect(replaceToken(BASE, [0, 0], f('year'))).toEqual(BASE);
  expect(nudgeToken(BASE, [0, 1], 1)).toEqual(BASE);
});

it('원본이나 대상 위치가 없거나 다른 목록이 가득 차면 이동하지 않는다', () => {
  expect(moveToken(BASE, [9], [], 0)).toEqual(BASE);
  expect(moveToken(BASE, [0], [9], 0)).toEqual(BASE);
  const full = [f('title'), g(Array.from({ length: MAX_TOKENS_PER_LIST }, () => f('year')))];
  expect(moveToken(full, [0], [1], 0)).toEqual(full);
});
