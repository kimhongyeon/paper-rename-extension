// 이름 변경 기록(PLAN.md 12.4 7번, 6.5). 바꾸기 **전에** "하려는 것"을 적고(pending), 끝나면 디스크에서 읽은 새 이름으로
// done을 적는다. 그래서 도중에 멈추거나 창이 닫혀도 무엇을 했는지 남는다. 되돌리기 화면은 6.8에서 이것을 읽는다
// (pending이면 원래 이름과 새 이름 중 어느 쪽이 있는지 보고 정한다). 6.6부터는 다른 폴더로 옮긴 것(toDir)과 새로 만든 폴더(op: mkdir)도
// 적는다. 폴더는 지우지 않는다. 6.8: 열쇠와 함께 읽기(records)·오래된 실행 지우기(trimRuns).
import { idbRequest, JOURNAL_STORE, libraryDbOpener } from './library-db';

export interface JournalEntry {
  /** 실행 한 번(묶음)의 ID */
  runId: string;
  /** 고른 폴더(folders/root의 pickedAt). 다른 폴더를 고른 뒤에는 되돌리지 않는다 */
  pickedAt: number;
  /** 고른 폴더에서 그 파일이 있는 하위 폴더까지(디스크 이름) */
  dir: string[];
  /** 옮긴 폴더(6.6). 없으면 dir 안에서 이름만 바꿨다 */
  toDir?: string[];
  /** mkdir(6.6): dir 안에 폴더를 새로 만들었다(from: 만들려던 이름, to: 디스크 이름). 되돌리기는 비어 있을 때만 지운다 */
  op?: 'mkdir';
  /** 원래 디스크 이름 */
  from: string;
  /** pending: 하려던 이름(실행 직전에 옮길 곳을 다시 읽어 번호까지 정한 이름. 그 뒤 다른 프로그램이 같은 이름을 만들면 실제는 더 번호가
   *  붙을 수 있다. 되돌리기는 "to가 있다"만으로 바뀌었다고 보지 말고 from이 없어졌는지 함께 본다), done: 바꾼 뒤 디스크에서 읽은 이름 */
  to: string;
  state: 'pending' | 'done';
  at: number;
}

/** 되돌릴 수 있게 남기는 최근 실행 수(6.8 폴더 정리 실행·6.9 자동 보정 뒤에 정리한다) */
export const KEEP_RUNS = 20;

export function createRenameJournal(factory: IDBFactory = globalThis.indexedDB) {
  const open = libraryDbOpener(factory);
  const store = async (mode: IDBTransactionMode) =>
    (await open()).transaction(JOURNAL_STORE, mode).objectStore(JOURNAL_STORE);
  return {
    async begin(entry: Omit<JournalEntry, 'state'>): Promise<number> {
      return Number(await idbRequest((await store('readwrite')).add({ ...entry, state: 'pending' })));
    },
    async finish(id: number, entry: Omit<JournalEntry, 'state'>): Promise<void> {
      await idbRequest((await store('readwrite')).put({ ...entry, state: 'done' }, id));
    },
    /** 바꾸지 못했으면 기록을 지운다 */
    async drop(id: number): Promise<void> {
      await idbRequest((await store('readwrite')).delete(id));
    },
    async list(): Promise<JournalEntry[]> {
      return (await idbRequest((await store('readonly')).getAll())) as JournalEntry[];
    },
    /** 열쇠와 함께, 적은 차례(열쇠 오름차순). 한 트랜잭션에서 읽는다 */
    async records(): Promise<JournalRecord[]> {
      const os = await store('readonly');
      const [keys, values] = await Promise.all([idbRequest(os.getAllKeys()), idbRequest(os.getAll())]);
      return keys.map((key, index) => ({ id: Number(key), entry: values[index] as JournalEntry }));
    },
    /** 가장 최근 keep개 실행(마지막으로 적은 열쇠 기준)만 남긴다. 지운 기록 수 */
    async trimRuns(keep: number): Promise<number> {
      const os = await store('readwrite');
      const [keys, values] = await Promise.all([idbRequest(os.getAllKeys()), idbRequest(os.getAll())]);
      const last = new Map<string, number>();
      keys.forEach((key, index) => last.set((values[index] as JournalEntry).runId, Number(key)));
      const kept = new Set(
        [...last.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, keep)
          .map(([runId]) => runId),
      );
      const doomed = keys.filter((_, index) => !kept.has((values[index] as JournalEntry).runId));
      await Promise.all(doomed.map((key) => idbRequest(os.delete(key))));
      return doomed.length;
    },
  };
}

export interface JournalRecord {
  id: number;
  entry: JournalEntry;
}

export type RenameJournal = Pick<ReturnType<typeof createRenameJournal>, 'begin' | 'finish' | 'drop'>;
