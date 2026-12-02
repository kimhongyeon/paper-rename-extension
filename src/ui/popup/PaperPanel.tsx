// 팝업의 논문 화면 (PLAN.md 9.5, 3.10): 현재 탭의 서지(필드별로 고칠 수 있고 출처를 보인다) → 다운로드 이름 미리보기
// → 인용문 복사, BibTeX·RIS 복사·저장. 켜짐 스위치와 프리셋 고르기.
// 고친 값은 바로 백그라운드에 보내 그 논문의 다운로드 이름에 쓰이게 한다(B11). 팝업이 닫혀도 남는다(session).
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { Settings } from '../../core/config/settings';
import type { Template } from '../../core/format/template';
import {
  applyUserEdits,
  EDITABLE_PAPER_FIELDS,
  fieldSources,
  truncatedFields,
  type EditablePaperField,
  type UserEdits,
} from '../../core/match/user-edits';
import { Button } from '../components/Button';
import type { ActiveTab, EditTarget, PaperInfo, PopupApi } from './api';
import {
  exportFilename,
  fieldText,
  fieldValueFromText,
  filenameByteLimit,
  PAPER_FIELD_LABELS,
  paperCitation,
  paperExport,
  paperFilenamePreview,
  presetChoices,
  resolvePreset,
  type PaperMeta,
} from './format';
import { Notice, OutputField, PresetSelect, SourceBadge, Switch, TruncatedBadge, useStatus } from './parts';

export interface PaperPanelProps {
  api: PopupApi;
  tab: ActiveTab;
  settings: Settings;
  onSettingsChange: (next: Settings) => void;
  userPresets: readonly Template[];
}

/** 두 칸을 한 줄에 놓는 필드 */
const PAIRS: Partial<Record<EditablePaperField, EditablePaperField>> = { volume: 'issue', pageFirst: 'pageLast' };
const SECOND = new Set<EditablePaperField>(Object.values(PAIRS));

function textsFrom(meta: PaperMeta): Record<EditablePaperField, string> {
  return Object.fromEntries(EDITABLE_PAPER_FIELDS.map((field) => [field, fieldText(meta, field)])) as Record<
    EditablePaperField,
    string
  >;
}

/** 보낼 수정을 하나씩 차례로 보낸다. 보내는 중에 또 바뀌면 끝난 뒤 마지막 것만 보낸다. */
function useEditSender(
  api: PopupApi,
  target: { pageUrl: string; doi?: string } | null,
  onResult: (ok: boolean) => void,
) {
  const inFlight = useRef(false);
  const pending = useRef<UserEdits | null>(null);
  const send = (edits: UserEdits) => {
    if (!target) return;
    if (inFlight.current) {
      pending.current = edits;
      return;
    }
    inFlight.current = true;
    void api.saveEdits(target, edits).then((ok) => {
      inFlight.current = false;
      onResult(ok);
      const next = pending.current;
      pending.current = null;
      if (next) send(next);
    });
  };
  return send;
}

export function PaperPanel({ api, tab, settings, onSettingsChange, userPresets }: PaperPanelProps) {
  const [info, setInfo] = useState<PaperInfo | null>(null);
  const [edits, setEdits] = useState<UserEdits>({});
  const [texts, setTexts] = useState<Record<EditablePaperField, string>>(() => textsFrom({}));
  const [status, showStatus] = useStatus();

  useEffect(() => {
    let active = true;
    void api.paperInfo(tab).then((loaded) => {
      if (!active) return;
      setInfo(loaded);
      setEdits(loaded.edits);
      setTexts(textsFrom(applyUserEdits(loaded.original, loaded.edits)));
    });
    return () => {
      active = false;
    };
  }, [api, tab]);

  const target: EditTarget | null =
    info && info.academic && info.pageUrl
      ? {
          paperKey: info.paperKey,
          pageUrl: info.pageUrl,
          doi: info.original.doi,
          title: typeof info.original.titleMain === 'string' ? info.original.titleMain : undefined,
        }
      : null;
  const send = useEditSender(api, target, (ok) => {
    if (!ok) showStatus('고친 값을 저장하지 못했습니다');
  });

  const preset = resolvePreset('paper', settings.activePreset.paper, userPresets);
  // D14: 보고서로 표시된 자료의 다운로드 이름은 보고서 쪽 활성 프리셋으로 짓는다(백그라운드와 같다).
  const reportPreset = resolvePreset('report', settings.activePreset.report, userPresets);
  const choices = presetChoices('paper', userPresets);
  const meta = useMemo(() => applyUserEdits(info?.original ?? {}, edits) as PaperMeta, [info, edits]);
  const preview = useMemo(
    () => paperFilenamePreview(meta, preset, settings, filenameByteLimit(), reportPreset),
    [meta, preset, settings, reportPreset],
  );
  const citation = useMemo(() => paperCitation(meta, preset), [meta, preset]);

  const changeField = (field: EditablePaperField) => (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value;
    const next = { ...edits, [field]: fieldValueFromText(field, text) } as UserEdits;
    setTexts((previous) => ({ ...previous, [field]: text }));
    setEdits(next);
    send(next);
  };

  const revertField = (field: EditablePaperField) => {
    const next = { ...edits };
    delete next[field];
    setEdits(next);
    setTexts((previous) => ({ ...previous, [field]: fieldText(info?.original ?? {}, field) }));
    send(next);
  };

  const copy = async (text: string, what: string) => {
    showStatus((await api.copyText(text)) ? `${what} 복사함` : '복사하지 못했습니다');
  };

  const saveFile = async (format: 'bibtex' | 'ris') => {
    const ok = await api.saveTextFile(
      exportFilename(meta, preset, settings, format, reportPreset),
      paperExport(meta, format),
    );
    showStatus(ok ? `${format === 'ris' ? '.ris' : '.bib'} 저장함` : '저장하지 못했습니다');
  };

  // 고친 필드는 '사용자'. 되돌린 필드는 원래 값의 출처(받은 출처가 '사용자'였으면 원래 값에서 다시 정한다).
  const baseSources = useMemo(() => fieldSources(info?.original ?? {}, {}), [info]);
  // 4.8: 사이트가 줄여 보인 값(구글 스칼라). 사용자가 고치면 표시하지 않는다.
  const truncated = useMemo(() => truncatedFields(info?.original ?? {}), [info]);
  const sourceOf = (field: EditablePaperField) => {
    if (edits[field] !== undefined) return 'user';
    const received = info?.sources[field];
    return received && received !== 'user' ? received : baseSources[field];
  };

  const fieldInput = (field: EditablePaperField) => {
    const source = sourceOf(field);
    const id = `paper-field-${field}`;
    return (
      <div key={field} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-1.5">
          <label htmlFor={id} className="text-xs font-medium text-text">
            {PAPER_FIELD_LABELS[field]}
          </label>
          <SourceBadge
            source={source}
            siteName={typeof info?.original.source === 'string' ? info.original.source : undefined}
          />
          {source !== 'user' && truncated.has(field) ? <TruncatedBadge /> : null}
          {source === 'user' && info?.academic ? (
            <button
              type="button"
              onClick={() => revertField(field)}
              className="ml-auto text-[11px] text-text-muted underline hover:text-text"
              aria-label={`${PAPER_FIELD_LABELS[field]} 원래 값으로`}
            >
              되돌리기
            </button>
          ) : null}
        </div>
        <input
          id={id}
          value={texts[field]}
          onChange={changeField(field)}
          title={texts[field]}
          placeholder={field === 'authors' ? '쉼표로 나눠 적습니다' : undefined}
          className="rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus"
        />
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <Switch
        label="논문 PDF 이름 자동으로 바꾸기"
        checked={settings.enabled.paper}
        onChange={(next) => onSettingsChange({ ...settings, enabled: { ...settings.enabled, paper: next } })}
        description={settings.enabled.paper ? undefined : '꺼져 있습니다. 서지 확인·복사는 그대로 됩니다.'}
      />
      <PresetSelect
        label="양식"
        value={settings.activePreset.paper}
        builtin={choices.builtin}
        user={choices.user}
        onChange={(id) => onSettingsChange({ ...settings, activePreset: { ...settings.activePreset, paper: id } })}
      />

      {info === null ? (
        <p className="text-sm text-text-muted">서지를 읽는 중…</p>
      ) : info.academic ? null : (
        <Notice tone="warn">
          이 페이지에서 논문 서지를 찾지 못했습니다. 직접 적으면 인용문과 BibTeX·RIS를 만들 수 있습니다(이 페이지의
          다운로드 이름에는 쓰이지 않습니다).
        </Notice>
      )}

      <section aria-label="서지" className="flex flex-col gap-2">
        {EDITABLE_PAPER_FIELDS.filter((field) => !SECOND.has(field)).map((field) => {
          const pair = PAIRS[field];
          return pair ? (
            <div key={field} className="flex gap-2">
              {fieldInput(field)}
              {fieldInput(pair)}
            </div>
          ) : (
            fieldInput(field)
          );
        })}
      </section>

      <OutputField label="다운로드 이름" value={preview} onCopy={() => void copy(preview, '이름')} rows={2} />
      <OutputField label="인용문" value={citation} onCopy={() => void copy(citation, '인용문')} rows={2} />
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" onClick={() => void copy(paperExport(meta, 'bibtex'), 'BibTeX')}>
          BibTeX 복사
        </Button>
        <Button size="sm" onClick={() => void copy(paperExport(meta, 'ris'), 'RIS')}>
          RIS 복사
        </Button>
        <Button size="sm" onClick={() => void saveFile('bibtex')}>
          .bib 저장
        </Button>
        <Button size="sm" onClick={() => void saveFile('ris')}>
          .ris 저장
        </Button>
      </div>
      {status}
    </div>
  );
}
