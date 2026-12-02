// 4.10b(PLAN.md 10.4): 헤리포는 도메인만 등록한다. 서지는 헤리포 쪽 표준 메타 태그(citation_*·JSON-LD)를 범용 추출기가 읽는다.
// 실제 화면 픽스처 테스트는 헤리포 반영을 확인한 뒤(4.10c, V27)에 더한다.
import { describe, expect, it } from 'vitest';
import { siteForHost } from '../../../src/core/sites/registry';
import { isKnownAcademicSite } from '../../../src/core/sites/site-policy';
import { findAdapter } from '../../../src/core/sites/adapter-match';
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
