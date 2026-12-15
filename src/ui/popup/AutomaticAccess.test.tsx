import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { AutomaticAccess } from './AutomaticAccess';
import { t } from '../i18n';
import { imageInputs } from '../../core/llm/providers/chrome-builtin';
import { ACCESS_PORT } from '../../core/background/auto-access';
const m = vi.hoisted(() => ({
  connect: vi.fn(),
  state: vi.fn(),
  requestPermission: vi.fn(),
  unlock: vi.fn(),
  signal: vi.fn(),
}));
vi.mock('wxt/browser', () => ({ browser: { runtime: { connect: m.connect } } }));
vi.mock('../options/ai-api', () => ({ browserAiApi: m }));
vi.mock('../llm/resume', () => ({ signalResume: m.signal }));
const origin = 'https://api.openai.com';
const state = (granted = false, unlocked = false) => ({
  config: { autoEnrichExternal: true },
  vault: { unlocked },
  permission: { origin, granted },
});
async function popup() {
  const postMessage = vi.fn(),
    disconnect = vi.fn();
  let receive: (task: string) => void;
  let close: () => void;
  m.connect.mockReturnValue({
    postMessage,
    disconnect,
    onMessage: {
      addListener(fn: typeof receive) {
        receive = fn;
      },
    },
    onDisconnect: {
      addListener(fn: typeof close) {
        close = fn;
      },
    },
  });
  const view = render(
    <StrictMode>
      <AutomaticAccess />
    </StrictMode>,
  );
  await act(async () => {});
  expect(m.connect).toHaveBeenCalledExactlyOnceWith({ name: ACCESS_PORT });
  return {
    postMessage,
    disconnect,
    receive: (task: string) =>
      act(async () => {
        receive(task);
      }),
    close: () => act(() => close()),
    unmount: view.unmount,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const submit = () =>
  act(async () => {
    fireEvent.submit(document.querySelector('form')!);
  });
const escape = () => fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
it.each(['download', 'download-scan'])('모델 설치 안내를 표시한 뒤 워커에 알린다 (%s)', async (task) => {
  const availability = vi.fn().mockResolvedValue('downloadable');
  vi.stubGlobal('LanguageModel', { availability });
  const p = await popup();
  await p.receive(task);
  expect(availability).toHaveBeenCalledWith(task === 'download' ? undefined : imageInputs);
  expect(p.postMessage).toHaveBeenCalledExactlyOnceWith('shown');
  fireEvent.click(screen.getByRole('button', { name: t('popup.modelOffer.later') }));
  expect(m.signal).toHaveBeenCalledWith('cancel');
  expect(screen.queryByRole('dialog')).toBeNull();
  p.unmount();
  expect(p.disconnect).toHaveBeenCalledOnce();
});
it('알 수 없는 요청을 무시하고 자동 보강이 꺼지거나 권한 정보가 없으면 취소한다', async () => {
  const p = await popup();
  await p.receive('other');
  expect(m.state).not.toHaveBeenCalled();
  m.state.mockResolvedValueOnce(null).mockResolvedValueOnce({ config: { autoEnrichExternal: true } });
  await p.receive('pdf');
  await p.receive('scan');
  expect(p.postMessage.mock.calls).toEqual([['cancel'], ['cancel']]);
});
it('권한 확인과 잠금 해제를 순서대로 처리하고 틀린 암호도 즉시 지운다', async () => {
  const p = await popup();
  m.state.mockResolvedValueOnce(state()).mockResolvedValueOnce(state(true)).mockResolvedValueOnce(state(true, true));
  m.requestPermission.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  m.unlock.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true });
  await p.receive('page');
  expect(screen.queryByLabelText(t('options.ai.password'))).toBeNull();
  await submit();
  expect(m.requestPermission).toHaveBeenCalledWith(origin);
  expect(screen.getByRole('alert').textContent).toBe(t('options.ai.reasonNoPermission'));
  await submit();
  const input = screen.getByLabelText<HTMLInputElement>(t('options.ai.password'));
  expect(document.activeElement).toBe(input);
  input.value = 'wrong';
  await submit();
  expect(input.value).toBe('');
  expect(screen.getByRole('alert').textContent).toBe(t('options.library.rename.unlockFailed'));
  input.value = 'test';
  await submit();
  expect(m.unlock).toHaveBeenLastCalledWith('test');
  expect(p.postMessage.mock.calls).toEqual([['continue']]);
  expect(screen.queryByRole('dialog')).toBeNull();
});
it.each([
  null,
  { ...state(true, true), config: { autoEnrichExternal: false } },
  { ...state(true, true), permission: { origin: 'https://other.example', granted: true } },
])('진행 직전 설정이나 제공자가 바뀌면 취소한다 (%#)', async (next) => {
  const p = await popup();
  m.state.mockResolvedValueOnce(state(true, true)).mockResolvedValueOnce(next);
  await p.receive('pdf');
  await submit();
  expect(p.postMessage).toHaveBeenCalledWith('cancel');
});
it('취소 버튼과 Escape는 요청을 거절한다', async () => {
  const p = await popup();
  m.state.mockResolvedValue(state(true));
  await p.receive('scan');
  fireEvent.click(screen.getByRole('button', { name: t('options.ai.cancel') }));
  await p.receive('pdf');
  escape();
  expect(p.postMessage.mock.calls).toEqual([['cancel'], ['cancel']]);
});
it('응답 대기 중 중복 제출·취소를 막고 연결이 끊어지면 응답하지 않는다', async () => {
  const p = await popup();
  const deferred = Promise.withResolvers<boolean>();
  m.state.mockResolvedValueOnce(state()).mockResolvedValueOnce(state(true, true));
  m.requestPermission.mockReturnValueOnce(deferred.promise);
  await p.receive('pdf');
  await submit();
  await submit();
  escape();
  expect(m.requestPermission).toHaveBeenCalledOnce();
  expect(screen.getByRole('dialog')).toBeTruthy();
  p.close();
  await act(async () => deferred.resolve(true));
  expect(p.postMessage).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('상태 조회 중 닫힌 연결에서 대화상자를 다시 띄우지 않는다', async () => {
  const p = await popup();
  const waiting = Promise.withResolvers<unknown>();
  m.state.mockReturnValueOnce(waiting.promise);
  await p.receive('pdf');
  p.close();
  await act(async () => waiting.resolve(state()));
  expect(screen.queryByRole('dialog')).toBeNull();
});
