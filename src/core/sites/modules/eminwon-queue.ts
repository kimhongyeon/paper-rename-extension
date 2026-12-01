// e-minwon 순차 다운로드의 DOM 조작: 파일 체크박스 찾기, 체크 바꾸기, 이벤트 보내기, 일반 다운로드 버튼 고르기
// (PLAN.md 8.1, 2.18). src/legacy/report/content-core.ts에서 옮겼다. 본문은 그대로이고 타입만 붙였다.
// 순차 다운로드의 진행 상태(실행 중 여부, 시작 대기)는 콘텐츠 스크립트에 남는다.
// legacy page-extractors의 함수는 deps로 받는다. document·window는 부를 때의 전역을 쓴다.

export const EMINWON_CONTROL_SELECTOR = 'a, button, input, [onclick]';
export const EMINWON_FILE_CHECKBOX_HEADER_PATTERN = /파일\s*이름/;
export const PDF_FILENAME_PATTERN = /\.pdf\b/i;

export interface EminwonQueueDeps {
  normalizeSpaces(value: unknown): string;
  controlSearchText(control: Element): string;
  classifyEminwonDownloadControl(control: Element | null | undefined): string;
}

export interface PlanFailure {
  ok: false;
  reason: string;
  detail: Record<string, unknown>;
}

export function createPlanFailure(reason: string, detail?: Record<string, unknown>): PlanFailure {
  return {
    ok: false,
    reason,
    detail: detail || {},
  };
}

export function createPlanSuccess<T extends object>(plan: T): T & { ok: true } {
  return Object.assign({ ok: true as const }, plan);
}

export function uniqueDocuments(docs: Array<Document | null | undefined> | null | undefined): Document[] {
  const seen: Document[] = [];
  (docs || []).forEach((doc) => {
    if (doc && !seen.includes(doc)) {
      seen.push(doc);
    }
  });
  return seen;
}

export function checkedFileIndexes(checkboxes: HTMLInputElement[]): number[] {
  return checkboxes.map((checkbox, index) => (checkbox.checked ? index : -1)).filter((index) => index >= 0);
}

type ViewLike = Window & typeof globalThis;

function viewOf(element: Element): ViewLike {
  return ((element.ownerDocument && element.ownerDocument.defaultView) || window) as ViewLike;
}

export function dispatchMouseEvent(element: Element | null | undefined, type: string): boolean {
  if (!element || typeof element.dispatchEvent !== 'function') {
    return true;
  }
  const view = viewOf(element);
  return element.dispatchEvent(
    new view.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      view,
    }),
  );
}

export function dispatchSimpleEvent(element: Element | null | undefined, type: string): boolean {
  if (!element || typeof element.dispatchEvent !== 'function') {
    return true;
  }
  const view = viewOf(element);
  return element.dispatchEvent(new view.Event(type, { bubbles: true }));
}

export function activateElement(element: Element | null | undefined): void {
  if (!element) {
    return;
  }
  const html = element as HTMLElement;
  if (typeof html.focus === 'function') {
    html.focus({ preventScroll: true });
  }
  dispatchMouseEvent(element, 'mousedown');
  dispatchMouseEvent(element, 'mouseup');
  if (typeof html.click === 'function') {
    html.click();
  } else {
    dispatchMouseEvent(element, 'click');
  }
}

export function setCheckboxChecked(checkbox: HTMLInputElement | null | undefined, checked: boolean): void {
  if (!checkbox) {
    return;
  }
  if (checkbox.checked !== checked && typeof checkbox.click === 'function' && !checkbox.disabled) {
    activateElement(checkbox);
  }
  if (checkbox.checked === checked) {
    return;
  }
  checkbox.checked = checked;
  dispatchSimpleEvent(checkbox, 'input');
  dispatchSimpleEvent(checkbox, 'change');
}

export function restoreCheckboxes(checkboxes: HTMLInputElement[], originalStates: unknown[]): void {
  checkboxes.forEach((checkbox, index) => {
    setCheckboxChecked(checkbox, Boolean(originalStates[index]));
  });
}

export function isEnabledControl(control: Element | null | undefined): boolean {
  return (
    Boolean(control) &&
    !(control as HTMLInputElement).disabled &&
    (control as Element).getAttribute('aria-disabled') !== 'true' &&
    (control as Element).getAttribute('disabled') === null
  );
}

export function isVisibleControl(control: Element | null | undefined): boolean {
  if (!control) {
    return false;
  }
  if ((control as HTMLElement).offsetParent !== null) {
    return true;
  }
  const rects = control.getClientRects ? control.getClientRects() : [];
  return Boolean(rects && rects.length > 0);
}

export function createEminwonQueueDom(deps: EminwonQueueDeps) {
  function getClosestText(element: Element | null | undefined): string {
    const row = element && element.closest ? element.closest('tr, li') : null;
    if (row) {
      return deps.normalizeSpaces(row.textContent);
    }

    const ownerDoc = (element && element.ownerDocument) || document;
    const rootBody = ownerDoc && ownerDoc.body;
    let current = element && element.parentElement;
    let fallback = deps.normalizeSpaces(
      (element && element.getAttribute && element.getAttribute('title')) || (element && element.textContent),
    );
    for (let depth = 0; current && current !== rootBody && depth < 4; depth += 1) {
      const text = deps.normalizeSpaces(current.textContent);
      fallback = fallback || text;
      if (PDF_FILENAME_PATTERN.test(text) || EMINWON_FILE_CHECKBOX_HEADER_PATTERN.test(text)) {
        return text;
      }
      current = current.parentElement;
    }
    return fallback;
  }

  function isFileCheckbox(checkbox: HTMLInputElement): boolean {
    const attrs = [checkbox.id || '', checkbox.name || '', checkbox.className || ''].join(' ').toLowerCase();
    if (/checkall|allcheck|selectall|\ball\b/.test(attrs)) {
      return false;
    }
    const rowText = getClosestText(checkbox);
    if (EMINWON_FILE_CHECKBOX_HEADER_PATTERN.test(rowText) && !PDF_FILENAME_PATTERN.test(rowText)) {
      return false;
    }
    return true;
  }

  function getEminwonFileCheckboxes(contexts: unknown[], rootDoc?: Document | null): HTMLInputElement[] {
    const expectedCount = contexts.length;
    if (expectedCount === 0) {
      return [];
    }
    const doc = rootDoc || document;
    const checkboxes = Array.from(doc.querySelectorAll<HTMLInputElement>("input[type='checkbox']")).filter(
      isFileCheckbox,
    );
    const rowsWithPdf = checkboxes.filter((checkbox) => PDF_FILENAME_PATTERN.test(getClosestText(checkbox)));

    if (rowsWithPdf.length === expectedCount + 1) {
      return rowsWithPdf.slice(-expectedCount);
    }
    if (rowsWithPdf.length >= expectedCount) {
      return rowsWithPdf.slice(0, expectedCount);
    }
    if (checkboxes.length >= expectedCount) {
      return checkboxes.slice(-expectedCount);
    }
    return checkboxes;
  }

  function controlPriority(control: Element): number {
    let score = 0;
    if (isVisibleControl(control)) {
      score += 4;
    }
    if (isEnabledControl(control)) {
      score += 4;
    }
    const text = deps.controlSearchText(control);
    if (/^\s*다운로드\s*$/.test(text)) {
      score += 3;
    }
    if (/전체|모두|zip/i.test(text)) {
      score -= 5;
    }
    return score;
  }

  function getEminwonRegularDownloadButton(
    triggerControl: Element | null | undefined,
    rootDoc?: Document | null,
  ): Element | null {
    if (deps.classifyEminwonDownloadControl(triggerControl) === 'download') {
      return triggerControl as Element;
    }

    const doc = rootDoc || document;
    const controls = Array.from(doc.querySelectorAll(EMINWON_CONTROL_SELECTOR))
      .filter(
        (control) =>
          control !== triggerControl &&
          isEnabledControl(control) &&
          deps.classifyEminwonDownloadControl(control) === 'download',
      )
      .sort((left, right) => controlPriority(right) - controlPriority(left));
    return controls[0] || null;
  }

  return { getClosestText, isFileCheckbox, getEminwonFileCheckboxes, controlPriority, getEminwonRegularDownloadButton };
}
