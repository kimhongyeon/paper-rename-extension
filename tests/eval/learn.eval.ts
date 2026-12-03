// 사이트 학습 평가(PLAN.md 11.6의 2, 5.5). 실제 내장 모델로 사이트의 한 페이지(A)에서 규칙을 배우고, 같은 사이트의 다른
// 페이지(B)에서 그 규칙으로 읽은 값을 B의 정답과 견준다(이 페이지에만 맞는 규칙을 배우면 B에서 틀린다).
// 흐름은 제품과 같다: 개요(learn-outline) → llm-run(learn-adapter, 관문·LlmClient·후처리) → 번호로 규칙 만들기 → 추출.
//
//   pnpm build
//   EVAL_PROFILE=<시험용 프로필 폴더> pnpm eval:llm tests/eval/learn.eval.ts
import fs from 'node:fs';
import path from 'node:path';
import { Window } from 'happy-dom';
import { expect, it } from 'vitest';
import { buildLearnedAdapter, buildOutline } from '../../src/core/capture/learn-outline';
import { extractPaperMetadata } from '../../src/core/extract/paper-document';
import { picksOf, type LearnAdapterOutput } from '../../src/core/llm/tasks/learn-adapter';
import { setPageUserAdapter } from '../../src/core/sites/user-adapter-store';
import { assertTestProfile, launchEvalChrome } from './chrome';

const CHROME = process.env.EVAL_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const EXT = process.env.EVAL_EXT ?? '.output/chrome-mv3';
const RUNS = Number(process.env.EVAL_RUNS ?? 3);
const REQUEST_TIMEOUT_MS = 120_000;

interface LearnCase {
  id: string;
  host: string;
  learnOn: string;
  readOn: string;
  /** B에서 읽어야 할 값(논문 메타데이터 이름) */
  expected: Record<string, unknown>;
}

const CASES: LearnCase[] = [
  {
    id: 'journal-table',
    host: 'journal.hanbit.example.org',
    learnOn: 'journal-a',
    readOn: 'journal-b',
    expected: {
      titleMain: '고려 시대 사찰 기와의 편년 연구',
      authors: ['박지훈'],
      journalName: '한빛사학',
      year: '2023',
      volume: '14',
      issue: '1',
    },
  },
  {
    id: 'press-dl',
    host: 'press.northfield.example.org',
    learnOn: 'press-a',
    readOn: 'press-b',
    expected: {
      titleMain: 'Iron smelting debris from a hillfort ditch',
      authors: ['Marcus Lindqvist'],
      journalName: 'Upland Archaeology Review',
      year: '2022',
      volume: '21',
      issue: '1',
    },
  },
];

// 평가는 node 환경에서 돈다(happy-dom 환경에서는 크롬 디버깅 포트에 붙지 못했다). 문서만 happy-dom으로 만든다.
const window = new Window();
const page = (name: string) =>
  new window.DOMParser().parseFromString(
    fs.readFileSync(`tests/fixtures/learn/${name}.html`, 'utf8'),
    'text/html',
  ) as unknown as Document;

it('한 페이지에서 배운 규칙으로 같은 사이트의 다른 페이지를 읽는다', async () => {
  const chrome = await launchEvalChrome(CHROME, assertTestProfile(process.env.EVAL_PROFILE), EXT);
  const lines: string[] = [`# 사이트 학습 평가 (${chrome.version}, 사례 ${CASES.length} × ${RUNS}회)`, ''];
  try {
    for (const testCase of CASES) {
      for (let run = 1; run <= RUNS; run++) {
        const a = page(testCase.learnOn);
        const outline = buildOutline(a);
        const started = Date.now();
        const message = {
          type: 'llm-run',
          task: 'learn-adapter',
          input: { outline: outline.text, url: `https://${testCase.host}/article/view` },
        };
        const response = (await chrome.evaluate(
          `Promise.race([chrome.runtime.sendMessage(${JSON.stringify(message)}), new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: 'timeout' }), ${REQUEST_TIMEOUT_MS}))])`,
        )) as { ok: boolean; value?: LearnAdapterOutput; reason?: string };
        const ms = Date.now() - started;
        if (!response?.ok || !response.value) {
          lines.push(`- ${testCase.id} #${run}: 실패 ${response?.reason} (${ms}ms)`);
          continue;
        }
        const built = buildLearnedAdapter(a, outline, picksOf(response.value));
        if (!built.ok) {
          lines.push(
            `- ${testCase.id} #${run}: 규칙 없음 ${built.reason} picks=${JSON.stringify(picksOf(response.value))} (${ms}ms)`,
          );
          continue;
        }
        setPageUserAdapter(testCase.host, built.adapter);
        const read = extractPaperMetadata(
          page(testCase.readOn),
          `https://${testCase.host}/article/view?id=2`,
        ) as Record<string, unknown>;
        setPageUserAdapter('', null);
        const verdicts = Object.entries(testCase.expected).map(
          ([field, want]) =>
            `${field} ${JSON.stringify(read[field]) === JSON.stringify(want) ? '맞음' : `틀림(${JSON.stringify(read[field])})`}`,
        );
        lines.push(`- ${testCase.id} #${run} (${ms}ms): ${verdicts.join(', ')}`);
        lines.push(`  규칙: ${JSON.stringify(built.adapter)}`);
      }
    }
  } finally {
    chrome.close();
  }
  const out = path.join('tests/eval/results', `learn-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));
  expect(lines.length).toBeGreaterThan(2);
});
