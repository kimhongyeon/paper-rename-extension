// 탭 (PLAN.md 9.5, 3.8). WAI-ARIA 탭 패턴: 방향키·Home·End로 옮기고, 선택한 탭만 Tab 순서에 든다.
import { Icon, type IconName } from './Icon';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface TabItem {
  id: string;
  label: ReactNode;
  icon?: IconName;
  panel: ReactNode;
}

export interface TabsProps {
  items: readonly TabItem[];
  value: string;
  onChange: (id: string) => void;
  label: string;
}

export function Tabs({ items, value, onChange, label }: TabsProps) {
  const baseId = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const index = Math.max(
    0,
    items.findIndex((item) => item.id === value),
  );

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = items.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : -1;
    if (next < 0) return;
    event.preventDefault();
    const target = items[next];
    if (!target) return;
    onChange(target.id);
    refs.current[next]?.focus();
  };

  const active = items[index];
  return (
    <div className="tabs" data-panel={active?.id}>
      <div role="tablist" aria-label={label} onKeyDown={move} className="flex gap-1 border-b border-border">
        {items.map((item, at) => {
          const selected = at === index;
          return (
            <button
              key={item.id}
              ref={(element) => {
                refs.current[at] = element;
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(item.id)}
              className={`-mb-px border-b-2 px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-focus ${selected ? 'border-primary font-medium text-primary' : 'border-transparent text-text-muted hover:text-text'}`}
            >
              {item.icon && <Icon name={item.icon} />}
              {item.label}
            </button>
          );
        })}
      </div>
      {active ? (
        <div
          role="tabpanel"
          id={`${baseId}-panel-${active.id}`}
          aria-labelledby={`${baseId}-tab-${active.id}`}
          tabIndex={0}
          className="pt-3"
        >
          {active.panel}
        </div>
      ) : null}
    </div>
  );
}
