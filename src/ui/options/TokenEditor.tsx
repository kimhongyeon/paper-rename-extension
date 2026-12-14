// 프리셋 편집기의 토큰 편집 (PLAN.md 9.5, 3.11): 칩 목록(끌어 옮기기, 키보드), 팔레트, 고른 칩의 옵션.
// 끌어 놓기는 이 화면에서 시작한 끌기만 받는다(웹 페이지 등 밖에서 끌어온 것은 받지 않는다, 2.13의 S12와 같은 원칙).
// 키보드: 칩을 고르고 Alt+←/→로 옮기고 Delete로 지운다. 옵션 칸의 단추로도 같은 일을 한다.
import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import type { FieldKey, FieldOptions, Token, Wrap } from '../../core/format/template';
import {
  insertToken,
  listAt,
  moveToken,
  nudgeToken,
  removeToken,
  replaceToken,
  tokenAt,
  type TokenPath,
} from '../../core/format/token-edit';
import { Button } from '../components/Button';
import { Chip, type ChipTone } from '../components/Chip';
import { t } from '../i18n';
import {
  fieldLabel,
  PAPER_PALETTE,
  REPORT_PALETTE,
  TEXT_CHOICES,
  tokenLabel,
  visibleText,
  wrapLabel,
  WRAPS,
} from './labels';

type Drag = { kind: 'move'; from: TokenPath } | { kind: 'new'; token: Token };

const samePath = (a: TokenPath | null, b: TokenPath | null) =>
  Boolean(a && b && a.length === b.length && a.every((v, i) => v === b[i]));

const toneOf = (token: Token): ChipTone =>
  token.kind === 'field' ? 'field' : token.kind === 'group' ? 'group' : 'text';

export interface TokenEditorProps {
  tokens: Token[];
  onChange: (next: Token[]) => void;
  /** 팔레트에서 보고서용 필드를 먼저 보일지 */
  side: 'paper' | 'report' | 'both';
}

export function TokenEditor({ tokens, onChange, side }: TokenEditorProps) {
  const [selected, setSelected] = useState<TokenPath | null>(null);
  const drag = useRef<Drag | null>(null);
  const [dropAt, setDropAt] = useState<{ container: TokenPath; index: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  // 키보드로 옮긴 칩에 초점을 따라 보낸다(칩은 자리 순서로 그려져, 옮기면 같은 자리에 다른 칩이 온다).
  const focusPath = useRef<string | null>(null);
  useEffect(() => {
    if (focusPath.current === null) return;
    root.current?.querySelector<HTMLElement>(`[data-path="${focusPath.current}"]`)?.focus();
    focusPath.current = null;
  });
  const selectedToken = selected ? tokenAt(tokens, selected) : undefined;

  const apply = (next: Token[], nextSelected: TokenPath | null = selected) => {
    onChange(next);
    setSelected(nextSelected && tokenAt(next, nextSelected) ? nextSelected : null);
  };

  /** 팔레트에서 누르면: 고른 그룹 안 끝, 그룹 안 칩을 골랐으면 그 뒤, 아니면 고른 칩 뒤(없으면 맨 끝) */
  const insertTarget = (token: Token): { container: TokenPath; index: number } => {
    if (selected && selectedToken) {
      if (selectedToken.kind === 'group' && token.kind !== 'group') {
        return { container: selected, index: selectedToken.tokens.length };
      }
      const container = token.kind === 'group' ? [] : selected.slice(0, -1);
      const index =
        token.kind === 'group' ? (selected[0] as number) + 1 : (selected[selected.length - 1] as number) + 1;
      return { container, index };
    }
    return { container: [], index: tokens.length };
  };

  const add = (token: Token) => {
    const { container, index } = insertTarget(token);
    const next = insertToken(tokens, container, index, token);
    if (next.length === tokens.length && JSON.stringify(next) === JSON.stringify(tokens)) return;
    apply(next, [...container, index]);
  };

  const nudge = (delta: -1 | 1) => {
    if (!selected) return;
    const index = selected[selected.length - 1] as number;
    const list = listAt(tokens, selected.slice(0, -1));
    if (!list || index + delta < 0 || index + delta >= list.length) return;
    apply(nudgeToken(tokens, selected, delta), [...selected.slice(0, -1), index + delta]);
  };

  const remove = () => {
    if (!selected) return;
    apply(removeToken(tokens, selected), null);
  };

  const onChipKey = (path: TokenPath) => (event: KeyboardEvent) => {
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      setSelected(path);
      const index = path[path.length - 1] as number;
      const delta = event.key === 'ArrowLeft' ? -1 : 1;
      const list = listAt(tokens, path.slice(0, -1));
      if (!list || index + delta < 0 || index + delta >= list.length) return;
      const moved = [...path.slice(0, -1), index + delta];
      focusPath.current = moved.join('.');
      apply(nudgeToken(tokens, path, delta), moved);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      apply(removeToken(tokens, path), null);
    }
  };

  // ── 끌어 놓기 ──
  const startDrag = (value: Drag) => (event: DragEvent) => {
    drag.current = value;
    event.dataTransfer.effectAllowed = value.kind === 'move' ? 'move' : 'copy';
    event.dataTransfer.setData('text/plain', '');
  };
  const endDrag = () => {
    drag.current = null;
    setDropAt(null);
  };
  // 외부 링크도 dragover 기본 동작을 막아야 Chrome이 설정 탭에서 링크를 열지 않는다.
  const overChip = (container: TokenPath, index: number) => (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!drag.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    setDropAt({ container, index: after ? index + 1 : index });
  };
  const overList = (container: TokenPath, length: number) => (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!drag.current) return;
    if (event.target === event.currentTarget) setDropAt({ container, index: length });
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const value = drag.current;
    const at = dropAt;
    endDrag();
    if (!value || !at) return;
    if (value.kind === 'move') apply(moveToken(tokens, value.from, at.container, at.index), null);
    else apply(insertToken(tokens, at.container, at.index, value.token), null);
  };

  const marker = <span aria-hidden="true" className="mx-0.5 inline-block h-5 w-0.5 self-center rounded bg-primary" />;

  const renderList = (list: readonly Token[], container: TokenPath) => (
    <div
      onDragOver={overList(container, list.length)}
      onDrop={drop}
      className={`flex min-h-9 flex-wrap items-center gap-1 rounded-md p-1.5 ${container.length ? 'border border-dashed border-accent' : 'border border-border bg-surface-sunken'}`}
    >
      {list.length === 0 ? (
        <span className="px-1 text-xs text-text-muted">
          {container.length ? t('options.tokens.groupEmpty') : t('options.tokens.listEmpty')}
        </span>
      ) : null}
      {list.map((token, index) => {
        const path = [...container, index];
        const isSelected = samePath(path, selected);
        const showMarker = dropAt && samePath(dropAt.container, container) && dropAt.index === index;
        return (
          <span key={index} className="contents">
            {showMarker ? marker : null}
            <span
              draggable
              onDragStart={startDrag({ kind: 'move', from: path })}
              onDragEnd={endDrag}
              onDragOver={overChip(container, index)}
              onDrop={drop}
              className={`inline-flex items-center gap-1 rounded-full ${isSelected ? 'ring-2 ring-focus' : ''}`}
            >
              <button
                type="button"
                aria-pressed={isSelected}
                data-path={path.join('.')}
                aria-label={t(container.length ? 'options.tokens.chipPositionInGroup' : 'options.tokens.chipPosition', {
                  label: tokenLabel(token),
                  n: index + 1,
                })}
                onClick={() => setSelected(isSelected ? null : path)}
                onKeyDown={onChipKey(path)}
                className="cursor-grab rounded-full focus-visible:outline-2 focus-visible:outline-focus"
              >
                <Chip tone={toneOf(token)}>{tokenLabel(token)}</Chip>
              </button>
              {token.kind === 'group' ? renderList(token.tokens, path) : null}
            </span>
          </span>
        );
      })}
      {dropAt && samePath(dropAt.container, container) && dropAt.index === list.length && list.length ? marker : null}
    </div>
  );

  return (
    <div ref={root} className="flex flex-col gap-3">
      {renderList(tokens, [])}
      <p className="text-xs text-text-muted">{t('options.tokens.help')}</p>
      <Palette side={side} onAdd={add} onDragStart={(token) => startDrag({ kind: 'new', token })} onDragEnd={endDrag} />
      {selected && selectedToken ? (
        <TokenOptionsPanel
          key={selected.join('.')}
          token={selectedToken}
          onChange={(token) => apply(replaceToken(tokens, selected, token))}
          onNudge={nudge}
          onRemove={remove}
        />
      ) : null}
    </div>
  );
}

function Palette({
  side,
  onAdd,
  onDragStart,
  onDragEnd,
}: {
  side: 'paper' | 'report' | 'both';
  onAdd: (token: Token) => void;
  onDragStart: (token: Token) => (event: DragEvent) => void;
  onDragEnd: () => void;
}) {
  const [literal, setLiteral] = useState('');
  const literalId = useId();
  const fields = side === 'report' ? [...REPORT_PALETTE, ...PAPER_PALETTE] : [...PAPER_PALETTE, ...REPORT_PALETTE];
  const item = (token: Token, label: string, key: string) => (
    <button
      key={key}
      type="button"
      draggable
      onDragStart={onDragStart(token)}
      onDragEnd={onDragEnd}
      onClick={() => onAdd(token)}
      className="rounded-full focus-visible:outline-2 focus-visible:outline-focus"
      aria-label={t('options.tokens.add', { label })}
    >
      <Chip tone={toneOf(token)}>{label}</Chip>
    </button>
  );
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2">
      <div className="flex flex-wrap gap-1">
        {fields.map((field: FieldKey) => item({ kind: 'field', field }, fieldLabel(field), field))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {TEXT_CHOICES.map((text) => item({ kind: 'text', text }, visibleText(text), `text-${text}`))}
        {item({ kind: 'group', prefix: '(', suffix: ')', tokens: [] }, t('options.tokens.group'), 'group')}
      </div>
      <div className="flex items-center gap-1">
        <label htmlFor={literalId} className="text-xs text-text-muted">
          {t('options.tokens.literal')}
        </label>
        <input
          id={literalId}
          value={literal}
          maxLength={60}
          onChange={(event) => setLiteral(event.target.value)}
          placeholder={t('options.tokens.literalPlaceholder')}
          className="min-w-0 flex-1 rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text"
        />
        <Button
          size="sm"
          disabled={!literal.trim()}
          onClick={() => {
            onAdd({ kind: 'literal', text: literal.trim() });
            setLiteral('');
          }}
        >
          {t('options.tokens.insert')}
        </Button>
      </div>
    </div>
  );
}

function NumberOption({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  onChange: (next: number | undefined) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-xs text-text">
        {label}
      </label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        value={value ?? ''}
        placeholder={t('options.tokens.noLimit')}
        onChange={(event) => {
          const n = Number(event.target.value);
          onChange(event.target.value === '' || !Number.isInteger(n) ? undefined : Math.min(max, Math.max(min, n)));
        }}
        className="w-24 rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text"
      />
    </div>
  );
}

function TextOption({
  label,
  value,
  maxLength,
  onChange,
}: {
  label: string;
  value: string;
  maxLength: number;
  onChange: (next: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-xs text-text">
        {label}
      </label>
      <input
        id={id}
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        className="w-40 rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text"
      />
    </div>
  );
}

function withOption<K extends keyof FieldOptions>(
  token: Extract<Token, { kind: 'field' }>,
  key: K,
  value: FieldOptions[K] | undefined,
): Token {
  const options: FieldOptions = { ...(token.options ?? {}) };
  if (value === undefined || value === '') delete options[key];
  else options[key] = value;
  return Object.keys(options).length ? { ...token, options } : { kind: 'field', field: token.field };
}

function TokenOptionsPanel({
  token,
  onChange,
  onNudge,
  onRemove,
}: {
  token: Token;
  onChange: (token: Token) => void;
  onNudge: (delta: -1 | 1) => void;
  onRemove: () => void;
}) {
  const wrapId = useId();
  const formId = useId();
  return (
    <section
      aria-label={t('options.tokens.selected')}
      className="flex flex-col gap-2 rounded-md border border-border-strong bg-surface-raised p-3"
    >
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium text-text">
          {t('options.tokens.selectedTitle', { label: tokenLabel(token) })}
        </h3>
        <div className="ml-auto flex gap-1">
          <Button size="sm" onClick={() => onNudge(-1)} aria-label={t('options.tokens.moveBack')}>
            ←
          </Button>
          <Button size="sm" onClick={() => onNudge(1)} aria-label={t('options.tokens.moveForward')}>
            →
          </Button>
          <Button size="sm" variant="danger" onClick={onRemove}>
            {t('options.tokens.remove')}
          </Button>
        </div>
      </div>
      {token.kind === 'field' ? (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <label htmlFor={wrapId} className="text-xs text-text">
              {t('options.tokens.wrap')}
            </label>
            <select
              id={wrapId}
              value={token.options?.wrap ?? 'default'}
              onChange={(event) =>
                onChange(
                  withOption(
                    token,
                    'wrap',
                    event.target.value === 'default' ? undefined : (event.target.value as Wrap),
                  ),
                )
              }
              className="rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text"
            >
              {WRAPS.map((value) => (
                <option key={value} value={value}>
                  {wrapLabel(value)}
                </option>
              ))}
            </select>
          </div>
          {token.field === 'authors' ? (
            <>
              <NumberOption
                label={t('options.tokens.maxAuthors')}
                min={1}
                max={50}
                value={token.options?.maxAuthors}
                onChange={(value) => onChange(withOption(token, 'maxAuthors', value))}
              />
              <div className="flex items-center gap-2">
                <label htmlFor={formId} className="text-xs text-text">
                  {t('options.tokens.authorForm')}
                </label>
                <select
                  id={formId}
                  value={token.options?.authorForm ?? 'full'}
                  onChange={(event) =>
                    onChange(
                      withOption(token, 'authorForm', event.target.value === 'full' ? undefined : ('family' as const)),
                    )
                  }
                  className="rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text"
                >
                  <option value="full">{t('options.tokens.formFull')}</option>
                  <option value="family">{t('options.tokens.formFamily')}</option>
                </select>
              </div>
              <TextOption
                label={t('options.tokens.joiner')}
                maxLength={10}
                value={token.options?.joiner ?? ''}
                onChange={(value) => onChange(withOption(token, 'joiner', value || undefined))}
              />
            </>
          ) : null}
          <NumberOption
            label={t('options.tokens.truncate')}
            min={1}
            max={500}
            value={token.options?.truncate}
            onChange={(value) => onChange(withOption(token, 'truncate', value))}
          />
        </div>
      ) : null}
      {token.kind === 'text' ? (
        <TextOption
          label={t('options.tokens.text')}
          maxLength={20}
          value={token.text}
          onChange={(text) => onChange({ kind: 'text', text })}
        />
      ) : null}
      {token.kind === 'literal' ? (
        <TextOption
          label={t('options.tokens.text')}
          maxLength={60}
          value={token.text}
          onChange={(text) => onChange({ kind: 'literal', text })}
        />
      ) : null}
      {token.kind === 'group' ? (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <TextOption
            label={t('options.tokens.prefix')}
            maxLength={10}
            value={token.prefix ?? ''}
            onChange={(prefix) => onChange({ ...token, prefix })}
          />
          <TextOption
            label={t('options.tokens.suffix')}
            maxLength={10}
            value={token.suffix ?? ''}
            onChange={(suffix) => onChange({ ...token, suffix })}
          />
          <p className="w-full text-xs text-text-muted">{t('options.tokens.groupHint')}</p>
        </div>
      ) : null}
      {token.kind === 'text' ? <p className="text-xs text-text-muted">{t('options.tokens.textHint')}</p> : null}
    </section>
  );
}
