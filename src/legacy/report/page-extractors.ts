// 원본: legacy-archreport/src/page-extractors.js. 1단계 이식: 본문 로직은 그대로 두고 모듈 형식만 바꿨다.
import { capText, FIELD_TEXT_MAX_CHARS, PAGE_TEXT_MAX_CHARS } from '../../core/config/limits';
import { findPdfName, isLineBreak } from '../../core/text/pdf-name';
import {
  reportFilenameFromUrl as legacyFilenameFromUrl,
  stripPdfExtension as legacyStripPdfExtension,
} from '../../core/format/file-name-parts';

// 2.19: @ts-nocheck를 떼며 타입을 붙였다(본문은 그대로). 파일 이름 도우미는 3.12부터 core/format/file-name-parts에서 가져온다.
interface FilenameHelperApi {
  filenameFromUrl(url: unknown): string;
  stripPdfExtension(value: unknown): string;
}
// 이름으로 가져와 쓰는 함수만 번들에 남게 한다(콘텐츠 스크립트에 새 엔진이 들어가지 않게).
const filenameHelper: FilenameHelperApi = {
  filenameFromUrl: legacyFilenameFromUrl as unknown as FilenameHelperApi['filenameFromUrl'],
  stripPdfExtension: legacyStripPdfExtension as unknown as FilenameHelperApi['stripPdfExtension'],
};

/** 다운로드 컨트롤로 쓰이는 요소(a, button, input, img 등) */
type ControlElement = Element & { value?: string; dataset?: DOMStringMap };

export interface TableFacts {
  reportTitle?: string;
  year?: string;
  agency?: string;
  permitNumber?: string;
  siteName?: string;
  province?: string;
  district?: string;
  submittedDate?: string;
  [key: string]: string | undefined;
}

export interface UploadedFile {
  fileTitle: string;
  [key: string]: unknown;
}

export interface ControlData {
  sourceKind: string;
  downloadUrl?: string;
  fileIdx?: string;
  menuIdx?: string;
  originalFilename?: string;
  fileTitle?: string;
  sequenceNumber?: string;
  agency?: string;
  [key: string]: unknown;
}

function normalizeSpaces(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeComparable(value: unknown): string {
  return normalizeSpaces(value)
    .replace(/[ㆍ·]/g, '')
    .replace(/[(){}\[\]<>「」『』,.;:，。·ㆍ\-_\s]/g, '')
    .toLowerCase();
}

function stripTags(html: unknown): string {
  return normalizeSpaces(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' '),
  );
}

function decodeHtmlEntities(value: unknown): string {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    });
}

const REPORT_TITLE_SELECTOR_CANDIDATES = [
  'main h1',
  'main h2',
  'main h3',
  '#contents h1',
  '#contents h2',
  '#contents h3',
  '#content h1',
  '#content h2',
  '#content h3',
  '.detail_view h3',
  '.detail h3',
  '.view h3',
  'strong.tt',
  '.info-title',
  'h1',
  'h2',
  'h3',
];

const REPORT_TITLE_REJECT_EXACT = new Set([
  '\uAD6D\uAC00\uC720\uC0B0 \uAC04\uD589\uBB3C',
  '\uBCF4\uACE0\uC11C',
  '\uBC1C\uAD74\uC870\uC0AC \uBCF4\uACE0\uC11C',
  '\uBC1C\uAD74\uC870\uC0AC\uBCF4\uACE0\uC11C',
  '\uD589\uC815\uC815\uBCF4',
  '\uBC1C\uAC04\uC790\uB8CC',
  '\uBCF8\uBB38',
  '\uC5F0\uAD6C\uC131\uACFC',
  '\uAD6D\uAC00\uC720\uC0B0 \uC9C0\uC2DD\uC774\uC74C',
  '\uCD94\uB0A8\uC5ED\uC0AC\uBB38\uD654\uC5F0\uAD6C\uC6D0',
  '\uAD6D\uAC00\uC720\uC0B0\uD3EC\uD138',
  '\uAD6D\uAC00\uC720\uC0B0 \uB514\uC9C0\uD138 \uC11C\uBE44\uC2A4',
  '\uBB34\uD615\uC720\uC0B0\uC9C0\uC2DD\uC0C8\uAE40',
  '\uAD6D\uAC00\uC720\uC0B0 \uAC80\uC0C9',
  '\uD14C\uB9C8\uCF58\uD150\uCE20\uAC80\uC0C9',
  '\uAD6D\uAC00\uC720\uC0B0\uC774\uC57C\uAE30',
  '\uC720\uB124\uC2A4\uCF54 \uB4F1\uC7AC\uC720\uC0B0',
]);

const REPORT_TITLE_REJECT_PATTERNS = [
  /\uC870\uC0AC\s*\uC2DC\uB3C4.*\uC81C\uCD9C\s*\uB144\uB3C4/,
  /\uC11C\uC6B8\s+\uBD80\uC0B0\s+\uB300\uAD6C/,
  /2026\s+2025\s+2024\s+2023/,
];

const AGENCY_REJECT_PATTERNS = [
  /\uAD6D\uAC00\uC720\uC0B0\s*\uD611\uC5C5\uD3EC\uD138/,
  /\uC9C1\uC811\s*\uC785\uB825/,
  /\uC790\uB3D9\s*\uC5F0\uACC4\s*\uACF5\uAC1C/,
  /\uAD81\uAE08\uD558\uC2E0\s*\uC0AC\uD56D/,
  /\uBB38\uC758\uD558\uC2DC\uAE30\s*\uBC14\uB78D\uB2C8\uB2E4/,
  /\uAC01\s*\uBC1C\uAC04\uAE30\uAD00/,
];

const EMINWON_DOWNLOAD_PATTERNS = {
  allText:
    /\uC804\uCCB4\s*(\uB2E4\uC6B4\uB85C\uB4DC|\uB2E4\uC6B4|\uB0B4\uB824\uBC1B\uAE30)|\uBAA8\uB450\s*(\uB2E4\uC6B4\uB85C\uB4DC|\uB2E4\uC6B4|\uB0B4\uB824\uBC1B\uAE30)/i,
  allSource:
    /\b(allDown|all_down|down_all|downloadAll|allDownload|allFileDown|fn_all_download|fn_download_all|fn_file_all_down|ZipDownload|fileZip|zipDown)\b/i,
  downloadText:
    /\uC120\uD0DD\s*(\uB2E4\uC6B4\uB85C\uB4DC|\uB2E4\uC6B4|\uB0B4\uB824\uBC1B\uAE30)|(?:^|\s)(\uB2E4\uC6B4\uB85C\uB4DC|\uB0B4\uB824\uBC1B\uAE30)(?:\s|$)/i,
  downloadSource: /\b(downloadFile|fileDownload|fn_file_download)\b/i,
};

function parseJsCallArgs(source: unknown, functionName: string): string[] {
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

// 원본은 전역 ArchReportFilename이 없을 때 쓰는 복제 구현을 가지고 있었다. 확장과 원본 테스트 모두
// 전역이 있는 상태로 실행됐으므로 그 경로만 남긴다.
function extractFilenameFromUrl(url: unknown): string {
  if (!url) {
    return '';
  }
  return filenameHelper.filenameFromUrl(url);
}

function extractYearFromText(text: unknown): string {
  const source = normalizeSpaces(text);
  const labeled = source.match(/(?:발행년도|발행연도|제작년도|발간년도|발간연도)\s*[:：]?\s*(\d{4})\s*년?/);
  if (labeled) {
    return labeled[1] as string;
  }
  return '';
}

// 발행기관 라벨 뒤의 값을 다음 라벨·구분자·끝 앞까지 읽는다 (PLAN.md B3).
// 원본은 다음 라벨 뒤에 \b를 붙였는데, 한글 뒤에는 \b가 생기지 않아(유니코드 플래그 없이 한글은 \W) 다음 라벨에서
// 멈추지 못했다. 그래서 값이 '|' 없이 텍스트 끝까지 이어질 때만 맞았고, 라벨이 여러 번 나오면 시작점마다 끝까지 훑어
// 20,000번 반복에 15초가 걸렸다. 경계는 '한글·영숫자가 아닌 글자'로 명시하고, 값은 거르는 길이(80자)를 조금 넘는
// 81자까지만 읽어 시작점마다 드는 일을 상수로 묶는다. 띄어 쓴 다른 기관 라벨도 값의 끝으로 본다
// ("발행기관 A 생산자 B"에서 A만 읽는다). 그래서 라벨이 촘촘히 반복돼도 각 시도가 다음 라벨에서 끝난다.
const AGENCY_SOURCE_LABEL = '(?:발행기관|저작권자|생산자|발간기관|조사기관)';
const AGENCY_STOP_LABEL =
  '(?:발행년도|발행연도|형태사항|발행기관|저작권자|생산자|발간기관|조사기관|초록|목차|보고서|첨부파일|등록일|조회수)';
const AGENCY_LABELED = new RegExp(
  `${AGENCY_SOURCE_LABEL}\\s*[:：]?\\s*([^|•\\n\\r]{1,81}?)(?=\\s+${AGENCY_STOP_LABEL}(?![가-힣A-Za-z0-9])|\\s*[|•\\n\\r]|$)`,
);
const AGENCY_LABEL_ONLY = new RegExp(`^${AGENCY_SOURCE_LABEL}$`);
const AGENCY_MAX_CHARS = 80;

function extractAgencyFromText(text: unknown): string {
  const source = normalizeSpaces(capText(text, PAGE_TEXT_MAX_CHARS));
  const labeled = source.match(AGENCY_LABELED);
  if (labeled) {
    const candidate = normalizeSpaces(labeled[1]);
    if (
      !candidate ||
      candidate.length > AGENCY_MAX_CHARS ||
      AGENCY_LABEL_ONLY.test(candidate) ||
      AGENCY_REJECT_PATTERNS.some((pattern) => pattern.test(candidate))
    ) {
      return '';
    }
    const agencyName = candidate.match(
      /^(.+?(?:연구소|연구원|센터|재단|기관|협회|대학교|박물관|국가유산진흥원|국가유산청))/,
    );
    const agency = normalizeSpaces((agencyName && agencyName[1]) || candidate);
    if (AGENCY_REJECT_PATTERNS.some((pattern) => pattern.test(agency))) {
      return '';
    }
    return agency;
  }
  return '';
}

function valueAfterHeader(header: Element): string {
  if (!header || !header.parentElement) {
    return '';
  }
  let sibling = header.nextElementSibling;
  while (sibling) {
    if (/^td$/i.test(sibling.tagName)) {
      return normalizeSpaces(sibling.textContent);
    }
    sibling = sibling.nextElementSibling;
  }
  return '';
}

function extractTableFactsFromDocument(doc: Document | null | undefined): TableFacts {
  const facts: TableFacts = {};
  if (!doc) {
    return facts;
  }

  const FACTS_MAX_LEN = 200;
  const rawLabelMap = {
    허가번호: 'permitNumber',
    보고서명: 'reportTitle',
    간행물명: 'reportTitle',
    자료명: 'reportTitle',
    '유적명(사업명)': 'siteName',
    발간기관: 'agency',
    발행기관: 'agency',
    생산기관: 'agency',
    조사기관: 'agency',
    실측설계기관: 'agency',
    저작권자: 'agency',
    제출일: 'submittedDate',
    발행일: 'submittedDate',
    '촬영(생성)일자': 'submittedDate',
    생산년도: 'year',
    발간연도: 'year',
    발간년도: 'year',
    발행연도: 'year',
    발행년도: 'year',
    제작연도: 'year',
    제작년도: 'year',
    '조사 시도': 'province',
    '조사 시군구': 'district',
  };
  const compactLabelMap: Record<string, string> = Object.fromEntries(
    Object.entries(rawLabelMap).map(([label, key]) => [label.replace(/\s+/g, ''), key]),
  );

  for (const header of Array.from(doc.querySelectorAll('th, dt'))) {
    const label = normalizeSpaces(header.textContent);
    const key = compactLabelMap[label.replace(/\s+/g, '')];
    if (!key) {
      continue;
    }
    let value = valueAfterHeader(header);
    if (!value && /^dt$/i.test(header.tagName)) {
      value = normalizeSpaces(header.nextElementSibling && header.nextElementSibling.textContent);
    }
    if (value && value.length <= FACTS_MAX_LEN && !facts[key]) {
      facts[key] = value;
    }
  }

  // iha.go.kr(무형유산지식새김) 등 li > strong(라벨) + p(값) 구조의 메타데이터
  for (const item of Array.from(doc.querySelectorAll('.infos li'))) {
    if (!item.querySelector) {
      continue;
    }
    const labelEl = item.querySelector('strong');
    const valueEl = item.querySelector('p');
    if (!labelEl || !valueEl) {
      continue;
    }
    const key = compactLabelMap[normalizeSpaces(labelEl.textContent).replace(/\s+/g, '')];
    const value = normalizeSpaces(valueEl.textContent);
    if (key && value && value.length <= FACTS_MAX_LEN && !facts[key]) {
      facts[key] = value;
    }
  }

  if (facts.submittedDate && !facts.year) {
    const year = facts.submittedDate.match(/\d{4}/);
    facts.year = year ? year[0] : '';
  }

  return facts;
}

function parseRaonUploadedFiles(source: unknown): UploadedFile[] {
  const files = [];
  const text = String(source || '');
  const addFilePattern = /RAONKUPLOAD\.AddUploadedFile\(\s*'([^']*)'\s*,\s*"([^"]+)"\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"/g;
  let match;
  while ((match = addFilePattern.exec(text))) {
    files.push({
      rowIndex: match[1],
      fileTitle: decodeHtmlEntities(match[2]),
      encodedId: match[3],
      fileSize: match[4],
    });
  }

  const fileNamePattern = /"fileExtnNm"\s*:\s*"([^"]+\.pdf)"/g;
  while ((match = fileNamePattern.exec(text))) {
    const fileTitle = decodeHtmlEntities(match[1]);
    if (!files.some((file) => file.fileTitle === fileTitle)) {
      files.push({ fileTitle });
    }
  }

  return files;
}

function stripPdfExtension(value: unknown): string {
  return filenameHelper.stripPdfExtension(value);
}

function cleanupReportTitleCandidate(value: unknown): string {
  return normalizeSpaces(
    stripPdfExtension(value)
      .replace(/\s*(?:보고서)?\s*[-_]\s*(?:\d+|별지|부록.*|첨부.*)$/i, '')
      .replace(/\s+보고서\s*(?:\d+|별지|부록.*|첨부.*)$/i, '')
      .replace(/\s+(?:제\s*)?\d+\s*권(?:\([^)]*\))?$/i, ''),
  );
}

function commonPrefix(values: string[]): string {
  if (!values.length) {
    return '';
  }
  let prefix = values[0] as string;
  for (const value of values.slice(1)) {
    while (prefix && !value.startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
    }
    if (!prefix) {
      return '';
    }
  }
  return normalizeSpaces(prefix.replace(/[-_\s]+$/g, ''));
}

function deriveReportTitleFromUploadedFiles(files: UploadedFile[] | null | undefined): string {
  const candidates = (files || []).map((file) => cleanupReportTitleCandidate(file.fileTitle || '')).filter(Boolean);
  if (candidates.length === 0) {
    return '';
  }

  const unique = Array.from(new Set(candidates));
  if (unique.length === 1) {
    return unique[0] as string;
  }

  const prefix = commonPrefix(unique);
  return prefix.length >= 4 ? cleanupReportTitleCandidate(prefix) : (unique[0] as string);
}

function extractEminwonContextFromDocument(doc: Document | null | undefined) {
  const facts = extractTableFactsFromDocument(doc);
  const scripts = Array.from((doc as Document).querySelectorAll('script'))
    .map((script) => script.textContent || '')
    .join('\n');
  const files = parseRaonUploadedFiles(scripts);
  const firstFile: Partial<UploadedFile> = files[0] || {};
  const reportTitle = facts.reportTitle || deriveReportTitleFromUploadedFiles(files);

  if (!reportTitle) {
    return null;
  }

  return Object.assign({}, facts, {
    reportTitle,
    sourceKind: 'e-minwon',
    fileTitle: firstFile.fileTitle || '',
    originalFilename: firstFile.fileTitle || '',
    attachmentTitle: '',
  });
}

function extractEminwonContextsFromDocument(doc: Document | null | undefined) {
  const facts = extractTableFactsFromDocument(doc);
  const scripts = Array.from((doc as Document).querySelectorAll('script'))
    .map((script) => script.textContent || '')
    .join('\n');
  const files = parseRaonUploadedFiles(scripts);
  const reportTitle = facts.reportTitle || deriveReportTitleFromUploadedFiles(files);

  if (!reportTitle) {
    return [];
  }

  if (files.length === 0) {
    return [
      Object.assign({}, facts, {
        reportTitle,
        sourceKind: 'e-minwon',
        fileTitle: '',
        originalFilename: '',
        attachmentTitle: '',
        sequenceNumber: '',
      }),
    ];
  }

  return files.map((file, index) => {
    let sequenceNumber = '';
    if (files.length > 1) {
      sequenceNumber = String(index + 1);
    }
    return Object.assign({}, facts, {
      reportTitle,
      sourceKind: 'e-minwon',
      fileTitle: file.fileTitle || '',
      originalFilename: file.fileTitle || '',
      attachmentTitle: '',
      sequenceNumber: sequenceNumber,
    });
  });
}

function extractReportTitleFromDocument(doc: Document | null | undefined): string {
  if (!doc) {
    return '';
  }

  const facts = extractTableFactsFromDocument(doc);
  if (facts && facts.reportTitle) {
    return facts.reportTitle;
  }

  function isUsableReportTitle(text: unknown): boolean {
    const normalized = normalizeSpaces(text);
    return (
      normalized.length >= 4 &&
      normalized.length <= 120 &&
      !REPORT_TITLE_REJECT_EXACT.has(normalized) &&
      !REPORT_TITLE_REJECT_PATTERNS.some((pattern) => pattern.test(normalized))
    );
  }

  for (const selector of REPORT_TITLE_SELECTOR_CANDIDATES) {
    const elements = Array.from(doc.querySelectorAll(selector));
    for (const element of elements) {
      const text = normalizeSpaces(element.textContent);
      if (isUsableReportTitle(text)) {
        return text;
      }
    }
  }

  const metaTitle = doc.querySelector("meta[property='og:title'], meta[name='title']");
  const title = normalizeSpaces((metaTitle && (metaTitle as HTMLMetaElement).content) || doc.title || '');
  const cleaned = normalizeSpaces((title.split('|')[0] as string).replace(/국가유산포털|국가유산 지식이음/g, ''));
  return isUsableReportTitle(cleaned) ? cleaned : '';
}

function getControlSource(control: ControlElement | null | undefined): string {
  if (!control) {
    return '';
  }
  const href = control.getAttribute && control.getAttribute('href');
  const onclick = control.getAttribute && control.getAttribute('onclick');
  return `${href || ''} ${onclick || ''}`;
}

function controlSearchText(control: ControlElement | null | undefined): string {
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

function classifyEminwonDownloadControl(control: ControlElement | null | undefined): string {
  const text = controlSearchText(control);
  const source = getControlSource(control);
  const combined = `${text} ${source}`;

  if (EMINWON_DOWNLOAD_PATTERNS.allText.test(text) || EMINWON_DOWNLOAD_PATTERNS.allSource.test(combined)) {
    return 'all';
  }

  if (EMINWON_DOWNLOAD_PATTERNS.downloadText.test(text) || EMINWON_DOWNLOAD_PATTERNS.downloadSource.test(source)) {
    return 'download';
  }

  return '';
}

function chooseEminwonDownloadTargetIndexes(
  fileCount: number,
  checkedIndexes: number[],
  triggerKind: string,
): number[] {
  const count = Number(fileCount) || 0;
  if (count <= 1) {
    return [];
  }

  if (triggerKind === 'all') {
    return Array.from({ length: count }, (_value, index) => index);
  }

  if (triggerKind === 'download') {
    const selected = Array.from(
      new Set(
        (checkedIndexes || [])
          .map((index) => Number(index))
          .filter((index) => Number.isInteger(index) && index >= 0 && index < count),
      ),
    );
    return selected.length > 1 ? selected : [];
  }

  return [];
}

// cihc.or.kr(충남역사문화연구원)와 digital.khs.go.kr(국가유산 디지털 서비스)는
// 고유 함수명 기반 다운로드가 아니라 "선택된 자료 다운로드" 등 일반 텍스트 버튼을
// 쓰므로, 해당 호스트에서만 텍스트 기반 감지를 완화한다.
const RELAXED_TEXT_DOWNLOAD_HOSTS = ['digital.khs.go.kr', 'cihc.or.kr', 'iha.go.kr'];
const CIHC_AGENCY = '충남역사문화연구원';

function isRelaxedDownloadHost(hostname: string): boolean {
  const clean = String(hostname || '').toLowerCase();
  return RELAXED_TEXT_DOWNLOAD_HOSTS.some((host) => clean === host || clean.endsWith(`.${host}`));
}

function hostForControl(control: ControlElement): string {
  const ownerDoc = control && control.ownerDocument;
  const docLocation = ownerDoc && ownerDoc.location;
  if (docLocation && docLocation.hostname) {
    return docLocation.hostname;
  }
  if (typeof location !== 'undefined' && location && location.hostname) {
    return location.hostname;
  }
  return '';
}

function relaxedDownloadControlForHost(control: ControlElement, hostname: string): ControlData | null {
  if (!control || !isRelaxedDownloadHost(hostname)) {
    return null;
  }
  const tag = String(control.tagName || '').toLowerCase();
  if (!/^(a|button|input)$/.test(tag)) {
    return null;
  }
  const text = controlSearchText(control);
  const source = getControlSource(control);
  const isIha = String(hostname).toLowerCase().includes('iha');
  if (isIha) {
    // iha.go.kr는 목차 파일 링크(getDownloadDataFile)에 "다운로드" 텍스트가 없다
    if (!text.includes('다운로드') && !source.includes('getDownloadDataFile')) {
      return null;
    }
    if (text.includes('마이')) {
      return null;
    }
    return {
      sourceKind: 'iha',
      downloadUrl: '',
      originalFilename: '',
      fileTitle: '',
      sequenceNumber: '',
    };
  }
  if (!text || !text.includes('다운로드') || text.includes('마이')) {
    return null;
  }
  const clean = String(hostname).toLowerCase();
  if (clean.includes('cihc')) {
    return {
      sourceKind: 'cihc',
      downloadUrl: '',
      originalFilename: '',
      fileTitle: '',
      agency: CIHC_AGENCY,
      sequenceNumber: '',
    };
  }
  return {
    sourceKind: 'digital-heritage',
    downloadUrl: '',
    originalFilename: '',
    fileTitle: '',
    sequenceNumber: '',
  };
}

function isRelaxedTextDownloadControl(control: ControlElement): ControlData | null {
  return relaxedDownloadControlForHost(control, hostForControl(control));
}

// 4.7: 호스트를 인수로도 받는다(비교 테스트. 빠지면 legacy처럼 컨트롤의 문서에서 읽는다).
function parseDownloadControl(control: ControlElement | null | undefined, hostname?: string): ControlData | null {
  if (!control) {
    return null;
  }

  const dataset = control.dataset || {};
  const source = getControlSource(control);
  const directUrl = dataset.url || '';
  const directFilename = dataset.filename || '';

  if (directUrl || directFilename || source.includes('fn_getDownLode')) {
    const args = parseJsCallArgs(source, 'fn_getDownLode');
    const downloadUrl = directUrl || args[0] || '';
    const originalFilename = directFilename || extractFilenameFromUrl(downloadUrl);
    return {
      sourceKind: 'heritage',
      downloadUrl,
      originalFilename,
      fileTitle: originalFilename,
      sequenceNumber: dataset.info || '',
    };
  }

  if (source.includes('fnOriFileDownload') || source.includes('fnFileDownload')) {
    const args = parseJsCallArgs(source, source.includes('fnOriFileDownload') ? 'fnOriFileDownload' : 'fnFileDownload');
    const url = args[0] || '';
    const fileIdx = args[1] || '';
    const menuIdx = args[2] || '';
    const item = control.closest && control.closest('li');
    const nearbyText = normalizeSpaces(item ? item.textContent : control.textContent);
    const titleText = control.getAttribute && control.getAttribute('title');
    const bracketTitle = capText(titleText || '', FIELD_TEXT_MAX_CHARS).match(/\[([^\]]+\.pdf)\]/i);
    const pdfText = findPdfName(nearbyText, isLineBreak);
    const fileTitle = normalizeSpaces((bracketTitle && bracketTitle[1]) || pdfText || '');

    return {
      sourceKind: 'nrich',
      downloadUrl: url,
      fileIdx,
      menuIdx,
      originalFilename: fileTitle,
      fileTitle,
      sequenceNumber: '',
    };
  }

  const relaxed =
    hostname === undefined ? isRelaxedTextDownloadControl(control) : relaxedDownloadControlForHost(control, hostname);
  if (relaxed) {
    return relaxed;
  }

  return null;
}

function downloadIdentity(controlData: ControlData | null | undefined): string {
  if (!controlData) {
    return '';
  }

  const stableParts = [
    controlData.sourceKind,
    controlData.fileIdx,
    controlData.menuIdx,
    controlData.downloadUrl,
    controlData.originalFilename,
    controlData.fileTitle,
  ]
    .map(normalizeSpaces)
    .filter(Boolean);

  return normalizeComparable(stableParts.join('|'));
}

function inferSequenceNumberForDownload(
  controlData: ControlData | null | undefined,
  siblingControlDataList: ControlData[],
): string {
  if (!controlData) {
    return '';
  }

  const targetIdentity = downloadIdentity(controlData);
  if (!targetIdentity || !Array.isArray(siblingControlDataList)) {
    return '';
  }

  const seen = new Set();
  const distinctSiblings: string[] = [];
  siblingControlDataList.forEach((sibling) => {
    if (!sibling || sibling.sourceKind !== controlData.sourceKind) {
      return;
    }
    const identity = downloadIdentity(sibling);
    if (!identity || seen.has(identity)) {
      return;
    }
    seen.add(identity);
    distinctSiblings.push(identity);
  });

  if (distinctSiblings.length <= 1) {
    return '';
  }

  // dataset.info 등의 고정 순번은 여러 파일이 있을 때만 의미가 있다.
  // 단일 파일 페이지에서는 "1" 같은 첨부 순번이 파일명을 오염시킨다.
  if (controlData.sequenceNumber) {
    return normalizeSpaces(controlData.sequenceNumber);
  }

  const index = distinctSiblings.indexOf(targetIdentity);
  return index >= 0 ? String(index + 1) : '';
}

function isDownloadControl(control: ControlElement | null | undefined, hostname?: string): boolean {
  if (!control) {
    return false;
  }
  const source = getControlSource(control);
  const text = controlSearchText(control);

  return Boolean(
    (control.dataset && (control.dataset.url || control.dataset.filename)) ||
    source.includes('fn_getDownLode') ||
    source.includes('fnOriFileDownload') ||
    source.includes('fnFileDownload') ||
    source.includes('fn_file_download') ||
    source.includes('downloadFile') ||
    source.includes('fileDownload') ||
    (text.includes('다운로드') &&
      (source.includes('includeFileDownLoad') || source.includes('download') || source.includes('file'))) ||
    Boolean(
      hostname === undefined ? isRelaxedTextDownloadControl(control) : relaxedDownloadControlForHost(control, hostname),
    ),
  );
}

// 보고서 출처 이름(4.7에서 report-content의 sourceName을 꺼냈다. 본문은 그대로).
const SOURCE_HOSTS = {
  HERITAGE: 'heritage.go.kr',
  HERITAGE_IP: '116.67.83.213',
  KHS: 'khs.go.kr',
  EMINWON: 'e-minwon.go.kr',
  NRICH: 'nrich.go.kr',
  CIHC: 'cihc.or.kr',
  IHA: 'iha.go.kr',
};

function reportSourceForHost(host: string): string {
  if (host.includes(SOURCE_HOSTS.NRICH)) {
    return 'nrich';
  }
  if (host.includes(SOURCE_HOSTS.EMINWON)) {
    return 'e-minwon';
  }
  if (host.includes(SOURCE_HOSTS.CIHC)) {
    return 'cihc';
  }
  if (host.includes(SOURCE_HOSTS.IHA)) {
    return 'iha';
  }
  if (host === SOURCE_HOSTS.HERITAGE_IP || host.includes(SOURCE_HOSTS.HERITAGE) || host.includes(SOURCE_HOSTS.KHS)) {
    return 'heritage';
  }
  return 'unknown';
}

export {
  chooseEminwonDownloadTargetIndexes,
  classifyEminwonDownloadControl,
  controlSearchText,
  decodeHtmlEntities,
  downloadIdentity,
  deriveReportTitleFromUploadedFiles,
  extractAgencyFromText,
  extractEminwonContextFromDocument,
  extractEminwonContextsFromDocument,
  extractFilenameFromUrl,
  extractReportTitleFromDocument,
  extractTableFactsFromDocument,
  extractYearFromText,
  inferSequenceNumberForDownload,
  isDownloadControl,
  isRelaxedDownloadHost,
  normalizeSpaces,
  parseDownloadControl,
  parseJsCallArgs,
  parseRaonUploadedFiles,
  relaxedDownloadControlForHost,
  reportSourceForHost,
  stripTags,
};
