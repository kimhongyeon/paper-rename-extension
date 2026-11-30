import { browser } from 'wxt/browser';
import { defaultPanelFor, type PopupPanel } from '../../core/ui/popup-panel';

// 보고서 화면은 원본처럼 옵션 페이지를 팝업 모드로 연다.
const PANEL_URLS: Record<PopupPanel, string> = {
  paper: browser.runtime.getURL('/paper-panel.html'),
  report: `${browser.runtime.getURL('/options.html')}?mode=popup`,
};

const tabs = [...document.querySelectorAll<HTMLButtonElement>('.panel-tabs button')];
const frames = [...document.querySelectorAll<HTMLIFrameElement>('.panel-frame')];

function show(panel: PopupPanel): void {
  document.body.dataset.panel = panel;
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.panel === panel));
  for (const frame of frames) {
    const active = frame.dataset.panel === panel;
    // 처음 열 때만 불러온다. 다른 탭으로 갔다 와도 입력 상태가 남는다.
    if (active && !frame.getAttribute('src')) frame.src = PANEL_URLS[panel];
    frame.hidden = !active;
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => show(tab.dataset.panel as PopupPanel));
}

async function start(): Promise<void> {
  let url: string | undefined;
  try {
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    url = active?.url;
  } catch {
    // 탭 정보를 못 읽으면 논문 화면으로 연다.
  }
  show(defaultPanelFor(url));
}

void start();
