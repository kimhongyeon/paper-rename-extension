// 템플릿 편집기의 칩(필드·구분자·그룹) (PLAN.md 9.5, 3.8). 끌어 옮길 수 있고, 지우기 버튼을 붙일 수 있다.
import type { DragEvent, ReactNode } from 'react';
import { t } from '../i18n';

export type ChipTone = 'field' | 'text' | 'group';

const TONES: Record<ChipTone, string> = {
  field: 'border-transparent bg-primary-soft text-primary',
  text: 'border-border bg-surface-raised text-text-muted',
  group: 'border-accent bg-accent-soft text-accent',
};

export interface ChipProps {
  children: ReactNode;
  tone?: ChipTone;
  draggable?: boolean;
  onDragStart?: (event: DragEvent<HTMLSpanElement>) => void;
  onRemove?: () => void;
  removeLabel?: string;
}

export function Chip({ children, tone = 'field', draggable, onDragStart, onRemove, removeLabel }: ChipProps) {
  return (
    <span
      draggable={draggable}
      onDragStart={onDragStart}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${TONES[tone]} ${draggable ? 'cursor-grab' : ''}`}
    >
      {children}
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel ?? t('common.remove')}
          onClick={onRemove}
          className="rounded-full px-1 leading-none hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-focus"
        >
          ×
        </button>
      ) : null}
    </span>
  );
}
