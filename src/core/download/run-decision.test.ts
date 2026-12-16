import { afterEach, describe, expect, it, vi } from 'vitest';
import { runDecision, runDecisionWithCallback } from './run-decision';
import { validSuggestion } from './suggestion';

describe('validSuggestion', () => {
  it('정상 제안은 그대로 통과하고 충돌 처리 기본값은 uniquify다', () => {
    expect(validSuggestion({ filename: '논문/2025/홍길동, 2025, 제목.pdf' })).toEqual({
      filename: '논문/2025/홍길동, 2025, 제목.pdf',
      conflictAction: 'uniquify',
    });
    expect(validSuggestion({ filename: 'a.pdf', conflictAction: 'overwrite' })?.conflictAction).toBe('overwrite');
    expect(validSuggestion({ filename: 'a.pdf', conflictAction: 'bogus' })?.conflictAction).toBe('uniquify');
  });

  it.each([
    ['빈 값', undefined],
    ['문자열', 'a.pdf'],
    ['빈 파일명', { filename: '' }],
    ['공백 파일명', { filename: '   ' }],
    ['문자열이 아닌 파일명', { filename: ['a.pdf'] }],
    ['상위 폴더 탈출', { filename: '../a.pdf' }],
    ['중간의 상위 폴더 조각', { filename: 'a/../b.pdf' }],
    ['역슬래시 상위 폴더', { filename: 'a\\..\\b.pdf' }],
    ['절대 경로', { filename: '/etc/a.pdf' }],
    ['역슬래시 절대 경로', { filename: '\\a.pdf' }],
    ['제어 문자', { filename: 'a\u0001.pdf' }],
    ['예약 문자', { filename: 'a:b.pdf' }],
    ['400자 초과', { filename: 'a'.repeat(401) }],
  ])('%s은 거부한다', (_name, value) => {
    expect(validSuggestion(value)).toBeNull();
  });

  it('점 두 개가 이름의 일부면 거부하지 않는다', () => {
    expect(validSuggestion({ filename: 'a..b.pdf' })).not.toBeNull();
  });
});

describe('runDecision', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('결정 결과를 검사해서 돌려준다', async () => {
    await expect(runDecision((_i, done) => done({ filename: 'a.pdf' }), {})).resolves.toEqual({
      filename: 'a.pdf',
      conflictAction: 'uniquify',
    });
    await expect(runDecision((_i, done) => done({ filename: '../a.pdf' }), {})).resolves.toBeUndefined();
    await expect(runDecision((_i, done) => done(), {})).resolves.toBeUndefined();
  });

  it('결정 함수가 예외를 던지면 제안 없음', async () => {
    await expect(
      runDecision(() => {
        throw new Error('boom');
      }, {}),
    ).resolves.toBeUndefined();
  });

  it('상한 시간 안에 답이 없으면 제안 없음', async () => {
    vi.useFakeTimers();
    const pending = runDecision(() => {}, {}, 3800);
    vi.advanceTimersByTime(3800);
    await expect(pending).resolves.toBeUndefined();
  });

  it('콜백이 여러 번 불려도 처음 값만 쓴다', async () => {
    await expect(
      runDecision((_i, done) => {
        done({ filename: 'first.pdf' });
        done({ filename: 'second.pdf' });
      }, {}),
    ).resolves.toMatchObject({ filename: 'first.pdf' });
  });
});

describe('runDecisionWithCallback', () => {
  it('결정 함수가 같은 틱에 답하면 콜백도 같은 틱에 불린다', () => {
    let received: unknown = 'untouched';
    runDecisionWithCallback(
      (_i, done) => done({ filename: 'a.pdf' }),
      {},
      (s) => {
        received = s;
      },
    );
    expect(received).toEqual({ filename: 'a.pdf', conflictAction: 'uniquify' });
  });
});
