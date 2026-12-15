import { describe, expect, it } from 'vitest';
import { browser } from 'wxt/browser';
import {
  createFakeEvent,
  downloadItem,
  emitDetermining,
  fakeDownloads,
  fakePermissions,
  fakeScripting,
  setPlatform,
} from './fake-extras';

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

  it('이미 결정된 다운로드에 두 번째 파일명을 제안하면 오류를 알린다', async () => {
    let suggestAgain: (() => void) | undefined;
    browser.downloads.onDeterminingFilename.addListener((_item, suggest) => {
      suggest({ filename: 'first.pdf' });
      suggestAgain = () => suggest({ filename: 'second.pdf' });
    });
    expect(await emitDetermining(downloadItem())).toEqual({ suggestion: { filename: 'first.pdf' }, timedOut: false });
    expect(suggestAgain).toThrow('suggest가 두 번');
  });

  it('suggest가 불리지 않으면 시간 초과를 알린다', async () => {
    let lateSuggestion: (() => void) | undefined;
    browser.downloads.onDeterminingFilename.addListener((_item, suggest) => {
      lateSuggestion = () => suggest({ filename: 'late.pdf' });
      return true;
    });
    expect(await emitDetermining(downloadItem(), 20)).toEqual({ suggestion: undefined, timedOut: true });
    expect(lateSuggestion).toThrow('suggest가 두 번');
  });

  it('downloads 함수 호출이 기록되고 테스트마다 초기화된다', async () => {
    expect(fakeDownloads().cancel).not.toHaveBeenCalled();
    await browser.downloads.cancel(3);
    expect(fakeDownloads().cancel).toHaveBeenCalledWith(3);
    expect(await browser.downloads.download({ url: 'https://example.test/file.pdf' })).toBe(1);
    expect(await browser.downloads.search({})).toEqual([]);
    expect(await browser.downloads.erase({ id: 1 })).toEqual([]);
    await browser.downloads.removeFile(1);
    expect(fakeDownloads().removeFile).toHaveBeenCalledWith(1);
  });

  it('navigator.platform을 바꿀 수 있고 기본값은 Win32다', () => {
    expect(navigator.platform).toBe('Win32');
    setPlatform('MacIntel');
    expect(navigator.platform).toBe('MacIntel');
  });

  it('이벤트 구독은 중복되지 않고 해제한 리스너는 더 이상 호출하지 않는다', () => {
    const event = createFakeEvent<[number], number>();
    const listener = (value: number) => value * 2;
    expect(event.hasListeners()).toBe(false);
    event.addListener(listener);
    event.addListener(listener);
    expect(event.hasListener(listener)).toBe(true);
    expect(event.trigger(3)).toEqual([6]);
    event.removeListener(listener);
    expect(event.hasListener(listener)).toBe(false);
    expect(event.hasListeners()).toBe(false);
  });

  it('권한 변경은 실제로 바뀐 출처만 알리고 빈 요청은 허용한다', async () => {
    const permissions = fakePermissions();
    const added: unknown[] = [];
    const removed: unknown[] = [];
    permissions.onAdded.addListener((value) => added.push(value));
    permissions.onRemoved.addListener((value) => removed.push(value));
    expect(await permissions.contains({})).toBe(true);
    expect(await permissions.request({})).toBe(true);
    expect(await permissions.remove({})).toBe(true);
    expect(await permissions.request({ origins: ['https://one.example/*'] })).toBe(true);
    permissions.grant(['https://one.example/*', 'https://two.example/*']);
    expect(await permissions.contains({ origins: ['https://one.example/*', 'https://two.example/*'] })).toBe(true);
    expect(added).toEqual([{ origins: ['https://one.example/*'] }, { origins: ['https://two.example/*'] }]);
    expect(await permissions.remove({ origins: ['https://one.example/*', 'https://missing.example/*'] })).toBe(true);
    expect(removed).toEqual([{ origins: ['https://one.example/*'] }]);
    expect(await permissions.contains({ origins: ['https://one.example/*'] })).toBe(false);
  });

  it('등록 스크립트를 ID로 조회하고 중복을 거절하며 선택 또는 전체 삭제한다', async () => {
    const scripting = fakeScripting();
    await scripting.registerContentScripts([{ id: 'first', matches: ['https://one.example/*'] }, { id: 'second' }]);
    expect(await scripting.getRegisteredContentScripts({ ids: ['first'] })).toEqual([
      { id: 'first', matches: ['https://one.example/*'] },
    ]);
    await expect(scripting.registerContentScripts([{ id: 'first' }])).rejects.toThrow('Duplicate script ID');
    await scripting.unregisterContentScripts({ ids: ['first'] });
    expect((await scripting.getRegisteredContentScripts()).map((script) => script.id)).toEqual(['second']);
    await scripting.unregisterContentScripts();
    expect(await scripting.getRegisteredContentScripts()).toEqual([]);
    expect(await scripting.executeScript()).toEqual([]);
  });

  it('파일명 결정 리스너가 하나가 아니면 시험 설정 오류를 알린다', () => {
    expect(() => emitDetermining(downloadItem())).toThrow('0개');
    fakeDownloads().onDeterminingFilename.addListener(() => {});
    fakeDownloads().onDeterminingFilename.addListener(() => {});
    expect(() => emitDetermining(downloadItem())).toThrow('2개');
  });
});
