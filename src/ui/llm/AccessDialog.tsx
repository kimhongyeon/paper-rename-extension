import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';

interface Props {
  title?: string;
  origin?: string;
  busy: boolean;
  onCancel(): void;
  children: ReactNode;
}

/** Chrome의 권한 확인은 클릭에서만 요청한다. 그 전에 필요한 단계와 대상 주소를 안내한다. */
export function AccessDialog({ title, origin, busy, onCancel, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('input[type=password], input[type=radio]:checked, button')?.focus();
  }, [origin]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-xl border border-border bg-surface-raised p-5 text-text shadow-xl backdrop:bg-surface-sunken/80 backdrop:backdrop-blur-sm"
    >
      <div className="mb-3 flex items-center gap-3">
        {!title && (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="size-10 shrink-0 rounded-full bg-primary-soft p-2 text-primary"
          >
            {origin ? (
              <>
                <path d="M12 3 4 6v5q0 6 8 10 8-4 8-10V6Z" />
                <path d="m8 12 3 3 5-6" />
              </>
            ) : (
              <>
                <rect x="4" y="10" width="16" height="11" rx="2" />
                <path d="M7 10V7a5 5 0 0 1 10 0v3M12 14v3" />
              </>
            )}
          </svg>
        )}
        <h2 id={heading} className="text-base font-semibold">
          {title ?? (origin ? t('options.ai.permissionTitle') : t('options.ai.unlockTitle'))}
        </h2>
      </div>
      {children}
    </dialog>
  );
}
