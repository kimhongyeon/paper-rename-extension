// 2.10(PLAN.md S8.2): 일회성 추출 주입.
import { describe, expect, it, vi } from 'vitest';
import { CONTENT_SCRIPT_FILE } from '../../../src/core/sites/allowed-registration';
import { injectContentScript } from '../../../src/core/ui/one-shot';

describe('injectContentScript', () => {
  it('콘텐츠 스크립트 파일을 탭의 최상위 프레임에 넣는다', async () => {
    const executeScript = vi.fn(async () => []);
    expect(await injectContentScript({ scripting: { executeScript } }, 7)).toBe(true);
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: [CONTENT_SCRIPT_FILE] });
  });

  it('넣을 수 없는 탭이나 scripting이 없으면 false', async () => {
    const executeScript = vi.fn(async () => {
      throw new Error('Cannot access a chrome:// URL');
    });
    expect(await injectContentScript({ scripting: { executeScript } }, 7)).toBe(false);
    expect(await injectContentScript({}, 7)).toBe(false);
    expect(await injectContentScript({ scripting: { executeScript } }, Number.NaN)).toBe(false);
  });
});
