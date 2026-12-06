// @vitest-environment node
// 7.2(PLAN.md 16.2): zod가 문자열로 함수를 만들지 않게(jitless) 하고, zod를 쓰는 진입점이 그것을 맨 먼저 불러온다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { documentParams } from '../../../src/core/pdf/reader';

const root = path.resolve(import.meta.dirname, '../../..');

describe('원격 코드 없음(7.2)', () => {
  it('zod-jitless를 불러오면 zod의 jitless가 켜진다', async () => {
    z.config({ jitless: false });
    await import('../../../src/core/config/zod-jitless');
    expect(z.config().jitless).toBe(true);
  });

  it.each([
    ['src/entrypoints/background.ts', '../core/config/zod-jitless'],
    ['src/entrypoints/offscreen/main.ts', '../../core/config/zod-jitless'],
    ['src/entrypoints/options/main.tsx', '../../core/config/zod-jitless'],
    ['src/entrypoints/popup/main.tsx', '../../core/config/zod-jitless'],
  ])('%s의 첫 import가 zod-jitless다', (file, spec) => {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    expect(text.match(/^import .*$/m)?.[0]).toBe(`import '${spec}';`);
  });

  it('pdf.js 문서 열기에서 WebAssembly를 쓰지 않는다(PDF 안의 함수를 wasm으로 컴파일하지 않게)', () => {
    expect(documentParams(new Uint8Array([1]), {})).toMatchObject({ useWasm: false });
  });
});
