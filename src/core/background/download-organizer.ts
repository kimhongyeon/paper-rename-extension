import { browser } from 'wxt/browser';
import { i18n } from '#i18n';
import { z } from 'zod';
import { validSuggestion, type FilenameSuggestion } from '../download/suggestion';
import { filenameByteLimit } from '../format/byte-limit';
import { PDF_MAX_BYTES } from '../pdf/reader';
import { baseName, fromKnownSite, isPdfDownload, type DownloadLike } from '../library/auto-fix';
import { folderAccess, type StoredFolder } from '../library/folder-store';
import type { DirLike } from '../library/fs-handles';
import {
  ORGANIZER,
  ORGANIZER_OFFERED,
  DISMISS_ORGANIZER,
  ORGANIZED,
  OrganizerSettings,
  receipts,
  type Receipt,
  RESUME_ORGANIZER,
} from '../library/organizer-config';
import { reportLocations } from './report-location';
import { choosePath, createDestination, planDestination, provinceKey } from '../library/organize-path';
import { renameEntry } from '../library/rename-exec';
import { nameKey } from '../library/rename-plan';
import { siteForUrl } from '../sites/registry';
import { isReportSite, trustedCandidates } from '../sites/site-policy';
import type { RuntimeConfig } from '../config/runtime-settings';
import type { LlmClient } from '../llm/client';
import { runLlmTask } from '../llm/run-task';

const PENDING = 'pendingOrganizePdfs';
const Job = z.object({
  settings: OrganizerSettings,
  stage: z.string().regex(/^pdf-[a-f0-9-]{36}\.pdf$/),
  name: z.string(),
  report: z.boolean(),
  excavation: z.boolean().optional(),
  named: z.boolean(),
  province: z.string().optional(),
  district: z.string().optional(),
  at: z.number(),
});
type Job = z.infer<typeof Job>;
interface Deps {
  library: () => Promise<StoredFolder | null>;
  inbox: () => Promise<StoredFolder | null>;
  config: () => Promise<RuntimeConfig>;
  client: LlmClient;
  identify: (stage: string, report: boolean, config: RuntimeConfig) => Promise<string | null>;
}
async function settings() {
  return OrganizerSettings.safeParse((await browser.storage.local.get(ORGANIZER))[ORGANIZER]).data;
}

async function receipt(result: Receipt, notify: boolean) {
  const local = browser.storage.local;
  const prior = receipts((await local.get(ORGANIZED))[ORGANIZED]);
  await local.set({
    [ORGANIZED]: [result, ...prior.filter((r) => r.file !== result.file || r.folder !== result.folder)].slice(0, 10),
  });
  if (notify) {
    await browser.notifications?.create({
      type: 'basic',
      iconUrl: browser.runtime.getURL('/icons/icon-128.png'),
      title: i18n.t(
        result.status === 'saved'
          ? 'organizer.saved'
          : result.status === 'fallback'
            ? 'organizer.fallback'
            : 'organizer.failed',
      ),
      message: result.folder + ' / ' + result.file,
    });
  }
}

export function createDownloadOrganizer(deps: Deps) {
  // Journal only downloads we routed. Serialize writes without blocking new downloads on AI.
  const jobs = async () =>
    z
      .record(z.string(), Job)
      .catch({})
      .parse((await browser.storage.local.get(PENDING))[PENDING]);
  let writing = Promise.resolve();
  function update(id: number, job?: Job) {
    const op = writing.then(async () => {
      const list = await jobs();
      if (job) list[id] = job;
      else delete list[id];
      await browser.storage.local.set({ [PENDING]: list });
    });
    writing = op.catch(() => undefined);
    return op;
  }

  // Suggestions precede the save dialog. Only a matching, completed download counts.
  const candidate = (id: number) => 'organizerCandidate:' + id;
  async function canOffer() {
    const flags = await browser.storage.local.get([ORGANIZER_OFFERED, DISMISS_ORGANIZER]);
    return !flags[ORGANIZER_OFFERED] && !flags[DISMISS_ORGANIZER];
  }
  async function offer(id: number, state: string) {
    const key = candidate(id);
    const session = browser.storage.session;
    const expected = (await session.get(key))[key];
    if (!expected) return;
    await session.remove(key);
    if (state !== 'complete' || !(await canOffer()) || (await deps.library())) return;
    const [item] = await browser.downloads.search({ id });
    if (item?.state !== 'complete') return;
    const saved = nameKey(baseName(item.filename));
    if (saved !== expected && saved.replace(/ \(\d+\)\.pdf$/, '.pdf') !== expected) return;
    await browser.storage.local.set({ [ORGANIZER_OFFERED]: true });
    // If Chrome has no focused window, the next manual popup still shows the invitation.
    await browser.action.openPopup().catch(() => undefined);
  }

  async function route(item: DownloadLike, suggestion?: FilenameSuggestion) {
    if (typeof item.id !== 'number' || (!suggestion && !isPdfDownload(item)) || (!suggestion && !fromKnownSite(item)))
      return;
    const cfg = await settings();
    if (!cfg) {
      if (suggestion) {
        const name = nameKey(baseName(suggestion.filename));
        if (name.endsWith('.pdf') && name !== nameKey(baseName(item.filename ?? '')) && (await canOffer()))
          await browser.storage.session.set({ [candidate(item.id)]: name });
      }
      return;
    }
    const report =
      reportLocations.has(item) ||
      [item.url, item.finalUrl, item.referrer].some(isReportSite) ||
      [item.url, item.finalUrl].some((value) =>
        trustedCandidates(value).some(
          (url) =>
            siteForUrl(url)?.id === 'heripo' &&
            /^\/api\/basecamp\/reports\/[^/]+\/files\/[^/]+\/download\/?$/.test(url.pathname),
        ),
      );
    const side = report ? 'report' : 'paper';
    if (!cfg[side] || !(await deps.config()).settings.enabled[side]) return;
    const name = baseName(suggestion?.filename || item.filename || '');
    if (!/\.pdf$/i.test(name)) return;
    const [inbox, root] = await Promise.all([deps.inbox(), deps.library()]);
    if (inbox?.pickedAt !== cfg.inbox || root?.pickedAt !== cfg.root) return;
    // A random basename binds the selected handle to this download even if another folder has the same name.
    const stage = 'pdf-' + crypto.randomUUID() + '.pdf';
    const routed = validSuggestion({ filename: (cfg.directPath ?? inbox.name) + '/' + stage });
    if (!routed) return;
    const location = report ? reportLocations.get(item) : undefined;
    const province = provinceKey(location?.province);
    const district = z
      .string()
      .regex(/^[가-힣 ]{2,20}$/)
      .safeParse(location?.district).data;
    const job: Job = {
      excavation: location?.excavation,
      province,
      district,
      settings: cfg,
      name,
      stage,
      report,
      named: !!suggestion,
      at: Date.now(),
    };
    await update(item.id, job);
    return routed;
  }

  async function finish(job: Job, size: number) {
    const [inbox, root, config] = await Promise.all([deps.inbox(), deps.library(), deps.config()]);
    const cfg = job.settings;
    const side = job.report ? 'report' : 'paper';
    const current = async (runtime?: RuntimeConfig) =>
      (runtime ?? (await deps.config())).settings.enabled[side] &&
      JSON.stringify(await settings()) === JSON.stringify(cfg);
    if (!inbox || !root || root.pickedAt !== cfg.root || inbox.pickedAt !== cfg.inbox || !(await current(config)))
      return;
    if ((await folderAccess(inbox.handle)) !== 'granted' || (await folderAccess(root.handle)) !== 'granted') {
      await browser.action.openPopup().catch(() => undefined);
      return 'wait';
    }
    const src = inbox.handle as DirLike;
    const open = async () => (await src.getFileHandle(job.stage)).getFile();
    const file = await open();
    if (file.size !== size || !(await file.slice(0, 1024).text()).includes('%PDF-')) return;
    const name =
      job.named || file.size > PDF_MAX_BYTES
        ? job.name
        : (await deps.identify(job.stage, job.report, config).catch(() => null)) || job.name;
    // The separate external consent covers filename and paths only.
    const area = !cfg.external && job.province ? [job.province, job.district].filter(Boolean).join(' ') + ' / ' : '';
    const plan = await planDestination(
      root.handle as DirLike,
      (job.report ? 'Report: ' : 'Paper: ') + area + name,
      cfg.mode,
      async (input) => {
        // Consent can change during PDF parsing or directory enumeration.
        if (!(await current())) return { ok: false, reason: 'cancelled' };
        return runLlmTask(
          deps.client,
          [choosePath],
          { task: choosePath.name, input, prefer: cfg.external ? 'default' : 'builtin' },
          undefined,
          'auto',
        );
      },
      job.province,
      job.report,
      job.excavation,
    ).catch(() => ({ parent: { dir: root.handle as DirLike, dirPath: [] }, add: [], fallback: true }));
    // An AI request can outlive a folder change, revocation or file replacement.
    const latest = await open();
    if (
      latest.size !== size ||
      latest.lastModified !== file.lastModified ||
      !(await current()) ||
      (await deps.library())?.pickedAt !== cfg.root ||
      (await deps.inbox())?.pickedAt !== cfg.inbox
    )
      return;
    const to = await createDestination(plan);
    const moved = await renameEntry(
      src,
      job.stage,
      name,
      { maxBytes: filenameByteLimit(), maxChars: config.settings.maxFilenameLength },
      cfg.directPath && !to.dirPath.length ? undefined : to,
    );
    if (!moved.ok) return;
    return {
      at: Date.now(),
      folder: [root.name, ...to.dirPath].join('/'),
      file: moved.to,
      status: plan.fallback ? 'fallback' : 'saved',
    } as const;
  }

  async function handle(id: number, state: string) {
    const job = (await jobs())[id];
    if (!job) return offer(id, state);
    if (state === 'interrupted' || Date.now() - job.at > 86400000) return update(id);
    const [item] = await browser.downloads.search({ id });
    if (!item || item.state === 'interrupted') return update(id);
    if (item.state !== 'complete') return;
    const folder = item.filename.slice(0, -baseName(item.filename).length).replace(/[\\/]+$/, '');
    const matches =
      baseName(item.filename) === job.stage && nameKey(baseName(folder)) === nameKey((await deps.inbox())?.name ?? '');
    // Local inference and file I/O can run longer than MV3's idle window without an
    // extension API call. Keep only this active transfer awake, never a waiting job.
    const pulse = setInterval(() => {
      void browser.runtime.getPlatformInfo().catch(() => undefined);
    }, 15_000);
    const stop = setTimeout(() => clearInterval(pulse), 240_000);
    const result = await (matches ? finish(job, item.fileSize) : Promise.resolve(undefined))
      .catch(() => undefined)
      .finally(() => {
        clearInterval(pulse);
        clearTimeout(stop);
      });
    if (result === 'wait') return;
    await update(id);
    await receipt(
      result ?? { at: Date.now(), folder: baseName(folder), file: baseName(item.filename), status: 'failed' },
      job.settings.notify,
    );
  }

  let queue = Promise.resolve();
  function onChanged(delta: { id: number; state?: { current?: string } }) {
    const state = delta.state?.current;
    if (state !== 'complete' && state !== 'interrupted') return;
    queue = queue.then(() => handle(delta.id, state)).catch(() => undefined);
    return queue;
  }
  const resume = () =>
    jobs().then((list) =>
      Promise.all(Object.keys(list).map((id) => onChanged({ id: Number(id), state: { current: 'complete' } }))),
    );
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes[RESUME_ORGANIZER]) void resume().catch(() => undefined);
  });
  return { route, onChanged, resume };
}
