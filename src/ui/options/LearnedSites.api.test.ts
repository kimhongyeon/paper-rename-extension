import { beforeEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../../core/messaging/messages';
import { browserLearnedSitesApi } from './LearnedSites';

const send = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({ browser: { runtime: { sendMessage: send } } }));
beforeEach(() => send.mockReset());

it('목록 응답이 없거나 통신에 실패하면 오류를 알린다', async () => {
  const entry = { host: 'journal.example.org', at: 1, labels: { 저자: 'author' } };
  send
    .mockResolvedValueOnce({ adapters: [entry] })
    .mockResolvedValueOnce({ success: false })
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('offline'));
  expect(await browserLearnedSitesApi.list()).toEqual([entry]);
  await expect(browserLearnedSitesApi.list()).rejects.toThrow();
  await expect(browserLearnedSitesApi.list()).rejects.toThrow();
  await expect(browserLearnedSitesApi.list()).rejects.toThrow();
  expect(send).toHaveBeenCalledWith({ type: PAPER_MESSAGES.LIST_USER_ADAPTERS });
});

it('규칙과 삭제 요청을 전달하고 실패 응답이나 통신 오류를 false로 반환한다', async () => {
  const adapter = { fields: { title: [{ selector: 'h1.title' }] } };
  send
    .mockResolvedValueOnce({ success: true })
    .mockResolvedValueOnce({ success: false })
    .mockRejectedValueOnce(new Error('offline'));
  expect(await browserLearnedSitesApi.save('journal.example.org', adapter)).toBe(true);
  expect(send).toHaveBeenCalledWith({ type: PAPER_MESSAGES.SET_USER_ADAPTER, host: 'journal.example.org', adapter });
  expect(await browserLearnedSitesApi.save('journal.example.org', null)).toBe(false);
  expect(await browserLearnedSitesApi.save('journal.example.org', null)).toBe(false);
});
