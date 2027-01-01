import { describe, expect, it } from 'vitest';
import {
  formatDateRange,
  formatDateSlug,
  formatDayLabel,
  formatWibTime,
  getTodayWibDateSlug,
  isDateSlug,
  monthRange,
  previousDayComparison,
  previousRange,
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

  it('pads the year to four digits', () => {
    // Year 99 comes out of the Date as 99, and a slug needs 0099
    expect(shiftDateSlug('0100-01-01', -1)).toBe('0099-12-31');
    expect(shiftDateSlug('0999-12-31', 1)).toBe('1000-01-01');
  });
});

describe('previousRange', () => {
  it('returns the same number of days immediately before the range', () => {
    expect(previousRange('2026-12-22', '2026-12-28')).toEqual({
      from: '2026-12-15',
      to: '2026-12-21',
    });
  });

  it('steps back over a month boundary for a whole month', () => {
    expect(previousRange('2026-12-01', '2026-12-31')).toEqual({
      from: '2026-10-31',
      to: '2026-11-30',
    });
  });

  it('gives the day before for a single day', () => {
    expect(previousRange('2026-12-31', '2026-12-31')).toEqual({
      from: '2026-12-30',
      to: '2026-12-30',
    });
  });

  it('crosses a year boundary', () => {
    expect(previousRange('2027-01-01', '2027-01-07')).toEqual({
      from: '2026-12-25',
      to: '2026-12-31',
    });
  });
});

describe('isDateSlug', () => {
  it('accepts a real calendar day', () => {
    expect(isDateSlug('2026-12-31')).toBe(true);
    expect(isDateSlug('2028-02-29')).toBe(true);
  });

  it('rejects the years a date field passes through while a year is typed', () => {
    // Typing 2026 into a browser date field gives 0002, 0020, 0202 and then 2026
    expect(isDateSlug('0002-12-30')).toBe(false);
    expect(isDateSlug('0020-12-30')).toBe(false);
    expect(isDateSlug('0202-12-30')).toBe(false);
    expect(isDateSlug('1999-12-31')).toBe(false);
    expect(isDateSlug('2000-01-01')).toBe(true);
    expect(isDateSlug('2026-12-30')).toBe(true);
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

  it('writes the WIB time of an instant as HH.mm', () => {
    // 05:00 UTC is 12:00 WIB; 17:05 UTC is 00:05 WIB the next day
    expect(formatWibTime(Date.UTC(2026, 11, 31, 5, 0, 0))).toBe('12.00');
    expect(formatWibTime(Date.UTC(2026, 11, 31, 3, 30, 59))).toBe('10.30');
    expect(formatWibTime(Date.UTC(2026, 11, 31, 17, 5, 0))).toBe('00.05');
  });
});

describe('previousDayComparison', () => {
  // 2026-12-31 12:00 WIB
  const NOW_MS = Date.UTC(2026, 11, 31, 5, 0, 0);

  it('compares today with the day before up to the same time of day', () => {
    expect(previousDayComparison('2026-12-31', NOW_MS)).toEqual({
      range: { from: '2026-12-30', to: '2026-12-30T05:00:00.000Z' },
      label: 'Rab, 30 Des 2026 by 12.00',
    });
  });

  it('keeps the cut-off on the day before for a request just after midnight WIB', () => {
    // 2026-12-31 00:05:30 WIB is 2026-12-30 17:05:30 UTC
    const justAfterMidnight = Date.UTC(2026, 11, 30, 17, 5, 30);
    expect(previousDayComparison('2026-12-31', justAfterMidnight)).toEqual({
      range: { from: '2026-12-30', to: '2026-12-29T17:05:30.000Z' },
      label: 'Rab, 30 Des 2026 by 00.05',
    });
  });

  it('compares a finished day with the whole day before it', () => {
    expect(previousDayComparison('2026-12-30', NOW_MS)).toEqual({
      range: { from: '2026-12-29', to: '2026-12-29' },
      label: 'Sel, 29 Des 2026',
    });
  });
});
