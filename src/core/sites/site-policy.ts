// 원본: legacy-paper/src/site-policy.js (archreport와 동일했던 파일). 1단계 이식: 로직은 그대로 두고 형식과 타입만 바꿨다.
// 유사 호스트가 통과하는 문제(PLAN.md S1)는 2.1에서 고친다.
//
// A proxy can encode the original hostname, wrap a URL, or serve a blob.
// Inspect URL hosts rather than arbitrary words in filenames/search queries.
const ACADEMIC =
  /(?:^|\.)(?:riss\.kr|dbpia\.(?:co\.kr|com)|kiss\.kstudy\.com|kci\.go\.kr|earticle\.net|scholar\.kyobobook\.co\.kr|koreascience\.(?:or\.kr|kr)|scienceon\.kisti\.re\.kr|krm\.or\.kr|nanet\.go\.kr|nl\.go\.kr|scholar\.google\.[a-z.]+|dcollection(?:\.net|\.[a-z0-9.-]+)|history\.seoul\.go\.kr)(?:\.|$)/i;
const REPORT =
  /(?:^|\.)(?:heritage\.go\.kr|nrich\.go\.kr|nihc\.go\.kr|gogung\.go\.kr|khs\.go\.kr|cha\.go\.kr|nch\.go\.kr|e[.-]minwon\.go\.kr|cihc\.or\.kr|iha\.go\.kr|116\.67\.83\.213)(?:\.|$)/i;

const URL_PARAM_KEYS = ['url', 'target', 'dest', 'destination', 'redirect', 'redirectUrl', 'redirect_uri', 'qurl'];

export function urlCandidates(value: unknown): URL[] {
  const result: URL[] = [];
  const seen = new Set<string>();
  const queue: { value: string; depth: number }[] = [{ value: String(value || ''), depth: 0 }];
  while (queue.length && result.length < 12) {
    const next = queue.shift()!;
    if (next.depth > 3 || seen.has(next.value)) continue;
    seen.add(next.value);
    let url: URL;
    try {
      url = new URL(next.value);
    } catch {
      continue;
    }
    if (url.protocol === 'blob:') {
      queue.push({ value: url.pathname, depth: next.depth + 1 });
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    result.push(url);
    // Only unwrap URL-valued parameters, never a free-text search query.
    for (const key of URL_PARAM_KEYS) {
      let embedded = url.searchParams.get(key) || '';
      for (let i = 0; i < 2 && !/^https?:\/\//i.test(embedded); i++) {
        try {
          embedded = decodeURIComponent(embedded);
        } catch {
          break;
        }
      }
      if (/^https?:\/\//i.test(embedded)) queue.push({ value: embedded, depth: next.depth + 1 });
    }
    let pathname = url.pathname;
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      // 잘못된 퍼센트 인코딩이면 원래 경로를 그대로 쓴다.
    }
    const embeddedPath = pathname.match(/https?:\/\/[^\s]+/i);
    if (embeddedPath) queue.push({ value: embeddedPath[0], depth: next.depth + 1 });
  }
  return result;
}

function normalizedHost(url: URL): string {
  return url.hostname
    .toLowerCase()
    .replace(/-ssl(?=\.|$)/g, '')
    .replace(/-/g, '.');
}

function matches(url: URL, pattern: RegExp): boolean {
  // Check the real hostname first: e-minwon is a legitimate hyphenated name.
  return pattern.test(url.hostname) || pattern.test(normalizedHost(url));
}

export function isReportSite(value: unknown): boolean {
  return urlCandidates(value).some((url) => matches(url, REPORT));
}

export function isAcademicSite(value: unknown): boolean {
  return !isReportSite(value) && urlCandidates(value).some((url) => matches(url, ACADEMIC));
}

export function academicSourceUrl(value: unknown): string {
  const candidates = urlCandidates(value);
  const url = candidates
    .slice()
    .reverse()
    .find((candidate) => matches(candidate, ACADEMIC));
  if (!url) return (value as string) || '';
  const normalized = new URL(url.href);
  normalized.hostname = normalizedHost(url);
  return normalized.href;
}

export function sameUrl(left: unknown, right: unknown): boolean {
  if (!left || !right) return false;
  try {
    const a = new URL(String(left));
    const b = new URL(String(right));
    a.hash = '';
    b.hash = '';
    return a.href === b.href;
  } catch {
    return false;
  }
}
