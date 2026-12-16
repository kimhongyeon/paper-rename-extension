// 새 탭에서 열어 폴더 분석 결과와 저장 전 양식이 사라지지 않게 한다.
import { t } from '../i18n';

export function ModelDownloadLink({ reason }: { reason?: string | undefined }) {
  const openSettings =
    reason === 'unsupported' ||
    reason === 'auth-failed' ||
    reason === 'connection-failed' ||
    reason === 'empty-response';
  if (!openSettings && reason !== 'needs-download' && reason !== 'downloading') return null;
  return (
    <a href="options.html#ai" target="_blank" rel="noopener" className="text-xs text-primary underline">
      {openSettings ? t('options.general.aiOpenSettings') : t('options.general.aiDownloadSettings')}
    </a>
  );
}
