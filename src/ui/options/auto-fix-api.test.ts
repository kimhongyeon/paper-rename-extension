import { browser } from 'wxt/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../core/config/settings';
import { AUTO_FIX_STORAGE_KEY } from '../../core/library/auto-fix';
import { LLM_CONFIG_STORAGE_KEY } from '../../core/llm/llm-config';
import { createBrowserAutoFixApi } from './auto-fix-api';

afterEach(() => vi.restoreAllMocks());

describe('다운로드 후 자동 보정 저장소', () => {
  it('저장된 설정을 읽고 외부 자동 보강이 켜진 경우만 제공자를 표시한다', async () => {
    await browser.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, downloadFolder: 'papers', useCrossref: true } });
    await browser.storage.local.set({
      [AUTO_FIX_STORAGE_KEY]: { enabled: true },
      [LLM_CONFIG_STORAGE_KEY]: { activeExternal: 'anthropic', autoEnrichExternal: true },
    });
    const api = createBrowserAutoFixApi();
    expect(await api.load()).toMatchObject({
      enabled: true,
      downloadFolder: 'papers',
      useCrossref: true,
      external: 'anthropic',
    });
    await browser.storage.local.set({
      [LLM_CONFIG_STORAGE_KEY]: { activeExternal: 'anthropic', autoEnrichExternal: false },
    });
    expect((await api.load()).external).toBeNull();
    await api.save(false);
    expect((await browser.storage.local.get(AUTO_FIX_STORAGE_KEY))[AUTO_FIX_STORAGE_KEY]).toEqual({ enabled: false });
  });

  it('동기화 저장소 오류에는 기본 설정으로 복구한다', async () => {
    vi.spyOn(browser.storage.sync, 'get').mockRejectedValue(new Error('storage unavailable'));
    expect(await createBrowserAutoFixApi().load()).toMatchObject({
      enabled: false,
      downloadFolder: '',
      external: null,
    });
  });

  it('관련 로컬 변경과 모든 동기화 변경만 알리고 구독 해제한다', () => {
    const add = vi.spyOn(browser.storage.onChanged, 'addListener');
    const remove = vi.spyOn(browser.storage.onChanged, 'removeListener');
    const changed = vi.fn();
    const stop = createBrowserAutoFixApi().watch(changed);
    const listener = add.mock.calls[0]?.[0];
    expect(listener).toBeDefined();
    listener?.({ unrelated: { newValue: 1 } }, 'local');
    expect(changed).not.toHaveBeenCalled();
    listener?.({ [AUTO_FIX_STORAGE_KEY]: { newValue: true } }, 'local');
    listener?.({ unrelated: { newValue: 1 } }, 'sync');
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    expect(remove).toHaveBeenCalledWith(listener);
  });
});
