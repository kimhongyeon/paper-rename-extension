// 이 페이지의 학습한 어댑터(5.5). 콘텐츠 스크립트가 시작할 때 백그라운드에 자기 호스트의 어댑터를 물어 여기에 둔다
// (core/capture/paper-content). 추출(core/extract/paper-document)은 페이지 주소의 호스트가 같을 때만 쓴다.
// 저장소를 직접 읽지 않는다: 5.8에서 storage.local을 확장 화면 전용(TRUSTED_CONTEXTS)으로 막는다.
import type { SiteAdapter } from './adapter';
import { checkLearnedAdapter, toSiteAdapter, userAdapterHostOf } from './user-adapter';

let current: { host: string; adapter: SiteAdapter } | null = null;

/** 받은 값을 다시 검사해 둔다. 맞지 않거나 null이면 지운다 */
export function setPageUserAdapter(host: string, learned: unknown): void {
  const checked = learned ? checkLearnedAdapter(learned) : null;
  current = host && checked?.ok ? { host, adapter: toSiteAdapter(host, checked.adapter) } : null;
}

/** 이 주소의 학습한 어댑터(호스트가 정확히 같을 때만) */
export function pageUserAdapter(pageUrl: string): SiteAdapter | undefined {
  if (!current) return undefined;
  return userAdapterHostOf(pageUrl) === current.host ? current.adapter : undefined;
}
