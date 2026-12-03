// @ts-nocheck -- 1단계 이식 테스트. 원본(legacy-archreport/tests/run-tests.js)의 백그라운드 테스트를 그대로 옮겼다.
// 원본은 모듈 하나를 공유하며 _state.reset()으로 초기화했다. 같은 방식으로 팩토리를 한 번 만들어 공유한다.
// 원본 테스트는 chrome 전역이 없는 상태(또는 테스트가 직접 넣은 모의 객체)로 돌았다.
// Vitest에서는 chrome이 가짜 브라우저이므로 테스트마다 없앤다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { runDecisionWithCallback } from '../../../src/core/download/run-decision';
import { createReportBackground } from '../../../src/core/background/report-background';
import * as extractors from '../../../src/core/extract/report/page-extractors';
import * as filename from '../../helpers/legacy-report-filename';

void extractors;
void fs;
void path;

const background = createReportBackground();

// 2.17(B13): 테스트 전용이던 armDownloadFilenameListener·chooseContext를 지웠다. 엔트리포인트처럼 결정 함수를
// runDecisionWithCallback으로 부르고, 고른 컨텍스트는 chooseContextEntry로 본다.
function decide(item, callback) {
  runDecisionWithCallback(background.decideReportFilename, item, callback);
}
function chooseContext(item) {
  const entry = background.chooseContextEntry(item);
  return entry ? entry.context : null;
}

beforeEach(() => {
  vi.stubGlobal('chrome', undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function fakeControl(attrs) {
  return {
    tagName: attrs.tagName || 'A',
    dataset: attrs.dataset || {},
    textContent: attrs.textContent || '',
    value: attrs.value || '',
    getAttribute(name) {
      return attrs[name] || '';
    },
    closest() {
      if (!attrs.nearbyText) {
        return null;
      }
      return { textContent: attrs.nearbyText };
    },
  };
}

function fakeHeader(label, value) {
  return {
    textContent: label,
    tagName: 'TH',
    parentElement: {},
    nextElementSibling: {
      tagName: 'TD',
      textContent: value,
      nextElementSibling: null,
    },
  };
}

function fakeDocumentForEminwon(fileNames, options) {
  const uploadedFiles = fileNames || ['울산 서하리 240-1번지 유적.pdf'];
  const opts = options || {};
  return {
    querySelectorAll(selector) {
      if (selector === 'th, dt') {
        const headers = [
          fakeHeader('허가번호', opts.permitNumber || '2024-0607'),
          fakeHeader('유적명(사업명)', '울산 서하리(240-1번지) 축사 신축부지 내 유적(국비)'),
          fakeHeader('발간기관', opts.agency || '(재)한울문화유산연구원'),
          fakeHeader('제출일', opts.submittedDate || '2026-06-09'),
          fakeHeader('조사 시도', opts.province || '울산'),
          fakeHeader('조사 시군구', opts.district || '울주군'),
        ];
        if (!opts.omitReportTitle) {
          headers.splice(1, 0, fakeHeader('보고서명', opts.reportTitle || '울산 서하리 240-1번지 유적'));
        }
        return headers;
      }
      if (selector === 'script') {
        return [
          {
            textContent: uploadedFiles
              .map(
                (fileName, index) =>
                  `RAONKUPLOAD.AddUploadedFile('${index}', "${fileName}", "encoded-${index}", "95297915", "{}", upload1.ID);`,
              )
              .join('\n'),
          },
        ];
      }
      if (selector === 'main h1' || selector === 'h1') {
        return opts.headingText ? [{ textContent: opts.headingText }] : [];
      }
      return [];
    },
    querySelector() {
      return null;
    },
    title: opts.title || '',
  };
}

function fakeChromeEvent() {
  const listeners = [];
  return {
    listeners,
    addListener(listener) {
      if (!listeners.includes(listener)) {
        listeners.push(listener);
      }
    },
    removeListener(listener) {
      const index = listeners.indexOf(listener);
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
    hasListener(listener) {
      return listeners.includes(listener);
    },
  };
}

function readFixture(name) {
  return fs.readFileSync(path.resolve('tests/fixtures/report', name), 'utf8');
}

it('background identifies e-minwon ZIP downloads from remembered frames', () => {
  background._state.reset();
  background.rememberTabSource(7, 'e-minwon', 'https://www.e-minwon.go.kr/example', 3);

  assert.equal(background.isZipDownload({ filename: 'download.zip' }), true);
  assert.deepEqual(background.eminwonFrameIds(7), [3]);
  assert.equal(
    background.isLikelyEminwonDownload({
      id: 11,
      tabId: 7,
      filename: 'download.zip',
    }),
    true,
  );
});

it('background cleanup prunes stale ZIP states', () => {
  background._state.reset();
  background.zipState(9);
  assert.equal(Boolean(background._state.zipDownloadStates['9']), true);

  background.cleanupContexts(Date.now() + 11 * 60 * 1000);

  assert.equal(Boolean(background._state.zipDownloadStates['9']), false);
});

it('background sends e-minwon queue messages with an options object', () => {
  const calls = [];
  global.chrome = {
    runtime: {
      lastError: null,
    },
    tabs: {
      sendMessage(...args) {
        calls.push(args);
        args[3]({ started: true });
      },
    },
  };

  background.sendQueueMessage(3, null, { type: 'x' }, (error, response) => {
    assert.equal(error, null);
    assert.deepEqual(response, { started: true });
  });

  background.sendQueueMessage(3, 7, { type: 'x' }, (error, response, frameId) => {
    assert.equal(error, null);
    assert.deepEqual(response, { started: true });
    assert.equal(frameId, 7);
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].slice(0, 3), [3, { type: 'x' }, {}]);
  assert.deepEqual(calls[1].slice(0, 3), [3, { type: 'x' }, { frameId: 7 }]);
  delete global.chrome;
});

it('background notifies e-minwon queue frame when a queued download starts', () => {
  const calls = [];
  global.chrome = {
    runtime: {
      lastError: null,
    },
    tabs: {
      sendMessage(...args) {
        calls.push(args);
        args[3]({ received: true });
      },
    },
  };

  const notified = background.notifyEminwonQueueDownloadStarted(
    {
      tabId: 9,
      frameId: 4,
      context: {
        source: 'e-minwon',
        queueBatchId: 'batch-3',
        queueOrder: '2',
        queueTargetIndex: '1',
      },
    },
    {
      id: 77,
    },
    'renamed.pdf',
  );

  assert.equal(notified, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 9);
  assert.deepEqual(calls[0][1], {
    type: 'arch-report-eminwon-queue-download-started',
    queueBatchId: 'batch-3',
    queueOrder: '2',
    queueTargetIndex: '1',
    downloadId: 77,
    filename: 'renamed.pdf',
  });
  assert.deepEqual(calls[0][2], { frameId: 4 });
  delete global.chrome;
});

it('background cancels e-minwon ZIP only after queue starts', () => {
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    let cancelCount = 0;
    global.chrome = {
      runtime: {
        lastError: null,
      },
      tabs: {
        sendMessage(_tabId, _payload, _options, callback) {
          callback({ started: false, reason: 'no-plan' });
        },
      },
      downloads: {
        cancel(_downloadId, callback) {
          cancelCount += 1;
          callback();
        },
        removeFile(_downloadId, callback) {
          callback();
        },
        erase(_query, callback) {
          callback();
        },
      },
    };

    background._state.reset();
    background.rememberTabSource(3, 'e-minwon', 'https://www.e-minwon.go.kr/example', 0);
    background.maybeCancelEminwonZip({ id: 21, tabId: 3, filename: 'download.zip' });
    assert.equal(cancelCount, 0);

    global.chrome.tabs.sendMessage = (_tabId, _payload, _options, callback) => {
      callback({ started: true });
    };
    background._state.reset();
    background.rememberTabSource(3, 'e-minwon', 'https://www.e-minwon.go.kr/example', 0);
    background.maybeCancelEminwonZip({ id: 22, tabId: 3, filename: 'download.zip' });
    assert.equal(cancelCount, 1);
  } finally {
    console.warn = originalWarn;
    delete global.chrome;
  }
});

it('background leaves e-minwon ZIP untouched while extension is disabled', () => {
  let messageCount = 0;
  global.chrome = {
    runtime: {
      lastError: null,
    },
    tabs: {
      sendMessage(_tabId, _payload, _options, callback) {
        messageCount += 1;
        callback({ started: true });
      },
    },
    downloads: {
      cancel(_downloadId, callback) {
        callback();
      },
      removeFile(_downloadId, callback) {
        callback();
      },
      erase(_query, callback) {
        callback();
      },
    },
  };

  try {
    background._state.reset();
    background._state.setSettings({ enabled: false });
    background.rememberTabSource(3, 'e-minwon', 'https://www.e-minwon.go.kr/example', 0);

    assert.equal(background.maybeCancelEminwonZip({ id: 31, tabId: 3, filename: 'download.zip' }), false);
    assert.equal(messageCount, 0);
  } finally {
    delete global.chrome;
  }
});

it('background suggests nothing without context', () => {
  global.chrome = { runtime: { lastError: null } };
  try {
    background._state.reset();
    let suggestion = 'untouched';
    decide({ id: 100, tabId: 12, filename: 'source.pdf', url: 'https://www.heritage.go.kr/source.pdf' }, (value) => {
      suggestion = value;
    });
    assert.equal(suggestion, undefined);
  } finally {
    background._state.reset();
    delete global.chrome;
  }
});

it('persistent filename listener renames a matched report and consumes its context', () => {
  const filenameEvent = fakeChromeEvent();
  global.chrome = {
    runtime: {
      lastError: null,
    },
    downloads: {
      onDeterminingFilename: filenameEvent,
    },
  };

  try {
    background._state.reset();
    background._state.pendingContexts.push({
      tabId: 12,
      frameId: 0,
      context: {
        source: 'heritage',
        reportTitle: 'Report',
        year: '2026',
        agency: 'Agency',
        originalFilename: 'source.pdf',
        downloadUrl: 'https://example.test/source.pdf',
        pageUrl: 'https://www.heritage.go.kr/example',
        capturedAt: Date.now(),
      },
    });

    let suggestion;
    decide(
      {
        id: 101,
        tabId: 12,
        filename: 'source.pdf',
        url: 'https://example.test/source.pdf',
      },
      (value) => {
        suggestion = value;
      },
    );

    assert.deepEqual(suggestion, {
      filename: 'Agency, 2026, Report.pdf',
      conflictAction: 'uniquify',
    });
    assert.equal(background._state.pendingContexts.length, 0);
  } finally {
    background._state.reset();
    delete global.chrome;
  }
});

it('disabled extension suggests nothing even with pending context', () => {
  const filenameEvent = fakeChromeEvent();
  global.chrome = {
    downloads: {
      onDeterminingFilename: filenameEvent,
    },
  };

  try {
    background._state.reset();
    background._state.setSettings({ enabled: false });
    background._state.pendingContexts.push({
      tabId: 3,
      frameId: 0,
      context: {
        reportTitle: 'Report',
        originalFilename: 'source.pdf',
        capturedAt: Date.now(),
      },
    });

    let suggestion = 'untouched';
    decide({ id: 7, tabId: 3, filename: 'source.pdf', url: 'https://www.heritage.go.kr/source.pdf' }, (value) => {
      suggestion = value;
    });
    assert.equal(suggestion, undefined);
  } finally {
    background._state.reset();
    delete global.chrome;
  }
});

it('academic hosts are recognised through library proxy hyphen encoding', () => {
  // EZproxy는 대상 호스트를 하이픈으로 인코딩한다. 이 경로를 놓치면
  // 프록시 경유 논문에 보고서 파일명이 붙는다.
  assert.ok(
    background.isAcademicHostDownload({
      url: 'https://riss-kr.proxy.univ.ac.kr/pdf/download.do',
      referrer: 'https://riss-kr.proxy.univ.ac.kr/search/detail/DetailView.do',
    }),
  );
  assert.ok(
    background.isAcademicHostDownload({
      url: 'https://www-dbpia-co-kr.eproxy.yonsei.ac.kr/pdf/1.pdf',
      referrer: '',
    }),
  );
  assert.ok(
    background.isAcademicHostDownload({
      url: 'https://www.riss.kr/pdf/download.do',
    }),
  );

  // 국가유산 호스트는 하이픈을 되돌려도 학술로 오인되면 안 된다.
  assert.ok(
    !background.isAcademicHostDownload({
      url: 'https://www.e-minwon.go.kr/file/report.pdf',
      referrer: 'https://www.e-minwon.go.kr/list.do',
    }),
  );
  assert.ok(
    !background.isAcademicHostDownload({
      url: 'https://www.heritage.go.kr/file/report.pdf',
    }),
  );
});

it('background updates toolbar badge for enabled state', () => {
  const badgeTexts = [];
  const titles = [];
  global.chrome = {
    action: {
      setBadgeText(details) {
        badgeTexts.push(details.text);
      },
      setBadgeBackgroundColor() {},
      setTitle(details) {
        titles.push(details.title);
      },
    },
  };

  try {
    background.updateActionState({ enabled: false });
    background.updateActionState({ enabled: true });

    assert.deepEqual(badgeTexts, ['OFF', '']);
    assert.match(titles[0], /꺼짐/);
    assert.ok(!/꺼짐/.test(titles[1]));
  } finally {
    delete global.chrome;
  }
});

it('background consumes e-minwon queue contexts in queue order', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberTabSource(5, 'e-minwon', 'https://www.e-minwon.go.kr/example', 0);
  background._state.pendingContexts.push(
    {
      tabId: 5,
      frameId: 0,
      context: {
        source: 'e-minwon',
        reportTitle: '테스트',
        queueBatchId: 'batch-1',
        queueOrder: '2',
        sequenceNumber: '2',
        capturedAt: now,
      },
    },
    {
      tabId: 5,
      frameId: 0,
      context: {
        source: 'e-minwon',
        reportTitle: '테스트',
        queueBatchId: 'batch-1',
        queueOrder: '1',
        sequenceNumber: '1',
        capturedAt: now + 100,
      },
    },
  );

  const first = chooseContext({ tabId: 5, filename: 'download.pdf' });
  const second = chooseContext({ tabId: 5, filename: 'download.pdf' });

  assert.equal(first.sequenceNumber, '1');
  assert.equal(second.sequenceNumber, '2');
});

it('background consumes e-minwon queue context for tabless e-minwon downloads', () => {
  background._state.reset();
  background._state.pendingContexts.push({
    tabId: 5,
    frameId: 0,
    context: {
      source: 'e-minwon',
      reportTitle: '테스트',
      queueBatchId: 'batch-2',
      queueOrder: '1',
      sequenceNumber: '1',
      pageUrl: 'https://www.e-minwon.go.kr/example',
      capturedAt: Date.now(),
    },
  });

  const context = chooseContext({
    tabId: -1,
    url: 'https://www.e-minwon.go.kr/download/file.pdf',
    filename: 'download.pdf',
  });

  assert.equal(context.sequenceNumber, '1');
});

it('background consumes e-minwon queue context when download item omits tabId', () => {
  background._state.reset();
  background._state.pendingContexts.push({
    tabId: 5,
    frameId: 0,
    context: {
      source: 'e-minwon',
      reportTitle: 'test',
      queueBatchId: 'batch-3',
      queueOrder: '1',
      sequenceNumber: '1',
      pageUrl: 'https://www.e-minwon.go.kr/example',
      capturedAt: Date.now(),
    },
  });

  const context = chooseContext({
    url: 'https://www.e-minwon.go.kr/kuploadProxy.do?k00=x',
    filename: 'download.pdf',
  });

  assert.equal(context.sequenceNumber, '1');
});

it('background ignores e-minwon queue context for unrelated same-tab downloads', () => {
  background._state.reset();
  background._state.pendingContexts.push({
    tabId: 5,
    frameId: 0,
    context: {
      source: 'e-minwon',
      reportTitle: '테스트',
      queueBatchId: 'batch-4',
      queueOrder: '1',
      sequenceNumber: '1',
      pageUrl: 'https://www.e-minwon.go.kr/example',
      capturedAt: Date.now(),
    },
  });

  const context = chooseContext({
    tabId: 5,
    url: 'https://example.test/unrelated.pdf',
    filename: 'download.pdf',
  });

  assert.equal(context, null);
  assert.equal(background._state.pendingContexts.length, 1);
});

it("background defers to another extension's renamed download", () => {
  const filenameEvent = fakeChromeEvent();
  global.chrome = {
    downloads: {
      onDeterminingFilename: filenameEvent,
    },
  };

  try {
    background._state.reset();
    background._state.pendingContexts.push({
      tabId: 12,
      frameId: 0,
      context: {
        source: 'heritage',
        reportTitle: 'Report',
        year: '2026',
        agency: 'Agency',
        originalFilename: 'source.pdf',
        downloadUrl: 'https://example.test/source.pdf',
        pageUrl: 'https://www.heritage.go.kr/example',
        capturedAt: Date.now(),
      },
    });
    let suggestion;
    decide(
      {
        id: 201,
        tabId: 12,
        filename: 'Kim, 2025, Some Paper Title.pdf',
        url: 'https://example.test/source.pdf',
        byExtensionName: '논문 PDF 인용식 파일명',
      },
      (value) => {
        suggestion = value;
      },
    );

    assert.equal(suggestion, undefined);
    assert.equal(background._state.pendingContexts.length, 1);
  } finally {
    background._state.reset();
    delete global.chrome;
  }
});

// 4.12: 크롬은 byExtensionName을 브라우저 언어로 준다. 우리 이름이 영어(en)로 와도 다른 확장으로 보지 않는다.
it.each(['논문·보고서 PDF 인용식 파일명', 'Citation-Style PDF Names for Papers and Reports'])(
  'background does not defer to its own name in either UI language (%s)',
  (ownName) => {
    const filenameEvent = fakeChromeEvent();
    global.chrome = { downloads: { onDeterminingFilename: filenameEvent } };
    try {
      background._state.reset();
      background._state.pendingContexts.push({
        tabId: 12,
        frameId: 0,
        context: {
          source: 'heritage',
          reportTitle: 'Report',
          year: '2026',
          agency: 'Agency',
          originalFilename: 'source.pdf',
          downloadUrl: 'https://example.test/source.pdf',
          pageUrl: 'https://www.heritage.go.kr/example',
          capturedAt: Date.now(),
        },
      });
      let suggestion;
      decide(
        {
          id: 202,
          tabId: 12,
          filename: 'source.pdf',
          url: 'https://example.test/source.pdf',
          byExtensionName: ownName,
        },
        (value) => {
          suggestion = value;
        },
      );
      assert.ok(suggestion && /Agency, 2026, Report/.test(suggestion.filename), JSON.stringify(suggestion));
    } finally {
      background._state.reset();
      delete global.chrome;
    }
  },
);

it('background defers on academic hosts even for same-tab contexts', () => {
  const filenameEvent = fakeChromeEvent();
  global.chrome = {
    downloads: {
      onDeterminingFilename: filenameEvent,
    },
  };

  try {
    background._state.reset();
    background._state.pendingContexts.push({
      tabId: 13,
      frameId: 0,
      context: {
        source: 'heritage',
        reportTitle: 'Report',
        year: '2026',
        agency: 'Agency',
        originalFilename: 'source.pdf',
        downloadUrl: 'https://www.heritage.go.kr/source.pdf',
        pageUrl: 'https://www.heritage.go.kr/example',
        capturedAt: Date.now(),
      },
    });
    let suggestion;
    decide(
      {
        id: 202,
        tabId: 13,
        filename: 'paper.pdf',
        url: 'https://www.kci.go.kr/kciportal/ci/sereApp/download.pdf',
        finalUrl: 'https://www.kci.go.kr/kciportal/ci/sereApp/download.pdf',
      },
      (value) => {
        suggestion = value;
      },
    );

    assert.equal(suggestion, undefined);
    assert.equal(background._state.pendingContexts.length, 1);
  } finally {
    background._state.reset();
    delete global.chrome;
  }
});

it('background renames e-minwon queue downloads even when another extension renamed', () => {
  const filenameEvent = fakeChromeEvent();
  global.chrome = {
    downloads: {
      onDeterminingFilename: filenameEvent,
    },
  };

  try {
    background._state.reset();
    background._state.pendingContexts.push({
      tabId: 5,
      frameId: 0,
      context: {
        source: 'e-minwon',
        reportTitle: '테스트',
        year: '2026',
        agency: '기관',
        queueBatchId: 'batch-5',
        queueOrder: '1',
        sequenceNumber: '1',
        originalFilename: 'source.pdf',
        downloadUrl: 'https://www.e-minwon.go.kr/kuploadProxy.do?file=source.pdf',
        pageUrl: 'https://www.e-minwon.go.kr/example',
        capturedAt: Date.now(),
      },
    });
    let suggestion;
    decide(
      {
        id: 203,
        tabId: 5,
        filename: 'paper.pdf',
        url: 'https://www.e-minwon.go.kr/kuploadProxy.do?file=source.pdf',
        byExtensionName: '논문 PDF 인용식 파일명',
      },
      (value) => {
        suggestion = value;
      },
    );

    assert.deepEqual(suggestion, {
      filename: '기관, 2026, 테스트 1.pdf',
      conflictAction: 'uniquify',
    });
  } finally {
    background._state.reset();
    delete global.chrome;
  }
});

// ── 0.2.1: 확장자 보호, 바이트 한도, 엔티티 디코딩, 빈 URL 컨텍스트 중복 억제 ──
