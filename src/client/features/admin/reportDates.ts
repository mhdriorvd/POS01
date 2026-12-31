// Calendar-day helpers for the report pages. Every day is a WIB (UTC+7)
// `YYYY-MM-DD` slug; formatting runs on a UTC date so a slug never shifts.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

const SLUG_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const DATE_FORMAT = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const DAY_LABEL_FORMAT = new Intl.DateTimeFormat('id-ID', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** Slug of the UTC calendar date held by `date`. */
function toSlug(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function slugToUtcDate(slug: string): Date {
  const [y, m, d] = slug.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function getTodayWibDateSlug(nowMs = Date.now()): string {
  return toSlug(new Date(nowMs + WIB_OFFSET_MS));
}

export function shiftDateSlug(dateSlug: string, deltaDays: number): string {
  const [y, m, d] = dateSlug.split('-').map(Number);
  return toSlug(new Date(Date.UTC(y, m - 1, d + deltaDays)));
}

/** True for a well-formed `YYYY-MM-DD` that is a real calendar date. */
export function isDateSlug(value: string | null | undefined): value is string {
  if (typeof value !== 'string') return false;
  const match = SLUG_PATTERN.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** First to last day of the month `deltaMonths` away from the month of `slug`. */
export function monthRange(slug: string, deltaMonths: number): { from: string; to: string } {
  const [y, m] = slug.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const last = new Date(Date.UTC(y, m - 1 + deltaMonths + 1, 0));
  return { from: toSlug(first), to: toSlug(last) };
}

/** Short id-ID date, for example `31 Des 2026`. */
export function formatDateSlug(slug: string): string {
  return DATE_FORMAT.format(slugToUtcDate(slug));
}

/** Short id-ID date with a short weekday, for example `Kam, 31 Des 2026`. */
export function formatDayLabel(slug: string): string {
  return DAY_LABEL_FORMAT.format(slugToUtcDate(slug));
}

export function formatDateRange(from: string, to: string): string {
  if (from === to) return formatDayLabel(from);
  return `${formatDateSlug(from)} to ${formatDateSlug(to)}`;
}
