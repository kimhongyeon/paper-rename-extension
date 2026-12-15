import type { ReactNode } from 'react';
import { hostMatchesDomain, SITES, siteForHost, type SiteEntry } from '../../core/sites/registry';
import { parseAllowedOrigin, type AllowedSite } from '../../core/sites/site-policy';
import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { PAPER_MESSAGES } from '../../core/messaging/messages';
import { checkLearnedAdapter, type LearnedAdapter } from '../../core/sites/user-adapter';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { useStatus } from '../popup/parts';

export interface LearnedEntry extends LearnedAdapter {
  host: string;
  at: number;
}

export interface LearnedSitesApi {
  list(): Promise<LearnedEntry[]>;
  /** adapter가 null이면 지운다 */
  save(host: string, adapter: LearnedAdapter | null): Promise<boolean>;
}

export const browserLearnedSitesApi: LearnedSitesApi = {
  async list() {
    const response = (await browser.runtime.sendMessage({ type: PAPER_MESSAGES.LIST_USER_ADAPTERS })) as {
      success?: boolean;
      adapters?: LearnedEntry[];
    } | null;
    if (!response || response.success === false || !Array.isArray(response.adapters))
      throw new Error('rules unavailable');
    return response.adapters;
  },
  async save(host, adapter) {
    try {
      const response = (await browser.runtime.sendMessage({
        type: PAPER_MESSAGES.SET_USER_ADAPTER,
        host,
        adapter,
      })) as {
        success?: boolean;
      } | null;
      return Boolean(response?.success);
    } catch {
      return false;
    }
  },
};

const ruleText = (entry: LearnedAdapter) =>
  JSON.stringify(
    { ...(entry.fields ? { fields: entry.fields } : {}), ...(entry.labels ? { labels: entry.labels } : {}) },
    null,
    2,
  );

function Editor({
  entry,
  onSave,
  onCancel,
}: {
  entry: LearnedEntry;
  onSave: (adapter: LearnedAdapter) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(() => ruleText(entry));
  const [errors, setErrors] = useState<string[]>([]);
  const submit = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setErrors([t('options.learned.notJson')]);
      return;
    }
    const checked = checkLearnedAdapter(parsed);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    onSave(checked.adapter);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs text-text-muted">
        {t('options.learned.editLabel', { host: entry.host })}
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={10}
        spellCheck={false}
        className="rounded-md border border-border bg-surface-raised p-2 font-mono text-xs text-text"
      />
      {errors.length ? (
        <ul className="list-disc pl-4 text-xs text-danger" role="alert">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-1.5">
        <Button size="sm" onClick={submit}>
          {t('options.learned.save')}
        </Button>
        <Button size="sm" onClick={onCancel}>
          {t('options.learned.cancel')}
        </Button>
      </div>
    </div>
  );
}

interface SiteListProps {
  api?: LearnedSitesApi;
  sites: AllowedSite[];
  renderAllowed: (site: AllowedSite) => ReactNode;
  renderBuiltin: (site: SiteEntry) => ReactNode;
}

export function SiteList({ api = browserLearnedSitesApi, sites, renderAllowed, renderBuiltin }: SiteListProps) {
  const [entries, setEntries] = useState<LearnedEntry[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [status, showStatus] = useStatus();
  const [readError, setReadError] = useState(false);
  const generation = useRef(0);

  const reload = async () => {
    const current = ++generation.current;
    try {
      const next = await api.list();
      if (current !== generation.current) return;
      setEntries(next);
      setReadError(false);
    } catch {
      if (current === generation.current) setReadError(true);
    }
  };
  useEffect(() => {
    const current = generation;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void reload();
    });
    return () => {
      active = false;
      current.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const save = async (host: string, adapter: LearnedAdapter | null) => {
    const ok = await api.save(host, adapter);
    showStatus(ok ? t(adapter ? 'options.learned.saved' : 'options.learned.deleted') : t('options.learned.failed'));
    if (ok) {
      setEditing(null);
      await reload();
    }
  };

  // 권한은 출처별, 규칙은 호스트별로 저장된다. 정확한 주소를 와일드카드보다 우선한다.
  const origins = sites.map((site) => ({ site, parsed: parseAllowedOrigin(site.origin) }));
  const rows = new Map<string, LearnedEntry[]>();
  for (const site of sites) rows.set(site.origin, []);
  const defaults = SITES.filter((site) => site.pages !== false);
  for (const site of defaults) rows.set(site.id, []);
  for (const entry of readError ? [] : (entries ?? [])) {
    const match =
      origins.find(({ parsed }) => parsed && !parsed.wildcard && parsed.host === entry.host) ??
      origins.find(({ parsed }) => parsed?.wildcard && hostMatchesDomain(entry.host, parsed.host));
    const builtin = siteForHost(entry.host);
    const key = match?.site.origin ?? (builtin && builtin.pages !== false ? builtin.id : entry.host);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key)!.push(entry);
  }
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-text">{t('options.learned.title')}</h2>
      <p className="text-xs text-text-muted">{t('options.learned.hint')}</p>
      {status}
      {readError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
          {t('popup.learn.readFailed')}
          <Button size="sm" onClick={() => void reload()}>
            {t('popup.paper.retryRead')}
          </Button>
        </div>
      )}
      <ul className="divide-y divide-border">
        {Array.from(rows, ([key, rules]) => {
          const allowed = sites.find((site) => site.origin === key);
          const builtin = defaults.find((site) => site.id === key);
          return (
            <li key={key} className="flex flex-col gap-1 py-3">
              {allowed ? (
                renderAllowed(allowed)
              ) : builtin ? (
                renderBuiltin(builtin)
              ) : (
                <span className="text-xs text-text-muted">{t('options.learned.inactive')}</span>
              )}
              {!readError && entries && !rules.length && (
                <span className="text-xs text-text-muted">
                  {t(builtin ? 'options.learned.builtin' : 'options.learned.none')}
                </span>
              )}
              {rules.map((entry) => (
                <div key={entry.host} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <strong>{t('options.learned.custom')}</strong>
                    {allowed?.origin !== 'https://' + entry.host && (
                      <span className="break-all text-text-muted">{entry.host}</span>
                    )}
                    <span className="ml-auto flex gap-1">
                      <Button size="sm" onClick={() => setEditing(entry.host)}>
                        {t('options.learned.edit')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void save(entry.host, null)}>
                        {t('options.learned.delete')}
                      </Button>
                    </span>
                  </div>
                  {editing === entry.host && (
                    <Editor
                      entry={entry}
                      onSave={(adapter) => void save(entry.host, adapter)}
                      onCancel={() => setEditing(null)}
                    />
                  )}
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
