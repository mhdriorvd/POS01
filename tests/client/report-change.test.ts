import { describe, expect, it } from 'vitest';
import {
  CHANGE_COLOR,
  chartChange,
  formatChangePct,
  formatShare,
  periodChange,
} from '../../src/client/features/admin/reportChange';

describe('periodChange', () => {
  it('reports a rise as up with the whole-number percentage', () => {
    expect(periodChange(112, 100)).toEqual({ kind: 'up', pct: 12 });
  });

  it('reports a fall as down with a negative percentage', () => {
    expect(periodChange(78, 100)).toEqual({ kind: 'down', pct: -22 });
  });

  it('calls a change that rounds to 0 the same', () => {
    // +0.2% rounds to 0, so there is no "+0%"
    expect(periodChange(1002, 1000)).toEqual({ kind: 'same', pct: 0 });
  });

  it('has no percentage when the previous value is 0', () => {
    expect(periodChange(50, 0)).toEqual({ kind: 'none', pct: null });
    expect(periodChange(0, 0)).toEqual({ kind: 'none', pct: null });
  });

  it('has no percentage when the previous value is negative', () => {
    expect(periodChange(50, -10)).toEqual({ kind: 'none', pct: null });
  });
});

describe('formatChangePct', () => {
  it('writes a rise with a plus sign', () => {
    expect(formatChangePct({ kind: 'up', pct: 12 })).toBe('+12%');
  });

  it('writes a fall with a minus sign', () => {
    expect(formatChangePct({ kind: 'down', pct: -22 })).toBe('-22%');
  });

  it('writes no change as 0% without a sign', () => {
    expect(formatChangePct({ kind: 'same', pct: 0 })).toBe('0%');
  });

  it('writes nothing when there is no percentage', () => {
    expect(formatChangePct({ kind: 'none', pct: null })).toBe('');
  });

  it('groups thousands the id-ID way for a large jump', () => {
    expect(formatChangePct(periodChange(1600, 100))).toBe('+1.500%');
  });
});

describe('chartChange', () => {
  it('writes a rise or a fall as the signed percentage', () => {
    expect(chartChange(120, 100)).toEqual({ kind: 'up', text: '+20%' });
    expect(chartChange(75, 100)).toEqual({ kind: 'down', text: '-25%' });
  });

  it('writes a change that rounds to 0 as 0%, with no arrow kind', () => {
    expect(chartChange(1002, 1000)).toEqual({ kind: 'same', text: '0%' });
  });

  it('says New when there was nothing before and there are sales now', () => {
    expect(chartChange(10000, 0)).toEqual({ kind: 'none', text: 'New' });
    // A refund-heavy previous period counts as nothing before
    expect(chartChange(10000, -500)).toEqual({ kind: 'none', text: 'New' });
  });

  it('writes a dash when there is nothing to compare and nothing now', () => {
    expect(chartChange(0, 0)).toEqual({ kind: 'none', text: '-' });
    expect(chartChange(-500, 0)).toEqual({ kind: 'none', text: '-' });
  });
});

describe('CHANGE_COLOR', () => {
  it('colours a rise green and a fall red, and leaves the rest secondary', () => {
    expect(CHANGE_COLOR.up).toBe('text-[var(--color-status-online-text)]');
    expect(CHANGE_COLOR.down).toBe('text-[var(--color-destructive-text)]');
    expect(CHANGE_COLOR.same).toBe('text-[var(--color-text-secondary)]');
    expect(CHANGE_COLOR.none).toBe('text-[var(--color-text-secondary)]');
  });
});

describe('formatShare', () => {
  it('writes a part as a percentage of the whole, to one decimal, in id-ID style', () => {
    expect(formatShare(7, 14)).toBe('50%');
    expect(formatShare(4, 14)).toBe('28,6%');
    expect(formatShare(231000, 473000)).toBe('48,8%');
  });

  it('writes a dash when there is nothing to share', () => {
    expect(formatShare(5, 0)).toBe('-');
    expect(formatShare(0, 0)).toBe('-');
    expect(formatShare(5, -10)).toBe('-');
  });
});
