// @vitest-environment node
// 6.5(PLAN.md 12.1 결과·12.4 안전장치): 이름 바꾸기 실행. 가짜 폴더는 APFS처럼 대소문자·NFC를 무시하고 move()·create:true가
// 경고 없이 덮어쓴다(tests/helpers/fake-fs.ts). 덮어쓰기·삭제·폴더 탈출이 없는지, 기록이 남는지 본다.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createFolderStore } from '../../../src/core/library/folder-store';
import type { DirLike } from '../../../src/core/library/fs-handles';
import { renameEntry, runRenames, type RenameJob } from '../../../src/core/library/rename-exec';
import { createRenameJournal, type RenameJournal } from '../../../src/core/library/rename-journal';
import type { NameLimits } from '../../../src/core/library/rename-plan';
import { createFakeFs, type FakeFsHooks } from '../../helpers/fake-fs';

const LIMITS: NameLimits = { maxChars: 180, maxBytes: 235 };
const NFD = '논문'.normalize('NFD');

function fs(hooks: FakeFsHooks = {}) {
  const fake = createFakeFs(hooks);
  return { fake, root: fake.root as unknown as DirLike };
}

function domError(name: string) {
  const error = new Error(name);
  error.name = name;
  return error;
}

describe('renameEntry', () => {
  it('move()로 바꾸고 디스크 이름을 돌려준다(내용 그대로)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    expect(await renameEntry(root, 'a.pdf', 'New Title.pdf', LIMITS)).toEqual({
      ok: true,
      from: 'a.pdf',
      to: 'New Title.pdf',
      method: 'move',
      counter: false,
    });
    expect(fake.list()).toEqual(['New Title.pdf']);
    expect(fake.read('New Title.pdf')).toBe('A');
  });

  it('같은 이름(대소문자 다름)이 있으면 덮어쓰지 않고 (2)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('Target.pdf', 'KEEP');
    expect(await renameEntry(root, 'a.pdf', 'target.pdf', LIMITS)).toMatchObject({
      ok: true,
      to: 'target (2).pdf',
      counter: true,
    });
    expect(fake.read('Target.pdf')).toBe('KEEP');
    expect(fake.list()).toEqual(['Target.pdf', 'target (2).pdf']);
  });

  it('NFD 이름이 있으면 NFC로 바꾸려는 같은 이름도 겹친다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put(`${NFD}.pdf`, 'KEEP');
    expect(await renameEntry(root, 'a.pdf', '논문.pdf', LIMITS)).toMatchObject({ ok: true, to: '논문 (2).pdf' });
    expect(fake.read(`${NFD}.pdf`)).toBe('KEEP');
  });

  it('하위 폴더 이름과도 겹치지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('Same.pdf/inner.pdf', 'X');
    expect(await renameEntry(root, 'a.pdf', 'same.pdf', LIMITS)).toMatchObject({ ok: true, to: 'same (2).pdf' });
  });

  it('대소문자만 다르면 바꾸지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    expect(await renameEntry(root, 'a.pdf', 'A.PDF', LIMITS)).toEqual({ ok: false, reason: 'unchanged' });
    expect(fake.list()).toEqual(['a.pdf']);
  });

  it('바꾸기 직전에 폴더를 다시 읽는다(미리보기 뒤에 생긴 같은 이름)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('new.pdf', 'LATE');
    expect(await renameEntry(root, 'a.pdf', 'New.pdf', LIMITS)).toMatchObject({ to: 'New (2).pdf' });
    expect(fake.read('new.pdf')).toBe('LATE');
  });

  it('move 뒤 원래 이름이 남아 있으면 성공으로 보지 않는다', async () => {
    const { fake, root } = fs({ moveCopies: true });
    fake.put('a.pdf', 'A');
    expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'error' });
    expect(fake.read('a.pdf')).toBe('A');
  });

  it('없는 파일은 not-found, 아무것도 만들지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('b.pdf');
    expect(await renameEntry(root, 'a.pdf', 'x.pdf', LIMITS)).toEqual({ ok: false, reason: 'not-found' });
    expect(fake.list()).toEqual(['b.pdf']);
  });

  it('권한이 없으면 permission(그대로)', async () => {
    const { fake, root } = fs({ permission: 'prompt' });
    fake.put('a.pdf');
    expect(await renameEntry(root, 'a.pdf', 'x.pdf', LIMITS)).toEqual({ ok: false, reason: 'permission' });
    expect(fake.list()).toEqual(['a.pdf']);
  });

  it('크롬이 막는 이름은 name-not-allowed(복사로 넘어가지 않는다)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    expect(await renameEntry(root, 'a.pdf', '../x.pdf', LIMITS)).toEqual({ ok: false, reason: 'name-not-allowed' });
    expect(fake.list()).toEqual(['a.pdf']);
  });

  describe('move()가 없거나 실패하면 복사 → 확인 → 원본 제거', () => {
    it('move 없음: 복사본을 만들고 원본을 지운다', async () => {
      const { fake, root } = fs({ noMove: true });
      fake.put('a.pdf', 'CONTENT');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toMatchObject({
        ok: true,
        to: 'b.pdf',
        method: 'copy',
      });
      expect(fake.list()).toEqual(['b.pdf']);
      expect(fake.read('b.pdf')).toBe('CONTENT');
    });

    it('복사도 같은 이름(대소문자 다름)에 쓰지 않는다(create:true는 기존 파일에 쓴다)', async () => {
      const { fake, root } = fs({ noMove: true });
      fake.put('a.pdf', 'A');
      fake.put('B.pdf', 'KEEP');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toMatchObject({ ok: true, to: 'b (2).pdf' });
      expect(fake.read('B.pdf')).toBe('KEEP');
      expect(fake.read('b (2).pdf')).toBe('A');
    });

    it('move가 다른 이유로 실패하면 복사로 한다', async () => {
      const { fake, root } = fs({ moveError: () => domError('UnknownError') });
      fake.put('a.pdf', 'A');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toMatchObject({ ok: true, method: 'copy' });
      expect(fake.list()).toEqual(['b.pdf']);
    });

    it('move가 사용 중 오류면 복사하지 않는다(사본이 남을 틈을 만들지 않는다)', async () => {
      const copies: string[] = [];
      const { fake, root } = fs({ moveError: () => domError('NoModificationAllowedError') });
      fake.put('a.pdf', 'A');
      const spy = root.getFileHandle.bind(root);
      root.getFileHandle = async (name, options) => {
        if (options?.create) copies.push(name);
        return spy(name, options);
      };
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'busy' });
      expect(copies).toEqual([]);
      expect(fake.list()).toEqual(['a.pdf']);
    });

    it('move가 권한 오류면 복사하지 않는다', async () => {
      const { fake, root } = fs({ moveError: () => domError('NotAllowedError') });
      fake.put('a.pdf', 'A');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'permission' });
      expect(fake.list()).toEqual(['a.pdf']);
    });

    it('확인 실패면 복사본을 지우고 원본은 그대로', async () => {
      const { fake, root } = fs({ noMove: true, corruptWrite: true });
      fake.put('a.pdf', 'CONTENT');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'verify-failed' });
      expect(fake.list()).toEqual(['a.pdf']);
      expect(fake.read('a.pdf')).toBe('CONTENT');
    });

    it('원본을 지우지 못하면(다른 프로그램이 엶) 복사본을 지우고 busy', async () => {
      const { fake, root } = fs({
        noMove: true,
        removeError: (name) => (name === 'a.pdf' ? domError('NoModificationAllowedError') : null),
      });
      fake.put('a.pdf', 'CONTENT');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'busy' });
      expect(fake.list()).toEqual(['a.pdf']);
    });
  });
});

function memoryJournal(failAt?: 'begin' | 'finish') {
  const rows = new Map<number, Record<string, unknown>>();
  let next = 1;
  const journal: RenameJournal = {
    async begin(entry) {
      if (failAt === 'begin') throw new Error('db');
      rows.set(next, { ...entry, state: 'pending' });
      return next++;
    },
    async finish(id, entry) {
      if (failAt === 'finish') throw new Error('db');
      rows.set(id, { ...entry, state: 'done' });
    },
    async drop(id) {
      rows.delete(id);
    },
  };
  return { journal, rows };
}

describe('runRenames', () => {
  const jobsFor = (root: DirLike, list: [string, string][], dirPath: string[] = []): RenameJob[] =>
    list.map(([current, desired], i) => ({ id: String(i), dir: root, dirPath, current, desired }));
  const base = (root: DirLike, journal: RenameJournal) => ({
    root,
    journal,
    runId: 'run-1',
    pickedAt: 5,
    limits: LIMITS,
    now: () => 9,
  });

  it('바꾼 것은 done(디스크 이름), 못 바꾼 것은 기록을 지우고 다음 파일로 간다', async () => {
    // b는 move가 실패하고 복사 뒤 원본 제거도 실패한다(다른 프로그램이 연 파일)
    const { fake, root } = fs({
      moveError: (from) => (from === 'b.pdf' ? domError('UnknownError') : null),
      removeError: (name) => (name === 'b.pdf' ? domError('NoModificationAllowedError') : null),
    });
    fake.put('a.pdf', 'A');
    fake.put('b.pdf', 'B');
    fake.put('c.pdf', 'C');
    const { journal, rows } = memoryJournal();
    const seen: string[] = [];
    const result = await runRenames(
      jobsFor(root, [
        ['a.pdf', 'Alpha.pdf'],
        ['b.pdf', 'Beta.pdf'],
        ['c.pdf', 'alpha.pdf'],
      ]),
      { ...base(root, journal), onResult: (o) => seen.push(o.id) },
    );
    expect(result.stopped).toBeNull();
    expect(result.outcomes.map((o) => (o.ok ? o.to : o.reason))).toEqual(['Alpha.pdf', 'busy', 'alpha (2).pdf']);
    expect(seen).toEqual(['0', '1', '2']);
    expect([...rows.values()]).toEqual([
      { runId: 'run-1', pickedAt: 5, dir: [], from: 'a.pdf', to: 'Alpha.pdf', at: 9, state: 'done' },
      { runId: 'run-1', pickedAt: 5, dir: [], from: 'c.pdf', to: 'alpha (2).pdf', at: 9, state: 'done' },
    ]);
    expect(fake.list()).toEqual(['Alpha.pdf', 'alpha (2).pdf', 'b.pdf']);
  });

  it('바꾸기 전에 기록(pending)을 적는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    const { journal, rows } = memoryJournal();
    const states: unknown[] = [];
    const watched: RenameJournal = {
      ...journal,
      async begin(entry) {
        const id = await journal.begin(entry);
        states.push({ ...rows.get(id), files: fake.list() });
        return id;
      },
    };
    await runRenames(jobsFor(root, [['a.pdf', 'b.pdf']], ['sub']), base(root, watched));
    expect(states).toEqual([
      {
        runId: 'run-1',
        pickedAt: 5,
        dir: ['sub'],
        from: 'a.pdf',
        to: 'b.pdf',
        at: 9,
        state: 'pending',
        files: ['a.pdf'],
      },
    ]);
  });

  it('기록을 못 적으면 바꾸지 않고 멈춘다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    const result = await runRenames(jobsFor(root, [['a.pdf', 'b.pdf']]), base(root, memoryJournal('begin').journal));
    expect(result).toEqual({ outcomes: [], stopped: 'journal' });
    expect(fake.list()).toEqual(['a.pdf']);
  });

  it('바꾼 뒤 기록을 못 적으면 그 결과를 알리고 멈춘다(pending은 남는다)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    fake.put('b.pdf');
    const result = await runRenames(
      jobsFor(root, [
        ['a.pdf', 'x.pdf'],
        ['b.pdf', 'y.pdf'],
      ]),
      base(root, memoryJournal('finish').journal),
    );
    expect(result.stopped).toBe('journal');
    expect(result.outcomes).toHaveLength(1);
    expect(fake.list()).toEqual(['b.pdf', 'x.pdf']);
  });

  it('권한이 granted가 아니면 아무것도 하지 않고 멈춘다', async () => {
    const { fake, root } = fs({ permission: 'prompt' });
    fake.put('a.pdf');
    expect(await runRenames(jobsFor(root, [['a.pdf', 'b.pdf']]), base(root, memoryJournal().journal))).toEqual({
      outcomes: [],
      stopped: 'permission',
    });
  });

  it('도중에 권한 오류가 나면 남은 파일을 하지 않는다', async () => {
    const { fake, root } = fs({ moveError: () => domError('NotAllowedError') });
    fake.put('a.pdf');
    fake.put('b.pdf');
    const result = await runRenames(
      jobsFor(root, [
        ['a.pdf', 'x.pdf'],
        ['b.pdf', 'y.pdf'],
      ]),
      base(root, memoryJournal().journal),
    );
    expect(result.stopped).toBe('permission');
    expect(result.outcomes).toHaveLength(1);
  });

  it('취소하면 다음 파일 전에 멈춘다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    fake.put('b.pdf');
    const controller = new AbortController();
    const result = await runRenames(
      jobsFor(root, [
        ['a.pdf', 'x.pdf'],
        ['b.pdf', 'y.pdf'],
      ]),
      { ...base(root, memoryJournal().journal), signal: controller.signal, onResult: () => controller.abort() },
    );
    expect(result.stopped).toBe('aborted');
    expect(fake.list()).toEqual(['b.pdf', 'x.pdf']);
  });
});

describe('이름 변경 기록(IndexedDB)', () => {
  it('pending → done, drop은 지운다', async () => {
    const journal = createRenameJournal(new IDBFactory());
    const entry = { runId: 'r', pickedAt: 1, dir: ['하위'], from: 'a.pdf', to: 'b.pdf', at: 2 };
    const id = await journal.begin(entry);
    expect(await journal.list()).toEqual([{ ...entry, state: 'pending' }]);
    await journal.finish(id, { ...entry, to: 'B.pdf', at: 3 });
    const other = await journal.begin({ ...entry, from: 'c.pdf' });
    await journal.drop(other);
    expect(await journal.list()).toEqual([{ ...entry, to: 'B.pdf', at: 3, state: 'done' }]);
  });

  it('판 1(6.2) DB를 올려도 고른 폴더가 남는다', async () => {
    const factory = new IDBFactory();
    await new Promise<void>((resolve) => {
      const req = factory.open('paper-rename-library', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('folders');
      req.onsuccess = () => {
        const tx = req.result.transaction('folders', 'readwrite');
        tx.objectStore('folders').put(
          { handle: { kind: 'directory', name: '논문' }, name: '논문', pickedAt: 7 },
          'root',
        );
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
      };
    });
    await createRenameJournal(factory).begin({ runId: 'r', pickedAt: 7, dir: [], from: 'a', to: 'b', at: 1 });
    expect(await createFolderStore(factory).load()).toMatchObject({ name: '논문', pickedAt: 7 });
  });
});
