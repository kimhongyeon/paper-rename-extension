// 원본: legacy-paper/tools/e2e/server.js. 가짜 학술·국가유산 사이트를 띄운다(내용 변경 없음).
// Fake academic / heritage / unrelated sites, dispatched by Host header.
// Chromium maps the real hostnames to 127.0.0.1 with --host-resolver-rules.
import http from 'node:https';
import fs from 'node:fs';
import nodePath from 'node:path';
import type { ServerResponse } from 'node:http';
import { tlsOptions } from './harness.ts';
import { URL } from 'node:url';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

function page(title: string, head: string, body: string) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${title}</title>${head || ''}</head><body>${body}</body></html>`;
}

interface PaperMeta {
  title?: string;
  authors?: string[];
  journal?: string;
  date?: string;
  volume?: string;
  issue?: string;
  first?: string;
  last?: string;
  publisher?: string;
  pdf?: string;
}
function meta(m: PaperMeta) {
  const tags: string[] = [];
  if (m.title) tags.push(`<meta name="citation_title" content="${m.title}">`);
  for (const a of m.authors || []) tags.push(`<meta name="citation_author" content="${a}">`);
  if (m.journal) tags.push(`<meta name="citation_journal_title" content="${m.journal}">`);
  if (m.date) tags.push(`<meta name="citation_publication_date" content="${m.date}">`);
  if (m.volume) tags.push(`<meta name="citation_volume" content="${m.volume}">`);
  if (m.issue) tags.push(`<meta name="citation_issue" content="${m.issue}">`);
  if (m.first) tags.push(`<meta name="citation_firstpage" content="${m.first}">`);
  if (m.last) tags.push(`<meta name="citation_lastpage" content="${m.last}">`);
  if (m.publisher) tags.push(`<meta name="citation_publisher" content="${m.publisher}">`);
  if (m.pdf) tags.push(`<meta name="citation_pdf_url" content="${m.pdf}">`);
  return tags.join('');
}

const PAPERS = {
  ART1: {
    title: '백제 한성기 토기의 편년',
    authors: ['김철수'],
    journal: '백제학보',
    date: '2024/06',
    volume: '',
    issue: '48',
    first: '1',
    last: '30',
    publisher: '백제학회',
  },
  ART2: {
    title: '고구려 산성의 축조 기법',
    authors: ['이영희', '박민수'],
    journal: '고구려발해연구',
    date: '2023',
    volume: '',
    issue: '75',
    first: '55',
    last: '90',
    publisher: '고구려발해학회',
  },
};

/** 시나리오가 주는 논문 번호의 가짜 서지(없으면 원본처럼 undefined로 읽다가 실패한다) */
function paper(id: string) {
  return PAPERS[id as keyof typeof PAPERS];
}

function kciDetail(id: string) {
  const p = paper(id);
  const dl = `/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=${id}`;
  return page(
    `${p.title} | KCI`,
    meta(Object.assign({}, p, { pdf: 'https://www.kci.go.kr' + dl })) + '<meta name="referrer" content="no-referrer">',
    `
    <h1>${p.title}</h1>
    <div class="author">${p.authors.join(', ')}</div>
    <a id="dl-same" href="${dl}">원문 다운로드</a>
    <a id="dl-blank" href="${dl}" target="_blank">원문 다운로드(새창)</a>
    <a id="dl-popup" href="javascript:;" onclick="window.open('/kciportal/ci/sereArticleSearch/ciSereArtiOrteView.kci?sereArticleSearchBean.artiId=${id}','','width=800,height=600')">KCI 원문 미리보기</a>
    <button id="dl-js" onclick="setTimeout(function(){location.href='${dl}'},400)">PDF 다운로드</button>
    <button id="dl-iframe" onclick="var f=document.createElement('iframe');f.style.display='none';f.src='${dl}&via=iframe';document.body.appendChild(f)">원문 저장</button>
    <button id="dl-blob" onclick="blobDown()">PDF 받기</button>
    <script>function blobDown(){fetch('${dl}').then(function(r){return r.blob()}).then(function(b){var a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='${id}.pdf';document.body.appendChild(a);a.click();window.__blobDone=a.href;}).catch(function(e){window.__blobErr=String(e)})}</script>
    <form id="f" method="post" action="/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci"><input type="hidden" name="artiId" value="${id}"><button id="dl-form" type="submit">원문 다운로드(POST)</button></form>
    <button id="dl-cdn-noref" onclick="location.href='https://cdn.files.example/blob/7f3a9c'">원문(외부 저장소)</button>
    <a id="nav-other" href="/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=${id === 'ART1' ? 'ART2' : 'ART1'}">다른 논문</a>
  `,
  );
}

function kciViewer(id: string) {
  const dl = `/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=${id}`;
  return page('한국학술지인용색인', '', `<div id="viewer"><a id="viewer-dl" href="${dl}">다운로드</a></div>`);
}

function rissList() {
  const rows = Object.entries(PAPERS)
    .map(
      ([id, p], i) => `
    <li class="item">
      <div class="cont">
        <p class="title"><a href="/link?id=${id}">${p.title}</a></p>
        <p class="etc"><span class="writer">${p.authors.join(';')}</span> <span class="assigned">${p.publisher}</span> <span>${p.journal}</span> <span>${p.date.slice(0, 4)}</span></p>
        <a id="riss-dl-${i}" class="btnDown" href="/search/download/FullTextDownload.do?control_no=${id}">원문보기 PDF 다운로드</a>
      </div>
    </li>`,
    )
    .join('');
  return page('RISS 검색 - 학술논문', '', `<div class="srchResultListW"><ul>${rows}</ul></div>`);
}

function journalSite(id: string) {
  const p = paper(id);
  return page(p.title, meta(p), `<h1>${p.title}</h1><a id="j-dl" href="/files/${id}.pdf?download=1">Download PDF</a>`);
}

function nrichDetail() {
  return page(
    '국가유산 지식이음',
    '',
    `
<main id="contents">
  <h3>경주 월성 발굴조사 보고서 - C지구 가구역
    <a class="btn-ai-report" style="display:none"><span>AI 발간자료</span><span class="webaccess-menu-tag">메뉴</span></a>
  </h3>
  <dl><dt>발행년도</dt><dd>2025 년</dd><dt>저작권자</dt><dd>국립경주문화유산연구소</dd></dl>
  <div class="detail_list1"><ul><li>
    <a href="javascript:void(0);" title="선택 시 [경주 월성 발굴조사 보고서 - C지구 가구역.pdf] PDF 원본을 새창으로 보실 수 있습니다."><span>경주 월성 발굴조사 보고서 - C지구 가구역.pdf</span></a>
    <button id="nrich-dl" class="Btn Btn1" onclick="fnOriFileDownload('/kor/includeFileDownLoad.do', '714686', '1046', '');">다운로드</button>
  </li></ul></div>
</main>
<script>function fnOriFileDownload(u,a,b){location.href=u+'?fileIdx='+a+'&menuIdx='+b;}</script>`,
  );
}

function heritageDetail() {
  return page(
    '국가유산포털',
    '',
    `
<main id="contents">
  <h1>국가유산 간행물</h1>
  <strong class="board-view-title">경주 월성 시·발굴 조사 보고서</strong>
  <ul><li>발행년도 2021</li><li>첨부파일
    <a id="heri-dl" href="/NEW_PDF/report1.pdf" title="다운로드(새창)" data-url="/NEW_PDF/report1.pdf" data-filename="경주 월성 시ㆍ발굴조사보고서 1권(시굴조사).pdf">다운로드</a>
  </li></ul>
</main>`,
  );
}

function rissDetail(id: string, base?: string) {
  const p = paper(id);
  return page(
    'RISS 상세보기',
    '',
    `
  <section id="thesisInfoDiv">
    <h3 class="title">${p.title}</h3>
    <div class="infoDetailL"><ul>
      <li><span class="strong">저자</span> ${p.authors.join('; ')}</li>
      <li><span class="strong">발행기관</span> ${p.publisher}</li>
      <li><span class="strong">학술지명</span> ${p.journal}</li>
      <li><span class="strong">권호사항</span> Vol.${p.volume || '0'} No.${p.issue}</li>
      <li><span class="strong">발행연도</span> ${p.date.slice(0, 4)}</li>
      <li><span class="strong">수록면</span> ${p.first}-${p.last}</li>
    </ul></div>
  </section>
  <a id="riss-provider" href="javascript:void(0)" onclick="window.open('https://www.dbpia.co.kr/pdf/pdfView.do?nodeId=NODE${id.slice(3)}','orgView','width=900,height=700')">원문보기</a>
  <a id="riss-detail-dl" href="${base || ''}/search/download/FullTextDownload.do?control_no=${id}">원문 PDF 다운로드</a>
  <a id="riss-wander" href="https://www.example-blog.com/post" target="_blank">관련 블로그</a>
  <a id="riss-ext-viewer" href="javascript:void(0)" onclick="window.open('https://viewer.publisher.example/view?doc=${id}','extView','width=900,height=700')">외부 원문보기</a>
  <a id="riss-unlisted-viewer" href="javascript:void(0)" onclick="window.open('https://viewer.unlisted.example/view?doc=${id}','unlistedView','width=900,height=700')">다른 외부 원문보기</a>`,
  );
}

function dbpiaViewer(node: string | null) {
  return page(
    'DBpia',
    '',
    `<div class="viewer"><a id="dbpia-viewer-dl" href="/pdf/download.do?nodeId=${node}">다운로드</a></div>`,
  );
}

function scholarList() {
  const rows = Object.entries(PAPERS)
    .map(
      ([id, p], i) => `
  <div class="gs_r gs_or gs_scl">
    <div class="gs_ggs gs_fl"><div class="gs_ggsd"><div class="gs_or_ggsm"><a id="gs-pdf-${i}" href="https://journal.example.org/files/${id}.pdf"><span class="gs_ctg2">[PDF]</span> journal.example.org</a></div></div></div>
    <div class="gs_ri"><h3 class="gs_rt"><a href="https://journal.example.org/article/${id}">${p.title}</a></h3>
    <div class="gs_a">${p.authors.join(', ')} - ${p.journal}, ${p.date.slice(0, 4)} - journal.example.org</div>
    <div class="gs_rs">초록 일부...</div></div>
  </div>`,
    )
    .join('');
  return page('Google 학술 검색', '', `<div id="gs_res_ccl_mid">${rows}</div>`);
}

function sendPdf(res: ServerResponse, name: string) {
  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Content-Length': PDF.length,
  });
  res.end(PDF);
}

function sendHtml(res: ServerResponse, html: string) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

const server = http.createServer(tlsOptions(), (req, res) => {
  const host = (req.headers.host || '').split(':')[0] ?? '';
  const url = new URL(req.url ?? '/', `https://${host}`);
  const path = url.pathname;
  const id = url.searchParams.get('sereArticleSearchBean.artiId') || url.searchParams.get('control_no') || 'ART1';
  if (/kci\.go\.kr$/.test(host)) {
    if (path.endsWith('ciSereArtiView.kci')) return sendHtml(res, kciDetail(id));
    if (path.endsWith('ciSereArtiOrteView.kci')) return sendHtml(res, kciViewer(id));
    if (path.endsWith('ciSereArtiOrteDown.kci')) {
      if (req.method === 'POST') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => sendPdf(res, `${new URLSearchParams(body).get('artiId')}.pdf`));
        return;
      }
      return sendPdf(res, `${id}.pdf`);
    }
  }
  if (/dbpia\.co\.kr$/.test(host)) {
    if (path.startsWith('/pdf/pdfView.do')) return sendHtml(res, dbpiaViewer(url.searchParams.get('nodeId')));
    if (path.startsWith('/pdf/download.do')) return sendPdf(res, `${url.searchParams.get('nodeId')}.pdf`);
  }
  if (host === 'scholar.google.co.kr') return sendHtml(res, scholarList());
  // 4.10: 아카데미아 논문 화면(손으로 만든 픽스처). 첨부 링크는 다른 호스트(CDN)로 넘긴다(실제 CDN 호스트는 확인하지 않아 가짜 이름).
  if (host === 'www.academia.edu') {
    const attachment = path.match(/^\/attachments\/(\d+)\/download_file$/);
    if (attachment) {
      const name = attachment[1] === '131000001' ? '3-libre.pdf' : 'other-libre.pdf';
      res.writeHead(302, {
        Location: `https://cdn.academia-files.example/${attachment[1]}/${name}?Expires=1&Signature=x`,
      });
      return res.end();
    }
    if (/^\/\d+(?:\/|$)/.test(path))
      return sendHtml(
        res,
        fs.readFileSync(nodePath.join(import.meta.dirname, '../tests/fixtures/paper/academia.html'), 'utf8'),
      );
  }
  if (host === 'independent.academia.edu')
    return sendHtml(
      res,
      page(
        'Mira Halden | Independent Researcher',
        '',
        `<h1>Mira Halden</h1><div class="work"><a href="https://www.academia.edu/150000099/Another_paper">Another paper</a>
         <a id="academia-profile-attachment" href="https://www.academia.edu/attachments/131000099/download_file">Download (PDF)</a></div>`,
      ),
    );
  if (host === 'cdn.academia-files.example') return sendPdf(res, path.split('/').pop() ?? '');
  // 4.10c: 헤리포 보고서 상세(실제 화면의 메타 태그를 담은 픽스처). 화면 안 이동(#heripo-next)은 실제 화면처럼 주소만 바꾸고
  // citation_* 태그를 다음 보고서의 것으로 바꾸며 JSON-LD는 지운다(2026-12-02 사용자 크롬에서 본 동작). PDF는 /api/…/download.
  if (host === 'heripo.app') {
    if (/^\/api\/basecamp\/reports\/[^/]+\/files\/[^/]+\/download$/.test(path)) return sendPdf(res, 'download.pdf');
    if (path === '/basecamp') {
      const html = fs.readFileSync(
        nodePath.join(import.meta.dirname, '../tests/fixtures/paper/heripo-report.html'),
        'utf8',
      );
      const next = `<button id="heripo-next" type="button">태안 마도 해역 수중발굴조사 보고서</button>
<script>
document.getElementById('heripo-next').addEventListener('click', () => {
  history.pushState({}, '', '/basecamp?reportId=7c648ad1-fcaa-4aa4-8a88-4bb16ca116ca');
  const set = (name, value) => { const m = document.querySelector('meta[name="' + name + '"]'); if (m) m.setAttribute('content', value); };
  set('citation_title', '태안 마도 해역 수중발굴조사 보고서');
  set('citation_author', '국립해양유산연구소');
  set('citation_publisher', '국립해양유산연구소');
  set('citation_technical_report_institution', '국립해양유산연구소');
  set('citation_pdf_url', 'https://heripo.app/api/basecamp/reports/7c648ad1-fcaa-4aa4-8a88-4bb16ca116ca/files/b0000000-0000-4000-8000-000000000002/download');
  set('citation_abstract_html_url', 'https://heripo.app/basecamp?reportId=7c648ad1-fcaa-4aa4-8a88-4bb16ca116ca');
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => s.remove());
  document.querySelector('section h2').textContent = '태안 마도 해역 수중발굴조사 보고서';
  document.getElementById('heripo-report-pdf').setAttribute('href', '/api/basecamp/reports/7c648ad1-fcaa-4aa4-8a88-4bb16ca116ca/files/b0000000-0000-4000-8000-000000000002/download');
});
</script>`;
      return sendHtml(res, html.replace('</body>', next + '\n</body>'));
    }
  }
  // 4.9: 리서치게이트 상세 화면(손으로 만든 픽스처를 그대로 낸다). 상대 주소 Download 링크는 /publication/journal/…/x.pdf로 풀린다.
  if (host === 'www.researchgate.net') {
    if (path.endsWith('.pdf')) return sendPdf(res, path.split('/').pop() ?? '');
    if (/^\/publication\/\d+/.test(path))
      return sendHtml(
        res,
        fs.readFileSync(nodePath.join(import.meta.dirname, '../tests/fixtures/paper/researchgate.html'), 'utf8'),
      );
  }
  if (host === 'viewer.publisher.example' || host === 'viewer.unlisted.example') {
    if (path === '/view')
      return sendHtml(
        res,
        page('Document Viewer', '', `<div><a id="ext-viewer-dl" href="/files/doc.pdf">Download</a></div>`),
      );
    if (path.startsWith('/files/')) return sendPdf(res, 'doc.pdf');
  }
  if (host === 'cdn.files.example') return sendPdf(res, '7f3a9c.pdf');
  if (host === 'libproxy.univ.ac.kr') {
    // 경로 감싸기형 프록시: /_Lib_Proxy_Url/https://www.kci.go.kr/...
    const inner = (req.url ?? '').replace(/^\/_Lib_Proxy_Url\//, '');
    if (inner !== req.url) {
      const target = new URL(inner);
      if (target.pathname.endsWith('ciSereArtiView.kci'))
        return sendHtml(res, kciDetail(target.searchParams.get('sereArticleSearchBean.artiId') || 'ART1'));
    }
    if (path.endsWith('ciSereArtiOrteDown.kci')) return sendPdf(res, `${id}.pdf`);
  }
  if (host === 'lib.opaque-univ.ac.kr') {
    // 원래 호스트를 전혀 남기지 않는 프록시
    const cid = url.searchParams.get('control_no') || 'ART1';
    if (path.startsWith('/search/detail/DetailView.do')) return sendHtml(res, rissDetail(cid));
    if (path.includes('FullTextDownload')) return sendPdf(res, 'FullText.pdf');
  }
  if (/riss\.kr|riss-kr/.test(host)) {
    if (path.startsWith('/search/detail/DetailView.do'))
      return sendHtml(res, rissDetail(url.searchParams.get('control_no') || 'ART1'));
    if (path.startsWith('/search/Search')) return sendHtml(res, rissList());
    if (path.includes('FullTextDownload')) return sendPdf(res, 'FullText.pdf');
  }
  if (host === 'journal.example.org') {
    const m = path.match(/\/article\/(ART\d)/);
    if (m) return sendHtml(res, journalSite(m[1] ?? ''));
    if (path.startsWith('/files/')) return sendPdf(res, path.split('/').pop() ?? '');
  }
  if (/nrich\.go\.kr$/.test(host)) {
    if (path.startsWith('/kor/includeFileDownLoad.do')) return sendPdf(res, 'download.pdf');
    return sendHtml(res, nrichDetail());
  }
  if (/heritage\.go\.kr$/.test(host)) {
    if (path.startsWith('/NEW_PDF/')) return sendPdf(res, '경주 월성 시ㆍ발굴조사보고서 1권(시굴조사).pdf');
    return sendHtml(res, heritageDetail());
  }
  if (host === 'www.example-blog.com') {
    if (path.endsWith('.pdf')) return sendPdf(res, 'manual.pdf');
    return sendHtml(res, page('Blog', '', `<a id="blog-dl" href="/manual.pdf">Download PDF</a>`));
  }
  res.writeHead(404);
  res.end('nf');
});

export { server, PAPERS };
