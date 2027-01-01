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
