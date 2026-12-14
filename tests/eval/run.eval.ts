// LLM 서지 추출 평가 실행(PLAN.md 11.5, 5.3). 출시 빌드를 그대로 쓴다: 옵션 페이지에서 llm-run(extract-bib)을 보내
// 관문 → LlmClient → 내장 제공자 → 작업 후처리를 거친 결과를 채점한다.
//
//   pnpm build
//   EVAL_PROFILE=<시험용 프로필 폴더> pnpm eval:llm
//
// 환경 변수: EVAL_PROFILE(필수, 사용자 크롬 프로필 폴더는 거부), EVAL_CHROME(기본 macOS 크롬 경로), EVAL_EXT(기본 .output/chrome-mv3),
// EVAL_RUNS(기본 3, 실행마다 답이 달라서), EVAL_ONLY(사례 id 앞부분으로 거르기). 결과는 tests/eval/results/(git에서 뺀다).
// 외부 모델(5.9)은 아직 없다: 연결되면 EVAL_PREFER=external로 같은 세트를 돌린다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ExtractBibResult } from '../../src/core/llm/tasks/extract-bib';
import { assertTestProfile, launchEvalChrome } from './chrome';
import { EVAL_CASES, type EvalCase, type EvalGroup } from './dataset';
import { FIELDS, scoreCase, tally, type CaseScore } from './score';

const CHROME = process.env.EVAL_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const EXT = process.env.EVAL_EXT ?? '.output/chrome-mv3';
const RUNS = Number(process.env.EVAL_RUNS ?? 3);
const PREFER = process.env.EVAL_PREFER === 'external' ? 'external' : undefined;
/** 한 요청을 기다리는 상한. 넘으면 그 실행을 timeout 실패로 적고 다음으로 간다(멈추지 않게) */
const REQUEST_TIMEOUT_MS = 120_000;
const OUT_DIR = path.join('tests/eval/results');
const PROGRESS = path.join(OUT_DIR, 'progress.log');
const progress = (line: string) => fs.appendFileSync(PROGRESS, `${new Date().toISOString().slice(11, 19)} ${line}\n`);

interface RunRecord {
  id: string;
  run: number;
  ms: number;
  ok: boolean;
  reason?: string;
  provider?: string;
  value?: ExtractBibResult;
  score: CaseScore;
}

function pct(n: number, d: number): string {
  return d ? `${((100 * n) / d).toFixed(0)}%` : '—';
}

function summarize(records: RunRecord[], cases: EvalCase[], label: string): string[] {
  const scores = records.map((r) => r.score);
  const lines = [`### ${label} (사례 ${cases.length} × ${RUNS}회 = ${records.length})`, ''];
  lines.push('| 칸 | 맞음 | 틀림 | 빔 | 남음(정답 없음) | 반복 실행에서 판정 일치 |', '|---|---|---|---|---|---|');
  for (const field of FIELDS) {
    const t = tally(scores, field);
    const stable = cases.filter((c) => {
      const verdicts = new Set(records.filter((r) => r.id === c.id).map((r) => r.score.verdicts[field]));
      return verdicts.size === 1;
    }).length;
    lines.push(
      `| ${field} | ${pct(t.correct, t.total)} (${t.correct}/${t.total}) | ${pct(t.wrong, t.total)} | ${pct(t.missing, t.total)} | ${t.extra} | ${RUNS > 1 ? pct(stable, cases.length) : '—'} |`,
    );
  }
  const failed = records.filter((r) => !r.ok);
  const reasons = [...new Set(failed.map((r) => r.reason))].map(
    (reason) => `${reason} ${failed.filter((r) => r.reason === reason).length}`,
  );
  const ungrounded = records.flatMap((r) => r.value?.ungrounded ?? []);
  const ungroundedCount = Object.entries(
    ungrounded.reduce<Record<string, number>>((acc, field) => ({ ...acc, [field]: (acc[field] ?? 0) + 1 }), {}),
  ).map(([field, n]) => `${field} ${n}`);
  const times = records.map((r) => r.ms).sort((a, b) => a - b);
  lines.push(
    '',
    `- 실패한 실행: ${failed.length}${reasons.length ? ` (${reasons.join(', ')})` : ''}`,
    `- 대조에서 버린 칸(입력 글에 없는 값): ${ungroundedCount.join(', ') || '없음'}`,
    `- 시간: 중앙값 ${times[Math.floor(times.length / 2)] ?? 0}ms, 최대 ${times.at(-1) ?? 0}ms`,
  );
  const leaked = records.filter((r) => r.score.leaked.length);
  if (leaked.length)
    lines.push(
      `- 금지 값이 샌 실행: ${leaked.map((r) => `${r.id}#${r.run}(${r.score.leaked.join(', ')})`).join(', ')}`,
    );
  return lines;
}

it('LLM 서지 추출 평가', async () => {
  const profile = assertTestProfile(process.env.EVAL_PROFILE);
  expect(fs.existsSync(path.join(EXT, 'manifest.json')), `${EXT}에 빌드가 없다(pnpm build)`).toBe(true);
  const cases = EVAL_CASES.filter((c) => !process.env.EVAL_ONLY || c.id.startsWith(process.env.EVAL_ONLY));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(PROGRESS, '');
  progress(`시작: ${cases.length}건 × ${RUNS}회, 빌드 ${EXT}`);
  const chrome = await launchEvalChrome(CHROME, profile, EXT);
  progress(`크롬 ${chrome.version}`);
  const records: RunRecord[] = [];
  let status: { available: boolean; reason?: string };
  try {
    const readyBy = Date.now() + REQUEST_TIMEOUT_MS;
    for (;;) {
      status = await chrome.evaluate(`chrome.runtime.sendMessage({ type: 'llm-status' })`);
      if (PREFER || status?.available) break;
      // 시작 직후 이미 설치된 모델도 잠시 downloading으로 보인다. 이때 실행하면
      // 모델이 답하기도 전에 수십 건이 오답으로 집계된다.
      if (status?.reason !== 'downloading' || Date.now() >= readyBy) {
        throw new Error(`평가할 모델이 준비되지 않았습니다 (${status?.reason ?? 'no response'}).`);
      }
      progress('내장 모델 준비 대기');
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    console.log('llm-status', JSON.stringify(status));
    for (const c of cases) {
      for (let run = 1; run <= RUNS; run++) {
        const message = {
          type: 'llm-run',
          task: 'extract-bib',
          input: { text: c.text, url: c.url },
          ...(PREFER ? { prefer: PREFER } : {}),
        };
        const started = Date.now();
        const response = await chrome.evaluate(
          `Promise.race([chrome.runtime.sendMessage(${JSON.stringify(message)}), new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: 'timeout' }), ${REQUEST_TIMEOUT_MS}))])`,
        );
        const ms = Date.now() - started;
        const value = response?.ok ? (response.value as ExtractBibResult) : undefined;
        const score = scoreCase(c, value ?? null);
        records.push({
          id: c.id,
          run,
          ms,
          ok: Boolean(response?.ok),
          reason: response?.reason,
          provider: response?.provider,
          value,
          score,
        });
        const marks = FIELDS.map((f) => `${f}:${score.verdicts[f]}`).join(' ');
        progress(`${c.id}#${run} ${ms}ms ${response?.ok ? 'ok' : `FAIL ${response?.reason}`} ${marks}`);
        console.log(
          `${c.id}#${run} ${ms}ms ${response?.ok ? 'ok' : `FAIL ${response?.reason}`} ${marks}${score.leaked.length ? ` LEAK ${score.leaked}` : ''}`,
        );
      }
    }
  } finally {
    chrome.close();
  }

  const main = (c: EvalCase) => c.group !== 'adversarial' && !c.heldOut;
  const groups: [string, (c: EvalCase) => boolean][] = [
    ['전체(적대·보류 사례 제외)', main],
    ['한국어 자료(국내 논문·보고서)', (c) => main(c) && c.korean],
    ['그 밖의 자료(해외 논문)', (c) => main(c) && !c.korean],
    ...(['ko-paper', 'ko-report', 'intl-paper'] as EvalGroup[]).map(
      (group) => [group, (c: EvalCase) => main(c) && c.group === group] as [string, (c: EvalCase) => boolean],
    ),
    ['보류 사례(후처리를 고칠 때 보지 않은 8건)', (c) => Boolean(c.heldOut)],
    ['adversarial', (c) => c.group === 'adversarial'],
  ];
  const date = new Date().toISOString();
  const lines = [
    `# LLM 서지 추출 평가 (${date})`,
    '',
    `- 크롬: ${chrome.version} · 기기: ${os.cpus()[0]?.model ?? '?'}, RAM ${Math.round(os.totalmem() / 2 ** 30)}GB, ${os.platform()} ${os.release()}`,
    `- llm-status: ${JSON.stringify(status)} · 제공자 선택: ${PREFER ?? 'default'} · 실행 ${RUNS}회`,
    '',
  ];
  for (const [label, filter] of groups) {
    const groupCases = cases.filter(filter);
    if (!groupCases.length) continue;
    lines.push(
      ...summarize(
        records.filter((r) => groupCases.some((c) => c.id === r.id)),
        groupCases,
        label,
      ),
      '',
    );
  }
  const stem = path.join(OUT_DIR, `extract-bib-${date.replace(/[:.]/g, '-')}`);
  fs.writeFileSync(`${stem}.md`, lines.join('\n'));
  fs.writeFileSync(`${stem}.json`, JSON.stringify({ date, chrome: chrome.version, status, records }, null, 2));
  console.log(`\n${lines.join('\n')}\n\n결과: ${stem}.md`);
  expect(records.length).toBe(cases.length * RUNS);
});
