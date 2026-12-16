import { AccessDialog } from '../llm/AccessDialog';
import { ResumeAction, useResumedResult } from './ResumeAction';
// 팝업의 "이 사이트 학습"(PLAN.md 11.6의 2, 5.5). 등록 사이트·사용자가 허용한 사이트에서만 한다(허용하지 않은 사이트는
// 사이트 탭에서 먼저 허용하도록 안내한다). 모델이 고른 요소로 확장이 규칙을 만들고, 이 페이지에서 읽은 값을 보인 뒤
// 사용자가 저장해야 쓴다. 저장한 규칙은 그 뒤 모델 없이 돈다. 고치기·지우기는 옵션의 "학습한 사이트"에서도 한다.
import { useEffect, useRef, useState } from 'react';
import type { LearnableField, LearnedAdapter } from '../../core/sites/user-adapter';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { ModelDownloadLink } from '../llm/ModelDownloadLink';
import { llmReasonMessage } from '../llm/reason';
import type { ActiveTab, LearnResult, LearnState, LlmAvailability, PopupApi } from './api';

const FIELD_KEYS = {
  title: 'popup.learn.field.title',
  subtitle: 'popup.learn.field.subtitle',
  author: 'popup.learn.field.author',
  containerTitle: 'popup.learn.field.containerTitle',
  publisher: 'popup.learn.field.publisher',
  year: 'popup.learn.field.year',
  volume: 'popup.learn.field.volume',
  issue: 'popup.learn.field.issue',
  page: 'popup.learn.field.page',
  DOI: 'popup.learn.field.doi',
} as const satisfies Record<LearnableField, string>;

function failureMessage(reason: Exclude<LearnResult, { ok: true }>['reason']): string {
  if (reason === 'no-outline') return t('popup.learn.noOutline');
  if (reason === 'nothing-found' || reason === 'invalid') return t('popup.learn.nothingFound');
  if (reason === 'stale') return t('popup.learn.stale');
  return llmReasonMessage(reason);
}

export interface LearnSiteProps {
  api: PopupApi;
  tab: ActiveTab;
  /** 서지가 덜 찬 페이지인가(허용하지 않은 사이트의 안내는 이때만 보인다) */
  missing: boolean;
  /** 저장·지우기 뒤 페이지 정보를 다시 읽는다 */
  onChanged: () => void;
  showStatus: (message: string) => void;
}

export function LearnSite({ api, tab, missing, onChanged, showStatus }: LearnSiteProps) {
  const [state, setState] = useState<LearnState | null>(null);
  const [loadedPage, setLoadedPage] = useState('');
  const [reloadVersion, setReloadVersion] = useState(0);
  const pageKey = `${tab.id ?? ''}:${tab.url ?? ''}`;
  const generation = useRef(0);
  const [llm, setLlm] = useState<LlmAvailability | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState(false);
  const [learning, setLearning] = useState(false);
  const [draft, setDraft] = useState<{
    automatic: boolean;
    adapter: LearnedAdapter;
    preview: Partial<Record<LearnableField, string>>;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const current = generation;
    current.current++;
    savingRef.current = false;
    void api.learnState(tab).then((loaded) => {
      if (!active) return;
      setDraft(null);
      setLearning(false);
      setSaving(false);
      setSaveError(false);
      setLlm(null);
      setLoadedPage(pageKey);
      setState(loaded);
      if (loaded.access === 'learnable') void api.llmStatus().then((status) => active && setLlm(status));
    });
    return () => {
      active = false;
      current.current++;
    };
  }, [api, tab, pageKey, reloadVersion]);

  function applyDraft(result: LearnResult) {
    if (!result.ok) {
      showStatus(failureMessage(result.reason));
      return;
    }
    if (result.automatic && (state?.learned || learning || draft)) return;
    setSaveError(false);
    setDraft({ automatic: !!result.automatic, adapter: result.adapter, preview: result.preview });
  }

  useResumedResult(
    'learn',
    tab,
    loadedPage === pageKey && state?.access === 'learnable' && !state.readError,
    (result) => {
      const current = generation.current;
      void api.llmStatus().then((status) => {
        if (current === generation.current) setLlm(status);
      });
      applyDraft(result);
    },
  );
  if (loadedPage !== pageKey || !state) return null;
  if (state.siteReadError)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
        {t('popup.site.readFailed')}
        <Button size="sm" onClick={() => setReloadVersion((version) => version + 1)}>
          {t('popup.paper.retryRead')}
        </Button>
      </div>
    );
  if (state.access === 'unsupported') return null;
  if (state.access === 'not-allowed')
    return missing ? <p className="text-xs text-text-muted">{t('popup.learn.allowFirst')}</p> : null;
  if (state.readError)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
        {t('popup.learn.readFailed')}
        <Button size="sm" onClick={() => setReloadVersion((version) => version + 1)}>
          {t('popup.paper.retryRead')}
        </Button>
      </div>
    );

  const learn = async () => {
    const current = generation.current;
    setLearning(true);
    const result = await api.learnSite(tab).catch(() => ({ ok: false as const, reason: 'error' as const }));
    if (current !== generation.current) return;
    setLearning(false);
    applyDraft(result);
  };
  const save = async () => {
    if (!draft || savingRef.current) return;
    const current = generation.current;
    savingRef.current = true;
    setSaving(true);
    const ok = await api.saveLearned(tab, draft.adapter).catch(() => false);
    if (current !== generation.current) return;
    savingRef.current = false;
    setSaving(false);
    if (!ok && draft.automatic) {
      setSaveError(true);
      return;
    }
    showStatus(ok ? t('popup.learn.saved') : t('popup.learn.saveFailed'));
    if (!ok) return;
    setDraft(null);
    setState({ ...state, learned: true });
    onChanged();
  };

  const forget = async () => {
    const current = generation.current;
    const ok = await api.saveLearned(tab, null).catch(() => false);
    if (current !== generation.current) return;
    showStatus(ok ? t('popup.learn.forgotten') : t('popup.learn.saveFailed'));
    if (!ok) return;
    setState({ ...state, learned: false });
    onChanged();
  };

  const preview = draft ? (
    <div className="flex flex-col gap-1 rounded-md border border-border p-2">
      <p className="text-xs font-medium text-text">{t('popup.learn.previewTitle')}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs">
        {(Object.keys(FIELD_KEYS) as LearnableField[])
          .filter((field) => draft.preview[field])
          .map((field) => (
            <div key={field} className="contents">
              <dt className="text-text-muted">{t(FIELD_KEYS[field])}</dt>
              <dd className="min-w-0 break-words text-text">{draft.preview[field]}</dd>
            </div>
          ))}
      </dl>
      <p className="text-xs text-text-muted">{t('popup.learn.previewHint')}</p>
      {saveError && (
        <p role="alert" className="text-xs text-danger">
          {t('popup.learn.saveFailed')}
        </p>
      )}
      <div className="flex gap-1.5">
        <Button disabled={saving} size="sm" onClick={() => void save()}>
          {t('popup.learn.save')}
        </Button>
        <Button disabled={saving} size="sm" onClick={() => setDraft(null)}>
          {t('popup.learn.cancel')}
        </Button>
      </div>
    </div>
  ) : null;
  return (
    <section className="flex flex-col gap-1" aria-label={t('popup.learn.title')}>
      {draft?.automatic ? (
        <AccessDialog title={t('popup.learn.suggest')} busy={saving} onCancel={() => setDraft(null)}>
          {preview}
        </AccessDialog>
      ) : (
        (preview ?? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" onClick={() => void learn()} disabled={learning || llm === null || !llm.available}>
              {learning ? t('popup.learn.learning') : state.learned ? t('popup.learn.relearn') : t('popup.learn.learn')}
            </Button>
            {state.learned ? (
              <Button size="sm" onClick={() => void forget()}>
                {t('popup.learn.forget')}
              </Button>
            ) : null}
          </div>
        ))
      )}
      {draft ? null : llm && !llm.available ? (
        <>
          <p className="text-xs text-text-muted">{llmReasonMessage(llm.reason ?? 'not-configured')}</p>
          <ResumeAction tab={tab} kind="learn" reason={llm.reason} />
          {!missing && <ModelDownloadLink reason={llm.reason} />}
        </>
      ) : (
        <p className="text-xs text-text-muted">
          {state.learned ? t('popup.learn.learnedHint') : t('popup.learn.hint')}
        </p>
      )}
    </section>
  );
}
