// 팝업의 표기 정리(5.7, PLAN.md 11.6의 4). 단추로만 돈다. 모델을 쓰지 않는다(사용자 결정: 한 논문 안의 기관명 정리는 규칙,
// 영어 인용문은 페이지의 영어 정보로만).
// - "표기 정리": 발행처·학술지에서 약칭·지명 괄호와 영문 병기를 뗀 값을 앞→뒤로 보이고, "적용"하면 고친 값으로 넣는다
//   (칸마다 "되돌리기"가 된다).
// - "영어 인용문": 페이지에 영어 제목과 모든 저자의 로마자 이름이 있을 때 고른 양식으로 영어 인용문을 만든다(복사용).
import { useState } from 'react';
import { institutionChanges, type TidyChange } from '../../core/format/institution';
import type { Template } from '../../core/format/template';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { englishCitation, hasEnglishTitle } from './english-citation';
import { paperFieldLabel, type PaperMeta } from './format';
import { OutputField } from './parts';

export interface NormalizeToolsProps {
  meta: PaperMeta;
  preset: Template;
  onApply: (changes: TidyChange[]) => void;
  onCopy: (text: string, what: string) => void;
  showStatus: (message: string) => void;
}

export function NormalizeTools({ meta, preset, onApply, onCopy, showStatus }: NormalizeToolsProps) {
  const [changes, setChanges] = useState<TidyChange[] | null>(null);
  const [english, setEnglish] = useState<string | null>(null);

  const propose = () => {
    const next = institutionChanges(meta);
    if (!next.length) {
      showStatus(t('popup.normalize.nothing'));
      return;
    }
    setChanges(next);
  };

  const makeEnglish = () => {
    const result = englishCitation(meta, preset);
    if (!result.ok) {
      showStatus(t('popup.normalize.englishAuthors'));
      return;
    }
    setEnglish(result.text);
  };

  return (
    <section className="flex flex-col gap-1.5" aria-label={t('popup.normalize.title')}>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" onClick={propose}>
          {t('popup.normalize.tidy')}
        </Button>
        {hasEnglishTitle(meta) ? (
          <Button size="sm" onClick={makeEnglish}>
            {t('popup.normalize.english')}
          </Button>
        ) : null}
      </div>
      {changes ? (
        <div className="flex flex-col gap-1 rounded-md border border-border p-2">
          <ul className="flex flex-col gap-0.5 text-xs">
            {changes.map((change) => (
              <li key={change.field} className="text-text">
                <span className="text-text-muted">{paperFieldLabel(change.field)}: </span>
                <span className="line-through">{change.before}</span> → <span>{change.after}</span>
              </li>
            ))}
          </ul>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              onClick={() => {
                onApply(changes);
                setChanges(null);
                showStatus(t('popup.normalize.applied'));
              }}
            >
              {t('popup.normalize.apply')}
            </Button>
            <Button size="sm" onClick={() => setChanges(null)}>
              {t('popup.normalize.cancel')}
            </Button>
          </div>
        </div>
      ) : null}
      {english !== null ? (
        <OutputField
          label={t('popup.normalize.englishLabel')}
          value={english}
          onCopy={() => onCopy(english, t('popup.normalize.englishLabel'))}
          rows={2}
        />
      ) : null}
    </section>
  );
}
