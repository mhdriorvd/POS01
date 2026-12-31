import { describe, expect, it } from 'vitest';
import {
  formatDateRange,
  formatDateSlug,
  formatDayLabel,
  getTodayWibDateSlug,
  isDateSlug,
  monthRange,
  shiftDateSlug,
} from '../../src/client/features/admin/reportDates';

describe('getTodayWibDateSlug', () => {
  it('moves to the next WIB day from 17:00 UTC onwards', () => {
    expect(getTodayWibDateSlug(Date.UTC(2026, 11, 31, 16, 59, 59))).toBe('2026-12-31');
    expect(getTodayWibDateSlug(Date.UTC(2026, 11, 31, 17, 0, 0))).toBe('2027-01-01');
  });
});

describe('shiftDateSlug', () => {
  it('moves across month and year boundaries', () => {
    expect(shiftDateSlug('2027-01-01', -1)).toBe('2026-12-31');
    expect(shiftDateSlug('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDateSlug('2028-03-01', -1)).toBe('2028-02-29');
    expect(shiftDateSlug('2026-12-31', -29)).toBe('2026-12-02');
  });
});

describe('isDateSlug', () => {
  it('accepts a real calendar day', () => {
    expect(isDateSlug('2026-12-31')).toBe(true);
    expect(isDateSlug('2028-02-29')).toBe(true);
  });

  it('rejects impossible, malformed and missing values', () => {
    expect(isDateSlug('2026-02-30')).toBe(false);
    expect(isDateSlug('2027-02-29')).toBe(false);
    expect(isDateSlug('2026-13-01')).toBe(false);
    expect(isDateSlug('2026-1-1')).toBe(false);
    expect(isDateSlug('bad')).toBe(false);
    expect(isDateSlug('')).toBe(false);
    expect(isDateSlug(null)).toBe(false);
    expect(isDateSlug(undefined)).toBe(false);
  });
});

describe('monthRange', () => {
  it('returns the first to the last day of the same month', () => {
    expect(monthRange('2026-12-15', 0)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('crosses a year boundary going back', () => {
    expect(monthRange('2027-01-01', -1)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('crosses a year boundary going forward', () => {
    expect(monthRange('2026-12-10', 1)).toEqual({ from: '2027-01-01', to: '2027-01-31' });
  });

  it('ends February on the 29th in a leap year and the 28th otherwise', () => {
    expect(monthRange('2028-02-10', 0)).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRange('2027-03-05', -1)).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });

  it('handles a 30-day month', () => {
    expect(monthRange('2026-11-30', 0)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
});

describe('date formatting', () => {
  it('formats a short id-ID date without shifting the day', () => {
    expect(formatDateSlug('2026-12-31')).toBe('31 Des 2026');
    expect(formatDateSlug('2027-01-01')).toBe('1 Jan 2027');
  });

  it('adds a short weekday to the day label', () => {
    // 31 December 2026 is a Thursday
    expect(formatDayLabel('2026-12-31')).toBe('Kam, 31 Des 2026');
  });

  it('shows one day as a day label and a span as from to to', () => {
    expect(formatDateRange('2026-12-31', '2026-12-31')).toBe('Kam, 31 Des 2026');
    expect(formatDateRange('2026-12-01', '2026-12-31')).toBe('1 Des 2026 to 31 Des 2026');
  });
});
