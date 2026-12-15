// 3.9(PLAN.md 9.5): 테마 적용, OS 설정 따라가기, 깜빡임 방지 스크립트, 두 테마의 대비.
import fs from 'node:fs';
import themeInit from '../entrypoints/theme-init';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSettings } from '../core/config/settings';
import { applyTheme, cacheTheme, resolveTheme, setThemeSetting, THEME_CACHE_KEY } from './theme';

function mockMatchMedia(initial: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    matches: initial,
    addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
  };
  vi.stubGlobal('matchMedia', () => media);
  window.matchMedia = (() => media) as unknown as typeof window.matchMedia;
  return {
    set(next: boolean) {
      media.matches = next;
      listeners.forEach((fn) => fn());
    },
    listeners,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
  localStorage.clear();
});

describe('theme', () => {
  it('resolveTheme', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('system이면 OS 설정이 바뀔 때 따라가고, 끊으면 멈춘다', () => {
    const media = mockMatchMedia(false);
    const stop = applyTheme('system');
    expect(document.documentElement.dataset.theme).toBe('light');
    media.set(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    stop();
    expect(media.listeners.size).toBe(0);
  });

  it('light·dark를 고르면 OS 설정을 보지 않는다', () => {
    const media = mockMatchMedia(true);
    applyTheme('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(media.listeners.size).toBe(0);
  });

  it('localStorage에는 테마 값 하나만 둔다, 쓸 수 없으면 조용히 넘어간다', () => {
    cacheTheme('dark');
    expect({ ...localStorage }).toEqual({ [THEME_CACHE_KEY]: 'dark' });
    expect(() =>
      cacheTheme('dark', {
        setItem: () => {
          throw new Error('blocked');
        },
      }),
    ).not.toThrow();
  });

  it('설정을 바꾸면 저장소와 localStorage 양쪽에 쓴다', async () => {
    await setThemeSetting('dark');
    expect((await readSettings()).theme).toBe('dark');
    expect(localStorage.getItem(THEME_CACHE_KEY)).toBe('dark');
  });
});

describe('theme-init', () => {
  const run = themeInit.main;
  it('복사해 둔 값으로 그리기 전에 테마를 정한다', () => {
    mockMatchMedia(false);
    localStorage.setItem('theme', 'dark');
    run();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
  it('값이 없거나 system이면 OS 설정을 따른다', () => {
    mockMatchMedia(true);
    run();
    expect(document.documentElement.dataset.theme).toBe('dark');
    localStorage.setItem('theme', 'light');
    run();
    expect(document.documentElement.dataset.theme).toBe('light');
  });
  it('저장소 접근이 차단되어도 OS 설정을 따른다', () => {
    mockMatchMedia(true);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
    });
    run();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});

// ── WCAG 대비(본문 글자 4.5:1) ──
const css = fs.readFileSync('src/ui/styles/app.css', 'utf8');
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]]));
}
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
const PAIRS: Array<[string, string]> = [
  ['text', 'surface'],
  ['text', 'surface-raised'],
  ['text', 'surface-sunken'],
  ['text-muted', 'surface'],
  ['text-muted', 'surface-raised'],
  ['text-muted', 'surface-sunken'],
  ['primary', 'surface'],
  ['primary', 'surface-raised'],
  ['primary', 'primary-soft'],
  ['primary-contrast', 'primary'],
  ['primary-contrast', 'primary-hover'],
  ['primary-contrast', 'danger'],
  ['accent', 'accent-soft'],
  ['accent', 'surface'],
  ['danger', 'surface'],
  ['danger', 'surface-raised'],
  ['danger', 'danger-soft'],
];

describe('contrast (WCAG AA 4.5:1)', () => {
  for (const [theme, selector] of [
    ['light', ':root'],
    ['dark', "[data-theme='dark']"],
  ] as const) {
    const vars = block(selector);
    it(`${theme}: 모든 토큰이 정의돼 있다`, () => {
      expect(Object.keys(vars).sort()).toEqual(Object.keys(block(':root')).sort());
    });
    it(`${theme}: 모든 색상 토큰이 무채색이다`, () => {
      for (const [name, hex] of Object.entries(vars)) {
        expect(hex, name).toMatch(/^#([0-9a-f]{2})\1\1$/i);
      }
    });
    for (const [fg, bg] of PAIRS) {
      it(`${theme}: ${fg} on ${bg}`, () => {
        const ratio = contrast(vars[fg] as string, vars[bg] as string);
        expect(ratio, `${vars[fg]} on ${vars[bg]} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

it('고정 테마도 안전하게 구독을 해제하며 저장소 접근이 막혀도 적용된다', () => {
  const stop = applyTheme('dark');
  stop();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: undefined });
    expect(() => cacheTheme('dark')).not.toThrow();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    expect(() => cacheTheme('dark')).not.toThrow();
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
