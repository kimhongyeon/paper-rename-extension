import { isAllowedSiteUrl, isKnownAcademicSite } from '../sites/site-policy';
import { isAutoExtractPage } from './llm-background';
import { learnSite } from './page-tasks';
import type { PageJob } from './model-resume';
import type { Area } from '../vault/vault';
import type { LlmRunPayload, LlmRunResponse } from '../llm/run-task';

export function createRuleSuggestion(deps: {
  session: Pick<Area, 'set' | 'get'>;
  valid(job: PageJob): Promise<boolean>;
  active(url: string, tabId: number): Promise<boolean>;
  open(): Promise<void>;
  run(payload: LlmRunPayload): Promise<LlmRunResponse>;
  defer(job: PageJob): Promise<void>;
}) {
  const running = new Set<string>();
  return async (url: string, tabId: number, resuming = false) => {
    const request = JSON.stringify([tabId, url]);
    if (running.has(request)) return;
    running.add(request);
    try {
      const job: PageJob = { kind: 'rule', url, tabId, key: '' };
      const eligible = async () =>
        (await deps.valid(job)) && isAutoExtractPage(url) && isAllowedSiteUrl(url) && !isKnownAcademicSite(url);
      if (!(await eligible())) return;
      const key = 'builtinResult:learn:' + tabId;
      const pending = (await deps.session.get(key))[key] as { url?: string; at?: number } | undefined;
      if (pending?.url === url && pending.at && Date.now() - pending.at < 86400000) return;
      const result = await learnSite(
        { id: tabId, url },
        (payload) => deps.run({ ...payload, prefer: 'builtin' }),
        true,
      );
      if (!(await eligible())) return;
      if (!result.ok) {
        if (!resuming && (result.reason === 'needs-download' || result.reason === 'downloading'))
          return deps.defer(job);
        return;
      }
      await deps.session.set({ [key]: { url, at: Date.now(), result: { ...result, automatic: true } } });
      if (await deps.active(url, tabId)) await deps.open().catch(() => undefined);
    } finally {
      running.delete(request);
    }
  };
}
