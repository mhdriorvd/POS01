import { describe, expect, it } from 'vitest';
import { formatChangePct, periodChange } from '../../src/client/features/admin/reportChange';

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
