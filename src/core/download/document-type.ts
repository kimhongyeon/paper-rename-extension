// 다운로드가 문서인지 정한다 (PLAN.md S7).
// 학술 사이트에서 받은 .ris·.csv·이미지가 .pdf로 바뀌던 문제를 막는다.
// 판정 근거는 크롬이 알려 주는 item.filename(크롬이 응답 헤더·주소로 정한 이름)과 item.mime뿐이다.
// 페이지가 보낸 컨텍스트의 originalFilename은 쓰지 않는다(페이지가 형식을 속일 수 있다).

/** 파일명 확장자로 쓰는 문서 형식(양쪽 filename 모듈의 DOCUMENT_EXTENSIONS와 같다). */
export const DOCUMENT_EXTENSIONS =
  /^\.(?:pdf|hwp|hwpx|doc|docx|zip|epub|djvu|ppt|pptx|xls|xlsx|txt|rtf|odt|xps|tif|tiff)$/;

/** 문서 MIME과 확장자 */
export const DOCUMENT_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf',
  'application/x-pdf': '.pdf',
  'application/haansofthwp': '.hwp',
  'application/x-hwp': '.hwp',
  'application/vnd.hancom.hwp': '.hwp',
  'application/vnd.hancom.hwpx': '.hwpx',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/zip': '.zip',
  'application/epub+zip': '.epub',
};

/** 형식을 알려 주지 않는 MIME. 서버가 파일을 "그냥 받게" 할 때 쓴다. */
const GENERIC_MIMES = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
  'application/force-download',
  'application/x-download',
  'application/download',
  'application/unknown',
]);

/** 서버 스크립트 확장자. 크롬이 주소에서 이름을 따오면 "download.do" 같은 이름이 된다. 형식을 알려 주지 않는다. */
const SERVER_SCRIPT_EXTENSIONS = /^\.(?:do|jsp|jspx|asp|aspx|php|ajax|action|cgi|html?|nhn)$/;

export type DocumentVerdict = 'document' | 'not-document' | 'unknown';

export interface DownloadTypeInput {
  filename?: unknown;
  mime?: unknown;
}

export interface DownloadType {
  verdict: DocumentVerdict;
  /** 문서이면 붙일 확장자. 그 밖에는 ''. */
  extension: string;
}

function baseMime(mime: unknown): string {
  const [head = ''] = String(mime ?? '')
    .toLowerCase()
    .split(';');
  return head.trim();
}

/** 경로의 마지막 조각에서 확장자(.xxx, 소문자)를 꺼낸다. 없으면 ''. */
export function extensionOf(filename: unknown): string {
  const [path = ''] = String(filename ?? '').split(/[?#]/);
  const last = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const ext = last.match(/\.([A-Za-z0-9]{1,8})$/)?.[1];
  return ext ? `.${ext.toLowerCase()}` : '';
}

export function classifyDownloadType(item: DownloadTypeInput | null | undefined): DownloadType {
  const extension = extensionOf(item?.filename);
  const mime = baseMime(item?.mime);
  if (extension && DOCUMENT_EXTENSIONS.test(extension)) return { verdict: 'document', extension };
  const mimeExtension = DOCUMENT_MIME_EXTENSIONS[mime];
  if (mimeExtension) return { verdict: 'document', extension: mimeExtension };
  // 문서가 아닌 확장자(.ris, .csv, .png …)나 문서가 아닌 MIME(text/csv, image/png …)이 드러나면 문서가 아니다.
  if (extension && !SERVER_SCRIPT_EXTENSIONS.test(extension)) return { verdict: 'not-document', extension: '' };
  if (!GENERIC_MIMES.has(mime)) return { verdict: 'not-document', extension: '' };
  // 이름에도 MIME에도 형식이 없다: 호출하는 쪽이 등록 사이트의 다운로드일 때만 .pdf로 본다.
  return { verdict: 'unknown', extension: '' };
}

/**
 * 개입해도 되는 형식인가.
 * 문서면 된다. 형식을 모르면 등록 사이트(또는 사용자가 허용한 사이트)의 다운로드일 때만 된다.
 */
export function typeAllowsRename(
  item: DownloadTypeInput | null | undefined,
  fromRegisteredSite: () => boolean,
): boolean {
  const { verdict } = classifyDownloadType(item);
  if (verdict === 'document') return true;
  if (verdict === 'not-document') return false;
  return fromRegisteredSite();
}
