// 통합 팝업에서 처음 보여 줄 화면을 고른다.
// 보고서 사이트(원본 archreport가 맡던 범위, 프록시 포함)면 보고서, 그 밖에는 논문.
import { looksLikeReportSite } from '../sites/site-policy';

export type PopupPanel = 'paper' | 'report';

export function defaultPanelFor(tabUrl: string | undefined): PopupPanel {
  // 처음 보여 줄 탭만 고르므로 느슨한 판정을 쓴다.
  return tabUrl && looksLikeReportSite(tabUrl) ? 'report' : 'paper';
}
