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
  return url?.match(
    /^https:\/\/dcollection\.[a-z0-9-]+\.ac\.kr\/public_resource\/pdf\/(\d+)(?:_\d+)?\.pdf(?:[?#]|$)/i,
  )?.[1];
}
