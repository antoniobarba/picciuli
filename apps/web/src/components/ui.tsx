import * as Menu from '@radix-ui/react-dropdown-menu';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Category } from '../api/types';
import type { MoneyFormat } from '../lib/money';

/**
 * `onKeyDown` for a focusable row: Enter on the row itself (not on its handle
 * or menu) opens it. The key is consumed so that it does not also press a
 * button in the dialog the row opens.
 */
export function onEnter(open: () => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
    event.preventDefault();
    open();
  };
}

export function Amount({
  value,
  money,
  plus = false,
  bold = false,
  muted = false,
}: {
  value: number;
  money: MoneyFormat;
  plus?: boolean;
  bold?: boolean;
  muted?: boolean;
}) {
  const tone = muted ? 'muted' : value < 0 ? 'negative' : value > 0 ? 'positive' : 'zero';
  return <span className={`amount ${tone}${bold ? ' bold' : ''}`}>{money.amount(value, { plus })}</span>;
}

export function ProgressBar({
  fraction,
  over = false,
  tone,
  pace,
}: {
  fraction: number;
  /** Red fill; prefer `tone`, which covers this plus the amber `near`. */
  over?: boolean;
  /** Colour state; takes precedence over `over` when given. */
  tone?: 'normal' | 'near' | 'over';
  /** Elapsed fraction of the period (0..1); draws an "expected by today" tick. */
  pace?: number;
}) {
  const clamped = Math.min(Math.max(fraction, 0), 1);
  const state = tone ?? (over ? 'over' : 'normal');
  const marker = pace === undefined ? null : Math.min(Math.max(pace, 0), 1);
  return (
    <span
      className={`progress${state === 'normal' ? '' : ` ${state}`}`}
      role="progressbar"
      aria-valuenow={Math.round(clamped * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span style={{ width: `${clamped * 100}%` }} />
      {marker === null ? null : (
        <span
          className="pace-marker"
          style={{ left: `${marker * 100}%` }}
          aria-hidden="true"
          title={`Expected by today: ${Math.round(marker * 100)}%`}
        />
      )}
    </span>
  );
}

export interface MenuAction {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  shortcut?: string;
}

/** The "⋯" menu of a row. */
export function RowMenu({ actions, label = 'Actions' }: { actions: readonly (MenuAction | null | false)[]; label?: string }) {
  const items = actions.filter((action): action is MenuAction => Boolean(action));
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="icon-button row-menu" aria-label={label} onClick={(e) => e.stopPropagation()}>
        ⋯
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu" align="end" sideOffset={4} onClick={(e) => e.stopPropagation()}>
          {items.map((action) => (
            <Menu.Item
              key={action.label}
              className={`menu-item${action.danger ? ' danger' : ''}`}
              disabled={action.disabled}
              onSelect={action.onSelect}
            >
              <span>{action.label}</span>
              {action.shortcut ? <kbd>{action.shortcut}</kbd> : null}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/**
 * A category's short symbol, preceded by a dot in the category's colour when
 * it has one. Categories without a colour render just the symbol.
 */
export function CategoryChip({
  category,
}: {
  category: Pick<Category, 'symbol' | 'color'>;
}) {
  return (
    <span className="category-chip">
      {category.color ? (
        <span
          className="category-dot"
          style={{ background: category.color }}
          aria-hidden="true"
        />
      ) : null}
      {category.symbol}
    </span>
  );
}

export function Loading() {
  return (
    <div className="loading" aria-busy="true">
      Loading…
    </div>
  );
}

export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-header">
      <h1>{title}</h1>
      <div className="toolbar">{children}</div>
    </div>
  );
}

/**
 * A small circular progress indicator: a ring filled clockwise by `fraction`
 * (clamped to 0–1), with an optional label in the middle. The `tone` classes
 * follow the ProgressBar vocabulary: `near` warns, `over` turns red.
 */
export function ProgressRing({
  fraction,
  size = 48,
  tone = 'normal',
  label,
  children,
}: {
  fraction: number;
  size?: number;
  tone?: 'normal' | 'near' | 'over';
  label?: string;
  children?: ReactNode;
}) {
  const clamped = Math.min(Math.max(fraction, 0), 1);
  const percent = Math.round(clamped * 100);
  const stroke = 4;
  const center = size / 2;
  const radius = center - stroke / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className={`ring ${tone}`} style={{ width: size, height: size }}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <circle className="ring-track" cx={center} cy={center} r={radius} fill="none" strokeWidth={stroke} />
        <circle
          className="ring-fill"
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap={clamped > 0 ? 'round' : 'butt'}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          transform={`rotate(-90 ${center} ${center})`}
        />
      </svg>
      {children != null ? <span className="ring-label">{children}</span> : null}
    </span>
  );
}
