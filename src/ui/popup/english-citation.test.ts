import { describe, expect, it } from 'vitest';
import { englishMeta } from './english-citation';
import type { PaperMeta } from './format';

describe('영어 서지', () => {
  it('영어 제목이 없으면 인용문을 만들지 않는다', () => {
    expect(englishMeta({ titleEn: '  ' } as PaperMeta)).toEqual({ ok: false, reason: 'no-title' });
  });
  it('영어 저자가 없을 때 한글 저자는 누락하지 않고 실패한다', () => {
    expect(englishMeta({ titleEn: 'Title', authors: ['홍길동'] } as PaperMeta)).toEqual({
      ok: false,
      reason: 'authors',
    });
  });
  it('영어 저자 목록이 잘못되어도 이미 로마자로 된 이름을 사용한다', () => {
    const result = englishMeta({
      titleEn: ' Title ',
      authors: ['Jane Doe'],
      authorsEn: [null],
    } as unknown as PaperMeta);
    expect(result.ok && result.meta).toMatchObject({ titleMain: 'Title', authors: ['Jane Doe'] });
  });
  it('저자 목록이 없으면 영어 제목으로 서지를 만든다', () => {
    const result = englishMeta({ titleEn: 'Title' } as PaperMeta);
    expect(result.ok && result.meta.authors).toEqual([]);
  });
});
