import { expect, it, vi } from 'vitest';
import { filenameByteLimit } from './byte-limit';

it.each([
  [{ userAgentData: { platform: 'Windows' } }, 0],
  [{ platform: 'MacIntel' }, 235],
  [{ userAgent: 'Windows NT' }, 0],
  [{}, 235],
  [undefined, 235],
] as const)('플랫폼 정보가 제한돼도 파일명 상한을 정한다 (%#)', (nav, expected) => {
  vi.stubGlobal('navigator', nav);
  try {
    expect(filenameByteLimit()).toBe(expected);
  } finally {
    vi.unstubAllGlobals();
  }
});
