import { it, expect } from 'vitest';
import { parseRaonUploadedFiles } from './raon-uploader';
it('중복된 첨부 정보는 업로더 순서와 식별자를 유지하고 누락된 PDF만 덧붙인다', () => {
  const script = `RAONKUPLOAD.AddUploadedFile('1', "A&amp;B.pdf", "key", "4")
 {"fileExtnNm":"A&amp;B.pdf"},{"fileExtnNm":"volume.pdf"},{"fileExtnNm":"index.txt"}`;
  expect(parseRaonUploadedFiles(script)).toEqual([
    { fileTitle: 'A&B.pdf', rowIndex: '1', encodedId: 'key', fileSize: '4' },
    { fileTitle: 'volume.pdf' },
  ]);
});
