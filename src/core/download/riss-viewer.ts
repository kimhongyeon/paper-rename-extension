import { collectionViewerId } from './viewer-pdf';
import type { TabGraph } from '../match/tab-graph';

// RISS 학위논문의 UCI 끝부분이 대학 dCollection PDF의 자료 번호다.
// 번호는 대학마다 겹칠 수 있어 원문을 연 탭까지 함께 대조한다.
export function isRissThesis(url?: string) {
  if (!url || !/^https:\/\/(?:www\.)?riss\.kr\/search\/detail\/DetailView\.do\?/i.test(url)) return false;
  const params = new URL(url).searchParams;
  return params.get('p_mat_type') === 'be54d9b8bc7cdb09' && !!params.get('control_no');
}

export function thesisResourceId(doc: Document) {
  const labels = Array.from(doc.querySelectorAll('li > span.strong')).filter(
    (label) => label.textContent?.replace(/\s/g, '') === 'UCI식별코드',
  );
  if (labels.length !== 1) return undefined;
  const text = labels[0]?.nextElementSibling?.textContent?.trim();
  return text?.match(/^I804:\d+-(\d+)$/)?.[1];
}

export function campusPdfId(url?: string) {
  return (
    collectionViewerId(url) ||
    url?.match(/^https:\/\/dcollection\.[a-z0-9-]+\.ac\.kr\/public_resource\/pdf\/(\d+)(?:_\d+)?\.pdf(?:[?#]|$)/i)?.[1]
  );
}

// 목록의 클릭과 그 클릭이 연 RISS 원문 창을 자료 번호로 대조한다.
export function matchesRissThesisLaunch(detailUrl: unknown, launchUrl: unknown): boolean {
  if (typeof detailUrl !== 'string' || !isRissThesis(detailUrl) || typeof launchUrl !== 'string') return false;
  try {
    const detail = new URL(detailUrl);
    const launch = new URL(launchUrl);
    return (
      launch.protocol === 'https:' &&
      /^(?:www\.)?riss\.kr$/i.test(launch.hostname) &&
      /^\/search\/download\/FullTextDownload\.do$/i.test(launch.pathname) &&
      launch.searchParams.get('p_mat_type') === 'be54d9b8bc7cdb09' &&
      !!detail.searchParams.get('control_no') &&
      detail.searchParams.get('control_no') === launch.searchParams.get('control_no')
    );
  } catch {
    return false;
  }
}
export function findRissListViewer(
  graph: TabGraph,
  parentId: number,
  context: { capturedAt: number; rissThesisDetailUrl?: unknown },
): { id: number; url: string } | undefined {
  const viewers = Object.entries(graph.parents).filter(([child, link]) => {
    const top = graph.tops[child];
    return (
      link.parent === parentId &&
      link.at >= context.capturedAt - 1000 &&
      link.at <= context.capturedAt + 10000 &&
      !!top &&
      !!campusPdfId(top.url) &&
      top.url === top.firstCampusPdfUrl &&
      matchesRissThesisLaunch(context.rissThesisDetailUrl, top.firstUrl)
    );
  });
  if (viewers.length !== 1) return undefined;
  const id = Number(viewers[0]![0]);
  return { id, url: graph.tops[String(id)]!.url };
}
