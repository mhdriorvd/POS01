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
  const y = String(date.getUTCFullYear()).padStart(4, '0');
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

/**
 * The earliest year a report date may have. A browser date field passes through years such as
 * 0002 or 0202 while one types a year; none of those is a day anyone has sales for, so they are
 * not dates here and never trigger a request.
 */
const MIN_REPORT_YEAR = 2000;

/** True for a well-formed `YYYY-MM-DD` (year 2000 or later) that is a real calendar date. */
export function isDateSlug(value: string | null | undefined): value is string {
  if (typeof value !== 'string') return false;
  const match = SLUG_PATTERN.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (y < MIN_REPORT_YEAR) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The range of the same number of days that ends the day before `from`, for "compared with the
 * previous period". A week compares with the week before it, a month with the 30 or 31 days before
 * it, a single day with the day before.
 */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const spanMs = slugToUtcDate(to).getTime() - slugToUtcDate(from).getTime();
  const dayCount = Math.round(spanMs / DAY_MS) + 1;
  return { from: shiftDateSlug(from, -dayCount), to: shiftDateSlug(from, -1) };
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

/** The WIB time of day of an instant in id-ID style, for example `11.00`. */
export function formatWibTime(ms: number): string {
  const wib = new Date(ms + WIB_OFFSET_MS);
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mm = String(wib.getUTCMinutes()).padStart(2, '0');
  return `${hh}.${mm}`;
}

export interface DayComparison {
  /** The report range to request for the day to compare with. */
  range: { from: string; to: string };
  /** How the day is named next to a change, for example `Rab, 30 Des 2026 by 11.00`. */
  label: string;
}

/**
 * The day before `date`, for the "compared with" figures. A finished day is compared as a whole
 * day. Today is only partly over, so the day before is read up to the same time of day (24 hours
 * ago) and the label says so; otherwise a quiet morning would always look like a drop.
 */
export function previousDayComparison(date: string, nowMs: number): DayComparison {
  const previousDate = shiftDateSlug(date, -1);
  if (date !== getTodayWibDateSlug(nowMs)) {
    return { range: { from: previousDate, to: previousDate }, label: formatDayLabel(previousDate) };
  }
  const cutoffMs = nowMs - 24 * 60 * 60 * 1000;
  return {
    range: { from: previousDate, to: new Date(cutoffMs).toISOString() },
    label: `${formatDayLabel(previousDate)} by ${formatWibTime(cutoffMs)}`,
  };
}
