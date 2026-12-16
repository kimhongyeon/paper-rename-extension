// 3.6(PLAN.md 9.3): 사용자 프리셋 저장 구조, 상한, 가져오기·내보내기.
import { describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { BUILTIN_PRESETS } from '../format/presets';
import { parseTemplate } from '../format/template-schema';
import type { Template } from '../format/template';
import {
  deleteUserPreset,
  exportPresetsJson,
  importPresets,
  listUserPresets,
  parsePresetsJson,
  PRESET_INDEX_KEY,
  presetKey,
  saveUserPreset,
  USER_PRESETS_MAX,
} from './user-presets';

const sample = (name: string): Template => ({
  id: 'draft',
  name,
  locale: 'ko',
  byType: {
    default: [
      { kind: 'field', field: 'title' },
      { kind: 'text', text: ', ' },
      { kind: 'field', field: 'year' },
    ],
  },
});
const syncItems = () => fakeBrowser.storage.sync.get(null) as Promise<Record<string, unknown>>;

describe('schema', () => {
  it('내장 프리셋 10개는 스키마를 통과한다', () => {
    for (const preset of BUILTIN_PRESETS) expect(parseTemplate(preset), preset.id).not.toBeNull();
  });
  it('모르는 필드·속성, 제어 문자 이름, 빈 템플릿, 너무 긴 이름은 거른다', () => {
    expect(parseTemplate({ ...sample('a'), byType: { default: [{ kind: 'field', field: 'pageUrl' }] } })).toBeNull();
    expect(parseTemplate({ ...sample('a'), extra: 1 })).toBeNull();
    expect(parseTemplate(sample('a\nb'))).toBeNull();
    expect(parseTemplate({ ...sample('a'), byType: { default: [] } })).toBeNull();
    expect(parseTemplate(sample('가'.repeat(41)))).toBeNull();
    expect(parseTemplate(sample('  이름  '))?.name).toBe('이름');
  });
});

describe('store', () => {
  it('프리셋 하나를 키 하나에 두고, 목록은 presetIndex에 둔다', async () => {
    const first = await saveUserPreset(sample('하나'));
    const second = await saveUserPreset(sample('둘'));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.preset.id).toMatch(/^user:[0-9a-f-]{36}$/);
    const items = await syncItems();
    expect(items.presetIndex).toEqual([first.preset.id, second.preset.id]);
    expect(items[presetKey(first.preset.id).slice('sync:'.length)]).toMatchObject({ name: '하나' });
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['하나', '둘']);
  });

  it('같은 ID로 다시 저장하면 덮어쓰고, 지우면 목록에서도 빠진다', async () => {
    const saved = await saveUserPreset(sample('원래'));
    if (!saved.ok) throw new Error('save failed');
    await saveUserPreset({ ...saved.preset, name: '바꿈' });
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['바꿈']);
    await deleteUserPreset(saved.preset.id);
    expect(await listUserPresets()).toEqual([]);
    expect(Object.keys(await syncItems())).toEqual(['presetIndex']);
  });

  it('동시에 두 양식을 저장해도 둘 다 목록에 남는다', async () => {
    const gate = Promise.withResolvers<void>();
    const original = fakeBrowser.storage.sync.get.bind(fakeBrowser.storage.sync);
    const get = vi.spyOn(fakeBrowser.storage.sync, 'get');
    get.mockImplementationOnce(async (...args) => {
      await gate.promise;
      return original(...args);
    });
    try {
      const first = saveUserPreset(sample('첫 양식'));
      const second = saveUserPreset(sample('둘째 양식'));
      await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1));
      gate.resolve();
      expect((await Promise.all([first, second])).every((result) => result.ok)).toBe(true);
    } finally {
      get.mockRestore();
    }
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['첫 양식', '둘째 양식']);
  });

  it('동시에 삭제해도 다른 양식을 되살리거나 지우지 않는다', async () => {
    const saved = await Promise.all(['첫 양식', '둘째 양식', '남길 양식'].map((name) => saveUserPreset(sample(name))));
    if (!saved.every((result) => result.ok)) throw new Error('save failed');
    const [first, second] = saved;
    if (!first?.ok || !second?.ok) throw new Error('save failed');
    await Promise.all([deleteUserPreset(first.preset.id), deleteUserPreset(second.preset.id)]);
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['남길 양식']);
    const items = await syncItems();
    expect(items[presetKey(first.preset.id).slice('sync:'.length)]).toBeUndefined();
    expect(items[presetKey(second.preset.id).slice('sync:'.length)]).toBeUndefined();
  });

  it('삭제가 실패해도 대기 중인 저장은 진행한다', async () => {
    const get = vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage unavailable'));
    try {
      const failed = deleteUserPreset('user:missing');
      const next = saveUserPreset(sample('보존할 양식'));
      await expect(failed).rejects.toThrow('storage unavailable');
      expect((await next).ok).toBe(true);
    } finally {
      get.mockRestore();
    }
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['보존할 양식']);
  });

  it(`최대 ${USER_PRESETS_MAX}개`, async () => {
    for (let index = 0; index < USER_PRESETS_MAX; index++) {
      expect((await saveUserPreset(sample(`p${index}`))).ok).toBe(true);
    }
    expect(await saveUserPreset(sample('하나 더'))).toEqual({ ok: false, reason: 'limit' });
  });

  it('검사에 걸리는 값, 너무 큰 프리셋은 저장하지 않는다', async () => {
    expect(await saveUserPreset({ name: '' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await saveUserPreset(null)).toEqual({ ok: false, reason: 'invalid' });
    const big = {
      ...sample('큼'),
      byType: Object.fromEntries(
        ['default', 'article-journal', 'thesis', 'report', 'book', 'chapter', 'webpage'].map((type) => [
          type,
          Array.from({ length: 40 }, () => ({ kind: 'literal', text: '가'.repeat(60) })),
        ]),
      ),
    };
    expect(await saveUserPreset(big)).toEqual({ ok: false, reason: 'too-large' });
  });

  it('저장소가 문자열 오류를 내고 정리도 실패하면 저장 실패 이유를 알린다', async () => {
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
    const remove = vi.spyOn(fakeBrowser.storage.sync, 'remove');
    set.mockResolvedValueOnce(undefined).mockRejectedValueOnce('disk offline');
    remove.mockRejectedValueOnce(new Error('cleanup failed'));
    try {
      expect(await saveUserPreset(sample('저장 실패'))).toEqual({
        ok: false,
        reason: 'storage',
        message: 'disk offline',
      });
      expect(remove).toHaveBeenCalledOnce();
    } finally {
      set.mockRestore();
      remove.mockRestore();
    }
  });

  it('기존 양식 목록을 읽지 못하면 저장 실패를 반환하고 기존 항목을 건드리지 않는다', async () => {
    const saved = await saveUserPreset(sample('기존'));
    if (!saved.ok) throw new Error('save failed');
    const get = vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage unavailable'));
    try {
      await expect(saveUserPreset({ ...saved.preset, name: '수정' })).resolves.toMatchObject({
        ok: false,
        reason: 'storage',
      });
    } finally {
      get.mockRestore();
    }
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['기존']);
  });

  it('저장소 용량 초과를 알리고 고아 항목을 남기지 않는다', async () => {
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
    set.mockImplementationOnce(async () => undefined); // 프리셋 항목은 써지고
    set.mockImplementationOnce(async () => {
      throw new Error('QUOTA_BYTES quota exceeded'); // 목록 쓰기에서 넘친다
    });
    const result = await saveUserPreset(sample('넘침'));
    expect(result).toMatchObject({ ok: false, reason: 'quota' });
    set.mockRestore();
    expect(await listUserPresets()).toEqual([]);
  });

  it('저장소에서 읽은 값도 검사한다(깨진 항목은 건너뜀)', async () => {
    await fakeBrowser.storage.sync.set({
      presetIndex: ['user:a', 'user:b'],
      'preset:a': { name: 'x' },
      'preset:b': sample('정상'),
    });
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['정상']);
    expect(PRESET_INDEX_KEY).toBe('sync:presetIndex');
  });
});

describe('import·export', () => {
  it('내보낸 것을 다시 가져오면 새 ID로 같은 내용이 된다', async () => {
    const saved = await saveUserPreset(sample('내보낼 것'));
    if (!saved.ok) throw new Error('save failed');
    const json = exportPresetsJson([saved.preset]);
    const parsed = parsePresetsJson(json);
    expect(parsed.skipped).toEqual([]);
    expect(parsed.presets[0]?.id).not.toBe(saved.preset.id);
    expect({ ...parsed.presets[0], id: 'x' }).toEqual({ ...saved.preset, id: 'x' });
    const imported = await importPresets(json);
    expect(imported.saved).toHaveLength(1);
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['내보낼 것', '내보낼 것']);
  });

  it('형식이 아닌 파일, JSON이 아닌 글, 큰 파일은 거절하고 깨진 항목은 건너뛴다', () => {
    expect(parsePresetsJson('{').error).toBe('not-json');
    expect(parsePresetsJson('{"presets":[]}').error).toBe('not-preset-file');
    expect(parsePresetsJson(' '.repeat(1_000_001)).error).toBe('too-large');
    const mixed = parsePresetsJson(
      JSON.stringify({ format: 'paper-rename-presets', version: 1, presets: [sample('좋음'), { name: '나쁨' }] }),
    );
    expect(mixed.presets.map((preset) => preset.name)).toEqual(['좋음']);
    expect(mixed.skipped).toEqual([{ index: 2, reason: 'invalid' }]);
  });

  it('가져오다 상한에 걸리면 거기서 멈추고 알린다', async () => {
    for (let index = 0; index < USER_PRESETS_MAX - 1; index++) await saveUserPreset(sample(`p${index}`));
    const result = await importPresets(exportPresetsJson([sample('a'), sample('b')]));
    expect(result.saved.map((preset) => preset.name)).toEqual(['a']);
    expect(result.failure).toEqual({ ok: false, reason: 'limit' });
  });

  it('가져오는 중 목록 조회가 실패하면 이미 저장한 양식은 보존하고 나머지는 건너뛴다', async () => {
    const existing = await saveUserPreset(sample('기존'));
    if (!existing.ok) throw new Error('save failed');
    const originalGet = fakeBrowser.storage.sync.get.bind(fakeBrowser.storage.sync);
    const get = vi.spyOn(fakeBrowser.storage.sync, 'get');
    get.mockImplementationOnce(originalGet).mockRejectedValueOnce(new Error('storage unavailable'));
    try {
      const result = await importPresets(exportPresetsJson([sample('첫 양식'), sample('둘째 양식')]));
      expect(result.saved.map((preset) => preset.name)).toEqual(['첫 양식']);
      expect(result.failure).toMatchObject({ ok: false, reason: 'storage' });
    } finally {
      get.mockRestore();
    }
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['기존', '첫 양식']);
  });
});
