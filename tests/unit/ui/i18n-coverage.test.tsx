// 4.12(PLAN.md 10.5): 화면 문자열이 코드에 하드코딩되지 않는다.
// 1) 소스 검사: src/ui·src/entrypoints의 코드(주석 제외)에 한글이 없다. 화면 문자열이 아닌 줄(페이지 글자를 거르는 규칙, 견본
//    서지)은 줄 끝에 i18n-exempt를 단다.
// 2) 화면 검사: 화면 언어가 en이면 팝업·옵션 화면에 한글이 없다(코어에서 오는 이름표·내장 양식 이름까지 본다).
//    사용자가 읽는 실제 서지는 뺀다.
// 3) 출력은 화면 언어를 따르지 않는다: 파일명·인용문은 양식의 출력 로케일을 따른다.
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/core/config/settings';
import { BUILTIN_PAPER_PRESETS, BUILTIN_PRESETS } from '../../../src/core/format/presets';
import type { ActiveTab, PaperInfo, PopupApi } from '../../../src/ui/popup/api';
import { App } from '../../../src/ui/popup/App';
import { paperCitation, paperFilenamePreview } from '../../../src/ui/popup/format';
import { OptionsApp } from '../../../src/ui/options/OptionsApp';
import { builtinPresetKey, presetDisplayName } from '../../../src/ui/preset-names';
import { chromeMessages, useUiLanguage } from '../../helpers/fake-i18n';

afterEach(cleanup);

const HANGUL = /[가-힣]/;

function codeLines(file: string): Array<[number, string]> {
  const text = fs.readFileSync(file, 'utf8');
  // 블록 주석·JSX 주석·HTML 주석을 줄 수를 지키며 지운다.
  const blanked = text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  return blanked
    .split('\n')
    .map((line, i) => [i + 1, line] as [number, string])
    .filter(([, line]) => !/i18n-exempt/.test(line))
    .map(([n, line]) => [n, line.replace(/(^|[^:'"`])\/\/.*$/, '$1')] as [number, string]);
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : /\.(tsx?|html)$/.test(entry.name) ? [full] : [];
  });
}

describe('소스 검사', () => {
  it('src/ui·src/entrypoints의 코드에 한글 문자열이 없다(주석·i18n-exempt 줄 제외)', () => {
    const found = ['src/ui', 'src/entrypoints'].flatMap(walk).flatMap((file) =>
      codeLines(file)
        .filter(([, line]) => HANGUL.test(line))
        .map(([n, line]) => `${file}:${n}: ${line.trim()}`),
    );
    expect(found).toEqual([]);
  });
});

describe('내장 양식 이름', () => {
  it('모든 내장 양식에 화면 이름 키가 있고, 한국어 화면 이름은 저장된 이름과 같다', () => {
    for (const preset of BUILTIN_PRESETS) {
      const key = builtinPresetKey(preset.id);
      expect(key, preset.id).toBeTruthy();
      expect(chromeMessages('ko')[(key as string).replace(/\./g, '_')]?.message, preset.id).toBe(preset.name);
      expect(presetDisplayName(preset)).toBe(preset.name);
    }
  });
  it('사용자 양식은 지은 이름 그대로', () => {
    useUiLanguage('en');
    expect(presetDisplayName({ id: 'user:x', name: '내 양식 이름' })).toBe('내 양식 이름');
    expect(presetDisplayName(BUILTIN_PAPER_PRESETS[0]!)).toBe('Default format');
  });
});

const TAB: ActiveTab = { id: 22, url: 'https://journal.example.org/article/1' };
const PAPER: PaperInfo = {
  original: { authors: ['Jane Doe'], titleMain: 'A Study', journalName: 'Journal', year: '2024', source: 'unknown' },
  edits: {},
  sources: { authors: 'page', titleMain: 'page', journalName: 'page', year: 'page' },
  pageUrl: TAB.url as string,
  paperKey: 'title:astudy',
  academic: true,
};
function fakeApi(): PopupApi {
  return {
    activeTab: vi.fn(async () => TAB),
    paperInfo: vi.fn(async () => structuredClone(PAPER)),
    saveEdits: vi.fn(async () => true),
    llmStatus: vi.fn(async () => ({ available: false, reason: 'unsupported-language' })),
    requestPermission: vi.fn(async () => true),
    unlockVault: vi.fn(async () => true),
    estimateBib: vi.fn(async () => ({ ok: false, reason: 'not-configured' })),
    saveEstimate: vi.fn(async () => true),
    learnState: vi.fn(async () => ({ access: 'learnable' as const, learned: true })),
    learnSite: vi.fn(async () => ({ ok: false as const, reason: 'error' as const })),
    saveLearned: vi.fn(async () => true),
    reportInfo: vi.fn(async () => null),
    copyText: vi.fn(async () => true),
    saveViewerPdf: vi.fn(async () => true),
    saveTextFile: vi.fn(async () => true),
    openOptions: vi.fn(),
  } as never;
}

/** 화면 글자에서 사용자 데이터(입력칸·출력칸 값)를 뺀 것. textContent는 입력칸의 값을 담지 않는다. */
const visibleText = (root: HTMLElement) => root.textContent ?? '';

describe('화면 검사(en)', () => {
  it('팝업 세 화면에 한글이 없다', async () => {
    useUiLanguage('en');
    render(<App api={fakeApi()} />);
    await screen.findByRole('tab', { name: 'Paper' });
    await waitFor(() => expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('A Study'));
    const texts = [visibleText(document.body)];
    // 속성으로만 보이는 글자(aria-label·title·placeholder)도 본다.
    const attributes = () =>
      [...document.querySelectorAll('[aria-label],[title],[placeholder]')]
        .flatMap((el) => ['aria-label', 'title', 'placeholder'].map((name) => el.getAttribute(name) ?? ''))
        .join(' ');
    texts.push(attributes());
    await userEvent.click(screen.getByRole('tab', { name: 'Report' }));
    await screen.findByText(/not a report detail page/);
    texts.push(visibleText(document.body), attributes());
    await userEvent.click(screen.getByRole('tab', { name: /^Site/ }));
    await screen.findByText(/not on the supported list/);
    texts.push(visibleText(document.body), attributes());
    const hangul = texts
      .join('\n')
      .split('\n')
      .filter((line) => HANGUL.test(line));
    expect(hangul).toEqual([]);
  });

  it('옵션 세 화면에 견본까지 한글이 없다', async () => {
    useUiLanguage('en');
    render(<OptionsApp />);
    await screen.findByRole('tab', { name: 'Formats' });
    const screenText = () => {
      const body = document.body;
      const attrs = [...body.querySelectorAll('[aria-label],[title],[placeholder]')]
        .flatMap((el) => ['aria-label', 'title', 'placeholder'].map((name) => el.getAttribute(name) ?? ''))
        .join(' ');
      return `${body.textContent ?? ''}\n${attrs}`;
    };
    const texts = [screenText()];
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate and edit' }));
    texts.push(screenText());
    await userEvent.click(screen.getByRole('tab', { name: 'General' }));
    await screen.findByText('Theme');
    texts.push(screenText());
    await userEvent.click(screen.getByRole('tab', { name: 'Sites' }));
    await screen.findByText('Allow a site');
    texts.push(screenText());
    const hangul = texts
      .join('\n')
      .split('\n')
      .filter((line) => HANGUL.test(line));
    expect(hangul).toEqual([]);
  });
});

describe('출력은 화면 언어를 따르지 않는다', () => {
  it('한국어 논문의 파일명·인용문은 화면 언어가 en이어도 같다', () => {
    const meta = { authors: ['홍길동'], titleMain: '논문 제목', journalName: '학술지', year: '2025', source: 'RISS' };
    const preset = BUILTIN_PAPER_PRESETS[0]!;
    const ko = [paperFilenamePreview(meta, preset, DEFAULT_SETTINGS, 235), paperCitation(meta, preset)];
    useUiLanguage('en');
    expect([paperFilenamePreview(meta, preset, DEFAULT_SETTINGS, 235), paperCitation(meta, preset)]).toEqual(ko);
    expect(ko[0]).toBe('홍길동, 2025, 「논문 제목」, 『학술지』.pdf');
  });
});

describe('미리보기 견본 이름표', () => {
  it('견본 이름표는 화면 언어로', async () => {
    useUiLanguage('en');
    render(<OptionsApp />);
    const region = await screen.findByRole('region', { name: 'Preview' });
    expect(within(region).getByText('Journal article')).toBeTruthy();
    expect(region.textContent).toContain('Readers and Modern Literature');
    expect(region.textContent).toContain('Westbridge University');
    await userEvent.click(screen.getByText('Reference style'));
    expect(region.textContent).toContain('Willow Creek Excavation Report');
    expect(region.textContent).not.toMatch(HANGUL);
  });
});
