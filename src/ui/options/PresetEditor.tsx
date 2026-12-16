// 옵션 페이지의 양식(프리셋) 화면 (PLAN.md 9.3, 9.5, 3.11).
// 왼쪽: 기본 양식(논문·보고서)과 내 양식 목록, 가져오기·내보내기. 오른쪽: 고른 양식의 편집기와 견본 미리보기.
// 기본 양식은 고칠 수 없고 "복제해서 고치기"로 내 양식을 만든다. 저장 실패(상한·용량 등)는 화면에 알린다.
import { Icon } from '../components/Icon';
import { useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { Settings } from '../../core/config/settings';
import {
  BUILTIN_PAPER_PRESETS,
  BUILTIN_REPORT_PRESETS,
  DEFAULT_PRESET_IDS,
  thesisVariant,
} from '../../core/format/presets';
import { sameTokens } from '../../core/format/token-edit';
import { renderTemplate, type Template, type Token } from '../../core/format/template';
import {
  deleteUserPreset,
  exportPresetsJson,
  importPresets,
  saveUserPreset,
  USER_PRESETS_MAX,
} from '../../core/storage/user-presets';
import { useUserPresets } from '../hooks/use-user-presets';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { Tabs } from '../components/Tabs';
import { Switch } from '../popup/parts';
import { AccessDialog } from '../llm/AccessDialog';
import { presetSide, resolvePreset } from '../popup/format';
import { t } from '../i18n';
import { presetDisplayName } from '../preset-names';
import { previewSamples as getPreviewSamples, saveFailureMessage, tokenLabel } from './labels';
import { TokenEditor } from './TokenEditor';
import { NlPresetBox, type NlPresetApi } from './NlPresetBox';

type Side = 'paper' | 'report';
const activeLabel = (side: Side) =>
  side === 'paper' ? t('options.presets.activePaper') : t('options.presets.activeReport');
const BUILTINS = [...BUILTIN_PAPER_PRESETS, ...BUILTIN_REPORT_PRESETS];
const isBuiltin = (id: string) => BUILTINS.some((preset) => preset.id === id);
const sideOfBuiltin = (id: string): 'paper' | 'report' =>
  BUILTIN_REPORT_PRESETS.some((preset) => preset.id === id) ? 'report' : 'paper';

/** 새 양식·복제할 때의 초안(아직 저장하지 않은 것은 id가 draft) */
function draftFrom(template: Template, name: string): Template {
  return { ...structuredClone(template), id: 'draft', name: name.slice(0, 40) };
}

function sidesOf(template: Template): Array<'paper' | 'report'> {
  if (isBuiltin(template.id)) return [sideOfBuiltin(template.id)];
  const side = presetSide(template);
  return side === 'both' ? ['paper', 'report'] : [side];
}

export interface PresetEditorProps {
  settings: Settings;
  onSettingsChange: (next: Settings) => void;
  /** 내보낸 JSON을 파일로 받게 한다(테스트에서 바꾼다) */
  downloadFile?: (filename: string, text: string) => void;
  /** 5.6 "문장으로 만들기"의 모델 호출(테스트에서 바꾼다) */
  nlApi?: NlPresetApi;
}

function downloadWithAnchor(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function PresetEditor({
  settings,
  onSettingsChange,
  downloadFile = downloadWithAnchor,
  nlApi,
}: PresetEditorProps) {
  const { userPresets, reload } = useUserPresets();
  const [selectedId, setSelectedId] = useState<string>(settings.activePreset.paper);
  const [edits, setDraft] = useState<Template | null>(null);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [variant, setVariant] = useState<'default' | 'thesis'>('default');
  const fileInput = useRef<HTMLInputElement>(null);
  const nameId = useId();

  // 편집을 시작하기 전에는 동기화된 양식을 그대로 보여 주고, 편집 중에는 초안을 유지한다.
  const saved = userPresets.find((preset) => preset.id === selectedId);
  const draft = edits ?? saved;
  const selected = draft ?? BUILTINS.find((preset) => preset.id === selectedId);
  const dirty = Boolean(draft && (!saved || JSON.stringify(draft) !== JSON.stringify(saved)));

  /** 저장하지 않은 변경이 있으면 먼저 묻는다(브라우저의 confirm 창은 쓰지 않는다) */
  const guard = (action: () => void) => {
    if (dirty) setPending(() => action);
    else action();
  };

  const open = (template: Template) =>
    guard(() => {
      setMessage(null);
      setConfirmDelete(false);
      setVariant('default');
      setEditThesis(false);
      setSelectedId(template.id);
      setDraft(null);
    });

  const startDraft = (template: Template, name: string) =>
    guard(() => {
      setMessage(null);
      setConfirmDelete(false);
      setVariant('default');
      setEditThesis(false);
      setSelectedId('draft');
      setDraft(draftFrom(template, name));
    });

  const save = async (draft: Template) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const result = await saveUserPreset(draft);
      if (!result.ok) {
        setMessage({ tone: 'error', text: saveFailureMessage(result) });
        return;
      }
      await reload();
      setDraft(null);
      setSelectedId(result.preset.id);
      setMessage({ tone: 'ok', text: t('options.presets.saved') });
    } catch {
      setMessage({ tone: 'error', text: t('options.presets.storageFailed') });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const remove = async (draft: Template) => {
    if (isBuiltin(draft.id)) return;
    const id = draft.id;
    let cleaned: boolean;
    try {
      ({ cleaned } = await deleteUserPreset(id));
    } catch {
      setMessage({ tone: 'error', text: t('options.presets.deleteFailed') });
      return;
    }
    // 쓰고 있던 양식을 지웠으면 그쪽은 기본 양식으로 돌린다.
    const active = { ...settings.activePreset };
    let changed = false;
    for (const side of ['paper', 'report'] as const) {
      if (active[side] === id) {
        active[side] = DEFAULT_PRESET_IDS[side];
        changed = true;
      }
    }
    if (changed) onSettingsChange({ ...settings, activePreset: active });
    await reload();
    setDraft(null);
    setConfirmDelete(false);
    setSelectedId(DEFAULT_PRESET_IDS.paper);
    setMessage(
      cleaned
        ? { tone: 'ok', text: t('options.presets.deleted') }
        : { tone: 'error', text: t('options.presets.deletedCleanupFailed') },
    );
  };

  const [activating, setActivating] = useState<Side | null>(null);
  const active = {
    paper: resolvePreset('paper', settings.activePreset.paper, userPresets),
    report: resolvePreset('report', settings.activePreset.report, userPresets),
  };
  const activate = (side: Side, id: string) => {
    setActivating(null);
    onSettingsChange({ ...settings, activePreset: { ...settings.activePreset, [side]: id } });
  };

  const onImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      setMessage({
        tone: 'error',
        text: t('options.presets.importFailed', { reason: t('options.presets.importReadFailed') }),
      });
      return;
    }
    const result = await importPresets(text);
    await reload();
    if (result.error) {
      const reason =
        result.error === 'too-large'
          ? t('options.presets.importTooLarge')
          : result.error === 'not-json'
            ? t('options.presets.importNotJson')
            : t('options.presets.importNotOurs');
      setMessage({ tone: 'error', text: t('options.presets.importFailed', { reason }) });
      return;
    }
    const parts = [t('options.presets.imported', { count: result.saved.length })];
    if (result.skipped.length)
      parts.push(
        t('options.presets.importSkipped', {
          count: result.skipped.length,
          positions: result.skipped.map((s) => t('options.presets.position', { n: s.index })).join(', '),
        }),
      );
    if (result.failure && !result.failure.ok) parts.push(saveFailureMessage(result.failure));
    setMessage({ tone: result.failure ? 'error' : 'ok', text: parts.join(' ') });
  };

  const tokens = selected ? (variant === 'thesis' ? selected.byType.thesis : selected.byType.default) : undefined;
  // 학위논문 배열이 기본 배열에서 만든 그대로(발행기관 자리만 "기관 학위")면 기본 배열을 고칠 때 함께 다시 만든다.
  // legacy는 템플릿이 하나라 학위논문 모양이 늘 기본에서 나왔다. 학위논문 탭에서 고치면 그때부터 따로 간다.
  const thesisDerived = Boolean(
    selected?.byType.thesis && sameTokens(selected.byType.thesis, thesisVariant(selected.byType.default)),
  );
  const [editThesis, setEditThesis] = useState(false);
  const setTokens = (draft: Template, next: Token[]) => {
    const byType = { ...draft.byType, [variant]: next };
    if (variant === 'default' && thesisDerived) byType.thesis = thesisVariant(next);
    setDraft({ ...draft, byType });
  };
  const side = selected ? (isBuiltin(selected.id) ? sideOfBuiltin(selected.id) : presetSide(selected)) : 'paper';
  const previewSamples = useMemo(
    () =>
      selected
        ? getPreviewSamples()
            .filter((sample) => (side === 'both' ? true : sample.side === side))
            .map((sample) => ({
              ...sample,
              text: renderTemplate(selected, sample.item, { originalFilename: 'article.pdf' }),
            }))
        : [],
    [selected, side],
  );

  const listItem = (template: Template) => {
    const usedFor = (['paper', 'report'] as const).filter((s) => active[s].id === template.id);
    const current = template.id === selectedId;
    return (
      <li key={template.id}>
        <button
          type="button"
          aria-current={current ? 'true' : undefined}
          onClick={() => open(template)}
          className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm focus-visible:outline-2 focus-visible:outline-focus ${current ? 'bg-primary-soft text-primary' : 'text-text hover:bg-surface-sunken'}`}
        >
          <span className="min-w-0 flex-1 truncate">{presetDisplayName(template)}</span>
          {usedFor[0] && (
            <span className="usage-mark">
              <Icon name="check" size={13} />
              {isBuiltin(template.id)
                ? t('options.presets.active')
                : usedFor.length === 2
                  ? t('options.presets.activeBoth')
                  : activeLabel(usedFor[0])}
            </span>
          )}
        </button>
      </li>
    );
  };

  return (
    <fieldset
      disabled={saving}
      aria-busy={saving}
      className="preset-layout m-0 grid min-w-0 items-start gap-8 border-0 p-0 md:grid-cols-[minmax(14rem,25%)_minmax(0,1fr)]"
    >
      <nav aria-label={t('options.presets.list')} className="surface-panel preset-list flex min-w-0 flex-col gap-4">
        <section>
          <h2 className="mb-1 text-xs font-semibold text-text-muted">{t('options.presets.paperBuiltin')}</h2>
          <ul>{BUILTIN_PAPER_PRESETS.map(listItem)}</ul>
        </section>
        <section>
          <h2 className="mb-1 text-xs font-semibold text-text-muted">{t('options.presets.reportBuiltin')}</h2>
          <ul>{BUILTIN_REPORT_PRESETS.map(listItem)}</ul>
        </section>
        <section>
          <h2 className="mb-1 text-xs font-semibold text-text-muted">
            {t('options.presets.mine', { count: userPresets.length, max: USER_PRESETS_MAX })}
          </h2>
          {userPresets.length ? (
            <ul>{userPresets.map(listItem)}</ul>
          ) : (
            <p className="px-2 text-xs text-text-muted">{t('options.presets.none')}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-1">
            <Button
              size="sm"
              onClick={() => startDraft(BUILTIN_PAPER_PRESETS[0] as Template, t('options.presets.newPreset'))}
            >
              <Icon name="plus" size={14} />
              {t('options.presets.newPreset')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => fileInput.current?.click()}>
              {t('options.presets.import')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!userPresets.length}
              onClick={() => downloadFile('paper-rename-presets.json', exportPresetsJson(userPresets))}
            >
              {t('options.presets.export')}
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label={t('options.presets.importFile')}
              onChange={(event) => void onImport(event)}
            />
          </div>
        </section>
      </nav>

      <div className="flex min-w-0 flex-col gap-5">
        <div className="surface-panel preset-detail flex min-w-0 flex-col gap-5">
          {pending ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 rounded-md border border-accent bg-accent-soft px-3 py-2 text-sm text-text"
            >
              {t('options.presets.unsaved')}
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  const action = pending;
                  setPending(null);
                  setDraft(null);
                  action();
                }}
              >
                {t('options.presets.discard')}
              </Button>
              <Button size="sm" onClick={() => setPending(null)}>
                {t('options.presets.keepEditing')}
              </Button>
            </div>
          ) : null}
          {message ? (
            <p
              role={message.tone === 'error' ? 'alert' : 'status'}
              className={`text-sm ${message.tone === 'error' ? 'text-danger' : 'text-text-muted'}`}
            >
              {message.text}
            </p>
          ) : null}

          {selected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4">
                {draft ? (
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label htmlFor={nameId} className="text-sm font-medium text-text">
                      {t('options.presets.name')}
                    </label>
                    <input
                      id={nameId}
                      value={draft.name}
                      maxLength={40}
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                      className="rounded-md border border-border bg-surface-raised px-2 py-1.5 text-sm text-text"
                    />
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold tracking-tight text-text">{presetDisplayName(selected)}</h2>
                    <span className="text-xs text-text-muted">{t('options.presets.builtinReadonly')}</span>
                  </div>
                )}

                {selected.id !== 'draft' && (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    {sidesOf(selected).map((s, _, sides) => {
                      const checked = active[s].id === selected.id;
                      return (
                        <Switch
                          key={s}
                          label={sides.length === 1 ? t('options.presets.active') : activeLabel(s)}
                          checked={checked}
                          disabled={checked || dirty}
                          onChange={() => setActivating(s)}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
              {activating && (
                <AccessDialog
                  title={activating === 'paper' ? t('options.presets.changePaper') : t('options.presets.changeReport')}
                  busy={false}
                  onCancel={() => setActivating(null)}
                >
                  <p className="text-sm leading-relaxed wrap-anywhere">
                    {t('options.presets.replaceStyle', {
                      previous: presetDisplayName(active[activating]),
                      next: presetDisplayName(selected),
                    })}
                  </p>
                  <div className="mt-5 flex justify-end gap-2">
                    <Button onClick={() => setActivating(null)}>{t('options.presets.cancel')}</Button>
                    <Button variant="primary" onClick={() => activate(activating, selected.id)}>
                      {t('options.presets.activate')}
                    </Button>
                  </div>
                </AccessDialog>
              )}

              {side !== 'report' ? (
                <Tabs
                  label={t('options.presets.itemType')}
                  value={variant}
                  onChange={(id) => setVariant(id as 'default' | 'thesis')}
                  items={[
                    { id: 'default', label: t('options.presets.typeDefault'), panel: null },
                    { id: 'thesis', label: t('options.presets.typeThesis'), panel: null },
                  ]}
                />
              ) : null}

              {variant === 'thesis' && tokens && thesisDerived && !editThesis ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
                  {t('options.presets.thesisDerived')}
                  {draft ? (
                    <Button size="sm" onClick={() => setEditThesis(true)}>
                      {t('options.presets.editThesisOnly')}
                    </Button>
                  ) : null}
                </div>
              ) : variant === 'thesis' && !tokens ? (
                <div className="flex items-center gap-2 text-sm text-text-muted">
                  {t('options.presets.thesisUsesDefault')}
                  {draft ? (
                    <Button
                      size="sm"
                      onClick={() => {
                        setTokens(draft, structuredClone(draft.byType.default));
                        setEditThesis(true);
                      }}
                    >
                      {t('options.presets.makeThesis')}
                    </Button>
                  ) : null}
                </div>
              ) : draft && tokens ? (
                <>
                  <TokenEditor
                    key={`${selectedId}-${variant}`}
                    tokens={tokens}
                    onChange={(next) => setTokens(draft, next)}
                    side={side}
                  />
                  {variant === 'thesis' ? (
                    <div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const byType = { ...draft.byType };
                          delete byType.thesis;
                          setDraft({ ...draft, byType });
                        }}
                      >
                        {t('options.presets.removeThesis')}
                      </Button>
                    </div>
                  ) : null}
                </>
              ) : tokens ? (
                <div
                  className="preset-tokens flex flex-wrap items-center gap-1.5"
                  aria-label={t('options.presets.arrangement')}
                >
                  {tokens.map((token, index) => (
                    <Chip
                      key={index}
                      tone={token.kind === 'field' ? 'field' : token.kind === 'group' ? 'group' : 'text'}
                    >
                      {token.kind === 'group'
                        ? `${tokenLabel(token)} ${token.tokens.map(tokenLabel).join(' ')}`
                        : tokenLabel(token)}
                    </Chip>
                  ))}
                </div>
              ) : null}

              <section aria-label={t('options.presets.preview')} className="preview-list">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
                  {t('options.presets.preview')}
                </h3>
                <dl className="mt-2 text-sm">
                  {previewSamples.map((sample) => (
                    <div key={sample.id} className="flex flex-col gap-1 py-3">
                      <dt className="text-xs text-text-muted">{t(sample.labelKey as never)}</dt>
                      <dd className="wrap-anywhere text-text">{sample.text}.pdf</dd>
                    </div>
                  ))}
                </dl>
              </section>

              <div className="flex flex-wrap items-center gap-2">
                {draft ? (
                  <>
                    <Button variant="primary" disabled={!dirty || saving} onClick={() => void save(draft)}>
                      {t(saving ? 'options.presets.saving' : 'options.presets.save')}
                    </Button>
                    {saved ? (
                      <Button disabled={!dirty} onClick={() => setDraft(null)}>
                        {t('options.presets.revert')}
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <Button
                    variant="primary"
                    onClick={() =>
                      startDraft(selected, t('options.presets.copyName', { name: presetDisplayName(selected) }))
                    }
                  >
                    <Icon name="copy" size={15} />
                    {t('options.presets.duplicate')}
                  </Button>
                )}
                {draft && draft.id !== 'draft' ? (
                  confirmDelete ? (
                    <span className="ml-auto flex items-center gap-1 text-sm text-text">
                      {t('options.presets.confirmDelete')}
                      <Button size="sm" variant="danger" onClick={() => void remove(draft)}>
                        {t('options.presets.delete')}
                      </Button>
                      <Button size="sm" onClick={() => setConfirmDelete(false)}>
                        {t('options.presets.cancel')}
                      </Button>
                    </span>
                  ) : (
                    <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setConfirmDelete(true)}>
                      {t('options.presets.delete')}
                    </Button>
                  )
                ) : null}
              </div>
            </>
          ) : null}
        </div>
        <NlPresetBox
          {...(nlApi ? { api: nlApi } : {})}
          onDraft={(preset, presetSideChoice) => {
            // 5.6: 문장으로 만든 양식은 저장하지 않은 초안으로 연다(견본 미리보기를 보고 "저장"해야 남는다).
            const base = (
              presetSideChoice === 'report' ? BUILTIN_REPORT_PRESETS[0] : BUILTIN_PAPER_PRESETS[0]
            ) as Template;
            startDraft(
              { ...base, locale: preset.locale ?? base.locale, byType: { default: preset.tokens } },
              preset.name || t('options.presets.newPreset'),
            );
          }}
        />
      </div>
    </fieldset>
  );
}
