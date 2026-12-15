import { describe, expect, it } from 'vitest';
import { citationKey, renderBibtex, renderRis } from './bibliography';

describe('서지 내보내기 경계', () => {
  it('한글 저자만 있으면 인용 키에 한글을 보존한다', () => {
    expect(
      citationKey({
        type: 'article-journal',
        author: [{ literal: '김민수' }],
        title: '고고학 연구',
        issued: { year: 2025 },
      }),
    ).toBe('김민수2025고고학');
  });
  it('저자와 연도가 없으면 기본 키를 쓰고 단일 쪽을 보존한다', () => {
    const item = { type: 'article-journal' as const, page: '12' };
    expect(citationKey(item)).toBe('paper');
    expect(renderBibtex(item)).toContain('pages = {12}');
    expect(renderRis(item)).toContain('SP  - 12');
    expect(renderRis(item)).not.toContain('EP  -');
  });
});
