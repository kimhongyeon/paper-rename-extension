import { signalResume } from './resume';
// 크롬 내장 모델 상태와 내려받기(PLAN.md 11.4, 5.2). 모델 내려받기는 사용자 동작(클릭)이 있어야 시작할 수 있어서
// 이 화면의 버튼에서 LanguageModel.create()를 바로 부른다. 자동으로 내려받지 않는다. 연결 화면 전체는 5.10에서 만든다.
import { useEffect, useState } from 'react';
import {
  globalLanguageModel,
  imageInputs,
  type LanguageModelApi,
  type LanguageModelAvailability,
} from '../../core/llm/providers/chrome-builtin';
import { Button } from '../components/Button';
import { t } from '../i18n';

type State = LanguageModelAvailability | 'no-api' | 'checking' | 'check-error';

async function checkState(api: () => LanguageModelApi | undefined, scan: boolean): Promise<State> {
  const model = api();
  if (!model) return 'no-api';
  try {
    return await model.availability(scan ? imageInputs : undefined);
  } catch {
    return 'check-error';
  }
}

interface DownloadMonitor {
  addEventListener(type: 'downloadprogress', listener: (event: { loaded: number }) => void): void;
}

export function BuiltinModelSection({
  api = globalLanguageModel,
  onUnsupported,
  offer,
}: {
  api?: () => LanguageModelApi | undefined;
  offer?: { scan: boolean; dismiss(): void; start?(): void };
  onUnsupported?: (unsupported: boolean) => void;
}) {
  const scan = offer?.scan ?? false;
  const [state, setState] = useState<State>('checking');
  const unsupported = state === 'no-api' || state === 'unavailable';
  useEffect(() => {
    onUnsupported?.(unsupported);
  }, [unsupported, onUnsupported]);
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void checkState(api, scan).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [api, scan]);

  // 다른 화면이나 이전 세션에서 시작한 다운로드에는 진행률 이벤트가 없다.
  useEffect(() => {
    if (state !== 'downloading' || progress !== null) return;
    let active = true;
    const timer = setInterval(() => {
      void checkState(api, scan).then((next) => {
        if (active) setState(next);
      });
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, state, progress, scan]);

  const download = async () => {
    const model = api();
    if (!model) return;
    if (offer?.start) offer.start();
    else void signalResume('start');
    setFailed(false);
    setProgress(0);
    setState('downloading');
    try {
      // 클릭 안에서 바로 부른다(사용자 동작이 필요하다). 세션은 내려받기를 위한 것이라 곧 해제한다.
      const session = await model.create({
        ...(scan ? imageInputs : {}),
        monitor(monitor: DownloadMonitor) {
          monitor.addEventListener('downloadprogress', (event) => setProgress(event.loaded));
        },
      });
      session.destroy();
      void signalResume('ready');
    } catch {
      setFailed(true);
    }
    setState(await checkState(api, scan));
    setProgress(null);
  };

  const message = (() => {
    switch (state) {
      case 'check-error':
        return t('options.general.aiCheckFailed');
      case 'checking':
        return t('options.general.aiChecking');
      case 'no-api':
        return t('options.general.aiNoApi');
      case 'unavailable':
        return t('options.general.aiUnavailable');
      case 'downloadable':
        return t('options.general.aiDownloadable');
      case 'downloading':
        if (progress === null) return t('llm.reason.downloading');
        return t('options.general.aiDownloading', { percent: Math.round(progress * 100) });
      case 'available':
        return t('options.general.aiAvailable');
    }
  })();

  if (offer) {
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className="text-sm leading-relaxed">
          {state === 'downloadable' ? t('popup.modelOffer.hint') : message}
        </p>
        {state === 'downloading' && <p className="text-xs text-text-muted">{t('popup.modelOffer.resume')}</p>}
        {failed && (
          <p role="alert" className="text-xs">
            {t('options.general.aiDownloadFailed')}
          </p>
        )}
        {state === 'downloadable' && (
          <Button variant="primary" onClick={() => void download()}>
            {t('options.general.aiDownloadButton')}
          </Button>
        )}
        <Button
          variant="ghost"
          onClick={() => {
            if (state === 'downloadable' && !offer.start) void signalResume('cancel');
            offer.dismiss();
          }}
        >
          {state === 'downloadable' ? t('popup.modelOffer.later') : t('popup.modelOffer.close')}
        </Button>
      </div>
    );
  }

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
      {unsupported ? (
        <p className="text-sm text-text">{t('options.general.aiFallback')}</p>
      ) : state === 'checking' || state === 'check-error' ? null : (
        <>
          <p className="text-sm text-text">{t('options.general.aiRecommended')}</p>
          {state !== 'available' && <p className="text-xs text-text-muted">{t('options.general.aiHint')}</p>}
        </>
      )}
    </section>
  );
}
