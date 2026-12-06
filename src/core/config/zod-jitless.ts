// 7.2(PLAN.md 16.2): zod 4는 객체 검사를 빠르게 하려고 문자열로 함수를 만들 수 있는지(new Function) 먼저 시험하고, 되면 쓴다.
// 확장의 CSP가 eval을 막아 실제로 쓰이지는 않지만, 시험 자체가 CSP 위반(EvalError)을 낸다. jitless로 시험도 하지 않게 한다.
// zod를 쓰는 확장 화면·백그라운드의 진입점이 맨 먼저 불러온다(tests/unit/config/zod-jitless.test.ts가 확인).
import { z } from 'zod';

z.config({ jitless: true });
