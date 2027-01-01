import { formatPct } from '../../lib/api';

export type ChangeKind = 'up' | 'down' | 'same' | 'none';

export interface PeriodChange {
  kind: ChangeKind;
  /** Whole-number percent against the previous value, or `null` when there is nothing to compare with. */
  pct: number | null;
}

/**
 * How `current` moved against `previous`. A previous value of 0 (or less, which only a refund-heavy
 * day gives) has no meaningful percentage, so it is `none` instead of Infinity or NaN. A change that
 * rounds to 0% is `same`, so there is never a "+0%".
 */
export function periodChange(current: number, previous: number): PeriodChange {
  if (!(previous > 0)) return { kind: 'none', pct: null };
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { kind: 'same', pct: 0 };
  return { kind: pct > 0 ? 'up' : 'down', pct };
}

/** `+12%`, `-22%` or `0%`; an empty string when there is no percentage. */
export function formatChangePct(change: PeriodChange): string {
  if (change.pct === null) return '';
  if (change.kind === 'same') return formatPct(0);
  const sign = change.pct > 0 ? '+' : '-';
  return `${sign}${formatPct(Math.abs(change.pct))}`;
}

/** `part` as a percentage of `whole`, to one decimal; a dash when there is nothing to share. */
export function formatShare(part: number, whole: number): string {
  if (!(whole > 0)) return '-';
  return formatPct(Math.round((part / whole) * 1000) / 10);
}

/** The text colour of a change, by direction. Green and red always come with an arrow or a sign, never alone. */
export const CHANGE_COLOR: Record<ChangeKind, string> = {
  up: 'text-[var(--color-status-online-text)]',
  down: 'text-[var(--color-destructive-text)]',
  same: 'text-[var(--color-text-secondary)]',
  none: 'text-[var(--color-text-secondary)]',
};

export interface ChartChange {
  kind: ChangeKind;
  text: string;
}

/**
 * The change shown next to a chart row or legend entry: `+12%`, `-22%` or `0%`. With nothing to
 * compare against (previous value 0 or less) it says `New` when there are sales now, else `-`.
 */
export function chartChange(current: number, previous: number): ChartChange {
  const change = periodChange(current, previous);
  if (change.kind === 'none') return { kind: 'none', text: current > 0 ? 'New' : '-' };
  return { kind: change.kind, text: formatChangePct(change) };
}
