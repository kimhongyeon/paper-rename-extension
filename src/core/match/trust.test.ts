import { describe, expect, it } from 'vitest';
import { applyTrust, classifyTrust, isFromExtensionPage, resolvePageUrl, sameSite, siteKeyOf } from './trust';
import { setAllowedSites } from '../sites/site-policy';

describe('siteKeyOf / sameSite', () => {
  it('등록 가능한 도메인을 어림한다', () => {
    expect(siteKeyOf('https://www.riss.kr/x')).toBe('riss.kr');
    expect(siteKeyOf('https://lib.uos.ac.kr/x')).toBe('uos.ac.kr');
    expect(siteKeyOf('https://journal.example.org/x')).toBe('example.org');
    expect(siteKeyOf('https://a.b.co.uk/x')).toBe('b.co.uk');
    expect(sameSite('https://journal.example.org/a', 'https://cdn.example.org/b')).toBe(true);
    expect(sameSite('https://a.ac.kr/x', 'https://b.ac.kr/x')).toBe(false);
    expect(sameSite('not a url', 'https://x.com')).toBe(false);
  });
});

describe('resolvePageUrl', () => {
  it('보낸 프레임과 같은 출처면 페이지가 밝힌 주소를 쓴다', () => {
    expect(resolvePageUrl('https://www.riss.kr/a?b=1', { url: 'https://www.riss.kr/a?b=1#x' })).toBe(
      'https://www.riss.kr/a?b=1',
    );
  });
  it('about:blank 프레임은 만든 쪽 출처(sender.origin)와 같으면 부모 주소를 쓴다', () => {
    expect(
      resolvePageUrl('https://www.kci.go.kr/art?id=1', { url: 'about:blank', origin: 'https://www.kci.go.kr' }),
    ).toBe('https://www.kci.go.kr/art?id=1');
  });
  it('다른 출처를 밝히면 보낸 프레임의 주소로 바꾼다(위조 방지)', () => {
    expect(resolvePageUrl('https://www.riss.kr/a', { url: 'https://evil.example/page' })).toBe(
      'https://evil.example/page',
    );
    expect(resolvePageUrl('https://www.riss.kr/a', { url: 'about:blank', origin: 'https://evil.example' })).toBe('');
    expect(resolvePageUrl('javascript:alert(1)', { url: 'https://evil.example/p' })).toBe('https://evil.example/p');
  });
  it('프레임 주소가 없으면 탭 주소를 쓴다', () => {
    expect(resolvePageUrl(undefined, { tab: { url: 'https://www.riss.kr/t' } })).toBe('https://www.riss.kr/t');
  });
});

describe('classifyTrust', () => {
  it('등록 사이트·허용 프록시·허용 사이트·그 밖', () => {
    setAllowedSites([
      { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' },
      { origin: 'https://journal.example.org', kind: 'site' },
    ]);
    expect(classifyTrust('https://www.riss.kr/x')).toBe('registered');
    expect(classifyTrust('https://www-riss-kr-ssl.openlib.uos.ac.kr/x')).toBe('proxy');
    expect(classifyTrust('https://journal.example.org/x')).toBe('allowed');
    expect(classifyTrust('https://evil.example/x')).toBe('one-shot');
    expect(classifyTrust('')).toBe('one-shot');
  });
});

describe('applyTrust', () => {
  const sender = (url: string) => ({ url, tab: { id: 1 } });

  it('등급과 출처를 보낸 주소로 정하고 페이지가 보낸 값은 덮어쓴다', () => {
    const result = applyTrust(
      { pageUrl: 'https://www.riss.kr/a', trust: 'registered', origin: 'x' },
      sender('https://evil.example/p'),
    );
    expect(result).toMatchObject({
      pageUrl: 'https://evil.example/p',
      trust: 'one-shot',
      origin: 'https://evil.example',
    });
  });

  it('등록 사이트·허용 프록시가 아니면 다른 사이트의 다운로드 주소를 비운다', () => {
    expect(
      applyTrust(
        { pageUrl: 'https://evil.example/p', downloadUrl: 'https://intranet.corp.example/q3.pdf' },
        sender('https://evil.example/p'),
      ).downloadUrl,
    ).toBe('');
    expect(
      applyTrust(
        { pageUrl: 'https://evil.example/p', downloadUrl: 'https://www.riss.kr/' },
        sender('https://evil.example/p'),
      ).downloadUrl,
    ).toBe('');
    // 같은 사이트의 주소는 남긴다
    expect(
      applyTrust(
        { pageUrl: 'https://journal.example.org/a', downloadUrl: 'https://cdn.example.org/a.pdf' },
        sender('https://journal.example.org/a'),
      ).downloadUrl,
    ).toBe('https://cdn.example.org/a.pdf');
  });

  it('등록 사이트는 다른 사이트(CDN)의 다운로드 주소를 가질 수 있다', () => {
    expect(
      applyTrust(
        { pageUrl: 'https://www.kci.go.kr/a', downloadUrl: 'https://cdn.files.example/a.pdf' },
        sender('https://www.kci.go.kr/a'),
      ).downloadUrl,
    ).toBe('https://cdn.files.example/a.pdf');
  });

  it('허용한 사이트도 다른 사이트의 주소는 비운다', () => {
    setAllowedSites([{ origin: 'https://journal.example.org', kind: 'site' }]);
    expect(
      applyTrust(
        { pageUrl: 'https://journal.example.org/a', downloadUrl: 'https://other.example/a.pdf' },
        sender('https://journal.example.org/a'),
      ).downloadUrl,
    ).toBe('');
  });
});

describe('isFromExtensionPage', () => {
  it('자기 확장의 페이지만 참', () => {
    expect(isFromExtensionPage({ url: 'chrome-extension://self/popup.html' }, 'self')).toBe(true);
    expect(isFromExtensionPage({ url: 'chrome-extension://other/popup.html' }, 'self')).toBe(false);
    expect(isFromExtensionPage({ url: 'https://self/popup.html' }, 'self')).toBe(false);
    expect(isFromExtensionPage({}, 'self')).toBe(false);
  });
});

it('실행 중인 확장의 ID를 모르면 확장 페이지도 신뢰하지 않는다', () => {
  expect(isFromExtensionPage({ url: 'chrome-extension://abc/popup.html' }, undefined)).toBe(false);
});

it('도메인 구분점이 없는 로컬 호스트도 그대로 유지한다', () => {
  expect(siteKeyOf('http://localhost/')).toBe('localhost');
});
