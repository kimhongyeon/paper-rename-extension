// 5.1(PLAN.md 11.2): 다운로드 파일명 결정 경로와 콘텐츠 스크립트 쪽 코드는 LLM 코드를 가져오지 않는다.
// LLM은 엔트리포인트(background.ts)가 백그라운드의 LLM 쪽(core/background/llm-background)으로만 잇는다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => path.join(dir, file));

describe('LLM 코드의 경계', () => {
  const guarded = [
    'src/core/download',
    'src/core/capture',
    'src/core/match',
    'src/core/extract',
    'src/core/sites',
    'src/core/format',
    'src/core/model',
  ].flatMap(files);
  it.each(guarded)('%s는 core/llm을 가져오지 않는다', (file) => {
    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/from ['"][^'"]*\/llm\//);
  });

  it('다운로드 결정(start.ts·두 백그라운드)도 core/llm을 가져오지 않는다', () => {
    for (const file of ['start.ts', 'paper-background.ts', 'report-background.ts'])
      expect(fs.readFileSync(`src/core/background/${file}`, 'utf8')).not.toMatch(/from ['"][^'"]*\/llm\//);
  });
});

describe('한국어 스위치는 하나다(5.2b, PLAN.md 11.4.1)', () => {
  it('BUILTIN_KOREAN_ENABLED·isKoreanText는 config·language와 내장 제공자에서만 쓴다', () => {
    const users = files('src')
      .filter((file) => /BUILTIN_KOREAN_ENABLED|isKoreanText/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => file.split(path.sep).join('/'))
      .sort();
    expect(users).toEqual([
      'src/core/llm/config.ts',
      'src/core/llm/language.ts',
      'src/core/llm/providers/chrome-builtin.ts',
    ]);
  });
});
