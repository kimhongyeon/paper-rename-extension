import { ResumeAction, useResumedResult } from './ResumeAction';
// 팝업의 논문 화면 (PLAN.md 9.5, 3.10): 현재 탭의 서지(필드별로 고칠 수 있고 출처를 보인다) → 다운로드 이름 미리보기
// → 인용문 복사, BibTeX·RIS 복사·저장. 켜짐 스위치와 프리셋 고르기.
// 고친 값은 바로 백그라운드에 보내 그 논문의 다운로드 이름에 쓰이게 한다(B11). 팝업이 닫혀도 남는다(session).
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { isRissThesis } from '../../core/download/riss-viewer';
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
import { applyLlmEstimates } from '../../core/match/llm-estimates';
import { AccessDialog } from '../llm/AccessDialog';
import { Button } from '../components/Button';
import { llmReasonMessage } from '../llm/reason';
import type { ActiveTab, EditTarget, EstimateResult, LlmAvailability, PaperInfo, PopupApi } from './api';
import {
  exportFilename,
  fieldText,
  fieldValueFromText,
  filenameByteLimit,
  paperFieldLabel,
  paperCitation,
  paperExport,
  paperFilenamePreview,
  presetChoices,
  resolvePreset,
  type PaperMeta,
} from './format';
import { LearnSite } from './LearnSite';
import { NormalizeTools } from './NormalizeTools';
import { Notice, OutputField, PresetSelect, SourceBadge, Switch, TruncatedBadge, useStatus } from './parts';
import { t } from '../i18n';
import { ModelDownloadLink } from '../llm/ModelDownloadLink';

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
function useEditSender(api: PopupApi, target: EditTarget | null, onResult: (ok: boolean) => void) {
  const inFlight = useRef(false);
  const pending = useRef(new Map<string, { target: EditTarget; edits: UserEdits }>());
  const flush = (item: { target: EditTarget; edits: UserEdits }) => {
    inFlight.current = true;
    void api
      .saveEdits(item.target, item.edits)
      .catch(() => false)
      .then((ok) => {
        inFlight.current = false;
        onResult(ok);
        const next = pending.current.entries().next().value;
        if (next) {
          pending.current.delete(next[0]);
          flush(next[1]);
        }
      });
  };
  return (edits: UserEdits) => {
    if (!target) return;
    const item = { target, edits };
    if (inFlight.current) {
      pending.current.set(JSON.stringify([target.paperKey, target.pageUrl, target.doi, target.title]), item);
    } else flush(item);
  };
}

function editedMeta(info: PaperInfo, edits: UserEdits): PaperMeta {
  return applyUserEdits(info.original, edits) as PaperMeta;
}

export function PaperPanel({ api, tab, settings, onSettingsChange, userPresets }: PaperPanelProps) {
  const [loadedInfo, setInfo] = useState<PaperInfo | null>(null);
  const [loadedFor, setLoadedFor] = useState<{ api: PopupApi; tab: ActiveTab; reload: number } | null>(null);
  const [failedFor, setFailedFor] = useState<{ api: PopupApi; tab: ActiveTab; reload: number } | null>(null);
  const [edits, setEdits] = useState<UserEdits>({});
  const latestEdits = useRef<UserEdits>({});
  const infoGeneration = useRef(0);
  const [texts, setTexts] = useState<Record<EditablePaperField, string>>(() => textsFrom({}));
  const [status, showStatus] = useStatus();
  // 5.4: AI로 서지 추정(제목이나 저자가 빌 때). 모델을 쓸 수 없어도 단추를 숨기지 않고 이유를 보인다(11.6).
  const [llm, setLlm] = useState<LlmAvailability | null>(null);
  const [savingPdf, setSavingPdf] = useState(false);
  const savingPdfRef = useRef(false);
  const [unlockPrompt, setUnlockPrompt] = useState<'estimate' | 'retry' | null>(null);
  const [accessError, setAccessError] = useState('');
  const [providerError, setProviderError] = useState<'auth-failed' | 'connection-failed' | 'empty-response' | null>(
    null,
  );
  const [estimating, setEstimating] = useState(false);
  // 5.5: 학습한 규칙을 저장·지우면 페이지 정보를 다시 읽는다
  const [reload, setReload] = useState(0);
  const requestKey = useMemo(() => ({ api, tab, reload }), [api, tab, reload]);
  const info = loadedFor === requestKey ? loadedInfo : null;

  useEffect(() => {
    let active = true;
    const generation = infoGeneration;
    generation.current++;
    void api.paperInfo(tab).then(
      (loaded) => {
        if (!active) return;
        setEstimating(false);
        setUnlockPrompt(null);
        setAccessError('');
        setProviderError(null);
        setInfo(loaded);
        setLoadedFor(requestKey);
        latestEdits.current = loaded.edits;
        setEdits(loaded.edits);
        setTexts(textsFrom(applyUserEdits(loaded.original, loaded.edits)));
      },
      () => {
        if (active) setFailedFor(requestKey);
      },
    );
    return () => {
      active = false;
      generation.current++;
    };
  }, [api, tab, requestKey]);

  const current = info ? editedMeta(info, edits) : null;
  const missingIdentity =
    current !== null &&
    (!String(current.titleMain ?? '').trim() || !(Array.isArray(current.authors) && current.authors.length > 0));
  // 5.11: 내장 모델이 만든 AI 추정이 보이면 "외부 모델로 다시 시도"를 보일 수 있다(외부 모델을 쓸 수 있을 때)
  const builtinEstimate =
    info?.estimateProvider === 'builtin' && Object.values(info.sources).some((source) => source === 'llm');
  useEffect(() => {
    if ((!missingIdentity && !builtinEstimate) || llm) return;
    let active = true;
    void api.llmStatus().then((status) => {
      if (active) setLlm(status);
    });
    return () => {
      active = false;
    };
  }, [api, missingIdentity, builtinEstimate, llm]);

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
    if (!ok) showStatus(t('popup.paper.saveEditsFailed'));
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
    latestEdits.current = next;
    setTexts((previous) => ({ ...previous, [field]: text }));
    setEdits(next);
    send(next);
  };

  const revertField = (field: EditablePaperField, original: PaperMeta) => {
    const next = { ...edits };
    delete next[field];
    latestEdits.current = next;
    setEdits(next);
    setTexts((previous) => ({ ...previous, [field]: fieldText(original, field) }));
    send(next);
  };

  async function applyEstimate(
    paper: PaperInfo,
    result: EstimateResult,
    prefer?: 'builtin' | 'external',
    resumed = false,
  ) {
    if (!result.ok) {
      if (result.reason === 'locked' || result.reason === 'no-permission') {
        const generation = infoGeneration.current;
        const latest = await api.llmStatus();
        if (generation !== infoGeneration.current) return;
        setLlm(latest);
        setUnlockPrompt(prefer === 'external' ? 'retry' : 'estimate');
        return;
      }
      if (
        result.reason === 'auth-failed' ||
        result.reason === 'connection-failed' ||
        result.reason === 'empty-response'
      ) {
        setProviderError(result.reason);
        return;
      }
      showStatus(result.reason === 'no-text' ? t('popup.paper.aiNoText') : llmReasonMessage(result.reason));
      return;
    }
    // 빈 칸만 채운다(페이지 값을 덮지 않는다). 고친 칸은 고친 값이 그대로 보인다.
    // 5.11: 외부 모델로 다시 할 때는 앞선 AI 추정 칸만 비우고 다시 채운다(페이지 값·고친 값은 그대로).
    const base: PaperMeta = { ...paper.original };
    if (prefer === 'external')
      for (const [field, source] of Object.entries(paper.sources))
        if (source === 'llm') (base as Record<string, unknown>)[field] = field === 'authors' ? [] : '';
    const layered = applyLlmEstimates(base, result.fields);
    if (!layered.filled.length) {
      showStatus(t('popup.paper.aiNothing'));
      return;
    }
    const sources = { ...paper.sources };
    if (prefer === 'external')
      for (const [field, source] of Object.entries(sources)) if (source === 'llm') delete sources[field as never];
    for (const field of layered.filled) sources[field] = 'llm';
    setInfo({ ...paper, original: layered.metadata, sources, estimateProvider: result.provider });
    setTexts((previous) => {
      const next = { ...previous };
      for (const field of layered.filled)
        if (latestEdits.current[field] === undefined) next[field] = fieldText(layered.metadata, field);
      return next;
    });
    // 백그라운드에 저장해 이 논문의 다운로드 이름에도 쓰이게 한다(페이지 정보가 있는 논문). 없으면 화면·복사·내보내기에만 쓴다.
    if (target && !resumed) {
      const generation = infoGeneration.current;
      const saved = await api.saveEstimate(target, result.fields, result.provider).catch(() => false);
      if (generation !== infoGeneration.current) return;
      if (!saved) {
        showStatus(t('popup.paper.aiSaveFailed'));
        return;
      }
    }
    showStatus(t('popup.paper.aiDone'));
  }

  const estimate = async (paper: PaperInfo, prefer?: 'external' | 'builtin') => {
    const generation = infoGeneration.current;
    setEstimating(true);
    const result = await api.estimateBib(tab, prefer).catch(() => ({ ok: false as const, reason: 'error' as const }));
    if (generation !== infoGeneration.current) return;
    setEstimating(false);
    await applyEstimate(paper, result, prefer);
  };
  useResumedResult('estimate', tab, !!info && !info.readError, (result) => {
    if (!info) return;
    setLlm(null);
    void applyEstimate(info, result, 'builtin', true);
  });
  const startEstimate = async (paper: PaperInfo, retry = false) => {
    const generation = infoGeneration.current;
    setProviderError(null);
    setEstimating(true);
    const latest = await api.llmStatus();
    if (generation !== infoGeneration.current) return;
    setLlm(latest);
    setEstimating(false);
    if ((latest.externalLocked || latest.missingOrigin) && (retry || latest.preferExternal || !latest.available)) {
      setAccessError('');
      setUnlockPrompt(retry ? 'retry' : 'estimate');
      return;
    }
    await estimate(paper, retry ? 'external' : undefined);
  };

  const grantAccess = async (paper: PaperInfo, origin: string) => {
    const generation = infoGeneration.current;
    const granted = api.requestPermission(origin);
    setEstimating(true);
    setAccessError('');
    const permitted = await granted;
    if (generation !== infoGeneration.current) return;
    if (!permitted) {
      setAccessError(t('options.ai.reasonNoPermission'));
      setEstimating(false);
      return;
    }
    const latest = await api.llmStatus();
    if (generation !== infoGeneration.current) return;
    setLlm(latest);
    setEstimating(false);
    if (latest.externalLocked || latest.missingOrigin) return;
    setUnlockPrompt(null);
    await estimate(paper, 'external');
  };

  const unlockAndEstimate = async (paper: PaperInfo, form: HTMLFormElement) => {
    const generation = infoGeneration.current;
    const input = form.elements.namedItem('password') as HTMLInputElement | null;
    setEstimating(true);
    setAccessError('');
    if (!input) {
      setEstimating(false);
      return;
    }
    const unlocked = api.unlockVault(input.value);
    input.value = '';
    const didUnlock = await unlocked;
    if (generation !== infoGeneration.current) return;
    if (!didUnlock) {
      const latest = await api.llmStatus();
      if (generation !== infoGeneration.current) return;
      setLlm(latest);
      setAccessError(t('options.library.rename.unlockFailed'));
      setEstimating(false);
      return;
    }
    setUnlockPrompt(null);
    const latest = await api.llmStatus();
    if (generation !== infoGeneration.current) return;
    setLlm(latest);
    await estimate(paper, 'external');
  };

  const copy = async (text: string, what: string) => {
    showStatus((await api.copyText(text).catch(() => false)) ? t('common.copied', { what }) : t('common.copyFailed'));
  };

  const saveFile = async (format: 'bibtex' | 'ris') => {
    const ok = await api
      .saveTextFile(exportFilename(meta, preset, settings, format, reportPreset), paperExport(meta, format))
      .catch(() => false);
    showStatus(ok ? t('common.saved', { what: format === 'ris' ? '.ris' : '.bib' }) : t('common.saveFailed'));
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

  const fieldInput = (field: EditablePaperField, paperInfo: PaperInfo) => {
    const source = sourceOf(field);
    const id = `paper-field-${field}`;
    return (
      <div key={field} className="paper-entry min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5">
          <label htmlFor={id} className="text-xs font-medium text-text">
            {paperFieldLabel(field)}
          </label>
          <SourceBadge
            source={source}
            siteName={typeof info?.original.source === 'string' ? info.original.source : undefined}
          />
          {source !== 'user' && truncated.has(field) ? <TruncatedBadge /> : null}
          {source === 'user' && info?.academic ? (
            <button
              type="button"
              onClick={() => revertField(field, paperInfo.original)}
              className="ml-auto text-[11px] text-text-muted underline hover:text-text"
              aria-label={t('popup.paper.revertLabel', { field: paperFieldLabel(field) })}
            >
              {t('popup.paper.revert')}
            </button>
          ) : null}
        </div>
        <input
          id={id}
          value={texts[field]}
          onChange={changeField(field)}
          title={texts[field]}
          placeholder={field === 'authors' ? t('popup.paper.authorsPlaceholder') : undefined}
          className="rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus"
        />
      </div>
    );
  };

  const loadFailed = failedFor === requestKey;
  if (loadFailed || info?.readError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-sm text-danger">
          {t(loadFailed ? 'popup.paper.readInfoFailed' : 'popup.paper.readEditsFailed')}
        </p>
        <Button onClick={() => setReload((value) => value + 1)}>{t('popup.paper.retryRead')}</Button>
      </div>
    );
  }

  const filenameOutput = (
    <OutputField
      label={t('common.downloadName')}
      value={preview}
      onCopy={() => void copy(preview, t('common.nameWord'))}
      rows={2}
    />
  );
  return (
    <div className="flex flex-col gap-3">
      {providerError ? (
        <Notice tone="warn">
          <p role="alert" className="mb-2 text-sm">
            {llmReasonMessage(providerError)}
          </p>
          <ModelDownloadLink reason={providerError} />
        </Notice>
      ) : null}
      {info && unlockPrompt ? (
        <AccessDialog origin={llm?.missingOrigin} busy={estimating} onCancel={() => setUnlockPrompt(null)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!estimating) void unlockAndEstimate(info, event.currentTarget);
            }}
          >
            {llm?.missingOrigin ? (
              <p className="text-sm leading-relaxed text-text">
                {t('options.ai.accessHint', { origin: llm.missingOrigin })}
              </p>
            ) : null}
            <p className="text-sm leading-relaxed text-text">{t('popup.paper.unlockHint')}</p>
            {llm?.externalLocked && !llm.missingOrigin ? (
              <label className="flex flex-col gap-1 text-sm text-text">
                {t('options.ai.password')}
                <input
                  name="password"
                  type="password"
                  aria-label={t('options.ai.password')}
                  autoComplete="off"
                  required
                  disabled={estimating}
                  className="rounded-md border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus"
                />
              </label>
            ) : null}
            {accessError ? (
              <p role="alert" className="text-xs text-danger">
                {accessError}
              </p>
            ) : null}
            <div className="flex flex-col gap-2">
              {llm?.missingOrigin ? (
                <Button
                  key="permission"
                  type="button"
                  variant="primary"
                  disabled={estimating}
                  onClick={() => llm.missingOrigin && void grantAccess(info, llm.missingOrigin)}
                >
                  {t('options.ai.grantContinue')}
                </Button>
              ) : (
                <Button key="unlock" type="submit" variant="primary" disabled={estimating}>
                  {t('popup.paper.unlockEstimate')}
                </Button>
              )}
              {unlockPrompt === 'estimate' && llm?.available ? (
                <Button
                  size="sm"
                  disabled={estimating}
                  onClick={() => {
                    setUnlockPrompt(null);
                    void estimate(info, 'builtin');
                  }}
                >
                  {t('popup.paper.useBuiltin')}
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" disabled={estimating} onClick={() => setUnlockPrompt(null)}>
                {t('options.ai.cancel')}
              </Button>
            </div>
          </form>
        </AccessDialog>
      ) : null}

      <div className="popup-controls flex flex-col gap-2.5">
        <Switch
          label={t('popup.paper.switchLabel')}
          checked={settings.enabled.paper}
          onChange={(next) => onSettingsChange({ ...settings, enabled: { ...settings.enabled, paper: next } })}
          description={settings.enabled.paper ? undefined : t('popup.paper.switchOff')}
        />
        <PresetSelect
          label={t('common.presetLabel')}
          value={settings.activePreset.paper}
          builtin={choices.builtin}
          user={choices.user}
          onChange={(id) => onSettingsChange({ ...settings, activePreset: { ...settings.activePreset, paper: id } })}
        />
      </div>

      {!info ? (
        <p className="text-sm text-text-muted">{t('popup.paper.reading')}</p>
      ) : (
        !info.academic && <p className="text-xs leading-relaxed text-text-muted">{t('popup.paper.notFound')}</p>
      )}

      {info && missingIdentity && !unlockPrompt ? (
        <div className="estimate-tools">
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void startEstimate(info)}
              disabled={estimating || llm === null || (!llm.available && !llm.externalLocked && !llm.missingOrigin)}
            >
              {estimating ? t('popup.paper.aiEstimating') : t('popup.paper.aiEstimate')}
            </Button>
          </div>
          {llm && !llm.available && !llm.externalLocked && !llm.missingOrigin ? (
            <>
              <p className="text-xs text-text-muted">{llmReasonMessage(llm.reason ?? 'not-configured')}</p>
              <ResumeAction tab={tab} kind="estimate" reason={llm.reason} target={target} />
              <ModelDownloadLink reason={llm.reason} />
            </>
          ) : (
            <p className="text-xs text-text-muted">{t('popup.paper.aiHint')}</p>
          )}
        </div>
      ) : null}

      {info &&
      builtinEstimate &&
      !unlockPrompt &&
      (llm?.externalAvailable || llm?.externalLocked || llm?.missingOrigin) ? (
        <div className="estimate-tools">
          <div>
            <Button variant="secondary" size="sm" onClick={() => void startEstimate(info, true)} disabled={estimating}>
              {estimating ? t('popup.paper.aiEstimating') : t('popup.paper.aiRetryExternal')}
            </Button>
          </div>
          <p className="text-xs text-text-muted">{t('popup.paper.aiRetryExternalHint')}</p>
        </div>
      ) : null}

      {info?.academic && filenameOutput}
      {info?.academic &&
      !info.pdfViewer &&
      settings.enabled.paper &&
      (isRissThesis(tab.url) || info.rissListThesis) &&
      api.openSites ? (
        <Notice>
          {t('popup.paper.thesisHint')}{' '}
          <button type="button" className="underline" onClick={api.openSites}>
            {t('popup.paper.openSites')}
          </button>
        </Notice>
      ) : null}
      {info?.pdfViewer && info.academic && settings.enabled.paper && preview ? (
        <Button
          variant="primary"
          disabled={savingPdf}
          onClick={async () => {
            if (!info.pdfViewer || savingPdfRef.current) return;
            savingPdfRef.current = true;
            const generation = infoGeneration.current;
            setSavingPdf(true);
            let started = false;
            try {
              started = await api.saveViewerPdf(info.pdfViewer, preview);
            } catch {
              // 다운로드를 시작하지 못하면 기존 실패 안내를 보인다.
            } finally {
              savingPdfRef.current = false;
              setSavingPdf(false);
            }
            if (generation === infoGeneration.current)
              showStatus(started ? t('popup.paper.pdfStarted') : t('common.saveFailed'));
          }}
        >
          {t('popup.paper.savePdf')}
        </Button>
      ) : null}
      {info && (
        <section aria-label={t('popup.paper.fieldsLabel')} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t('popup.paper.fieldsLabel')}</h2>
          {EDITABLE_PAPER_FIELDS.filter((field) => !SECOND.has(field)).map((field) => {
            const pair = PAIRS[field];
            return pair ? (
              <div key={field} className="flex gap-2">
                {fieldInput(field, info)}
                {fieldInput(pair, info)}
              </div>
            ) : (
              fieldInput(field, info)
            );
          })}
        </section>
      )}

      <LearnSite
        api={api}
        tab={tab}
        missing={missingIdentity}
        onChanged={() => setReload((count) => count + 1)}
        showStatus={showStatus}
      />

      {info && (
        <>
          {!info.academic && filenameOutput}
          <OutputField
            label={t('common.citation')}
            value={citation}
            onCopy={() => void copy(citation, t('common.citation'))}
            rows={2}
          />
          <NormalizeTools
            meta={meta}
            preset={preset}
            onApply={(changes) => {
              // 5.7: 받아들인 정리는 고친 값으로 넣는다(칸마다 되돌리기가 된다)
              const next = { ...edits } as UserEdits;
              for (const change of changes) next[change.field] = change.after;
              setEdits(next);
              setTexts((previous) => {
                const updated = { ...previous };
                for (const change of changes) updated[change.field] = change.after;
                return updated;
              });
              send(next);
            }}
            onCopy={(text, what) => void copy(text, what)}
            showStatus={showStatus}
          />
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" onClick={() => void copy(paperExport(meta, 'bibtex'), 'BibTeX')}>
              {t('popup.paper.copyBibtex')}
            </Button>
            <Button size="sm" onClick={() => void copy(paperExport(meta, 'ris'), 'RIS')}>
              {t('popup.paper.copyRis')}
            </Button>
            <Button size="sm" onClick={() => void saveFile('bibtex')}>
              {t('popup.paper.saveBib')}
            </Button>
            <Button size="sm" onClick={() => void saveFile('ris')}>
              {t('popup.paper.saveRis')}
            </Button>
          </div>
        </>
      )}
      {status}
    </div>
  );
}
