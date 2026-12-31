import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  DailySalesTrend,
  MAX_TREND_DAYS,
} from '../../src/client/features/admin/DailySalesTrend';
import { shiftDateSlug } from '../../src/client/features/admin/reportDates';
import type { DailyBucketDto } from '../../src/client/lib/api';
import { expectNoBorderedControls } from './helpers/themeGuards';

// Three days with a quiet day in the middle: 1 Des 2026 is a Tuesday
const THREE_DAYS: DailyBucketDto[] = [
  { date: '2026-12-01', orderCount: 2, totalRp: 100000 },
  { date: '2026-12-02', orderCount: 0, totalRp: 0 },
  { date: '2026-12-03', orderCount: 3, totalRp: 250000 },
];

function makeDays(count: number, from = '2026-12-01'): DailyBucketDto[] {
  return Array.from({ length: count }, (_unused, index) => ({
    date: shiftDateSlug(from, index),
    orderCount: index + 1,
    totalRp: (index + 1) * 10000,
  }));
}

function renderTrend(buckets: DailyBucketDto[]) {
  const from = buckets[0].date;
  const to = buckets[buckets.length - 1].date;
  return render(<DailySalesTrend buckets={buckets} from={from} to={to} />);
}

function chart(): SVGElement {
  return screen.getByRole('img') as unknown as SVGElement;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * jsdom measures nothing and has no ResizeObserver. This gives every box the width of `width`
 * and records the observers, so a test can resize the card and fire the callbacks.
 */
function stubCardWidth(initial: number) {
  const width = { current: initial };
  const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = [];
  class RecordingResizeObserver {
    private entry: { callback: ResizeObserverCallback; targets: Element[] };
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, targets: [] };
      observers.push(this.entry);
    }
    observe(target: Element) {
      this.entry.targets.push(target);
    }
    unobserve() {}
    disconnect() {
      this.entry.targets = [];
    }
  }
  vi.stubGlobal('ResizeObserver', RecordingResizeObserver);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width.current);
  return {
    resizeTo(next: number) {
      width.current = next;
      act(() => {
        for (const observer of observers) {
          if (observer.targets.length > 0) {
            observer.callback([], observer as unknown as ResizeObserver);
          }
        }
      });
    },
  };
}

/** The day and month labels under the axis, for example `1 Des`. */
function xLabels(svg: Element): string[] {
  return Array.from(svg.querySelectorAll('text'))
    .map((t) => t.textContent ?? '')
    .filter((text) => /^\d{1,2} \S+$/.test(text));
}

describe('DailySalesTrend', () => {
  it('draws one point per day, including a day with no orders, and a line through them', () => {
    const { container } = renderTrend(THREE_DAYS);

    expect(screen.getByRole('figure')).toBeInTheDocument();
    expect(screen.getByText('Total paid per day')).toBeInTheDocument();

    const svg = chart();
    const points = Array.from(svg.querySelectorAll('circle'));
    expect(points).toHaveLength(3);
    // The zero day sits on the baseline, below both neighbours (SVG y grows downwards)
    const ys = points.map((p) => Number(p.getAttribute('cy')));
    expect(ys[1]).toBeGreaterThan(ys[0]);
    expect(ys[1]).toBeGreaterThan(ys[2]);
    expect(ys[2]).toBeLessThan(ys[0]);

    const line = svg.querySelector('polyline');
    expect(line).not.toBeNull();
    expect(line?.getAttribute('points')?.trim().split(/\s+/)).toHaveLength(3);
    expect(container.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('says under the title that the total includes service charge and PB1 and that refunds stay in', () => {
    renderTrend(THREE_DAYS);

    const note = screen.getByText('Includes service charge and PB1 tax. Refunds are not subtracted.');
    expect(note.previousElementSibling).toHaveTextContent('Total paid per day');
    expect(note).toHaveClass('text-[var(--color-text-secondary)]');
  });

  it('colours the line and points through the ink token only', () => {
    const { container } = renderTrend(THREE_DAYS);

    const svg = chart();
    expect(svg.querySelector('polyline')?.getAttribute('class')).toContain(
      'stroke-[var(--color-ink)]',
    );
    expect(svg.querySelector('polyline')?.getAttribute('fill')).toBe('none');
    for (const point of svg.querySelectorAll('circle')) {
      expect(point.getAttribute('class')).toContain('fill-[var(--color-ink)]');
    }
    for (const el of svg.querySelectorAll('*')) {
      expect(el.getAttribute('fill') ?? '', el.tagName).not.toMatch(/^#/);
      expect(el.getAttribute('stroke') ?? '', el.tagName).not.toMatch(/^#/);
    }
    expectNoBorderedControls(container);
  });

  it('labels the y axis with the best total and Rp0', () => {
    renderTrend(THREE_DAYS);

    const svg = within(chart() as unknown as HTMLElement);
    expect(svg.getByText('Rp250.000')).toBeInTheDocument();
    expect(svg.getByText('Rp0')).toBeInTheDocument();
  });

  it('labels the x axis with the day and month, no year', () => {
    renderTrend(THREE_DAYS);

    expect(xLabels(chart())).toEqual(['1 Des', '2 Des', '3 Des']);
  });

  it('names the range, the total and the best day in the chart label', () => {
    renderTrend(THREE_DAYS);

    expect(chart()).toHaveAccessibleName(
      'Total paid per day. 1 Des 2026 to 3 Des 2026. Rp350.000 in total. Best day: Kam, 3 Des 2026, Rp250.000.',
    );
  });

  it('says there were no paid orders when every day is empty', () => {
    renderTrend([
      { date: '2026-12-01', orderCount: 0, totalRp: 0 },
      { date: '2026-12-02', orderCount: 0, totalRp: 0 },
    ]);

    expect(chart()).toHaveAccessibleName(
      'Total paid per day. 1 Des 2026 to 2 Des 2026. No paid orders in this range.',
    );
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
    for (const point of chart().querySelectorAll('circle')) {
      expect(Number.isFinite(Number(point.getAttribute('cy')))).toBe(true);
    }
  });

  it('keeps the table in the DOM as screen-reader-only until Show table is pressed', () => {
    renderTrend(THREE_DAYS);

    const toggle = screen.getByRole('button', { name: 'Show table' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const table = screen.getByRole('table', { hidden: true });
    expect(table.parentElement).toHaveClass('sr-only');
    expect(toggle).toHaveAttribute('aria-controls', table.parentElement?.id);

    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide table' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('table').parentElement).not.toHaveClass('sr-only');

    fireEvent.click(screen.getByRole('button', { name: 'Hide table' }));
    expect(screen.getByRole('table', { hidden: true }).parentElement).toHaveClass('sr-only');
  });

  it('lists every day with orders, total and average per order in the table', () => {
    renderTrend(THREE_DAYS);
    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));

    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Date', 'Orders', 'Total paid', 'Average paid per order']);

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    const cells = rows.map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    );
    expect(cells).toEqual([
      ['Sel, 1 Des 2026', '2', 'Rp100.000', 'Rp50.000'],
      ['Rab, 2 Des 2026', '0', 'Rp0', '-'],
      ['Kam, 3 Des 2026', '3', 'Rp250.000', 'Rp83.333'],
    ]);
  });

  it('thins the x labels to about ten and always labels the last day', () => {
    renderTrend(makeDays(31));

    const labels = xLabels(chart());
    expect(labels.length).toBeLessThanOrEqual(11);
    expect(labels.length).toBeGreaterThanOrEqual(6);
    expect(labels[0]).toBe('1 Des');
    expect(labels[labels.length - 1]).toBe('31 Des');
    // Every day is still a point and a table row
    expect(chart().querySelectorAll('circle')).toHaveLength(31);
    expect(screen.getAllByRole('row', { hidden: true })).toHaveLength(32);
  });

  it('labels every day up to ten days', () => {
    renderTrend(makeDays(10));

    expect(xLabels(chart())).toHaveLength(10);
  });

  it('does not let the second to last label crowd the last one', () => {
    renderTrend(makeDays(12));

    const labels = xLabels(chart());
    expect(labels[labels.length - 1]).toBe('12 Des');
    expect(labels).not.toContain('11 Des');
  });

  it('still draws something sensible for a single day', () => {
    const { container } = renderTrend([THREE_DAYS[0]]);

    expect(chart().querySelectorAll('circle')).toHaveLength(1);
    expect(container.textContent).not.toMatch(/NaN|Infinity/);
  });
});

describe('DailySalesTrend width', () => {
  function svgWidth(): number {
    return Number(chart().getAttribute('width'));
  }

  it('is drawn as wide as its card, at 1:1, so the plot reaches the right edge', () => {
    stubCardWidth(900);
    renderTrend(THREE_DAYS);

    const svg = chart();
    expect(svgWidth()).toBe(900);
    expect(svg.getAttribute('viewBox')).toBe(`0 0 900 ${svg.getAttribute('height')}`);
    // The baseline runs to the right padding, 24px short of the card edge
    const baseline = svg.querySelector('line');
    expect(Number(baseline?.getAttribute('x2'))).toBe(900 - 24);
    const xs = Array.from(svg.querySelectorAll('circle')).map((c) => Number(c.getAttribute('cx')));
    expect(xs[2]).toBeGreaterThan(700);
    expect(xs[2]).toBeLessThan(900 - 24);
  });

  it('follows the card when it is resized', () => {
    const card = stubCardWidth(900);
    renderTrend(THREE_DAYS);
    expect(svgWidth()).toBe(900);

    card.resizeTo(672);
    expect(svgWidth()).toBe(672);
    card.resizeTo(1200);
    expect(svgWidth()).toBe(1200);
  });

  it('keeps a readable minimum and scrolls sideways inside a card narrower than it', () => {
    stubCardWidth(320);
    renderTrend(THREE_DAYS);

    expect(svgWidth()).toBe(480);
    expect(chart().parentElement).toHaveClass('overflow-x-auto');
    expect(chart().getAttribute('class')).toContain('max-w-none');
  });

  it('falls back to a fixed width where nothing can be measured', () => {
    renderTrend(THREE_DAYS);

    expect(svgWidth()).toBe(720);
  });

  it('keeps the 13px labels at their size however wide the card is', () => {
    stubCardWidth(1200);
    renderTrend(THREE_DAYS);

    for (const text of chart().querySelectorAll('text')) {
      expect(text.getAttribute('font-size')).toBe('13');
    }
  });

  it('names more days on a wide card than on a narrow one, and always the first and the last', () => {
    const card = stubCardWidth(480);
    renderTrend(makeDays(31));
    const narrow = xLabels(chart());

    card.resizeTo(1200);
    const wide = xLabels(chart());

    expect(wide.length).toBeGreaterThan(narrow.length);
    for (const labels of [narrow, wide]) {
      expect(labels[0]).toBe('1 Des');
      expect(labels[labels.length - 1]).toBe('31 Des');
    }
    // Every day is still a point
    expect(chart().querySelectorAll('circle')).toHaveLength(31);
  });
});

describe('DailySalesTrend long ranges', () => {
  it(`still draws a range of ${MAX_TREND_DAYS} days`, () => {
    renderTrend(makeDays(MAX_TREND_DAYS));

    expect(chart().querySelectorAll('circle')).toHaveLength(MAX_TREND_DAYS);
    expect(screen.queryByText(/Pick a shorter range/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it(`says to pick a shorter range instead of drawing more than ${MAX_TREND_DAYS} days`, () => {
    renderTrend(makeDays(MAX_TREND_DAYS + 1));

    expect(screen.getByText('Total paid per day')).toBeInTheDocument();
    expect(
      screen.getByText('The daily trend shows ranges up to 366 days. Pick a shorter range.'),
    ).toBeInTheDocument();
    // No chart, no table and no table toggle
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(document.querySelector('svg')).toBeNull();
  });
});
