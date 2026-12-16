// 보고서 다운로드 컨트롤 판정 (PLAN.md 10.3, 4.7): 사이트 어댑터의 download.controls로 컨트롤 값을 읽는다.
// legacy page-extractors의 parseDownloadControl을 옮겼다. 순서도 legacy와 같다:
// 1. 모든 보고서 어댑터의 anyHost 규칙(어댑터 순서대로): legacy는 함수 이름 판정(fn_getDownLode·fnOriFileDownload …)에
//    호스트를 보지 않았다.
// 2. 페이지 사이트(등록 도메인) 어댑터의 나머지 규칙. 규칙에 hosts가 있으면 그 호스트에서만.
// 어댑터에 맞지 않는 컨트롤의 공용 판정(downloadFile·"다운로드" 글자 + file 주소 …)은 page-extractors의 isDownloadControl에 남는다.
// 호스트는 부르는 쪽이 준다(테스트는 인수로, 콘텐츠 스크립트는 컨트롤의 문서에서).
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import { capText, FIELD_TEXT_MAX_CHARS } from '../config/limits';
import { reportFilenameFromUrl } from '../format/file-name-parts';
import { findPdfName, isLineBreak } from '../text/pdf-name';
import type { CompiledAdapter, CompiledControlRule } from './adapter-compile';
import { builtinAdapters } from './adapters';
import { hostMatchesDomain, siteForHost, siteForHttpHost } from './registry';

/** 컨트롤에서 읽은 값(legacy page-extractors의 ControlData와 같은 모양) */
export interface ReportControlData {
  sourceKind: string;
  downloadUrl: string;
  originalFilename: string;
  fileTitle: string;
  sequenceNumber: string;
  fileIdx?: string;
  menuIdx?: string;
  agency?: string;
}

/** 다운로드 컨트롤로 쓰이는 요소(a, button, input, img 등) */
type ControlElement = Element & { value?: string };

export function normalizeSpaces(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function decodeHtmlEntities(value: unknown): string {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _;
    });
}

/** onclick·href 글자에서 함수 호출의 인수를 읽는다(따옴표·괄호를 센다) */
export function parseJsCallArgs(source: unknown, functionName: string): string[] {
  const text = String(source || '');
  const start = text.indexOf(`${functionName}(`);
  if (start < 0) {
    return [];
  }

  const args = [];
  let current = '';
  let quote = '';
  let escaped = false;
  let depth = 0;

  for (let index = start + functionName.length + 1; index < text.length; index += 1) {
    const char = text[index];

    if (quote) {
      if (escaped) {
        current += char;
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = '';
      } else {
        current += char;
      }
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }

    if (char === '(') {
      depth += 1;
      current += char;
      continue;
    }

    if (char === ')') {
      if (depth === 0) {
        args.push(normalizeSpaces(current));
        break;
      }
      depth -= 1;
      current += char;
      continue;
    }

    if (char === ',' && depth === 0) {
      args.push(normalizeSpaces(current));
      current = '';
      continue;
    }

    current += char;
  }

  return args.map((arg) => decodeHtmlEntities(arg));
}

/** 컨트롤의 href·onclick 글자 */
export function getControlSource(control: ControlElement | null | undefined): string {
  if (!control) {
    return '';
  }
  const href = control.getAttribute && control.getAttribute('href');
  const onclick = control.getAttribute && control.getAttribute('onclick');
  return `${href || ''} ${onclick || ''}`;
}

/** 컨트롤을 알아볼 글자: 글자·value·title·alt·class·id와 안의 img의 alt·title·src */
export function controlSearchText(control: ControlElement | null | undefined): string {
  if (!control) {
    return '';
  }
  let text = [
    control.textContent || '',
    control.value || '',
    control.getAttribute && control.getAttribute('title'),
    control.getAttribute && control.getAttribute('alt'),
    control.getAttribute && control.getAttribute('class'),
    control.getAttribute && control.getAttribute('id'),
  ].join(' ');
  const images = control.querySelectorAll ? control.querySelectorAll('img') : [];
  for (const img of images) {
    text += ' ' + [img.getAttribute('alt'), img.getAttribute('title'), img.getAttribute('src')].join(' ');
  }
  return normalizeSpaces(text);
}

function matchesSelector(control: Element, selector: string): boolean {
  try {
    return control.matches(selector);
  } catch (_error) {
    return false;
  }
}

function attribute(control: Element, name: string | undefined): string {
  return name ? control.getAttribute(name) || '' : '';
}

function ruleMatches(rule: CompiledControlRule, control: ControlElement, source: string, text: () => string): boolean {
  if (rule.selector && !matchesSelector(control, rule.selector)) return false;
  if (rule.call || rule.attrs) {
    const called = Boolean(rule.call && source.includes(rule.call));
    const attrs = rule.attrs || {};
    // 순번(sequence)은 맞은 뒤에만 읽는다. 순번 속성만으로는 맞지 않는다(legacy: data-info만 있는 요소는 다운로드 컨트롤이 아니다).
    const hasAttr = [attrs.url, attrs.filename].some((name) => attribute(control, name));
    if (!called && !hasAttr) return false;
  }
  if (rule.text && !rule.text.test(text())) return false;
  if (rule.notText && rule.notText.test(text())) return false;
  return true;
}

function filenameFrom(from: 'url' | 'title' | 'row', control: ControlElement, downloadUrl: string): string {
  if (from === 'url') return downloadUrl ? reportFilenameFromUrl(downloadUrl) : '';
  if (from === 'title') {
    const bracket = capText(control.getAttribute('title') || '', FIELD_TEXT_MAX_CHARS).match(/\[([^\]]+\.pdf)\]/i);
    return normalizeSpaces(bracket ? bracket[1] : '');
  }
  const item = control.closest && control.closest('li');
  const nearbyText = normalizeSpaces(item ? item.textContent : control.textContent);
  return normalizeSpaces(findPdfName(nearbyText, isLineBreak));
}

function readControl(
  rule: CompiledControlRule,
  adapter: CompiledAdapter,
  control: ControlElement,
  source: string,
): ReportControlData {
  const args = rule.call ? parseJsCallArgs(source, rule.call) : [];
  const argAt = (name: 'url' | 'filename' | 'fileIdx' | 'menuIdx') => {
    const index = rule.args?.[name];
    return index === undefined ? '' : args[index] || '';
  };
  const downloadUrl = attribute(control, rule.attrs?.url) || argAt('url');
  let filename = attribute(control, rule.attrs?.filename) || argAt('filename');
  for (const from of rule.filenameFrom || []) {
    if (filename) break;
    filename = filenameFrom(from, control, downloadUrl);
  }
  const data: ReportControlData = {
    sourceKind: rule.kind ?? adapter.spec.legacySource ?? adapter.id,
    downloadUrl,
    originalFilename: filename,
    fileTitle: filename,
    sequenceNumber: attribute(control, rule.attrs?.sequence),
  };
  if (rule.args?.fileIdx !== undefined) data.fileIdx = argAt('fileIdx');
  if (rule.args?.menuIdx !== undefined) data.menuIdx = argAt('menuIdx');
  const agency = adapter.spec.defaults?.publisher;
  if (agency) data.agency = agency;
  return data;
}

/**
 * 보고서 출처 이름('heritage'·'nrich'·'e-minwon'·'cihc'·'iha'·'unknown', 원본 이름 그대로). 등록 도메인(HTTP 예외 호스트
 * 포함)의 보고서 어댑터의 legacySource. legacy sourceName은 호스트에 도메인 글자가 들어 있는지(includes) 봤지만 콘텐츠 스크립트는
 * 등록 사이트에서만 돌므로 같다.
 */
export function reportSourceForHost(host: string, adapters: readonly CompiledAdapter[] = builtinAdapters()): string {
  const site = siteForHost(host) ?? siteForHttpHost(host);
  const adapter = site?.kind === 'report' ? adapters.find((candidate) => candidate.id === site.id) : undefined;
  return adapter?.spec.legacySource || 'unknown';
}

/** 호스트가 속한 보고서 어댑터(등록 도메인) */
export function reportAdapterForHost(
  host: string,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): CompiledAdapter | undefined {
  return adapters.find(
    (adapter) => adapter.spec.kind === 'report' && adapter.spec.domains.some((d) => hostMatchesDomain(host, d)),
  );
}

function textOf(control: ControlElement): () => string {
  let searchText: string | undefined;
  return () => (searchText ??= controlSearchText(control));
}

/** 페이지 사이트 어댑터의 규칙(anyHost가 아닌 것)만으로 읽은 컨트롤 값. legacy 글자 완화 판정(relaxedDownloadControlForHost)의 자리 */
export function siteControlForHost(
  control: ControlElement | null | undefined,
  host: string,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): ReportControlData | null {
  if (!control) return null;
  const own = reportAdapterForHost(host, adapters);
  if (!own) return null;
  const source = getControlSource(control);
  const text = textOf(control);
  const cleanHost = host.toLowerCase();
  for (const rule of own.controls) {
    if (rule.anyHost) continue;
    if (rule.hosts && !rule.hosts.some((h) => hostMatchesDomain(cleanHost, h))) continue;
    if (ruleMatches(rule, control, source, text)) return readControl(rule, own, control, source);
  }
  return null;
}

/** 어댑터 규칙으로 읽은 컨트롤 값: 모든 보고서 어댑터의 anyHost 규칙 → 페이지 사이트의 규칙. 어느 규칙에도 맞지 않으면 null */
export function controlFromAdapters(
  control: ControlElement | null | undefined,
  host: string,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): ReportControlData | null {
  if (!control) return null;
  const source = getControlSource(control);
  const text = textOf(control);
  for (const adapter of adapters) {
    if (adapter.spec.kind !== 'report') continue;
    for (const rule of adapter.controls)
      if (rule.anyHost && ruleMatches(rule, control, source, text)) return readControl(rule, adapter, control, source);
  }
  return siteControlForHost(control, host, adapters);
}

/** 어댑터 서지 칸 → 보고서 표 사실의 이름(legacy TableFacts). 보고서에 없는 칸(저자 등)은 읽지 않는다 */
const REPORT_FACT_OF_FIELD: Readonly<Record<string, string>> = {
  title: 'reportTitle',
  publisher: 'agency',
  year: 'year',
  permitNumber: 'permitNumber',
  siteName: 'siteName',
  province: 'province',
  district: 'district',
  submittedDate: 'submittedDate',
};

/**
 * 호스트 사이트 어댑터의 labels(표 라벨 → 서지 칸)를 보고서 표 사실 이름으로 바꾼다. 라벨은 띄어쓰기를 지운다(legacy 표 읽기와
 * 같다). 공용 라벨 사전 위에 얹는다(같은 라벨이면 사이트 것이 이긴다).
 */
export function reportLabelMap(
  host: string,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): Record<string, string> {
  const labels = reportAdapterForHost(host, adapters)?.spec.labels || {};
  const out: Record<string, string> = {};
  for (const [label, field] of Object.entries(labels)) {
    const fact = REPORT_FACT_OF_FIELD[field];
    if (fact) out[label.replace(/\s+/g, '')] = fact;
  }
  return out;
}
