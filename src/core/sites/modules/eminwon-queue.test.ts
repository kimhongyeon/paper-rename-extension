import { afterEach, expect, it, vi } from 'vitest';
import {
  createEminwonQueueDom,
  createPlanFailure,
  createPlanSuccess,
  uniqueDocuments,
  checkedFileIndexes,
  dispatchMouseEvent,
  dispatchSimpleEvent,
  activateElement,
  setCheckboxChecked,
  restoreCheckboxes,
  isEnabledControl,
  isVisibleControl,
} from './eminwon-queue';
const dom = createEminwonQueueDom({
  normalizeSpaces: (value) => String(value ?? '').trim(),
  controlSearchText: (el) => el.textContent ?? '',
  classifyEminwonDownloadControl: (el) => (el?.matches('.download') ? 'download' : 'other'),
});
afterEach(() => {
  document.body.replaceChildren();
});
function checkbox(text: string, tag = 'li') {
  const row = document.createElement(tag);
  const input = document.createElement('input');
  input.type = 'checkbox';
  row.append(input, text);
  document.body.append(row);
  return input;
}
it('실패 원인과 대상 문서 순서를 보존한다', () => {
  const frame = document.implementation.createHTMLDocument();
  expect(uniqueDocuments([null, document, frame, document])).toEqual([document, frame]);
  expect(uniqueDocuments(undefined)).toEqual([]);
  expect(createPlanFailure('empty')).toEqual({ ok: false, reason: 'empty', detail: {} });
  expect(createPlanFailure('count', { count: 3 }).detail).toEqual({ count: 3 });
  expect(createPlanSuccess({ targets: [1, 2] })).toEqual({ ok: true, targets: [1, 2] });
});
it('일반 체크박스는 실제 클릭 순서대로 선택하고 복원한다', () => {
  const a = checkbox('A.pdf'),
    b = checkbox('B.pdf');
  const events: string[] = [];
  for (const name of ['mousedown', 'mouseup', 'click']) a.addEventListener(name, () => events.push(name));
  setCheckboxChecked(a, true);
  setCheckboxChecked(a, true);
  expect(events).toEqual(['mousedown', 'mouseup', 'click']);
  expect(checkedFileIndexes([a, b])).toEqual([0]);
  restoreCheckboxes([a, b], [false, true]);
  expect(checkedFileIndexes([a, b])).toEqual([1]);
});
it('기본 클릭이 막혀도 선택과 변경 이벤트가 전달된다', () => {
  const input = checkbox('file.pdf');
  input.disabled = true;
  const events: string[] = [];
  for (const name of ['input', 'change']) input.addEventListener(name, () => events.push(name));
  setCheckboxChecked(input, true);
  expect(input.checked).toBe(true);
  expect(events).toEqual(['input', 'change']);
  expect(isEnabledControl(input)).toBe(false);
  expect(isEnabledControl(null)).toBe(false);
  expect(isVisibleControl(null)).toBe(false);
  setCheckboxChecked(null, true);
});
it('대상이 없거나 기본 클릭 메서드가 없는 요소에서도 동작한다', () => {
  expect(dispatchMouseEvent(null, 'click')).toBe(true);
  expect(dispatchSimpleEvent(undefined, 'change')).toBe(true);
  activateElement(null);
  const element = document.createElement('span');
  Object.defineProperties(element, {
    focus: { value: undefined },
    click: { value: undefined },
    ownerDocument: { value: null },
  });
  const fired = vi.fn();
  element.addEventListener('click', fired);
  activateElement(element);
  expect(fired).toHaveBeenCalledOnce();
});
it('행과 가까운 상위 요소에서 PDF 이름을 찾고 전체 선택·제목 행을 제외한다', () => {
  expect(dom.getClosestText(null)).toBe('');
  const all = checkbox('all.pdf');
  all.id = 'checkAll';
  all.className = 'all';
  all.name = 'selectAll';
  expect(dom.isFileCheckbox(all)).toBe(false);
  expect(dom.isFileCheckbox(checkbox('파일 이름', 'div'))).toBe(false);
  const label = checkbox('기타', 'div');
  expect(dom.getClosestText(label)).toBe('기타');
  label.title = '이름';
  expect(dom.getClosestText(label)).toBe('이름');
  const first = checkbox('first.pdf', 'div'),
    second = checkbox('second.PDF');
  const find = (n: number) => dom.getEminwonFileCheckboxes(Array(n).fill({}));
  expect(find(0)).toEqual([]);
  expect(find(1)).toEqual([second]);
  expect(find(2)).toEqual([first, second]);
  expect(find(3)).toEqual([label, first, second]);
  expect(find(4)).toEqual([label, first, second]);
  checkbox('third.pdf');
  expect(find(1)).toEqual([first]);
});
it('활성 상태와 가시성, 문구를 함께 보고 일반 다운로드 버튼을 고른다', () => {
  const button = (label: string) => {
    const el = document.createElement('button');
    el.className = 'download';
    el.textContent = label;
    Object.defineProperty(el, 'offsetParent', { value: document.body });
    document.body.append(el);
    return el;
  };
  expect(dom.getEminwonRegularDownloadButton(null)).toBeNull();
  const zip = button('전체 ZIP'),
    normal = button('다운로드'),
    other = button('받기');
  other.setAttribute('aria-disabled', 'true');
  expect(dom.controlPriority(other)).toBe(4);
  expect(dom.controlPriority(zip)).toBe(3);
  expect(dom.controlPriority(normal)).toBe(11);
  expect(dom.getEminwonRegularDownloadButton(zip)).toBe(zip);
  const trigger = button('목록');
  trigger.className = '';
  expect(dom.getEminwonRegularDownloadButton(trigger, document)).toBe(normal);
  Object.defineProperty(normal, 'disabled', { value: false });
  normal.setAttribute('disabled', '');
  expect(isEnabledControl(normal)).toBe(false);
  expect(dom.getEminwonRegularDownloadButton(null, document)).toBe(zip);
});
it('offsetParent가 없는 요소는 실제 표시 영역을 확인한다', () => {
  const el = document.createElement('a');
  Object.defineProperty(el, 'offsetParent', { value: null });
  Object.defineProperty(el, 'getClientRects', { value: undefined, configurable: true });
  expect(isVisibleControl(el)).toBe(false);
  expect(dom.controlPriority(el)).toBe(4);
  Object.defineProperty(el, 'getClientRects', { value: () => [new DOMRect()] });
  expect(isVisibleControl(el)).toBe(true);
});
