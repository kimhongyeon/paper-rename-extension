// 폴더 정리 탭의 이름 바꾸기(PLAN.md 12.4 2·3·5·6번, 6.5): 찾기 → 분석(진행·취소) → 미리보기(줄마다 고치기·빼기) → 실행 → 결과.
// - 분석 중 전송이 일어나므로(Crossref에 DOI, 모델에 PDF 글·첫 쪽 그림) 알림은 분석 단추 앞에 둔다(12.4 안전장치).
// - Crossref 허락·키 보관소 잠금·외부 모델 필요는 파일마다 묻지 않고 분석이 끝난 뒤 한 번씩 묻고, 해당 파일만 다시 분석한다.
// - 실행 단추의 클릭 처리는 권한 요청을 맨 먼저 부른다(이미 허용이면 창 없이 granted).
// - 분류 방식은 이번 화면에서만 선택한다. 주제 분류 결과는 미리보기에서 변경·제외한 뒤 일괄 실행한다.
// - 되돌리기(6.8): RenameUndo. 실행 뒤 기록은 최근 실행 KEEP_RUNS개만 남기고, 되돌린 뒤에는 표를 비운다.
import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeFiles, proposeName, type NamingConfig } from '../../core/library/analyze';
import { classifyByRules, type RuleDecision } from '../../core/library/classify-rules';
import {
  classifyTopics,
  combineDecision,
  type TopicDestination,
  topicFolders,
  topicSignature,
  wantsTopic,
  type FolderDecision,
  type TopicFile,
  type TopicStop,
} from '../../core/library/classify-topic';
import { TOPIC_MAX_FOLDERS } from '../../core/llm/tasks/classify-topic';
import type { DirLike } from '../../core/library/fs-handles';
import type { StoredFolder } from '../../core/library/folder-store';
import { runRenames, type JobOutcome, type RenameJob, type RunStop } from '../../core/library/rename-exec';
import { KEEP_RUNS } from '../../core/library/rename-journal';
import { nameKey, normalizeNewName, planNames, type PlannedName } from '../../core/library/rename-plan';
import { dirKeyOf, scanFolder, type ScannedFolder, type ScannedPdf, type ScanResult } from '../../core/library/scan';
import type { QuotaBlock } from '../../core/llm/usage/limits';
import type { DocKind } from '../../core/model/doc-kind';
import type { CrossrefConsent, ResolveOutcome, UnresolvedReason } from '../../core/pdf/resolve-bib';
import type { VaultProvider } from '../../core/vault/vault';
import { AccessDialog } from '../llm/AccessDialog';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { ModelDownloadLink } from '../llm/ModelDownloadLink';
import { llmReasonText } from '../llm/reason';
import { quotaBlockMessage } from '../llm/usage';
import { createBrowserRenameApi, type RenameApi, type RenameSession } from './rename-api';
import { FAILED_KEYS, RenameUndo } from './RenameUndo';

interface Row {
  file: ScannedPdf;
  outcome: ResolveOutcome | null;
  /** 서지로 지은 이름 */
  proposed: string | null;
  /** 사용자가 고친 이름(없으면 proposed) */
  edit: string | null;
  include: boolean;
  /** 사용자가 고른 옮길 곳(없으면 제안을 따른다). '' 그대로, 'f:열쇠' 있는 폴더, 'n:열쇠' 새 폴더 */
  target: string | null;
  /** 사용자가 이 줄을 건드렸다(새 폴더 체크를 바꿔도 고름을 다시 정하지 않는다) */
  touched: boolean;
  result?: JobOutcome;
}

const STAY = '';
const folderValue = (key: string) => `f:${key}`;
const newValue = (key: string) => `n:${key}`;
const joinKey = (parentKey: string, name: string) => (parentKey ? `${parentKey}/${name}` : name);

/** 제안을 따를 때의 옮길 곳 */
function suggested(decision: FolderDecision | undefined): string {
  if (decision?.status === 'move' && decision.preselect) return folderValue(decision.key);
  if (decision?.status === 'create' && decision.preselect) return newValue(joinKey(decision.parentKey, decision.name));
  return STAY;
}

/** 줄의 옮길 곳. 고른 새 폴더가 지금 제안에 없으면(새 폴더 체크를 끄면) 그대로. 있는 폴더는 이번 스캔의 목록에서만 고른다 */
function targetOf(row: Row, decision: FolderDecision | undefined): string {
  const value = row.target ?? suggested(decision);
  if (value.startsWith('f:')) return value;
  if (decision?.status === 'create' && value === newValue(joinKey(decision.parentKey, decision.name))) return value;
  return STAY;
}

const KIND_KEYS = {
  article: 'options.library.rename.kind.article',
  thesis: 'options.library.rename.kind.thesis',
  report: 'options.library.rename.kind.report',
  book: 'options.library.rename.kind.book',
  other: 'options.library.rename.kind.other',
} as const satisfies Record<DocKind, string>;

const folderLabel = (key: string) => (key ? `${key}/` : t('options.library.rename.folderRoot'));

type Phase = 'idle' | 'analyzing' | 'classifying' | 'ready' | 'permission' | 'renaming' | 'done';

/** 화면이 열려 있는 동안 같은 파일을 다시 분석하지 않는다(12.4 3번) */
const CACHE = new Map<string, ResolveOutcome>();
/** 주제 분류 결과(폴더 목록 열쇠·파일·제목마다). 실패는 기억하지 않는다 */
const TOPIC_CACHE = new Map<string, TopicPick>();
const MODES = ['rename', 'existing', 'extend', 'fresh'] as const;
type Mode = (typeof MODES)[number];

type TopicPick = TopicDestination | null;

const TOPIC_STOP_KEYS = {
  locked: 'options.library.rename.topic.locked',
  'needs-external': 'options.library.rename.topic.needsExternal',
  quota: 'options.library.rename.topic.quota',
  aborted: 'options.library.rename.topic.aborted',
} as const satisfies Record<Exclude<TopicStop, 'error'>, string>;

/** 주제 분류에 넣을 파일(서지를 얻었고 주제 폴더 밖) */
function topicFileOf(row: Row, mode: Mode): TopicFile | null {
  const outcome = row.outcome;
  if (outcome?.status !== 'resolved' || row.result) return null;
  const fields = outcome.fields;
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
  const title = text(fields.titleMain) ?? '';
  const file: TopicFile = {
    id: row.file.id,
    title,
    dirPath: row.file.dirPath,
    ...(text(fields.titleSub) ? { subtitle: text(fields.titleSub) } : {}),
    ...(text(fields.journalName) ? { journal: text(fields.journalName) } : {}),
    ...(text(fields.year) ? { year: text(fields.year) } : {}),
    ...(outcome.kind ? { kind: outcome.kind } : {}),
  };
  return (mode === 'fresh' ? !!title : wantsTopic(file)) ? file : null;
}

const topicCacheKey = (signature: string, file: TopicFile) =>
  `${signature}\u0000${file.id}\u0000${file.title}\u0000${file.subtitle}\u0000${file.kind}`;
let defaultApi: RenameApi | null = null;

const UNRESOLVED_KEYS = {
  'read-failed': 'options.library.rename.unresolved.readFailed',
  'render-failed': 'options.library.rename.unresolved.renderFailed',
  'llm-failed': 'options.library.rename.unresolved.llmFailed',
  'no-result': 'options.library.rename.unresolved.noResult',
  aborted: 'options.library.rename.unresolved.aborted',
  quota: 'options.library.rename.unresolved.quota',
} as const satisfies Record<UnresolvedReason, string>;

const STOPPED_KEYS = {
  permission: 'options.library.rename.stopped.permission',
  journal: 'options.library.rename.stopped.journal',
  aborted: 'options.library.rename.stopped.aborted',
} as const satisfies Record<RunStop, string>;

const PROVIDER_KEYS = {
  openai: 'options.library.rename.provider.openai',
  anthropic: 'options.library.rename.provider.anthropic',
  google: 'options.library.rename.provider.google',
  openai_compatible: 'options.library.rename.provider.compatible',
} as const satisfies Record<VaultProvider, string>;

const isQuota = (outcome: ResolveOutcome) => outcome.status === 'unresolved' && outcome.reason === 'quota';

function sourceText(outcome: ResolveOutcome): string {
  switch (outcome.status) {
    case 'resolved':
      return t(
        outcome.via === 'doi'
          ? 'options.library.rename.viaDoi'
          : outcome.via === 'text'
            ? 'options.library.rename.viaText'
            : 'options.library.rename.viaOcr',
      );
    case 'needs-crossref-consent':
      return t('options.library.rename.needsConsent');
    case 'needs-external-model':
      return t('options.library.rename.needsExternal');
    case 'locked':
      return t('options.library.rename.locked');
    default:
      if (outcome.reason === 'llm-failed' && outcome.detail) return llmReasonText(outcome.detail);
      return t(UNRESOLVED_KEYS[outcome.reason]);
  }
}

function decide(row: Row, folders: readonly ScannedFolder[], createYearFolders: boolean): RuleDecision | undefined {
  const outcome = row.outcome;
  if (outcome?.status !== 'resolved') return undefined;
  const year = typeof outcome.fields.year === 'string' ? outcome.fields.year : undefined;
  return classifyByRules(
    folders,
    {
      dirPath: row.file.dirPath,
      year,
      kind: outcome.kind,
      title: outcome.fields.titleMain,
      subtitle: outcome.fields.titleSub,
    },
    { createYearFolders },
  );
}

/** 건드리지 않은 줄의 기본 고름: 이름이 바뀌거나 제안한 폴더로 옮긴다 */
function autoInclude(row: Row, decision: FolderDecision | undefined): boolean {
  const renamed = row.proposed !== null && nameKey(row.proposed) !== nameKey(row.file.name);
  return row.proposed !== null && (renamed || suggested(decision) !== STAY);
}

function destination(
  row: Row,
  folders: readonly ScannedFolder[],
  mode: Mode,
  years: boolean,
  topic?: TopicPick,
): FolderDecision | undefined {
  if (mode === 'rename') return;
  return combineDecision(mode === 'fresh' ? undefined : decide(row, folders, years), topic);
}

function withOutcome(
  row: Row,
  outcome: ResolveOutcome,
  naming: NamingConfig,
  folders: readonly ScannedFolder[],
  createYearFolders: boolean,
  mode: Mode,
): Row {
  const proposed = outcome.status === 'resolved' ? proposeName(outcome.fields, row.file.name, naming) : null;
  const next: Row = { ...row, outcome, proposed, edit: null, target: null, touched: false };
  return { ...next, include: autoInclude(next, destination(next, folders, mode, createYearFolders)) };
}

export function FolderRename({ folder, api }: { folder: StoredFolder; api?: RenameApi }) {
  const [lib] = useState(() => api ?? (defaultApi ??= createBrowserRenameApi()));
  const root = folder.handle as DirLike;
  const [phase, setPhase] = useState<Phase>('idle');
  const [rows, setRows] = useState<Row[]>([]);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const scannedFolders = useMemo(() => scan?.folders ?? [], [scan]);
  const [naming, setNaming] = useState<NamingConfig | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [externalName, setExternalName] = useState<VaultProvider | null>(null);
  /** 외부 모델을 연결했지만 키 보관소가 잠겼다(그러면 글 PDF는 내장 모델로 가서 "외부 모델 필요"·"AI 오류"로 끝난다) */
  const [missingOrigin, setMissingOrigin] = useState('');
  const [accessDismissed, setAccessDismissed] = useState(false);
  const dismissAccess = () => {
    setPassword('');
    setAccessDismissed(true);
  };
  const [restoring, setRestoring] = useState(false);
  const [vaultLocked, setVaultLocked] = useState(false);
  const [password, setPassword] = useState('');
  /** 사용 한도에 걸린 파일이 있을 때 지금 막혀 있는지: null 지금은 풀림, 'unknown' 읽지 못함, undefined 아직 묻지 않음 */
  const [quotaBlock, setQuotaBlock] = useState<QuotaBlock | null | 'unknown' | undefined>(undefined);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  /** 새 연도 폴더 만들기(이번 분석에만, 저장하지 않는다) */
  const [mode, setMode] = useState<Mode>('existing');
  const allowNew = mode === 'extend' || mode === 'fresh';
  const [createFolders, setCreateFolders] = useState(false);
  /** 주제 분류 제안(파일 ID → 폴더·근거, none이면 null) */
  const [topics, setTopics] = useState<Map<string, TopicPick>>(new Map());
  /** 주제 분류가 멈춘 이유(잠김이면 잠금을 풀고 이어서 분류한다) */
  const [topicStop, setTopicStop] = useState<TopicStop | null>(null);
  /** 되돌리는 중(그동안 분석·실행을 막는다) */
  const [undoing, setUndoing] = useState(false);
  /** 실행 뒤 되돌리기 목록을 다시 읽게 한다 */
  const [undoVersion, setUndoVersion] = useState(0);
  const createRef = useRef(false);
  const consent = useRef<CrossrefConsent>('unknown');
  const session = useRef<RenameSession | null>(null);
  const abort = useRef<AbortController | null>(null);
  const executing = useRef(false);

  useEffect(() => {
    let active = true;
    void lib.aiState().then((state) => {
      if (active) applyAi(state);
    });
    return () => {
      active = false;
      abort.current?.abort();
      session.current?.dispose();
      session.current = null;
    };
  }, [lib]);

  function applyAi(state: Awaited<ReturnType<RenameApi['aiState']>>) {
    const provider = state?.config.activeExternal ?? null;
    setExternalName(provider);
    setMissingOrigin(state?.permission && !state.permission.granted ? state.permission.origin : '');
    setVaultLocked(Boolean(provider && state?.vault.exists && !state.vault.unlocked));
  }

  async function analyze(files: ScannedPdf[], config: NamingConfig, folders: readonly ScannedFolder[]) {
    const controller = new AbortController();
    abort.current = controller;
    setAccessDismissed(false);
    setPhase('analyzing');
    setProgress({ done: 0, total: files.length });
    setQuotaBlock(undefined);
    try {
      session.current ??= await lib.session();
      const current = session.current;
      const answer = consent.current;
      await analyzeFiles(files, {
        resolve: (bytes, signal) => current.resolve(answer, bytes, signal),
        cache: CACHE,
        signal: controller.signal,
        onProgress: (done, total, file, outcome) => {
          setProgress({ done, total });
          setRows((prev) =>
            prev.map((row) =>
              row.file.id === file.id ? withOutcome(row, outcome, config, folders, createRef.current, mode) : row,
            ),
          );
        },
      });
      if (controller.signal.aborted) setMessage({ tone: 'error', text: t('options.library.rename.cancelled') });
    } catch {
      setMessage({ tone: 'error', text: t('options.library.rename.analyzeFailed') });
    }
    setPhase('ready');
  }

  function resetYearFolderChoice() {
    createRef.current = false;
    setCreateFolders(false);
  }

  async function start() {
    // 첫 분석 전에 고른 값과 같은 분석의 동의 후 재시도는 유지한다.
    if (scan) resetYearFolderChoice();
    setMessage(null);
    setSummary(null);
    setAccessDismissed(false);
    setPhase('analyzing');
    setProgress({ done: 0, total: 0 });
    // 전송 알림·잠금 안내가 지금 설정을 따르게 분석마다 다시 읽는다
    let config: NamingConfig;
    let answer: CrossrefConsent;
    let ai: Awaited<ReturnType<RenameApi['aiState']>>;
    try {
      [config, answer, ai] = await Promise.all([lib.naming(), lib.crossrefConsent(), lib.aiState()]);
    } catch {
      setMessage({ tone: 'error', text: t('options.library.rename.analyzeFailed') });
      setPhase('idle');
      return;
    }
    applyAi(ai);
    setNaming(config);
    consent.current = answer;
    let found: ScanResult;
    try {
      found = await scanFolder(root);
    } catch {
      setMessage({ tone: 'error', text: t('options.library.rename.scanFailed') });
      setPhase('idle');
      return;
    }
    setScan(found);
    setTopics(new Map());
    setTopicStop(null);
    setRows(
      found.files.map((file) => ({
        file,
        outcome: null,
        proposed: null,
        edit: null,
        include: false,
        target: null,
        touched: false,
      })),
    );
    if (!found.files.length) {
      setMessage({ tone: 'ok', text: t('options.library.rename.noPdf') });
      setPhase('idle');
      return;
    }
    await analyze(found.files, config, found.folders);
  }

  /** 상태가 이런 파일들만 다시 분석한다 */
  const rerun = (match: (outcome: ResolveOutcome) => boolean) => {
    if (!naming) return;
    setMessage(null);
    void analyze(
      rows.filter((row) => row.outcome && match(row.outcome)).map((row) => row.file),
      naming,
      scannedFolders,
    );
  };

  const answerConsent = (value: 'granted' | 'denied') => {
    consent.current = value;
    rerun((outcome) => outcome.status === 'needs-crossref-consent');
  };

  /** 잠금을 풀면 다시 볼 파일: 잠김, 그리고 외부 모델이 잠겨 있던 동안의 "외부 모델 필요"·"AI 오류" */
  const unlockable = (outcome: ResolveOutcome) =>
    outcome.status === 'locked' ||
    (vaultLocked &&
      (outcome.status === 'needs-external-model' ||
        (outcome.status === 'unresolved' && outcome.reason === 'llm-failed')));

  /** 주제 폴더로 분류(6.7). 기억한 결과는 다시 묻지 않고, 처음 실패에서 멈춘다 */
  async function classify() {
    const allFolders = topicFolders(scannedFolders);
    const files = rows.map((row) => topicFileOf(row, mode)).filter((file): file is TopicFile => file !== null);
    if ((!allowNew && !allFolders.length) || !files.length || !scan) return;
    setMessage(null);
    setTopicStop(null);
    const signature = mode + ':' + topicSignature(allFolders.slice(0, TOPIC_MAX_FOLDERS));
    const remembered = new Map<string, TopicPick>();
    const ask: TopicFile[] = [];
    for (const file of files) {
      const hit = allowNew ? undefined : TOPIC_CACHE.get(topicCacheKey(signature, file));
      if (hit === undefined) ask.push(file);
      else remembered.set(file.id, hit);
    }
    const controller = new AbortController();
    abort.current = controller;
    setAccessDismissed(false);
    setPhase('classifying');
    setProgress({ done: 0, total: ask.length });
    let result: Awaited<ReturnType<typeof classifyTopics>>;
    try {
      result = ask.length
        ? await classifyTopics({
            folders: allFolders,
            fresh: mode === 'fresh',
            ...(allowNew ? { rootNames: scan.names.get('') ?? [] } : {}),
            files: ask,
            runTask: lib.runTask,
            signal: controller.signal,
            onProgress: (done, total) => setProgress({ done, total }),
          })
        : { picks: new Map(), truncated: allFolders.length > TOPIC_MAX_FOLDERS };
    } catch {
      result = { picks: new Map(), stopped: { reason: 'error', detail: 'error' }, truncated: false };
    }
    const byId = new Map(ask.map((file) => [file.id, file]));
    for (const [id, pick] of result.picks) {
      const file = byId.get(id);
      if (file && !allowNew) TOPIC_CACHE.set(topicCacheKey(signature, file), pick);
    }
    const found = new Map([...remembered, ...result.picks]);
    setTopics((prev) => new Map([...prev, ...found]));
    setRows((prev) =>
      prev.map((row) =>
        row.touched || !found.has(row.file.id)
          ? row
          : {
              ...row,
              include: autoInclude(row, destination(row, scan.folders, mode, createFolders, found.get(row.file.id))),
            },
      ),
    );
    const truncated = result.truncated
      ? ` ${t('options.library.rename.topic.truncated', { max: TOPIC_MAX_FOLDERS })}`
      : '';
    const stop = result.stopped;
    if (stop) {
      if (stop.reason === 'locked' || stop.detail === 'no-permission') {
        const state = await lib.aiState().catch(() => undefined);
        if (state !== undefined) applyAi(state);
        setTopicStop(stop.reason);
      }
      let text =
        stop.reason === 'error'
          ? t('options.library.rename.topic.error', { reason: llmReasonText(stop.detail) })
          : t(TOPIC_STOP_KEYS[stop.reason]);
      if (stop.reason === 'quota') {
        const block = (await lib.usageStatus().catch(() => null))?.block;
        if (block) text = `${text} ${quotaBlockMessage(block)}`;
      }
      setMessage({ tone: 'error', text: `${text}${truncated}` });
    } else {
      const count = [...found.values()].filter(Boolean).length;
      setMessage({
        tone: 'ok',
        text: `${count ? t('options.library.rename.topic.done', { count }) : t('options.library.rename.topic.nothing')}${truncated}`,
      });
    }
    setPhase('ready');
  }

  const unlock = async () => {
    setRestoring(true);
    if (missingOrigin) {
      const allowed = await lib.requestPermission(missingOrigin).catch(() => false);
      if (!allowed) {
        setPassword('');
        setMessage({ tone: 'error', text: t('options.ai.reasonNoPermission') });
        setRestoring(false);
        return;
      }
      setMissingOrigin('');
      if (needsPassword) {
        setRestoring(false);
        return;
      }
    }
    if (!lockedCount && topicStop !== 'locked') {
      setRestoring(false);
      if (topicStop === 'needs-external') void classify();
      else rerun(needsPermission);
      return;
    }
    const unlocking = lib.unlock(password);
    setPassword('');
    const result = await unlocking.catch(() => null);
    setRestoring(false);
    if (!result?.ok) {
      setMessage({ tone: 'error', text: t('options.library.rename.unlockFailed') });
      return;
    }
    setVaultLocked(false);
    // 잠겨서 못 읽은 파일이 있으면 그것을 먼저 다시 분석한다(주제 분류는 그 뒤 단추를 다시 눌러 이어 간다)
    if (lockedCount || topicStop !== 'locked') {
      setTopicStop(null);
      rerun(unlockable);
      return;
    }
    void classify();
  };

  const folders = useMemo(() => new Map(scannedFolders.map((f) => [f.key, f])), [scannedFolders]);
  const decisions = useMemo(
    () =>
      new Map(
        // 주제 제안은 서지를 얻은 줄에만 생기고, 서지를 얻은 줄은 같은 스캔에서 다시 분석하지 않는다
        rows.map((row): [string, FolderDecision | undefined] => [
          row.file.id,
          destination(row, scannedFolders, mode, createFolders, topics.get(row.file.id)),
        ]),
      ),
    [rows, scannedFolders, createFolders, topics, mode],
  );
  const changeMode = (next: Mode) => {
    setMode(next);
    resetYearFolderChoice();
    setTopics(new Map());
    setTopicStop(null);
    setMessage(null);
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        target: null,
        include: row.touched ? row.include : autoInclude(row, destination(row, scannedFolders, next, false)),
      })),
    );
  };

  const toggleCreate = (value: boolean) => {
    createRef.current = value;
    setCreateFolders(value);
    // 건드리지 않은 줄은 새 제안에 맞춰 고름을 다시 정한다
    setRows((prev) =>
      prev.map((row) =>
        row.touched || row.result
          ? row
          : {
              ...row,
              include: autoInclude(row, destination(row, scannedFolders, mode, value, topics.get(row.file.id))),
            },
      ),
    );
  };

  const { plan, desiredOf } = useMemo(() => {
    const limits = naming?.limits ?? { maxChars: 180, maxBytes: 0 };
    const items = rows.map((row) => {
      const typed = row.edit ?? row.proposed;
      const target = targetOf(row, decisions.get(row.file.id));
      const desired = row.include && typed ? normalizeNewName(typed, limits) : null;
      return {
        id: row.file.id,
        dirKey: dirKeyOf(row.file.dirPath),
        current: row.file.name,
        desired,
        ...(target === STAY ? {} : { toKey: target.slice(2) }),
      };
    });
    return {
      plan: new Map(planNames(items, scan?.names ?? new Map(), limits).map((p) => [p.id, p])),
      desiredOf: new Map(items.map((item) => [item.id, item.desired])),
    };
  }, [rows, naming, scan, decisions]);

  const jobs: RenameJob[] = rows.flatMap((row): RenameJob[] => {
    const planned = plan.get(row.file.id);
    const desired = desiredOf.get(row.file.id);
    if (planned?.status !== 'rename' || row.result || !desired) return [];
    // 실행에는 번호를 붙이기 전 이름을 넘긴다: 실행이 폴더를 다시 읽어 번호를 붙인다(미리보기 이름을 넘기면 그 사이 생긴 같은
    // 이름에 "(2) (2)"가 된다). 앞 줄에서 옮겨 넣은 이름도 그때 폴더에 있으므로 미리보기와 같은 번호가 된다
    const job: RenameJob = {
      id: row.file.id,
      dir: row.file.dir,
      dirPath: row.file.dirPath,
      current: row.file.name,
      desired,
    };
    if (planned.toKey === undefined) return [job];
    const dest = folders.get(planned.toKey);
    if (dest) return [{ ...job, to: { dir: dest.handle, dirPath: dest.dirPath } }];
    const decision = decisions.get(row.file.id);
    const parent = decision?.status === 'create' ? folders.get(decision.parentKey) : undefined;
    // 새 폴더는 제안(스캔한 폴더 아래)에서만 만든다
    return decision?.status === 'create' && parent
      ? [{ ...job, createIn: { parent: parent.handle, parentPath: parent.dirPath, name: decision.name } }]
      : [];
  });

  const execute = () => {
    if (!naming || executing.current) return;
    executing.current = true;
    // 권한 요청을 맨 먼저(사용자 동작을 잃지 않게). 이미 허용이면 창 없이 granted
    let asking: Promise<PermissionState>;
    try {
      asking = folder.handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied' as const);
    } catch {
      asking = Promise.resolve('denied');
    }
    const list = jobs;
    const controller = new AbortController();
    abort.current = controller;
    setPhase('permission');
    void asking
      .then(async (access) => {
        if (controller.signal.aborted) return;
        if (access !== 'granted') {
          setMessage({ tone: 'error', text: t('options.library.rename.noPermission') });
          setPhase('ready');
          return;
        }
        setMessage(null);
        setPhase('renaming');
        setProgress({ done: 0, total: list.length });
        let result: Awaited<ReturnType<typeof runRenames>>;
        try {
          result = await runRenames(list, {
            root,
            journal: lib.journal,
            runId: lib.newRunId(),
            pickedAt: folder.pickedAt,
            limits: naming.limits,
            signal: controller.signal,
            onResult: (outcome) => {
              setProgress((prev) => ({ ...prev, done: prev.done + 1 }));
              setRows((prev) => prev.map((row) => (row.file.id === outcome.id ? { ...row, result: outcome } : row)));
            },
          });
        } catch {
          // 일부 파일이 이미 바뀌었을 수 있으므로 낡은 미리보기로 재실행하지 않는다.
          setMessage({ tone: 'error', text: t('options.library.rename.executeFailed') });
          setPhase('done');
          setUndoVersion((n) => n + 1);
          return;
        }
        setSummary({
          ...result,
          counted: result.outcomes.filter((o) => o.ok && o.counter).length,
          moved: result.outcomes.filter((o) => o.ok && o.toDirPath).length,
        });
        setPhase('done');
        await lib.journal.trimRuns(KEEP_RUNS).catch(() => 0);
        setUndoVersion((n) => n + 1);
      })
      .finally(() => {
        executing.current = false;
      });
  };

  const setRow = (id: string, patch: Partial<Row>) =>
    setRows((prev) => prev.map((row) => (row.file.id === id ? { ...row, ...patch } : row)));

  const working = phase === 'analyzing' || phase === 'classifying' || phase === 'renaming';
  const busy = working || phase === 'permission' || undoing;

  /** 되돌린 뒤: 표의 이름·자리가 낡았으므로 비운다(다시 찾게) */
  const resetTable = () => {
    resetYearFolderChoice();
    setRows([]);
    setScan(null);
    setSummary(null);
    setTopics(new Map());
    setTopicStop(null);
    setMessage(null);
    setPhase('idle');
  };
  const topicFolderCount = topicFolders(scannedFolders).length;
  const topicFileCount = rows.filter((row) => topicFileOf(row, mode)).length;
  const count = (status: ResolveOutcome['status']) => rows.filter((row) => row.outcome?.status === status).length;
  const consentCount = count('needs-crossref-consent');
  const lockedCount = rows.filter((row) => row.outcome && unlockable(row.outcome)).length;
  const modelDownload = rows.find(
    ({ outcome }) =>
      outcome?.status === 'unresolved' &&
      outcome.reason === 'llm-failed' &&
      (outcome.detail === 'needs-download' || outcome.detail === 'downloading'),
  )?.outcome;
  const needsPermission = (outcome: ResolveOutcome) =>
    outcome.status === 'needs-external-model' && outcome.reason === 'no-permission';
  const permissionCount = missingOrigin ? rows.filter((row) => row.outcome && needsPermission(row.outcome)).length : 0;
  const externalCount = vaultLocked ? 0 : count('needs-external-model') - permissionCount;
  const needsPassword = lockedCount > 0 || topicStop === 'locked';
  const askAccess =
    phase === 'ready' && Boolean(needsPassword || permissionCount || (topicStop === 'needs-external' && missingOrigin));
  const quotaCount = rows.filter((row) => row.outcome && isQuota(row.outcome)).length;
  // 분석이 끝났을 때 한도에 걸린 줄이 있으면(이번에 다시 분석하지 않은 줄 포함) 언제 다시 쓸 수 있는지 한 번 묻는다(배너 하나)
  const askQuota = phase === 'ready' && quotaCount > 0 && quotaBlock === undefined;
  useEffect(() => {
    if (!askQuota) return;
    let active = true;
    lib.usageStatus().then(
      (status) => active && setQuotaBlock(status ? status.block : 'unknown'),
      () => active && setQuotaBlock('unknown'),
    );
    return () => {
      active = false;
    };
  }, [askQuota, lib]);
  const selectable = rows.filter((row) => !row.result && (row.edit ?? row.proposed));
  const allSelected = selectable.length > 0 && selectable.every((row) => row.include);

  return (
    <section className="flex flex-col gap-3" aria-labelledby="library-rename-title">
      <h2 id="library-rename-title" className="text-sm font-semibold text-text">
        {t('options.library.rename.title')}
      </h2>
      <p className="text-xs text-text-muted">{t('options.library.rename.intro')}</p>
      <label className="flex flex-wrap items-center gap-3 text-sm font-medium">
        {t('options.library.rename.mode.label')}
        <select
          className="rounded-md border border-border bg-surface-raised px-3 py-2 text-sm"
          value={mode}
          disabled={busy || phase === 'done'}
          onChange={(event) => changeMode(event.target.value as Mode)}
        >
          {MODES.map((m) => (
            <option key={m} value={m}>
              {t(`options.library.rename.mode.${m}` as const)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-text-muted">{t(`options.library.rename.mode.${mode}Hint` as const)}</p>
      <p className="text-xs text-text-muted" data-notice="transfer">
        {externalName
          ? t('options.library.rename.noticeExternal', { provider: t(PROVIDER_KEYS[externalName]) })
          : t('options.library.rename.noticeBuiltin')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void start()}>
          {rows.length ? t('options.library.rename.again') : t('options.library.rename.start')}
        </Button>
        {working ? <Button onClick={() => abort.current?.abort()}>{t('options.library.rename.cancel')}</Button> : null}
      </div>
      {(mode === 'existing' || mode === 'extend') && (
        <label className="flex items-center gap-2 text-xs text-text">
          <input
            type="checkbox"
            data-create-folders
            checked={createFolders}
            disabled={busy || phase === 'done'}
            onChange={(event) => toggleCreate(event.target.checked)}
          />
          {t('options.library.rename.createFolders')}
        </label>
      )}
      {working ? (
        <p role="status" className="text-sm text-text">
          <progress className="mr-2 align-middle" max={progress.total || 1} value={progress.done} />
          {t(
            phase === 'renaming'
              ? 'options.library.rename.renaming'
              : phase === 'classifying'
                ? 'options.library.rename.topic.progress'
                : 'options.library.rename.progress',
            {
              done: progress.done,
              total: progress.total,
            },
          )}
        </p>
      ) : null}
      {scan?.truncated ? (
        <p className="text-xs text-text-muted">{t('options.library.rename.truncated', { max: scan.files.length })}</p>
      ) : null}

      {phase === 'ready' && consentCount ? (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3" data-ask="crossref">
          <p className="text-sm text-text">{t('options.library.rename.askConsent', { count: consentCount })}</p>
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => answerConsent('granted')}>
              {t('options.library.rename.allowCrossref')}
            </Button>
            <Button onClick={() => answerConsent('denied')}>{t('options.library.rename.denyCrossref')}</Button>
          </div>
        </div>
      ) : null}
      {askAccess && accessDismissed ? (
        <Button onClick={() => setAccessDismissed(false)}>
          {missingOrigin ? t('options.ai.permissionTitle') : t('options.ai.unlockTitle')}
        </Button>
      ) : null}
      {askAccess && !accessDismissed ? (
        <AccessDialog origin={missingOrigin} busy={restoring} onCancel={dismissAccess}>
          <form
            className="flex flex-col gap-3"
            data-ask="locked"
            onSubmit={(event) => {
              event.preventDefault();
              if (!restoring) void unlock();
            }}
          >
            {missingOrigin ? (
              <p className="text-sm text-text">{t('options.ai.accessHint', { origin: missingOrigin })}</p>
            ) : null}
            {needsPassword && !missingOrigin ? (
              <label className="flex flex-col gap-1 text-sm text-text">
                {t('options.library.rename.askUnlock', { count: lockedCount || topicFileCount })}
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="rounded-md border border-border bg-surface-raised px-2 py-1.5 text-sm text-text"
                />
              </label>
            ) : null}
            {message?.tone === 'error' ? (
              <p role="alert" className="text-sm text-danger">
                {message.text}
              </p>
            ) : null}
            <div className="flex flex-col gap-2">
              <Button
                type="submit"
                variant="primary"
                disabled={restoring || (!missingOrigin && needsPassword && !password)}
              >
                {missingOrigin
                  ? t('options.ai.grantContinue')
                  : lockedCount
                    ? t('options.library.rename.unlock')
                    : t('options.library.rename.topic.unlock')}
              </Button>
              <Button variant="ghost" disabled={restoring} onClick={dismissAccess}>
                {t('options.ai.cancel')}
              </Button>
            </div>
          </form>
        </AccessDialog>
      ) : null}
      {phase === 'ready' && modelDownload?.status === 'unresolved' && (
        <ModelDownloadLink reason={modelDownload.detail} />
      )}
      {phase === 'ready' && externalCount ? (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3" data-ask="external">
          <p className="text-sm text-text">{t('options.library.rename.askExternal', { count: externalCount })}</p>
        </div>
      ) : null}
      {(phase === 'ready' || phase === 'classifying') &&
      mode !== 'rename' &&
      (allowNew || topicFolderCount) &&
      topicFileCount ? (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3" data-topic>
          <p className="text-xs text-text-muted" data-notice="topic">
            {mode === 'fresh'
              ? externalName
                ? t('options.library.rename.topic.freshExternal', { provider: t(PROVIDER_KEYS[externalName]) })
                : t('options.library.rename.topic.freshBuiltin')
              : externalName
                ? t('options.library.rename.topic.noticeExternal', { provider: t(PROVIDER_KEYS[externalName]) })
                : t('options.library.rename.topic.noticeBuiltin')}
          </p>
          {mode === 'extend' && topicFolderCount > 0 && (
            <p className="text-xs text-text-muted">{t('options.library.rename.topic.secondPass')}</p>
          )}
          <div>
            <Button disabled={busy} onClick={() => void classify()}>
              {t('options.library.rename.topic.button')}
            </Button>
          </div>
        </div>
      ) : null}
      {phase === 'ready' &&
      mode === 'existing' &&
      !topicFolderCount &&
      rows.some((row) => row.outcome?.status === 'resolved') ? (
        <p className="text-xs text-text-muted" data-topic-none>
          {t('options.library.rename.topic.none')}
        </p>
      ) : null}

      {phase === 'ready' && quotaCount > 0 && quotaBlock !== undefined ? (
        <div className="flex flex-col gap-1 rounded-md border border-border p-3" data-ask="quota">
          <p className="text-sm text-text">{t('options.library.rename.askQuota', { count: quotaCount })}</p>
          {quotaBlock === 'unknown' ? null : (
            <p className="text-sm text-text">
              {quotaBlock ? quotaBlockMessage(quotaBlock) : t('options.library.rename.quotaNow')}
            </p>
          )}
          <p className="text-xs text-text-muted">{t('options.library.rename.quotaSettings')}</p>
        </div>
      ) : null}

      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-text">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="p-1">
                  <input
                    type="checkbox"
                    aria-label={t('options.library.rename.selectAll')}
                    checked={allSelected}
                    disabled={busy || phase === 'done' || !selectable.length}
                    onChange={() =>
                      setRows((prev) =>
                        prev.map((row) =>
                          !row.result && (row.edit ?? row.proposed)
                            ? { ...row, include: !allSelected, touched: true }
                            : row,
                        ),
                      )
                    }
                  />
                </th>
                <th className="p-1">{t('options.library.rename.colCurrent')}</th>
                <th className="p-1">{t('options.library.rename.colNew')}</th>
                <th className="p-1 whitespace-nowrap">{t('options.library.rename.colFolder')}</th>
                <th className="p-1">{t('options.library.rename.colSource')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <RowView
                  key={row.file.id}
                  row={row}
                  planned={plan.get(row.file.id)}
                  decision={decisions.get(row.file.id)}
                  topic={topics.get(row.file.id) ?? undefined}
                  target={targetOf(row, decisions.get(row.file.id))}
                  folders={mode === 'rename' ? [] : scannedFolders}
                  disabled={busy || phase === 'done'}
                  onToggle={(include) => setRow(row.file.id, { include, touched: true })}
                  onEdit={(edit) => setRow(row.file.id, { edit, include: true, touched: true })}
                  onTarget={(target) => setRow(row.file.id, { target, include: true, touched: true })}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {phase === 'ready' || phase === 'permission' || phase === 'renaming' ? (
        <div>
          <Button variant="primary" disabled={busy || !jobs.length} onClick={execute}>
            {t('options.library.rename.execute', { count: jobs.length })}
          </Button>
        </div>
      ) : null}
      {summary ? <Summary summary={summary} /> : null}
      {message && (!askAccess || accessDismissed || message.tone !== 'error') ? (
        <p role="status" className={`text-sm ${message.tone === 'error' ? 'text-danger' : 'text-text'}`}>
          {message.text}
        </p>
      ) : null}
      <RenameUndo
        folder={folder}
        journal={lib.journal}
        limits={async () => (await lib.naming()).limits}
        disabled={busy}
        version={undoVersion}
        onBusy={setUndoing}
        onUndone={resetTable}
      />
    </section>
  );
}

function RowView({
  row,
  planned,
  decision,
  topic,
  target,
  folders,
  disabled,
  onToggle,
  onEdit,
  onTarget,
}: {
  row: Row;
  planned: PlannedName | undefined;
  decision: FolderDecision | undefined;
  topic: TopicPick | undefined;
  target: string;
  folders: readonly ScannedFolder[];
  disabled: boolean;
  onToggle(include: boolean): void;
  onEdit(value: string): void;
  onTarget(value: string): void;
}) {
  const outcome = row.outcome;
  const typed = row.edit ?? row.proposed ?? '';
  const path = row.file.dirPath.length ? `${row.file.dirPath.join('/')}/` : '';
  const invalid = row.include && typed !== '' && planned?.status === 'skip';
  return (
    <tr className="border-b border-border align-top" data-row={row.file.id}>
      <td className="p-1">
        <input
          type="checkbox"
          aria-label={t('options.library.rename.selectRow', { name: row.file.name })}
          checked={row.include}
          disabled={disabled || !!row.result || !typed}
          onChange={(event) => onToggle(event.target.checked)}
        />
      </td>
      <td className="p-1 break-all">
        <span className="text-text-muted">{path}</span>
        {row.file.name}
      </td>
      <td className="p-1">
        {row.result ? (
          <span data-result={row.result.ok ? 'ok' : row.result.reason}>
            {!row.result.ok
              ? t(FAILED_KEYS[row.result.reason])
              : row.result.toDirPath
                ? t('options.library.rename.doneMoved', {
                    path: `${row.result.toDirPath.join('/')}/`,
                    name: row.result.to,
                  })
                : t('options.library.rename.done', { name: row.result.to })}
          </span>
        ) : (
          <>
            <input
              aria-label={t('options.library.rename.editRow', { name: row.file.name })}
              value={typed}
              disabled={disabled || !outcome}
              onChange={(event) => onEdit(event.target.value)}
              className="w-full min-w-48 rounded-md border border-border bg-surface-raised px-1 py-0.5 text-xs text-text"
            />
            {planned?.status === 'rename' && planned.name !== typed ? (
              <span className="block text-text-muted" data-planned>
                → {planned.name}
                {planned.counter ? ` ${t('options.library.rename.counter')}` : ''}
              </span>
            ) : null}
            {planned?.status === 'unchanged' ||
            (target === STAY && typed && nameKey(typed) === nameKey(row.file.name)) ? (
              <span className="block text-text-muted">{t('options.library.rename.unchanged')}</span>
            ) : null}
            {invalid ? <span className="block text-danger">{t('options.library.rename.invalidName')}</span> : null}
          </>
        )}
      </td>
      <td className="p-1">
        {!row.result && outcome?.status === 'resolved' && folders.length > 0 ? (
          <TargetPicker
            row={row}
            decision={decision}
            topic={topic}
            target={target}
            folders={folders}
            disabled={disabled}
            onTarget={onTarget}
          />
        ) : null}
      </td>
      <td className="p-1" data-source={outcome?.status ?? 'pending'}>
        {outcome ? sourceText(outcome) : t('options.library.rename.pending')}
        {outcome?.status === 'resolved' ? <Reason outcome={outcome} /> : null}
        {outcome?.status === 'resolved' && !outcome.checked ? (
          <span className="ml-1 rounded bg-surface-sunken px-1 text-text-muted" data-unchecked>
            {t('options.library.rename.unchecked')}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

function TargetPicker({
  row,
  decision,
  topic,
  target,
  folders,
  disabled,
  onTarget,
}: {
  row: Row;
  decision: FolderDecision | undefined;
  topic: TopicPick | undefined;
  target: string;
  folders: readonly ScannedFolder[];
  disabled: boolean;
  onTarget(value: string): void;
}) {
  const here = dirKeyOf(row.file.dirPath);
  const created = decision?.status === 'create' ? joinKey(decision.parentKey, decision.name) : null;

  const topicHint = topic
    ? topic.reason
      ? t('options.library.rename.suggestTopicAi', { path: `${topic.key}/`, reason: topic.reason })
      : t('options.library.rename.suggestTopicAiNoReason', { path: `${topic.key}/` })
    : null;
  const hint = topic
    ? null
    : decision?.status === 'ambiguous'
      ? t('options.library.rename.suggestAmbiguous', { paths: decision.keys.map((k) => `${k}/`).join(', ') })
      : (decision?.status === 'move' || decision?.status === 'create') && !decision.preselect
        ? t('options.library.rename.suggestTopic', {
            path: `${decision.status === 'move' ? decision.key : joinKey(decision.parentKey, decision.name)}/`,
          })
        : null;
  return (
    <>
      <select
        aria-label={t('options.library.rename.colFolder')}
        value={target}
        disabled={disabled}
        onChange={(event) => onTarget(event.target.value)}
        className="max-w-48 rounded-md border border-border bg-surface-raised px-1 py-0.5 text-xs text-text"
      >
        <option value={STAY}>{t('options.library.rename.folderStay')}</option>
        {folders
          .filter((folder) => folder.key !== here)
          .map((folder) => (
            <option key={folder.key} value={folderValue(folder.key)}>
              {folderLabel(folder.key)}
            </option>
          ))}
        {created ? (
          <option value={newValue(created)}>{t('options.library.rename.folderNew', { path: `${created}/` })}</option>
        ) : null}
      </select>
      {hint ? (
        <span className="block text-text-muted" data-hint>
          {hint}
        </span>
      ) : null}
      {topicHint ? (
        <span className="block text-text-muted" data-topic-hint>
          {topicHint}
        </span>
      ) : null}
    </>
  );
}

/** 옮길 곳의 근거: 연도·자료 유형과 유형의 출처(Crossref 또는 AI 추정, 모델의 답은 글과 대조하지 못한다) */
function Reason({ outcome }: { outcome: Extract<ResolveOutcome, { status: 'resolved' }> }) {
  const year = typeof outcome.fields.year === 'string' && outcome.fields.year ? outcome.fields.year : null;
  const parts = [
    year ? t('options.library.rename.reasonYear', { year }) : null,
    outcome.kind
      ? t('options.library.rename.reasonKind', {
          kind: t(KIND_KEYS[outcome.kind]),
          source: t(
            outcome.via === 'doi' ? 'options.library.rename.kindSourceCrossref' : 'options.library.rename.kindSourceAi',
          ),
        })
      : null,
  ].filter(Boolean);
  return parts.length ? (
    <span className="block text-text-muted" data-reason>
      {parts.join(' · ')}
    </span>
  ) : null;
}

interface SummaryData {
  outcomes: JobOutcome[];
  stopped: RunStop | null;
  /** 같은 이름이 있어 번호를 붙인 것 */
  counted: number;
  /** 다른 폴더로 옮긴 것 */
  moved: number;
}

function Summary({ summary }: { summary: SummaryData }) {
  const done = summary.outcomes.filter((o) => o.ok);
  const counted = summary.counted;
  const failed = summary.outcomes.filter((o) => !o.ok).length;
  return (
    <div role="status" className="flex flex-col gap-1 text-sm text-text" data-summary>
      <p>{t('options.library.rename.summary', { done: done.length, moved: summary.moved, counted, failed })}</p>
      {summary.stopped ? <p className="text-danger">{t(STOPPED_KEYS[summary.stopped])}</p> : null}
    </div>
  );
}
