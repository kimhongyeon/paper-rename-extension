import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ResumeAction, useResumedResult } from './ResumeAction';
import { t } from '../i18n';

const m = vi.hoisted(() => ({ get: vi.fn(), remove: vi.fn(), add: vi.fn(), removeListener: vi.fn(), signal: vi.fn() }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      session: { get: m.get, remove: m.remove },
      onChanged: { addListener: m.add, removeListener: m.removeListener },
    },
  },
}));
vi.mock('../llm/resume', () => ({ signalResume: m.signal }));

const tab = { id: 123, url: 'https://example.org/paper' };
const key = 'builtinResult:learn:123';
const result = { ok: false as const, reason: 'nothing-found' as const };

beforeEach(() => {
  vi.resetAllMocks();
  m.get.mockResolvedValue({});
  m.remove.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('같은 페이지의 최근 보류 결과를 적용하고 저장소에서 지운다', async () => {
  m.get.mockResolvedValue({ [key]: { url: tab.url, at: Date.now(), result } });
  const apply = vi.fn();
  const view = renderHook(() => useResumedResult('learn', tab, true, apply));
  await waitFor(() => expect(apply).toHaveBeenCalledExactlyOnceWith(result));
  expect(m.remove).toHaveBeenCalledExactlyOnceWith(key);
  const listener = m.add.mock.calls[0]![0];
  view.unmount();
  expect(m.removeListener).toHaveBeenCalledExactlyOnceWith(listener);
});

it('다른 페이지나 오래된 결과 및 다른 저장 영역의 변경은 무시한다', async () => {
  const apply = vi.fn();
  renderHook(() => useResumedResult('learn', tab, true, apply));
  await waitFor(() => expect(m.add).toHaveBeenCalledOnce());
  const changed = m.add.mock.calls[0]![0];
  await act(async () => {
    changed({ [key]: { newValue: { url: tab.url, at: Date.now(), result } } }, 'local');
    changed({ [key]: { newValue: { url: 'https://other.example', at: Date.now(), result } } }, 'session');
    changed({ [key]: { newValue: { url: tab.url, at: Date.now() - 86400001, result } } }, 'session');
    changed({}, 'session');
  });
  expect(apply).not.toHaveBeenCalled();
  expect(m.remove).not.toHaveBeenCalled();
  await act(async () => changed({ [key]: { newValue: { url: tab.url, at: Date.now(), result } } }, 'session'));
  expect(apply).toHaveBeenCalledExactlyOnceWith(result);
  expect(m.remove).toHaveBeenCalledExactlyOnceWith(key);
});

it('다운로드 중에는 대기 작업을 등록하고 중복 요청을 막는다', () => {
  render(<ResumeAction tab={tab} kind="learn" reason="downloading" />);
  const button = screen.getByRole('button', { name: t('popup.modelOffer.learn') });
  fireEvent.click(button);
  expect(m.signal).toHaveBeenCalledExactlyOnceWith('start', {
    kind: 'learn',
    url: tab.url,
    tabId: tab.id,
    target: undefined,
  });
  expect((screen.getByRole('button', { name: t('popup.modelOffer.waiting') }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

it('팝업이 닫힌 뒤 늦게 도착한 결과는 적용하거나 삭제하지 않는다', async () => {
  const pending = Promise.withResolvers<Record<string, unknown>>();
  m.get.mockReturnValue(pending.promise);
  const apply = vi.fn();
  const view = renderHook(() => useResumedResult('learn', tab, true, apply));
  view.unmount();
  await act(async () => pending.resolve({ [key]: { url: tab.url, at: Date.now(), result } }));
  expect(apply).not.toHaveBeenCalled();
  expect(m.remove).not.toHaveBeenCalled();
});

it('모델이 없으면 설치 안내를 열어 취소하거나 다운로드와 재개를 시작한다', async () => {
  const destroy = vi.fn();
  const create = vi.fn(async () => ({ destroy }));
  vi.stubGlobal('LanguageModel', { availability: vi.fn(async () => 'downloadable'), create });
  const target = { pageUrl: tab.url };
  render(<ResumeAction tab={tab} kind="estimate" target={target} reason="needs-download" />);
  fireEvent.click(screen.getByRole('button', { name: t('popup.modelOffer.estimate') }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: t('popup.modelOffer.estimate') }));
  fireEvent.click(await screen.findByRole('button', { name: t('popup.modelOffer.later') }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(m.signal).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: t('popup.modelOffer.estimate') }));
  fireEvent.click(await screen.findByRole('button', { name: t('options.general.aiDownloadButton') }));
  expect(m.signal).toHaveBeenCalledWith('start', { kind: 'estimate', url: tab.url, tabId: tab.id, target });
  await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
  expect(m.signal).toHaveBeenCalledWith('ready');
  expect((screen.getByRole('button', { name: t('popup.modelOffer.waiting') }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});
