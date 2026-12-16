// 사이트 어댑터 코드 모듈 'raon-uploader' (PLAN.md 10.3, 4.7): RAON K Upload 업로더가 페이지 스크립트에 적어 둔 첨부 파일
// 목록을 읽는다(e-minwon). legacy page-extractors의 parseRaonUploadedFiles를 옮겼다. 본문은 그대로다.
// 업로더가 있는 프레임인지는 DOM(업로더 버튼·체크박스·iframe)으로 알아본다(legacy처럼 호스트를 보지 않는다).
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import { decodeHtmlEntities } from '../report-controls';

export interface UploadedFile {
  fileTitle: string;
  [key: string]: unknown;
}

/** 페이지 스크립트 글자에서 RAONKUPLOAD.AddUploadedFile 호출과 fileExtnNm의 PDF 이름을 순서대로 읽는다 */
export function parseRaonUploadedFiles(source: unknown): UploadedFile[] {
  const files: UploadedFile[] = [];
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
