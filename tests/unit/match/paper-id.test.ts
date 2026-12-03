// 4.9(PLAN.md 10.4): 리서치게이트 논문 번호. 한 화면에 다른 논문의 "Download" 링크가 여럿 있어서(V12),
// 다운로드 주소와 화면의 논문 번호가 다르면 그 화면의 서지를 쓰지 않는다(conflictingPaperIds).
import { describe, expect, it } from 'vitest';
import { conflictingPaperIds, extractPaperId } from '../../../src/core/match/paper-match';

const id = (url: string) => extractPaperId(url, () => '');

describe('리서치게이트 논문 번호', () => {
  it('상세 화면과 전문 링크에서 같은 번호를 읽는다', () => {
    expect(
      id('https://www.researchgate.net/publication/384279905_Deep_learning_methods_for_protein_structure_prediction'),
    ).toBe('researchgate:384279905');
    expect(
      id(
        'https://www.researchgate.net/journal/MedComm-Future-Medicine-2769-6456/publication/384279905_Deep_learning_methods_for_protein_structure_prediction/links/66f2618097a75a4b484328a4/Deep-learning-methods-for-protein-structure-prediction.pdf?origin=publication_detail',
      ),
    ).toBe('researchgate:384279905');
    expect(id('https://www.researchgate.net/publication/384279905_Deep_learning/citations')).toBe(
      'researchgate:384279905',
    );
  });

  it('상대 주소가 풀려 앞에 붙은 /publication/(숫자 아님)은 건너뛴다', () => {
    expect(
      id(
        'https://www.researchgate.net/publication/journal/Biomolecules-2218-273X/publication/378913807_Advances/links/abc/Advances.pdf',
      ),
    ).toBe('researchgate:378913807');
  });

  it('논문이 아닌 화면·다른 사이트에서는 번호가 없다', () => {
    expect(id('https://www.researchgate.net/profile/Some-Person')).toBe('');
    expect(id('https://www.researchgate.net/search/publication?q=x')).toBe('');
    expect(id('https://example.org/publication/123_x')).toBe('');
    // 4.14: 규칙은 어댑터(download.idPath)에 있고 그 사이트 도메인 주소에서만 본다(전과 같다). 학교 프록시 주소에서는 읽지 않는다.
    expect(id('https://www-researchgate-net.proxy.univ.ac.kr/publication/384279905_Deep')).toBe('');
    expect(id('https://researchgate.net.example.org/publication/384279905_Deep')).toBe('');
  });

  it('다른 논문의 다운로드 링크는 화면의 논문과 부딪힌다', () => {
    const page = id('https://www.researchgate.net/publication/384279905_Deep_learning');
    const other = id('https://www.researchgate.net/journal/X/publication/378913807_Advances/links/abc/Advances.pdf');
    const same = id('https://www.researchgate.net/journal/X/publication/384279905_Deep/links/abc/Deep.pdf');
    expect(conflictingPaperIds(other, page)).toBe(true);
    expect(conflictingPaperIds(same, page)).toBe(false);
  });
});
