// @vitest-environment node
// 7.3(PLAN.md 16.3): docs/store/data-use.md가 코드와 어긋나지 않게 지킨다.
// - 네트워크를 부르는 곳이 정해진 세 군데뿐이다(새 전송 경로가 생기면 문서와 함께 고치게).
// - 코드의 저장소 키·IndexedDB 이름이 모두 문서에 있다.
// - 밖으로 보내는 기능은 기본 꺼짐이다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/core/config/settings';
import { parseAutoFixSettings } from '../../../src/core/library/auto-fix';
import { DEFAULT_LLM_CONFIG, parseLlmConfig } from '../../../src/core/llm/llm-config';

const root = path.resolve(import.meta.dirname, '../../..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(rel);
    return /\.(ts|tsx|js|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [rel] : [];
  });
}

/** 주석을 지운 소스(줄 주석과 블록 주석. 문자열 안의 //는 주소에만 있어 여기서는 상관없다) */
function code(file: string): string {
  return fs
    .readFileSync(path.join(root, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const files = sourceFiles('src');
const doc = fs.readFileSync(path.join(root, 'docs/store/data-use.md'), 'utf8');

describe('다루는 데이터와 외부 전송(7.3)', () => {
  it('네트워크를 부르는 곳은 같은 출처 상세 화면·Crossref·외부 AI 세 군데뿐이다', () => {
    // 전역 fetch를 부르거나 넘기는 곳, 그 밖의 전송 API
    const pattern =
      /(?<![.\w$])fetch\s*\(|\?\s*fetch\b|\b(?:globalThis|self|window)\.fetch\b|XMLHttpRequest|sendBeacon|new\s+WebSocket|new\s+EventSource|navigator\.connect/;
    const hits = files.filter((file) => pattern.test(code(file))).sort();
    expect(hits).toEqual(
      [
        'src/core/capture/paper-capture.ts',
        'src/core/llm/providers/external/http.ts',
        'src/core/net/crossref-fetch.ts',
      ].sort(),
    );
    expect(code('src/core/capture/paper-capture.ts')).toMatch(/parsed\.origin !== location\.origin/);
    expect(code('src/core/net/crossref-fetch.ts')).toMatch(/credentials: 'omit'/);
  });

  it('외부 AI 모델은 secureFetch로만 만든다', () => {
    const calls = files.flatMap((file) =>
      [...code(file).matchAll(/(?<!function )modelFor\(([^;]*?)\)\s*;/g)].map((m) => m[1]),
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const args of calls) expect(args).toMatch(/secureFetch\(/);
  });

  it('코드의 저장소 키와 IndexedDB 이름이 모두 문서에 있다', () => {
    const names = new Set<string>();
    for (const file of files) {
      for (const m of code(file).matchAll(/const\s+\w+(?:_KEY|_KEY_PREFIX|_DB_NAME)\s*=\s*'([^']+)'/g))
        names.add(String(m[1]).replace(/^(sync|local|session):/, ''));
    }
    expect(names.size).toBeGreaterThan(20);
    // 이름 뒤가 ` 또는 <(자리 표시)여야 한다: `vault`가 빠져도 `vaultUnlocked`로 통과하지 않게
    const missing = [...names].filter((name) => !doc.includes(`\`${name}\``) && !doc.includes(`\`${name}<`));
    expect(missing).toEqual([]);
  });

  it('밖으로 보내는 기능과 진단 기록은 기본 꺼짐이다', () => {
    expect(DEFAULT_SETTINGS.useCrossref).toBe(false);
    expect(DEFAULT_LLM_CONFIG.autoEnrichExternal).toBe(false);
    expect(DEFAULT_LLM_CONFIG.activeExternal).toBeNull();
    expect(parseLlmConfig(undefined)).toMatchObject({ autoEnrichExternal: false, activeExternal: null });
    expect(parseAutoFixSettings(undefined).enabled).toBe(false);
    expect(code('src/core/background/paper-background.ts')).toMatch(/let diagnosticsEnabled = false;/);
  });
});
