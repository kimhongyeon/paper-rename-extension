// 4.13(PLAN.md 10.6): 학교 프록시를 거친 주소의 허용. 프록시 주소는 kind 'proxy'로 허용해야 이름이 바뀐다(사이트로 허용하면
// 주소를 풀지 않는다). 경로·주소 파라미터에 원래 주소를 담는 프록시는 그 호스트 하나, 하이픈 호스트는 도메인 전체를 권한다.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { browser } from 'wxt/browser';
import { ALLOWED_SITES_KEY } from '../../../src/core/sites/allowed-sites';
import { allowedSitePatterns } from '../../../src/core/sites/site-policy';
import { OptionsApp } from '../../../src/ui/options/OptionsApp';
import { SitePanel } from '../../../src/ui/popup/SitePanel';
import { fakePermissions } from '../../helpers/fake-extras';

afterEach(cleanup);

const WRAPPER =
  'https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://www.krm.or.kr/krmts/search/detailview/research.html?m201_id=1';
const HYPHEN = 'https://www-riss-kr-ssl.openlib.uos.ac.kr/search/detail/DetailView.do?control_no=1';

const stored = async () =>
  ((await browser.storage.sync.get(ALLOWED_SITES_KEY)) as Record<string, unknown>)[ALLOWED_SITES_KEY];

describe('팝업 사이트 탭: 학교 프록시 주소', () => {
  it('허용하지 않은 경로형 프록시: 그 호스트 하나를 프록시로 허용하는 단추가 먼저다', async () => {
    render(<SitePanel tab={{ id: 5, url: WRAPPER }} />);
    expect(await screen.findByText(/학교 프록시를 거친 krm\.or\.kr 주소로 보입니다/)).toBeTruthy();
    const proxy = screen.getByRole('button', { name: '학교 프록시로 허용 (libproxy.univ.ac.kr만)' });
    expect(screen.getAllByRole('button')[0]).toBe(proxy);
    await userEvent.click(proxy);
    expect(fakePermissions().request).toHaveBeenCalledWith({
      origins: allowedSitePatterns('https://libproxy.univ.ac.kr'),
    });
    await waitFor(async () =>
      expect(await stored()).toEqual([{ origin: 'https://libproxy.univ.ac.kr', kind: 'proxy' }]),
    );
  });

  it('하이픈 호스트 프록시: 도메인 전체를 권한다', async () => {
    render(<SitePanel tab={{ id: 5, url: HYPHEN }} />);
    expect(await screen.findByText(/학교 프록시를 거친 riss\.kr 주소로 보입니다/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '학교 프록시로 허용 (*.openlib.uos.ac.kr 전체)' }));
    await waitFor(async () =>
      expect(await stored()).toEqual([{ origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' }]),
    );
  });

  it('같은 출처를 사이트로 허용해 두었으면 학교 프록시로 바꾸게 한다(목록의 항목 하나만 종류가 바뀐다)', async () => {
    await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin: 'https://libproxy.univ.ac.kr', kind: 'site' }] });
    fakePermissions().grant(allowedSitePatterns('https://libproxy.univ.ac.kr'));
    render(<SitePanel tab={{ id: 5, url: WRAPPER }} />);
    expect(await screen.findByText(/사이트로 허용했지만 학교 프록시를 거친 krm\.or\.kr 주소로 보입니다/)).toBeTruthy();
    expect(screen.queryByText(/자동으로 이름을 바꿉니다/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '학교 프록시로 바꾸기' }));
    await waitFor(async () =>
      expect(await stored()).toEqual([{ origin: 'https://libproxy.univ.ac.kr', kind: 'proxy' }]),
    );
    expect(await screen.findByText(/허용한 학교 프록시입니다/)).toBeTruthy();
    expect(screen.queryByText(/사이트로 허용했지만/)).toBeNull();
  });

  it('하이픈 호스트를 사이트로 허용해 두었으면 도메인 전체를 프록시로 더 허용하게 한다(앞 항목은 지우지 않는다)', async () => {
    const host = 'https://www-riss-kr-ssl.openlib.uos.ac.kr';
    await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin: host, kind: 'site' }] });
    fakePermissions().grant(allowedSitePatterns(host));
    render(<SitePanel tab={{ id: 5, url: HYPHEN }} />);
    await userEvent.click(await screen.findByRole('button', { name: '학교 프록시로 허용 (*.openlib.uos.ac.kr 전체)' }));
    await waitFor(async () =>
      expect(await stored()).toEqual([
        { origin: host, kind: 'site' },
        { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' },
      ]),
    );
    expect(await screen.findByText(/허용한 학교 프록시입니다/)).toBeTruthy();
    expect(screen.queryByText(/사이트로 허용했지만/)).toBeNull();
  });

  it('프록시가 아닌 미등록 사이트는 예전과 같다(사이트 허용이 먼저)', async () => {
    render(<SitePanel tab={{ id: 5, url: 'https://journal.example.org/article/1' }} />);
    expect(await screen.findByText(/허용하면 논문 파일명이 자동으로 바뀝니다/)).toBeTruthy();
    expect(screen.getAllByRole('button')[0]?.textContent).toBe('이 사이트에서 자동으로 이름 바꾸기');
  });
});

describe('옵션 사이트 탭: 학교 프록시 주소를 적을 때', () => {
  it('경로형 프록시 주소는 그 호스트 하나를 프록시로 허용한다(학교 도메인 전체가 아니다)', async () => {
    render(<OptionsApp />);
    await userEvent.click(await screen.findByRole('tab', { name: '사이트' }));
    await userEvent.type(await screen.findByLabelText('주소'), WRAPPER);
    expect(screen.getByText(/libproxy\.univ\.ac\.kr을\(를\) 허용합니다/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '학교 프록시로 허용 (libproxy.univ.ac.kr만)' }));
    await waitFor(async () =>
      expect(await stored()).toEqual([{ origin: 'https://libproxy.univ.ac.kr', kind: 'proxy' }]),
    );
  });
});

it('기본 등록 사이트의 자동 동작만 껐다가 다시 켠다', async () => {
  render(<SitePanel tab={{ id: 2, url: 'https://www.kci.go.kr/paper' }} />);
  const toggle = await screen.findByRole('switch', { name: /kci.go.kr/ });
  await userEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
  expect(await browser.storage.sync.get('disabledBuiltinSites')).toMatchObject({ disabledBuiltinSites: ['kci'] });
  await userEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
  expect(fakePermissions().request).not.toHaveBeenCalled();
});
