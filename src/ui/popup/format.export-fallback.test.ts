import { describe, expect, it, vi } from 'vitest';
import type { Settings } from '../../core/config/settings';
import type { Template } from '../../core/format/template';
import { exportFilename } from './format';

vi.mock('../../core/format/filename', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../core/format/filename')>()),
  renderPaperFilename: () => '/',
}));

describe('서지 내보내기 파일명', () => {
  it('렌더링 결과에 파일명이 없으면 기본 이름을 사용한다', () => {
    const settings = { maxFilenameLength: 100 } as Settings;
    expect(exportFilename({}, {} as Template, settings, 'bibtex')).toBe('citation.bib');
    expect(exportFilename({}, {} as Template, settings, 'ris')).toBe('citation.ris');
  });
});
