// LLM 평가 실행(PLAN.md 11.5, 5.3). pnpm check(vitest.config.ts)와 따로 돈다: 실제 크롬과 내장 모델이 있어야 한다.
import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: 'node',
    include: ['tests/eval/**/*.eval.ts'],
    testTimeout: 3 * 60 * 60 * 1000,
    hookTimeout: 120 * 1000,
  },
});
