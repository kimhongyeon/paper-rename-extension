import { useEffect, useEffectEvent, useState } from 'react';
import { browser } from 'wxt/browser';
import type { ActiveTab, EditTarget, EstimateResult, LearnResult } from './api';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { AccessDialog } from '../llm/AccessDialog';
import { BuiltinModelSection } from '../llm/BuiltinModelSection';
import { signalResume } from '../llm/resume';

type Results = { estimate: EstimateResult; learn: LearnResult };
export function useResumedResult<K extends keyof Results>(
  kind: K,
  tab: ActiveTab,
  enabled: boolean,
  apply: (value: Results[K]) => void,
) {
  const receive = useEffectEvent(apply);
  useEffect(() => {
    if (!enabled || !tab.id || !tab.url || !browser?.storage?.session) return;
    const key = 'builtinResult:' + kind + ':' + tab.id;
    let active = true;
    const show = (value: unknown) => {
      const data = value as { url: string; result: Results[K]; at: number } | undefined;
      if (!active || !data || data.url !== tab.url || Date.now() - data.at > 86400000) return;
      receive(data.result);
      void browser.storage.session.remove(key);
    };
    const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'session') show(changes[key]?.newValue);
    };
    browser.storage.onChanged.addListener(changed);
    void browser.storage.session.get(key).then((items) => show(items[key]));
    return () => {
      active = false;
      browser.storage.onChanged.removeListener(changed);
    };
  }, [enabled, tab.id, tab.url, kind]);
}

export function ResumeAction({
  tab,
  kind,
  target,
  reason,
}: {
  tab: ActiveTab;
  kind: keyof Results;
  target?: EditTarget | null;
  reason?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  if (!tab.id || !tab.url || (reason !== 'downloading' && reason !== 'needs-download')) return null;
  const job = { kind, url: tab.url, tabId: tab.id, target };
  const start = () => {
    setWaiting(true);
    void signalResume('start', job);
  };
  const dismiss = () => setOpen(false);
  return (
    <>
      <Button size="sm" disabled={waiting} onClick={() => (reason === 'downloading' ? start() : setOpen(true))}>
        {waiting
          ? t('popup.modelOffer.waiting')
          : kind === 'learn'
            ? t('popup.modelOffer.learn')
            : t('popup.modelOffer.estimate')}
      </Button>
      {open && (
        <AccessDialog title={t('popup.modelOffer.title')} busy={false} onCancel={dismiss}>
          <BuiltinModelSection offer={{ scan: false, dismiss, start }} />
        </AccessDialog>
      )}
    </>
  );
}
