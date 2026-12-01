// 보고서 페이지의 "일괄·전체·선택 다운로드" 버튼을 알아보고, 대신 누를 행별 다운로드 버튼을 찾는다
// (PLAN.md 8.1, 2.18). src/legacy/report/content-core.ts의 handleZipDownloadIntercept에서 옮겼다.
// 본문은 그대로이고 타입만 붙였다. 이벤트 처리·디바운스·클릭 예약(B2)은 콘텐츠 스크립트에 남는다.
// legacy page-extractors의 함수는 deps로 받는다.

export interface ReportCaptureDeps {
  normalizeSpaces(value: unknown): string;
  isDownloadControl(element: Element): boolean;
}

/**
 * 일괄 다운로드 버튼이면 대신 누를 버튼 목록을 돌려준다(빈 목록일 수 있다).
 * 일괄 다운로드 버튼이 아니거나, 선택 다운로드인데 고른 행이 없으면 null.
 * @param doc 페이지 문서(원래 코드처럼 콘텐츠 스크립트의 document를 넘긴다)
 */
export function findBulkDownloadTargets(control: Element, doc: Document, deps: ReportCaptureDeps): Element[] | null {
  let combinedText =
    (control.textContent || '').trim() +
    ' ' +
    ((control as HTMLInputElement).value || '') +
    ' ' +
    (control.getAttribute('title') || '') +
    ' ' +
    (control.getAttribute('alt') || '') +
    ' ' +
    (control.getAttribute('class') || '') +
    ' ' +
    (control.getAttribute('id') || '');

  const images = control.querySelectorAll('img');
  for (const img of images) {
    combinedText +=
      ' ' +
      (img.getAttribute('alt') || '') +
      ' ' +
      (img.getAttribute('title') || '') +
      ' ' +
      (img.getAttribute('src') || '');
  }
  combinedText = deps.normalizeSpaces(combinedText);

  const source = (control.getAttribute('href') || '') + ' ' + (control.getAttribute('onclick') || '');

  const isZipTrigger =
    /일괄\s*다운|전체\s*다운|선택\s*다운|묶음\s*다운|모두\s*다운|일괄\s*내려받기|전체\s*내려받기|선택\s*내려받기|묶음\s*내려받기|모두\s*내려받기/i.test(
      combinedText,
    ) ||
    (/zip/i.test(combinedText) && /down|다운/i.test(combinedText)) ||
    (/all/i.test(combinedText) && /down|다운/i.test(combinedText)) ||
    /fn_getZip|ZipDownload|fileZip|zipDown|allDown|all_down|down_all|downloadAll|allDownload|allFileDown|fn_all_download|fn_download_all|fn_file_all_down/i.test(
      source,
    );

  if (!isZipTrigger) {
    return null;
  }

  const isSelectTrigger = /선택\s*다운|선택\s*내려받기/i.test(combinedText) || /select/i.test(combinedText);

  const checkboxes = Array.from(doc.querySelectorAll<HTMLInputElement>("input[type='checkbox']")).filter(
    (cb) =>
      cb.id !== 'checkAll' &&
      cb.id !== 'allCheck' &&
      !cb.classList.contains('all') &&
      !cb.classList.contains('checkAll'),
  );

  const checkedBoxes = checkboxes.filter((cb) => cb.checked);

  let targetButtons: Element[] = [];

  if (checkedBoxes.length > 0) {
    checkedBoxes.forEach((cb) => {
      const row = cb.closest('tr, li, div');
      if (!row) return;
      const btn = Array.from(row.querySelectorAll('a, button, img, input')).find(
        (el) => el !== control && deps.isDownloadControl(el),
      );
      if (btn) {
        targetButtons.push(btn);
      }
    });
  } else {
    if (isSelectTrigger) {
      return null;
    }

    if (checkboxes.length > 0) {
      checkboxes.forEach((cb) => {
        const row = cb.closest('tr, li, div');
        if (!row) return;
        const btn = Array.from(row.querySelectorAll('a, button, img, input')).find(
          (el) => el !== control && deps.isDownloadControl(el),
        );
        if (btn) {
          targetButtons.push(btn);
        }
      });
    }

    if (targetButtons.length === 0) {
      targetButtons = Array.from(doc.querySelectorAll('a, button, img, input')).filter(
        (el) => el !== control && deps.isDownloadControl(el),
      );
    }
  }

  return Array.from(new Set(targetButtons));
}
