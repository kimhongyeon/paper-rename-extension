// 4.4(PLAN.md 10.2): 영어 논문 페이지의 추출 결과가 백그라운드를 거쳐 다운로드 이름·팝업 내보내기까지 한국어 규칙 없이 간다.
// 콘텐츠 스크립트의 추출(extractFromDocumentPipeline) → 수집 메시지 → 저장 → 다운로드 이름. 메타데이터의 language가 중간에
// 빠지면 정리 단계(normalizeMetadata)가 한국어 규칙으로 돌아가 괄호를 지우고 대등제목을 뗀다.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { renderPaperBibtex } from '../../src/core/format/paper-export';
import { extractPaperMetadata } from '../../src/core/extract/paper-document';
import { createWorker } from '../helpers/worker';

type Worker = ReturnType<typeof createWorker>;
const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
});

const PAGE = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
const DOWNLOAD = 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=A1';

function englishMetadata(): Record<string, unknown> {
  const html = fs.readFileSync('tests/fixtures/standard/en-journal-article.html', 'utf8');
  return extractPaperMetadata(
    new DOMParser().parseFromString(html, 'text/html'),
    'https://journal.example.org/article/view/1',
  );
}

describe('영어 논문 페이지(4.4)', () => {
  it('추출 결과에 language가 남고 한국어 규칙을 쓰지 않는다', () => {
    expect(englishMetadata()).toMatchObject({
      language: 'en',
      titleMain: 'Energy = Mass',
      titleSub: 'Revisiting Mortar Chemistry in Roman Concrete',
      authors: ['John Smith', 'Jane A. Doe', 'María García-López'],
      journalName: 'Journal of Archaeological Science (JAS)',
    });
  });

  it('백그라운드를 거친 다운로드 이름에 대등제목·괄호·저자가 그대로 쓰인다', async () => {
    const w = createWorker();
    workers.push(w);
    w.message(
      {
        type: 'paper-rename-download-context',
        context: {
          scholarly: true,
          metadata: englishMetadata(),
          pageUrl: PAGE,
          downloadUrl: DOWNLOAD,
          originalFilename: 'FullText.pdf',
          capturedAt: Date.now(),
        },
      },
      { tab: { id: 22 }, frameId: 0 },
    );
    const results = (await w.download({
      id: 1,
      url: DOWNLOAD,
      finalUrl: DOWNLOAD,
      referrer: PAGE,
      filename: 'FullText.pdf',
      mime: 'application/pdf',
      tabId: 22,
    })) as ({ filename: string } | undefined)[];
    const name = results[0]?.filename || '';
    expect(name).toContain('Energy = Mass');
    expect(name).toContain('Journal of Archaeological Science (JAS)');
    expect(name).toContain('John Smith');
  });

  it('팝업 내보내기(정리 단계를 다시 거친다)도 language를 따른다', () => {
    const bib = renderPaperBibtex(englishMetadata());
    expect(bib).toContain('Journal of Archaeological Science (JAS)');
    expect(bib).toContain('Energy = Mass');
    const { language: _language, ...withoutLanguage } = englishMetadata();
    expect(renderPaperBibtex(withoutLanguage)).not.toContain('(JAS)');
  });
});

it('허용한 같은 사이트의 뉴스 첨부는 직전 논문과 파일명이 같아도 원래 이름을 유지한다', async () => {
  const origin = 'https://journal.example.org';
  const w = createWorker({ fastTimeouts: true, data: { allowedSites: [{ kind: 'site', origin }] } });
  workers.push(w);
  const pageUrl = origin + '/article';
  const downloadUrl = pageUrl + '.pdf';
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: englishMetadata(),
        pageUrl,
        downloadUrl,
        originalFilename: 'notice.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22, url: pageUrl }, url: pageUrl, frameId: 0 },
  );
  const name = async (id: number, referrer: string) => {
    const url = referrer + '.pdf';
    const result = (await w.download({
      id,
      referrer,
      url,
      finalUrl: url,
      filename: 'notice.pdf',
      mime: 'application/pdf',
      tabId: -1,
    })) as ({ filename: string } | undefined)[];
    return result[0]?.filename;
  };
  expect(await name(1, pageUrl)).toContain('Energy = Mass');
  expect(await name(2, origin + '/news')).toBeUndefined();
});
