// 4.13(PLAN.md 10.6): 학교 프록시를 거친 주소의 허용. 프록시 주소는 kind 'proxy'로 허용해야 이름이 바뀐다(사이트로 허용하면
// 주소를 풀지 않는다). 경로·주소 파라미터에 원래 주소를 담는 프록시는 그 호스트 하나, 하이픈 호스트는 도메인 전체를 권한다.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { ALLOWED_SITES_KEY } from '../../core/sites/allowed-sites';
import { SITES, type SiteEntry } from '../../core/sites/registry';
import { allowedSitePatterns } from '../../core/sites/site-policy';
import { OptionsApp } from '../options/OptionsApp';
import { readSiteState, siteNeedsAttention, SitePanel } from './SitePanel';
import { fakePermissions } from '../../testing/fake-extras';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

  it('포트가 포함돼 등록할 수 없는 주소는 허용 단추 대신 이유를 알린다', async () => {
    render(<SitePanel tab={{ id: 5, url: 'https://journal.example.org:8443/article' }} />);
    expect(
      await screen.findByText('이 주소는 사이트로 등록할 수 없습니다. 서지 확인과 복사는 가능합니다.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이 사이트에서 자동으로 이름 바꾸기' })).toBeNull();
    expect(screen.queryByRole('button', { name: /학교 프록시로 허용/ })).toBeNull();
    expect(fakePermissions().request).not.toHaveBeenCalled();
  });

  it('프록시로 추정된 주소도 현재 호스트만 사이트로 허용할 수 있다', async () => {
    render(<SitePanel tab={{ id: 5, url: HYPHEN }} />);
    await userEvent.click(await screen.findByRole('button', { name: '이 사이트에서 자동으로 이름 바꾸기' }));
    await waitFor(async () =>
      expect(await stored()).toEqual([{ origin: 'https://www-riss-kr-ssl.openlib.uos.ac.kr', kind: 'site' }]),
    );
  });

  it('일반 주소에서도 사용자가 선택하면 하위 도메인 전체를 프록시로 허용한다', async () => {
    render(<SitePanel tab={{ id: 5, url: 'https://library.example.ac.kr/article' }} />);
    await userEvent.click(await screen.findByRole('button', { name: '학교 프록시로 허용 (*.example.ac.kr 전체)' }));
    await waitFor(async () => expect(await stored()).toEqual([{ origin: 'https://*.example.ac.kr', kind: 'proxy' }]));
  });
});

describe('옵션 사이트 탭: 학교 프록시 주소를 적을 때', () => {
  it('주소가 잘못되면 권한을 요청하지 않고 이유를 표시한다', async () => {
    render(<SitePanel tab={{}} mode="options" />);
    const address = await screen.findByLabelText('주소');
    await userEvent.type(address, 'https://example.org:8443');
    await userEvent.click(screen.getByRole('button', { name: '이 사이트 허용' }));
    expect(screen.getByText(/포트가 붙은 주소는 허용할 수 없습니다/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '학교 프록시로 허용(하위 주소 전체)' }));
    expect(screen.getByText(/너무 넓은 도메인은 허용할 수 없습니다/)).toBeTruthy();
    expect(fakePermissions().request).not.toHaveBeenCalled();
  });

  it('직접 적은 사이트를 허용하고 목록에서 다시 해제한다', async () => {
    render(<SitePanel tab={{}} mode="options" />);
    await userEvent.type(await screen.findByLabelText('주소'), 'journal.example.org/article');
    await userEvent.click(screen.getByRole('button', { name: '이 사이트 허용' }));
    await waitFor(async () =>
      expect(await stored()).toEqual([{ origin: 'https://journal.example.org', kind: 'site' }]),
    );
    const label = await screen.findByText('journal.example.org');
    const row = label.parentElement as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: '해제' }));
    await waitFor(async () => expect(await stored()).toEqual([]));
    expect(fakePermissions().remove).toHaveBeenCalledWith({
      origins: allowedSitePatterns('https://journal.example.org'),
    });
  });

  it('다른 기기에서 추가한 사이트의 권한을 목록에서 복구한다', async () => {
    const origin = 'https://journal.example.org';
    await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin, kind: 'site' }] });
    render(<SitePanel tab={{}} mode="options" />);
    const label = await screen.findByText('journal.example.org');
    const row = label.parentElement as HTMLElement;
    expect(within(row).getByText(/이 기기에서 허용 필요/)).toBeTruthy();
    await userEvent.click(within(row).getByRole('button', { name: '허용' }));
    await waitFor(() =>
      expect(fakePermissions().request).toHaveBeenCalledWith({ origins: allowedSitePatterns(origin) }),
    );
    await waitFor(() => expect(within(row).queryByText(/이 기기에서 허용 필요/)).toBeNull());
  });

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

it('HTTP 호스트만 있는 기본 사이트도 스위치를 표시하고 자동 동작을 끌 수 있다', async () => {
  const entries = SITES as SiteEntry[];
  const entry: SiteEntry = { id: 'archive-http', kind: 'report', domains: [], httpHosts: ['archive.example.org'] };
  entries.push(entry);
  try {
    render(<SitePanel tab={{ id: 2, url: 'http://archive.example.org/report' }} />);
    const toggle = await screen.findByRole('switch', { name: /archive-http/ });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
    expect(await browser.storage.sync.get('disabledBuiltinSites')).toMatchObject({
      disabledBuiltinSites: ['archive-http'],
    });
  } finally {
    entries.splice(entries.indexOf(entry), 1);
  }
});

it('기본 사이트 설정을 저장하지 못하면 오류를 표시하고 켜진 상태를 유지한다', async () => {
  render(<SitePanel tab={{ id: 2, url: 'https://www.kci.go.kr/paper' }} />);
  const toggle = await screen.findByRole('switch', { name: /kci.go.kr/ });
  vi.spyOn(browser.storage.sync, 'set').mockRejectedValueOnce(new Error('storage unavailable'));
  await userEvent.click(toggle);
  expect((await screen.findByRole('alert')).textContent).toContain('저장하지 못했습니다');
  expect(toggle.getAttribute('aria-checked')).toBe('true');
});

it('웹 페이지가 아닌 탭에서는 지원하지 않는다고 안내한다', async () => {
  render(<SitePanel tab={{ id: 2, url: 'chrome://settings' }} />);
  expect(await screen.findByText('현재 탭')).toBeTruthy();
  expect(screen.getByText('웹 페이지가 아니라 이 탭에서는 쓸 수 없습니다.')).toBeTruthy();
});

it('다른 탭의 권한을 읽는 동안 이전 사이트의 조작 버튼을 보여 주지 않는다', async () => {
  const first = { id: 1, url: 'https://first.example.org/article' };
  const second = { id: 2, url: 'https://journal.example.org/article' };
  const firstOrigin = 'https://first.example.org';
  await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin: firstOrigin, kind: 'site' }] });
  fakePermissions().grant(allowedSitePatterns(firstOrigin));
  const view = render(<SitePanel tab={first} />);
  expect(await screen.findByRole('button', { name: '허용 해제' })).toBeTruthy();
  const pending = Promise.withResolvers<Record<string, unknown>>();
  vi.spyOn(browser.storage.sync, 'get').mockImplementationOnce(
    (() => pending.promise) as typeof browser.storage.sync.get,
  );
  view.rerender(<SitePanel tab={second} />);
  expect(screen.queryByRole('button', { name: '허용 해제' })).toBeNull();
  await act(async () => pending.resolve({}));
  expect(await screen.findByRole('button', { name: '이 사이트에서 자동으로 이름 바꾸기' })).toBeTruthy();
});

it.each(['success', 'failure'])('이전 탭의 느린 조회 %s가 새 탭의 상태를 덮지 않는다', async (outcome) => {
  const pending = Promise.withResolvers<Record<string, unknown>>();
  vi.spyOn(browser.storage.sync, 'get').mockImplementationOnce(
    (() => pending.promise) as typeof browser.storage.sync.get,
  );
  const onAccess = vi.fn();
  const view = render(<SitePanel tab={{ id: 1, url: 'https://first.example.org/article' }} onAccess={onAccess} />);
  view.rerender(<SitePanel tab={{ id: 2, url: 'https://second.example.org/article' }} onAccess={onAccess} />);
  expect(await screen.findByText('second.example.org')).toBeTruthy();
  expect(onAccess).toHaveBeenCalledTimes(1);
  await act(async () => {
    if (outcome === 'success') pending.resolve({});
    else pending.reject(new Error('late storage failure'));
  });
  expect(screen.getByText('second.example.org')).toBeTruthy();
  expect(screen.queryByText('first.example.org')).toBeNull();
  expect(screen.queryByText('사이트 설정을 읽지 못했습니다.')).toBeNull();
  expect(onAccess).toHaveBeenCalledTimes(1);
});

it('주소가 손상된 탭은 사이트 이름이나 허용 버튼을 만들지 않는다', async () => {
  render(<SitePanel tab={{ id: 2, url: 'https://[invalid' }} />);
  expect(await screen.findByText('현재 탭')).toBeTruthy();
  expect(screen.getByText('웹 페이지가 아니라 이 탭에서는 쓸 수 없습니다.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '이 사이트에서 자동으로 이름 바꾸기' })).toBeNull();
});

it('다른 기기에서 동기화된 사이트는 이 기기의 권한을 받은 뒤 활성화한다', async () => {
  const origin = 'https://journal.example.org';
  await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin, kind: 'site' }] });
  render(<SitePanel tab={{ id: 2, url: origin + '/article' }} />);
  await userEvent.click(await screen.findByRole('button', { name: '이 기기에서 허용' }));
  await waitFor(() => expect(fakePermissions().request).toHaveBeenCalledWith({ origins: allowedSitePatterns(origin) }));
  expect(await screen.findByText(/허용한 사이트입니다/)).toBeTruthy();
});

it('현재 사이트 허용을 해제하면 목록과 권한을 함께 갱신한다', async () => {
  const origin = 'https://journal.example.org';
  await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin, kind: 'site' }] });
  fakePermissions().grant(allowedSitePatterns(origin));
  render(<SitePanel tab={{ id: 2, url: origin + '/article' }} />);
  await userEvent.click(await screen.findByRole('button', { name: '허용 해제' }));
  await waitFor(async () => expect(await stored()).toEqual([]));
  expect(await screen.findByText(/허용하면 논문 파일명이 자동으로 바뀝니다/)).toBeTruthy();
  expect(fakePermissions().remove).toHaveBeenCalledWith({ origins: allowedSitePatterns(origin) });
});

it.each(['read', 'write'])('허용 해제 중 저장소 %s 실패 시 목록과 권한을 보존하고 다시 시도한다', async (failure) => {
  const origin = 'https://journal.example.org';
  const entries = [
    { origin, kind: 'site' },
    { origin: 'https://other.example.org', kind: 'site' },
  ];
  await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: entries });
  fakePermissions().grant(allowedSitePatterns(origin));
  render(<SitePanel tab={{ id: 2, url: origin + '/article' }} />);
  const button = await screen.findByRole('button', { name: '허용 해제' });
  const spy = vi
    .spyOn(browser.storage.sync, failure === 'read' ? 'get' : 'set')
    .mockRejectedValueOnce(new Error('storage'));
  await userEvent.click(button);
  expect(await screen.findByText('저장하지 못했습니다')).toBeTruthy();
  expect(fakePermissions().remove).not.toHaveBeenCalled();
  spy.mockRestore();
  expect(await stored()).toEqual(entries);
  await userEvent.click(button);
  await waitFor(async () => expect(await stored()).toEqual([entries[1]]));
  expect(fakePermissions().remove).toHaveBeenCalledOnce();
});

it('새 사이트의 권한 요청을 거절하면 허용 목록에 추가하지 않는다', async () => {
  const origin = 'https://denied.example.org';
  fakePermissions().request.mockResolvedValueOnce(false);
  render(<SitePanel tab={{ id: 2, url: origin + '/article' }} />);
  await userEvent.click(await screen.findByRole('button', { name: '이 사이트에서 자동으로 이름 바꾸기' }));
  await waitFor(() => expect(fakePermissions().request).toHaveBeenCalledOnce());
  expect(await stored()).toBeUndefined();
  expect(await screen.findByText(/허용하면 논문 파일명이 자동으로 바뀝니다/)).toBeTruthy();
});

it('권한 요청이 오류로 끝나도 사이트를 허용하지 않고 다시 시도할 수 있다', async () => {
  const origin = 'https://denied.example.org';
  fakePermissions().request.mockRejectedValueOnce(new Error('permission error'));
  render(<SitePanel tab={{ id: 2, url: origin + '/article' }} />);
  await userEvent.click(await screen.findByRole('button', { name: '이 사이트에서 자동으로 이름 바꾸기' }));
  await waitFor(() => expect(fakePermissions().request).toHaveBeenCalledOnce());
  expect(await stored()).toBeUndefined();
  expect(await screen.findByRole('button', { name: '이 사이트에서 자동으로 이름 바꾸기' })).toBeTruthy();
});

it('브라우저 권한 제거가 실패해도 허용 목록에서 제거하고 화면을 갱신한다', async () => {
  const origin = 'https://journal.example.org';
  await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin, kind: 'site' }] });
  fakePermissions().grant(allowedSitePatterns(origin));
  fakePermissions().remove.mockRejectedValueOnce(new Error('permission error'));
  render(<SitePanel tab={{ id: 2, url: origin + '/article' }} />);
  await userEvent.click(await screen.findByRole('button', { name: '허용 해제' }));
  await waitFor(async () => expect(await stored()).toEqual([]));
  expect(await screen.findByText(/허용하면 논문 파일명이 자동으로 바뀝니다/)).toBeTruthy();
});

it('저장소와 권한 조회가 실패하면 접근을 허용된 것으로 보지 않는다', async () => {
  const get = vi.spyOn(browser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage'));
  await expect(readSiteState({ id: 1, url: 'https://journal.example.org/article' })).rejects.toThrow('storage');
  get.mockRestore();
  await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin: 'https://journal.example.org', kind: 'site' }] });
  const contains = vi.spyOn(browser.permissions, 'contains').mockRejectedValueOnce(new Error('permission'));
  const second = await readSiteState({ id: 1, url: 'https://journal.example.org/article' });
  expect(second.access.state).toBe('needs-device-permission');
  expect(siteNeedsAttention(second.access)).toBe(true);
  expect(siteNeedsAttention(null)).toBe(false);
  contains.mockRestore();
});

it.each(['popup', 'options'] as const)(
  '사이트 설정 읽기가 실패하면 %s 화면에서 조작을 막고 복구 후 기존 허용을 표시한다',
  async (mode) => {
    const origin = 'https://journal.example.org';
    await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: [{ origin, kind: 'site' }] });
    vi.spyOn(browser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage'));
    const request = vi.spyOn(browser.permissions, 'request');
    const remove = vi.spyOn(browser.permissions, 'remove');
    render(<SitePanel tab={{ id: 1, url: `${origin}/article` }} mode={mode} />);
    expect(await screen.findByText('사이트 설정을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이 사이트에서 자동으로 이름 바꾸기' })).toBeNull();
    expect(screen.queryByRole('button', { name: '허용 해제' })).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    if (mode === 'popup') expect(await screen.findByText(/다른 기기에서 허용한 사이트입니다/)).toBeTruthy();
    else expect(await screen.findByText('journal.example.org')).toBeTruthy();
    expect(await stored()).toEqual([{ origin, kind: 'site' }]);
  },
);
