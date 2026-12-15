// 3.7(PLAN.md 9.4): 0.2.1의 저장 형태를 통합 설정으로 옮긴다.
import { describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  buildMigration,
  IMPORTED_PAPER_PRESET_NAME,
  IMPORTED_REPORT_PRESET_NAME,
  migrateLegacySettings,
} from './migrate-legacy';
import { DEFAULT_SETTINGS, readSettings } from './settings';
import { renderTemplate } from '../format/template';
import { listUserPresets } from '../storage/user-presets';
import { PRESETS } from '../../../tests/fixtures/paper-migration-presets';

const fld = (value: string) => ({ kind: 'field', value });
const sep = (value: string) => ({ kind: 'separator', value });
// 0.2.1 팝업이 저장하던 전체 설정(기본값). templateVersion(2.16 B9)은 없다.
const PAPER_021_DEFAULT = {
  enabled: true,
  includePages: false,
  maxFilenameLength: 180,
  template: [
    fld('authors'),
    sep('commaSpace'),
    fld('year'),
    sep('commaSpace'),
    fld('title'),
    sep('commaSpace'),
    fld('journal'),
    sep('space'),
    fld('volumeIssue'),
    sep('commaSpace'),
    fld('publisher'),
  ],
  titleBracketMode: 'single',
  journalBracketMode: 'double',
  thesisDeptMode: 'none',
  thesisTitleBracketMode: 'double',
  useCrossref: false,
  downloadFolder: '',
};
const OLD_DEFAULT_TEMPLATE = [
  fld('authors'),
  sep('commaSpace'),
  fld('title'),
  sep('commaSpace'),
  fld('journal'),
  sep('space'),
  fld('volumeIssue'),
  sep('commaSpace'),
  fld('publisher'),
  sep('commaSpace'),
  fld('year'),
  sep('commaSpace'),
  fld('pages'),
];

describe('buildMigration', () => {
  it('아무것도 저장하지 않았으면 기본 설정과 기본 내장 프리셋', () => {
    expect(buildMigration({})).toEqual({ settings: DEFAULT_SETTINGS, presets: [], dropped: [] });
  });

  it('0.2.1 기본 설정은 builtin:default로', () => {
    const plan = buildMigration({ paper: PAPER_021_DEFAULT });
    expect(plan.settings.activePreset.paper).toBe('builtin:default');
    expect(plan.presets).toEqual([]);
  });

  it('내장 프리셋을 고른 설정은 그 ID로(APA)', () => {
    const plan = buildMigration({ paper: { ...PAPER_021_DEFAULT, ...PRESETS.apa } });
    expect(plan.settings.activePreset.paper).toBe('builtin:apa');
  });

  it('옛 기본 템플릿(표식 없음)은 새 기본으로 바뀐 뒤 builtin:default로(B9)', () => {
    expect(buildMigration({ paper: { template: OLD_DEFAULT_TEMPLATE } }).settings.activePreset.paper).toBe(
      'builtin:default',
    );
  });

  it('사용자가 고친 템플릿과 괄호 모드는 "가져온 프리셋"으로, 모르는 필드는 dropped에', () => {
    const paper = {
      ...PAPER_021_DEFAULT,
      titleBracketMode: 'angle',
      includePages: true,
      template: [
        fld('year'),
        sep('underscore'),
        fld('title'),
        sep('space'),
        fld('pages'),
        sep('space'),
        fld('pageUrl'),
      ],
    };
    const plan = buildMigration({ paper });
    expect(plan.dropped).toEqual(['pageUrl']);
    expect(plan.presets).toHaveLength(1);
    const imported = plan.presets[0]!;
    expect(imported.activeFor).toBe('paper');
    expect(imported.template.name).toBe(IMPORTED_PAPER_PRESET_NAME);
    expect(
      renderTemplate(imported.template, {
        type: 'article-journal',
        title: '제목',
        issued: { year: 2024 },
        page: '3-9',
      }),
    ).toBe('2024_〈제목〉 3-9쪽');
  });

  it('3.10: 괄호 모드를 바꿨으면 가져온 프리셋의 인용문에도 그대로 쓴다, 기본값이면 인용문을 따로 두지 않는다', () => {
    const custom = {
      ...PAPER_021_DEFAULT,
      titleBracketMode: 'angle',
      template: [fld('year'), sep('space'), fld('title')],
    };
    const imported = buildMigration({ paper: custom }).presets[0]!.template;
    expect(
      renderTemplate(imported, { type: 'article-journal', title: '제목', issued: { year: 2024 } }, {}, 'citation'),
    ).toBe('2024, 〈제목〉');
    const plain = { ...PAPER_021_DEFAULT, template: [fld('year'), sep('space'), fld('title')] };
    expect(buildMigration({ paper: plain }).presets[0]!.template.citation).toBeUndefined();
  });

  it('켜짐은 두 스위치로 따로 옮긴다(D5), 파일명 길이·폴더·Crossref도', () => {
    const plan = buildMigration({
      paper: {
        ...PAPER_021_DEFAULT,
        enabled: false,
        maxFilenameLength: 120,
        downloadFolder: '논문/{year}',
        useCrossref: true,
      },
      report: { enabled: true },
    });
    expect(plan.settings.enabled).toEqual({ paper: false, report: true });
    expect(plan.settings.maxFilenameLength).toBe(120);
    expect(plan.settings.downloadFolder).toBe('논문/{year}');
    expect(plan.settings.useCrossref).toBe(true);
    expect(buildMigration({ report: { enabled: false } }).settings.enabled).toEqual({ paper: true, report: false });
  });

  it('손상된 이전 파일명 길이와 폴더는 정규화한 값으로 옮긴다', () => {
    expect(buildMigration({ paper: { maxFilenameLength: '잘못된 값', downloadFolder: null } }).settings).toMatchObject({
      maxFilenameLength: 180,
      downloadFolder: '',
    });
    expect(
      buildMigration({ paper: { maxFilenameLength: 500, downloadFolder: ` ${'가'.repeat(250)} ` } }).settings,
    ).toMatchObject({ maxFilenameLength: 240, downloadFolder: '가'.repeat(200) });
    expect(buildMigration({ paper: { maxFilenameLength: 42.9 } }).settings.maxFilenameLength).toBe(42);
  });

  it('사용자 프리셋 여러 개는 같은 이름으로, 이름·내용이 맞지 않는 것은 건너뛴다', () => {
    const customPresets = JSON.parse(
      JSON.stringify({
        학위논문용: { template: [fld('authors'), sep('commaSpace'), fld('title')], includePages: false },
        쪽수포함: { template: [fld('title'), sep('space'), fld('pages')], includePages: true },
        apa: { template: [fld('title')] },
        빈것: { template: [] },
      }),
    );
    const names = buildMigration({ customPresets }).presets.map((preset) => preset.template.name);
    expect(names).toEqual(['학위논문용', '쪽수포함']);
  });

  it('보고서: 내장과 같으면 그 ID, 고친 템플릿(직접 입력 글자·괄호)은 "가져온 보고서 프리셋"', () => {
    expect(buildMigration({ report: { template: [fld('reportTitle')] } }).settings.activePreset.report).toBe(
      'builtin:report-title',
    );
    const plan = buildMigration({
      report: {
        template: [
          { kind: 'text', value: '발굴' },
          sep('underscore'),
          fld('agency'),
          sep('openParen'),
          fld('year'),
          sep('closeParen'),
        ],
      },
    });
    const imported = plan.presets[0]!;
    expect(imported.template.name).toBe(IMPORTED_REPORT_PRESET_NAME);
    expect(renderTemplate(imported.template, { type: 'report', publisher: '기관', issued: { year: 2009 } })).toBe(
      '발굴_기관(2009)',
    );
  });

  it('사용자 논문과 보고서 양식의 지원하지 않는 필드를 중복 없이 보고한다', () => {
    const plan = buildMigration({
      customPresets: { 내양식: { template: [fld('title'), fld('pageUrl')] } },
      report: { template: [fld('reportTitle'), fld('unknownReportField')] },
    });
    expect(plan.dropped).toContain('pageUrl');
    expect(plan.dropped).toContain('unknownReportField');
    expect(new Set(plan.dropped).size).toBe(plan.dropped.length);
  });

  it('3.11: 허용 사이트는 통합 설정에 두지 않는다(sync:allowedSites가 원본)', () => {
    expect(buildMigration({}).settings).not.toHaveProperty('allowedSites');
  });
});

describe('migrateLegacySettings', () => {
  it('옛 키에서 한 번 만들고, 옛 키는 지우지 않으며, 두 번째에는 아무것도 하지 않는다', async () => {
    await fakeBrowser.storage.sync.set({
      paperRenameSettings: { ...PAPER_021_DEFAULT, template: [fld('title'), sep('commaSpace'), fld('year')] },
      paperRenameCustomPresets: { 내것: { template: [fld('authors')], includePages: false } },
      archReportSettings: { enabled: false, template: [fld('reportTitle')] },
      allowedSites: [{ origin: 'https://lib.example.ac.kr', kind: 'proxy' }],
    });
    const first = await migrateLegacySettings();
    expect(first.migrated).toBe(true);
    expect(first.created.map((preset) => preset.name)).toEqual([IMPORTED_PAPER_PRESET_NAME, '내것']);
    const settings = await readSettings();
    expect(settings.activePreset.paper).toBe(first.created[0]!.id);
    expect(settings.activePreset.report).toBe('builtin:report-title');
    expect(settings.enabled).toEqual({ paper: true, report: false });
    expect(settings).not.toHaveProperty('allowedSites');
    const legacy = (await fakeBrowser.storage.sync.get(null)) as Record<string, unknown>;
    expect(legacy.paperRenameSettings).toBeDefined();
    expect(legacy.archReportSettings).toBeDefined();
    expect(legacy.allowedSites).toEqual([{ origin: 'https://lib.example.ac.kr', kind: 'proxy' }]);

    const second = await migrateLegacySettings();
    expect(second.migrated).toBe(false);
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual([IMPORTED_PAPER_PRESET_NAME, '내것']);
  });

  it('프리셋 저장 한도에 닿으면 실패를 알리고 기본 양식을 활성 상태로 유지한다', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `user:existing-${i}`);
    await fakeBrowser.storage.sync.set({
      paperRenameSettings: { template: [fld('title')] },
      presetIndex: ids,
    });
    const result = await migrateLegacySettings();
    expect(result.migrated).toBe(true);
    expect(result.failures).toEqual([{ ok: false, reason: 'limit' }]);
    expect(result.created).toEqual([]);
    expect(result.settings.activePreset.paper).toBe(DEFAULT_SETTINGS.activePreset.paper);
    expect((await fakeBrowser.storage.sync.get('presetIndex')).presetIndex).toEqual(ids);
  });

  it('설정 저장과 임시 양식 정리가 모두 실패해도 원래 저장 오류를 전달하고 옛 설정을 보존한다', async () => {
    const legacy = { template: [fld('title')] };
    await fakeBrowser.storage.sync.set({ paperRenameSettings: legacy });
    const originalSet = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
    let indexWrites = 0;
    fakeBrowser.storage.sync.set = (async (items: Record<string, unknown>) => {
      if ('settings' in items) throw new Error('settings write failed');
      if ('presetIndex' in items && ++indexWrites > 1) throw new Error('cleanup failed');
      return originalSet(items);
    }) as typeof fakeBrowser.storage.sync.set;
    try {
      await expect(migrateLegacySettings()).rejects.toThrow('settings write failed');
      expect((await fakeBrowser.storage.sync.get('paperRenameSettings')).paperRenameSettings).toEqual(legacy);
      expect(indexWrites).toBeGreaterThan(1);
    } finally {
      fakeBrowser.storage.sync.set = originalSet;
    }
  });

  it('설정을 쓰지 못하면 방금 만든 프리셋을 지운다', async () => {
    await fakeBrowser.storage.sync.set({ paperRenameSettings: { template: [fld('title')] } });
    const set = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
    let calls = 0;
    fakeBrowser.storage.sync.set = (async (items: Record<string, unknown>) => {
      calls += 1;
      if (Object.keys(items).includes('settings')) throw new Error('QUOTA_BYTES quota exceeded');
      return set(items);
    }) as typeof fakeBrowser.storage.sync.set;
    await expect(migrateLegacySettings()).rejects.toThrow(/QUOTA/);
    fakeBrowser.storage.sync.set = set;
    expect(calls).toBeGreaterThan(0);
    expect(await listUserPresets()).toEqual([]);
  });
});
