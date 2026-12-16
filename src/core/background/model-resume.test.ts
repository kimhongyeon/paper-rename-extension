// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createModelResume, type PageJob, type PdfJob, type ResumeJob } from './model-resume';

const page: PageJob = { kind: 'page', tabId: 12, url: 'https://example.org/paper', key: 'key' };
const pdf: PdfJob = {
  kind: 'pdf',
  id: 1,
  filename: 'file.pdf',
  fileSize: 23,
  pickedAt: 12,
  lastModified: 56,
  scan: true,
};
function setup() {
  let data = {};
  const run = vi.fn(async (_job: ResumeJob) => {});
  const watch = vi.fn(async (_active: boolean) => {});
  const ready = new Set<boolean>();
  const worker = () =>
    createModelResume({
      session: {
        get: async () => structuredClone(data),
        set: async (items) => {
          data = structuredClone(items);
        },
      },
      watch,
      run,
      availability: async (scan) => (ready.has(scan) ? 'available' : 'downloading'),
    });
  return { worker, run, ready, watch };
}
it('팝업 종료와 워커 재시작 뒤에도 텍스트와 이미지 준비 상태에 따라 한 번씩만 실행한다', async () => {
  const { worker, run, ready, watch } = setup();
  const first = worker();
  await Promise.all([first.add(pdf), first.add(page), first.add(page)]);
  expect(run).not.toHaveBeenCalled();
  expect(watch).toHaveBeenLastCalledWith(true);
  ready.add(false);
  const next = worker();
  await Promise.all([next.check(), next.check()]);
  expect(run.mock.calls).toEqual([[page]]);
  ready.add(true);
  await worker().check();
  expect(run.mock.calls).toEqual([[page], [pdf]]);
  expect(watch).toHaveBeenLastCalledWith(false);
});
it('나중에를 고르면 완료 알림이 와도 실행하지 않는다', async () => {
  const { worker, run, ready } = setup();
  await worker().add(page);
  await worker().cancel();
  ready.add(false);
  await worker().check();
  expect(run).not.toHaveBeenCalled();
});
it('같은 탭의 수동 추정은 자동 추정과 합치고, 실패해도 다음 작업을 계속한다', async () => {
  const { worker, run, ready } = setup();
  const w = worker();
  await w.add(page);
  await w.add({ ...page, kind: 'estimate' });
  await w.add({ ...page, kind: 'learn' });
  run.mockRejectedValueOnce(Error('closed'));
  ready.add(false);
  await w.check();
  expect(run.mock.calls.map(([job]) => job.kind)).toEqual(['estimate', 'learn']);
});
it('사용자가 모델을 받기 전에는 알람을 만들지 않고 시작을 누른 뒤부터 확인한다', async () => {
  const { worker, ready, watch, run } = setup();
  await worker().add(page, false);
  expect(watch).not.toHaveBeenCalled();
  await worker().start();
  expect(watch).toHaveBeenCalledWith(true);
  ready.add(false);
  await worker().check();
  expect(run).toHaveBeenCalledExactlyOnceWith(page);
});

it('저장소 실패 후에도 다음 작업이 진행되고 실행 중 취소된 작업을 다시 지우지 않는다', async () => {
  const { worker, run, ready, watch } = setup();
  const queue = worker();
  watch.mockRejectedValueOnce(new Error('storage'));
  await expect(queue.add(page)).rejects.toThrow('storage');
  ready.add(false);
  run.mockImplementationOnce(async () => {
    await queue.cancel();
  });
  await queue.check();
  await queue.check();
  expect(run).toHaveBeenCalledOnce();
});
it('모델 준비 여부를 기다리는 사이 취소하면 실행하지 않는다', async () => {
  let data = {};
  const run = vi.fn();
  const queue = createModelResume({
    session: {
      get: async () => structuredClone(data),
      set: async (items) => {
        data = structuredClone(items);
      },
    },
    watch: async () => {},
    run,
    availability: async () => {
      await queue.cancel();
      return 'available';
    },
  });
  await queue.add(page);
  expect(run).not.toHaveBeenCalled();
});

it('다운로드 대기 중 같은 페이지에서 직접 규칙 생성을 요청하면 자동 제안과 중복 실행하지 않는다', async () => {
  const { worker, run, ready } = setup();
  const w = worker();
  const manual = { ...page, kind: 'learn' as const };
  await w.add({ ...page, kind: 'rule' });
  await w.add(manual);
  await w.add({ ...page, kind: 'rule' });
  ready.add(false);
  await worker().check();
  expect(run.mock.calls).toEqual([[manual]]);
});
