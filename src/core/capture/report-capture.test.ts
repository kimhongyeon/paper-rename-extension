import { describe, expect, it } from 'vitest';
import { findBulkDownloadTargets } from './report-capture';

const deps = {
  normalizeSpaces: (value: unknown) => String(value).replace(/\s+/g, ' ').trim(),
  isDownloadControl: (element: Element) => element.classList.contains('download'),
};

function page(label: string) {
  const doc = new DOMParser().parseFromString(
    '<button id="bulk"></button><table><tr><td><input type="checkbox"><a class="download">1</a></td></tr><tr><td><input type="checkbox"><a class="download">2</a></td></tr></table>',
    'text/html',
  );
  const bulk = doc.querySelector('#bulk')!;
  bulk.textContent = label;
  return {
    doc,
    bulk,
    boxes: Array.from(doc.querySelectorAll<HTMLInputElement>('input')),
    links: Array.from(doc.querySelectorAll('a')),
  };
}

describe('보고서 일괄 다운로드 대상', () => {
  it('일반 다운로드는 일괄 처리하지 않는다', () => {
    const { doc, bulk } = page('다운로드');
    expect(findBulkDownloadTargets(bulk, doc, deps)).toBeNull();
  });

  it('선택 다운로드는 선택한 행만 사용하고 선택이 없으면 처리하지 않는다', () => {
    const { doc, bulk, boxes, links } = page('선택 다운로드');
    expect(findBulkDownloadTargets(bulk, doc, deps)).toBeNull();
    boxes[1]!.checked = true;
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual([links[1]]);
  });

  it('전체 다운로드는 선택이 없으면 모든 행을 사용한다', () => {
    const { doc, bulk, links } = page('전체 내려받기');
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual(links);
  });

  it('행 버튼이 없으면 페이지의 다운로드 버튼을 찾고 일괄 버튼은 제외한다', () => {
    const { doc, bulk, links } = page('all download');
    doc.querySelectorAll('input').forEach((input) => input.remove());
    bulk.classList.add('download');
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual(links);
  });

  it('아이콘과 클릭 함수의 일괄 다운로드 표시를 읽는다', () => {
    const { doc, bulk, links } = page('');
    const image = doc.createElement('img');
    image.alt = 'ZIP 다운로드';
    bulk.append(image);
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual(links);
    image.remove();
    const titledImage = doc.createElement('img');
    titledImage.title = '전체 다운로드';
    bulk.append(titledImage);
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual(links);
    titledImage.remove();
    bulk.setAttribute('onclick', 'fn_getZip()');
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual(links);
  });

  it('전체 선택 체크박스는 파일 선택으로 취급하지 않는다', () => {
    const { doc, bulk, boxes, links } = page('선택 다운로드');
    boxes[0]!.id = 'checkAll';
    boxes[0]!.checked = true;
    expect(findBulkDownloadTargets(bulk, doc, deps)).toBeNull();
    boxes[1]!.checked = true;
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual([links[1]]);
  });

  it('같은 행의 여러 체크박스가 같은 다운로드를 가리키면 한 번만 포함한다', () => {
    const { doc, bulk, boxes, links } = page('선택 다운로드');
    boxes[0]!.checked = true;
    const extra = doc.createElement('input');
    extra.type = 'checkbox';
    extra.checked = true;
    boxes[0]!.parentElement!.append(extra);
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual([links[0]]);
  });

  it('선택한 체크박스가 보고서 행 밖에 있으면 다른 행의 파일을 대신 받지 않는다', () => {
    const { doc, bulk, boxes } = page('선택 다운로드');
    boxes.forEach((box) => (box.checked = false));
    const orphan = doc.createElement('input');
    orphan.type = 'checkbox';
    orphan.checked = true;
    doc.body.append(orphan);
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual([]);
  });

  it('선택되지 않은 행 밖 체크박스는 건너뛰고 전체 다운로드 대상을 찾는다', () => {
    const { doc, bulk, links } = page('전체 다운로드');
    const orphan = doc.createElement('input');
    orphan.type = 'checkbox';
    doc.body.append(orphan);
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual(links);
  });

  it('선택한 행에 다운로드가 없으면 선택하지 않은 보고서는 받지 않는다', () => {
    const { doc, bulk, boxes, links } = page('선택 다운로드');
    boxes[0]!.checked = true;
    links[0]!.remove();
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual([]);
  });

  it('전체 다운로드에서 파일이 없는 행은 건너뛰고 다른 첨부는 받는다', () => {
    const { doc, bulk, links } = page('전체 다운로드');
    links[0]!.remove();
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual([links[1]]);
  });

  it('일괄 버튼이 행 안에 있더라도 개별 다운로드 대상으로 선택하지 않는다', () => {
    const { doc, bulk, boxes, links } = page('전체 다운로드');
    bulk.classList.add('download');
    boxes[0]!.parentElement!.insertBefore(bulk, links[0]!);
    expect(findBulkDownloadTargets(bulk, doc, deps)).toEqual(links);
  });
});
