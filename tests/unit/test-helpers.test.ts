import { describe, expect, it } from 'vitest';
import { browser } from 'wxt/browser';
import { downloadItem, emitDetermining, fakeDownloads, setPlatform } from '../helpers/fake-extras';

describe('테스트 헬퍼', () => {
  it('storage의 sync·local·session은 서로 다른 저장소다', async () => {
    await browser.storage.sync.set({ k: 'sync' });
    await browser.storage.local.set({ k: 'local' });
    await browser.storage.session.set({ k: 'session' });
    expect(await browser.storage.sync.get('k')).toEqual({ k: 'sync' });
    expect(await browser.storage.local.get('k')).toEqual({ k: 'local' });
    expect(await browser.storage.session.get('k')).toEqual({ k: 'session' });
  });

  it('onDeterminingFilename에 비동기로 제안한 이름을 돌려받는다', async () => {
    browser.downloads.onDeterminingFilename.addListener((_item, suggest) => {
      setTimeout(() => suggest({ filename: 'a.pdf', conflictAction: 'uniquify' }), 5);
      return true;
    });
    const result = await emitDetermining(downloadItem());
    expect(result).toEqual({ suggestion: { filename: 'a.pdf', conflictAction: 'uniquify' }, timedOut: false });
  });

  it('suggest를 인자 없이 부르면 제안 없음이다', async () => {
    browser.downloads.onDeterminingFilename.addListener((_item, suggest) => {
      suggest();
    });
    expect(await emitDetermining(downloadItem())).toEqual({ suggestion: undefined, timedOut: false });
  });

  it('suggest가 불리지 않으면 시간 초과를 알린다', async () => {
    browser.downloads.onDeterminingFilename.addListener(() => true);
    expect(await emitDetermining(downloadItem(), 20)).toEqual({ suggestion: undefined, timedOut: true });
  });

  it('downloads 함수 호출이 기록되고 테스트마다 초기화된다', async () => {
    expect(fakeDownloads().cancel).not.toHaveBeenCalled();
    await browser.downloads.cancel(3);
    expect(fakeDownloads().cancel).toHaveBeenCalledWith(3);
  });

  it('navigator.platform을 바꿀 수 있고 기본값은 Win32다', () => {
    expect(navigator.platform).toBe('Win32');
    setPlatform('MacIntel');
    expect(navigator.platform).toBe('MacIntel');
  });
});
