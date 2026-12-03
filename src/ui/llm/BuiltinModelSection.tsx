// 크롬 내장 모델 상태와 내려받기(PLAN.md 11.4, 5.2). 모델 내려받기는 사용자 동작(클릭)이 있어야 시작할 수 있어서
// 이 화면의 버튼에서 LanguageModel.create()를 바로 부른다. 자동으로 내려받지 않는다. 연결 화면 전체는 5.10에서 만든다.
import { useEffect, useState } from 'react';
import type { LanguageModelApi, LanguageModelAvailability } from '../../core/llm/providers/chrome-builtin';
import { Button } from '../components/Button';
import { t } from '../i18n';

type State = LanguageModelAvailability | 'no-api' | 'checking';

function globalLanguageModel(): LanguageModelApi | undefined {
  return (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel;
}

async function checkState(api: () => LanguageModelApi | undefined): Promise<State> {
  const model = api();
  if (!model) return 'no-api';
  try {
    return await model.availability();
  } catch {
    return 'unavailable';
  }
}

interface DownloadMonitor {
  addEventListener(type: 'downloadprogress', listener: (event: { loaded: number }) => void): void;
}

export function BuiltinModelSection({ api = globalLanguageModel }: { api?: () => LanguageModelApi | undefined }) {
  const [state, setState] = useState<State>('checking');
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void checkState(api).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const download = async () => {
    const model = api();
    if (!model) return;
    setFailed(false);
    setState('downloading');
    try {
      // 클릭 안에서 바로 부른다(사용자 동작이 필요하다). 세션은 내려받기를 위한 것이라 곧 해제한다.
      const session = await model.create({
        monitor(monitor: DownloadMonitor) {
          monitor.addEventListener('downloadprogress', (event) => setProgress(event.loaded));
        },
      });
      session.destroy();
    } catch {
      setFailed(true);
    }
    setState(await checkState(api));
  };

  const message = (() => {
    switch (state) {
      case 'checking':
        return t('options.general.aiChecking');
      case 'no-api':
        return t('options.general.aiNoApi');
      case 'unavailable':
        return t('options.general.aiUnavailable');
      case 'downloadable':
        return t('options.general.aiDownloadable');
      case 'downloading':
        return t('options.general.aiDownloading', { percent: Math.round(progress * 100) });
      case 'available':
        return t('options.general.aiAvailable');
    }
  })();

  return (
    <section className="flex flex-col gap-2" aria-labelledby="builtin-model-title">
      <h2 id="builtin-model-title" className="text-sm font-semibold text-text">
        {t('options.general.aiTitle')}
      </h2>
      <p className="text-sm text-text" role="status">
        {message}
      </p>
      {state === 'downloadable' && (
        <div>
          <Button variant="primary" onClick={() => void download()}>
            {t('options.general.aiDownloadButton')}
          </Button>
        </div>
      )}
      {failed && <p className="text-xs text-danger">{t('options.general.aiDownloadFailed')}</p>}
      <p className="text-xs text-text-muted">{t('options.general.aiHint')}</p>
    </section>
  );
}
