// 4.10b(PLAN.md 10.4): 헤리포는 도메인만 등록한다. 서지는 헤리포 쪽 표준 메타 태그(citation_*·JSON-LD)를 범용 추출기가 읽는다.
// 실제 화면 픽스처 테스트는 헤리포 반영을 확인한 뒤(4.10c, V27)에 더한다.
import { describe, expect, it } from 'vitest';
import { siteForHost } from '../../../src/core/sites/registry';
import { isKnownAcademicSite } from '../../../src/core/sites/site-policy';
import { adapterFromDocument, findAdapter } from '../../../src/core/sites/adapter-match';
import * as metadata from '../../../src/legacy/paper/metadata';
import { BUILTIN_ADAPTERS } from '../../../src/core/sites/adapters';

describe('헤리포 등록', () => {
  it('heripo.app과 하위 도메인이 등록된 논문 사이트다', () => {
    for (const host of ['heripo.app', 'www.heripo.app']) expect(siteForHost(host)?.id, host).toBe('heripo');
    expect(siteForHost('heripo.app.example.com')).toBeUndefined();
    expect(siteForHost('notheripo.app')).toBeUndefined();
    expect(isKnownAcademicSite('https://heripo.app/basecamp')).toBe(true);
    expect(findAdapter('https://heripo.app/basecamp')?.id).toBe('heripo');
  });

  it('전용 규칙(선택자·화면 규칙·다운로드 규칙·모듈)을 두지 않는다', () => {
    const adapter = BUILTIN_ADAPTERS.find((a) => a.id === 'heripo');
    expect(adapter).toEqual({ id: 'heripo', kind: 'paper', domains: ['heripo.app'] });
  });
});

// 4.10c: 헤리포 논문 화면에는 "KCI에서 논문 보기" 링크(kci.go.kr/kciportal/…)가 있다. 주소로 출처를 못 정하면 문서의 흔적(불투명 프록시
// 판정)으로 넘어가 그 링크로 KCI라고 보았고, KCI 화면 규칙이 헤리포 화면에 돌았다. 등록 사이트의 화면은 프록시가 아니다(헤리포만의 규칙이 아니다).
describe('등록 사이트의 화면은 다른 사이트로 가는 링크로 출처를 정하지 않는다', () => {
  const kciLinkPage = () =>
    new DOMParser().parseFromString(
      '<html><head><title>베이스캠프 | heripo</title></head><body>' +
        '<a href="https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003324444">KCI에서 논문 보기</a>' +
        '</body></html>',
      'text/html',
    );
  const legacy = metadata as unknown as { extractFromDocumentPipeline(doc: Document, url: string): { source: string } };

  it.each([
    ['https://heripo.app/basecamp?paperSearch=1&kciPaper=ART003324444', 'heripo'],
    ['https://www.researchgate.net/publication/390000001_x', 'researchgate'],
  ])('%s', (url, id) => {
    expect(adapterFromDocument(kciLinkPage(), url)).toBeUndefined();
    expect(findAdapter(url, kciLinkPage())?.id).toBe(id);
    expect(legacy.extractFromDocumentPipeline(kciLinkPage(), url).source).not.toBe('KCI');
  });

  it('등록하지 않은 주소(불투명 프록시)는 예전처럼 링크로 정한다', () => {
    expect(findAdapter('https://lib.opaque-univ.ac.kr/some/page', kciLinkPage())?.id).toBe('kci');
  });
});
