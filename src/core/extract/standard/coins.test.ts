import { afterEach, describe, expect, it, vi } from 'vitest';
import { COINS_THESIS, parseCoins } from './coins';

function coins(entries: [string, string][]): Document {
  const doc = document.implementation.createHTMLDocument('');
  const span = doc.createElement('span');
  span.className = 'Z3988';
  span.title = new URLSearchParams(entries).toString();
  doc.body.append(span);
  return doc;
}

afterEach(() => vi.unstubAllGlobals());

describe('COinS 서지 추출', () => {
  it('학위논문의 한국어 성명, 쪽 범위와 보조 서지 필드를 추출한다', () => {
    const doc = coins([
      ['rft.btitle', '백제 토기의 연구'],
      ['rft.aulast', '김'],
      ['rft.aufirst', '민수'],
      ['rft.stitle', '고고학 연구'],
      ['rft.inst', '서울대학교'],
      ['rft.date', '2020'],
      ['rft.volume', '3'],
      ['rft.issue', '2'],
      ['rft.pages', '11-25'],
      ['rft_id', 'https://example.org/other'],
      ['rft_id', 'info:doi/10.1234/example'],
      ['rft.genre', 'dissertation'],
    ]);
    expect(parseCoins(doc)).toMatchObject({
      titleMain: '백제 토기의 연구',
      authors: ['김민수'],
      journalName: '고고학 연구',
      publisher: '서울대학교',
      year: '2020',
      volume: '3',
      issue: '2',
      pageFirst: '11',
      pageLast: '25',
      doi: '10.1234/example',
      [COINS_THESIS]: true,
    });
  });

  it('빈 메타데이터와 파서 오류는 결과 없이 안전하게 처리한다', () => {
    const empty = coins([]);
    expect(parseCoins(empty)).toEqual({});
    expect(parseCoins(coins([['ctx_ver', 'Z39.88-2004']]))).toEqual({});
    const doc = coins([['rft.title', 'Archaeological study']]);
    vi.stubGlobal(
      'URLSearchParams',
      class {
        constructor() {
          throw new Error('unavailable');
        }
      },
    );
    expect(parseCoins(doc)).toEqual({});
  });

  it('분리된 서양식 저자 이름과 시작 쪽만 있는 값을 처리한다', () => {
    const doc = coins([
      ['rft.title', 'Pottery in context'],
      ['rft.aulast', 'Smith'],
      ['rft.aufirst', 'Jane'],
      ['rft.spage', 'p.12'],
    ]);
    expect(parseCoins(doc)).toMatchObject({
      titleMain: 'Pottery in context',
      authors: ['Jane Smith'],
      pageFirst: '12',
    });
    expect(parseCoins(doc).pageLast).toBeUndefined();
  });
});
