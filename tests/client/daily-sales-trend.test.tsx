import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { CHART_PREVIOUS_COLOR } from '../../src/client/features/admin/chartColors';
import {
  DailySalesTrend,
  MAX_TREND_DAYS,
  type DailySalesTrendProps,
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

// A week against the week before it: 22 Des 2026 is a Tuesday, and so is 15 Des 2026
const CURRENT_WEEK: DailyBucketDto[] = weekOf('2026-12-22', [
  3574120, 2000000, 1500000, 2800000, 3100000, 4100000, 3900000,
]);
const PREVIOUS_WEEK: DailyBucketDto[] = weekOf('2026-12-15', [
  2709890, 2600000, 1900000, 3300000, 5250000, 2200000, 2400000,
]);

function weekOf(from: string, totals: number[]): DailyBucketDto[] {
  return totals.map((totalRp, index) => ({
    date: shiftDateSlug(from, index),
    orderCount: index + 1,
    totalRp,
  }));
}

const PREVIOUS_WEEK_PROP = { buckets: PREVIOUS_WEEK, from: '2026-12-15', to: '2026-12-21' };

/** `extra` is spread as it is, so a test can leave `previous` out altogether. */
function renderWith(extra: Partial<DailySalesTrendProps>, current: DailyBucketDto[] = CURRENT_WEEK) {
  return render(
    <DailySalesTrend
      buckets={current}
      from={current[0].date}
      to={current[current.length - 1].date}
      {...extra}
    />,
  );
}

function renderCompared(
  previous: DailySalesTrendProps['previous'] = PREVIOUS_WEEK_PROP,
  current: DailyBucketDto[] = CURRENT_WEEK,
) {
  return renderWith({ previous }, current);
}

/** The dashed line of the previous period. */
function previousLine(): SVGElement | null {
  return chart().querySelector('polyline[stroke-dasharray]');
}

/** The hollow points of the previous period. */
function previousPoints(): SVGCircleElement[] {
  return Array.from(chart().querySelectorAll<SVGCircleElement>('circle[data-part="previous-point"]'));
}

/** The points of the current period (the ink ones). */
function currentPoints(): SVGCircleElement[] {
  return Array.from(chart().querySelectorAll<SVGCircleElement>('circle:not([data-part])'));
}

/** The focusable hover columns, one per day. */
function dayColumns(): SVGGElement[] {
  return Array.from(chart().querySelectorAll<SVGGElement>('g[tabindex="0"]'));
}

function hitRect(column: Element): SVGRectElement {
  return column.querySelector('rect') as SVGRectElement;
}

describe('DailySalesTrend with a previous period', () => {
  it('draws the previous period as a dashed 2px line in the previous colour, with hollow points', () => {
    renderCompared();

    const line = previousLine();
    expect(line).not.toBeNull();
    expect(line?.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(line?.getAttribute('stroke')).toBe(CHART_PREVIOUS_COLOR);
    expect(line?.getAttribute('stroke-width')).toBe('2');
    expect(line?.getAttribute('fill')).toBe('none');
    expect(line?.getAttribute('points')?.trim().split(/\s+/)).toHaveLength(7);

    const hollow = previousPoints();
    expect(hollow).toHaveLength(7);
    for (const point of hollow) {
      expect(point.getAttribute('stroke')).toBe(CHART_PREVIOUS_COLOR);
      expect(point.getAttribute('class')).toContain('fill-[var(--color-surface)]');
      expect(point.getAttribute('class')).not.toContain('fill-[var(--color-ink)]');
    }
  });

  it('keeps the current period as the solid ink line and points, on top of the previous one', () => {
    renderCompared();

    const lines = Array.from(chart().querySelectorAll('polyline'));
    expect(lines).toHaveLength(2);
    const solid = lines.find((line) => !line.hasAttribute('stroke-dasharray'));
    expect(solid?.getAttribute('class')).toContain('stroke-[var(--color-ink)]');
    expect(lines.indexOf(solid as SVGPolylineElement)).toBe(1);
    expect(currentPoints()).toHaveLength(7);
    for (const point of currentPoints()) {
      expect(point.getAttribute('class')).toContain('fill-[var(--color-ink)]');
    }
  });

  it('names both periods in a legend', () => {
    renderCompared();

    expect(screen.getByText('This period (22 Des 2026 to 28 Des 2026)')).toBeInTheDocument();
    expect(screen.getByText('Previous period (15 Des 2026 to 21 Des 2026)')).toBeInTheDocument();
  });

  it('draws both series on one scale: the y axis tops out at the larger maximum', () => {
    renderCompared();

    const svg = within(chart() as unknown as HTMLElement);
    expect(svg.getByText('Rp5.250.000')).toBeInTheDocument();
    expect(svg.queryByText('Rp4.100.000')).not.toBeInTheDocument();
    // The highest previous point is at the top of the plot, the highest current one below it
    const topOfPlot = 24;
    expect(Math.min(...previousPoints().map((p) => Number(p.getAttribute('cy'))))).toBe(topOfPlot);
    expect(Math.min(...currentPoints().map((p) => Number(p.getAttribute('cy'))))).toBeGreaterThan(
      topOfPlot,
    );
  });

  it('lines the previous days up with the current days by index', () => {
    renderCompared();

    const currentXs = currentPoints().map((p) => p.getAttribute('cx'));
    const previousXs = previousPoints().map((p) => p.getAttribute('cx'));
    expect(previousXs).toEqual(currentXs);
  });

  it('adds a Previous period column to the table, aligned by day', () => {
    renderCompared();
    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));

    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Date', 'Orders', 'Total paid', 'Average paid per order', 'Previous period']);

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(7);
    const previousCells = rows.map((row) => {
      const cells = within(row).getAllByRole('cell');
      return cells[cells.length - 1].textContent;
    });
    expect(previousCells[0]).toBe('Sel, 15 Des 2026: Rp2.709.890');
    expect(previousCells[6]).toBe('Sen, 21 Des 2026: Rp2.400.000');
    expect(within(rows[0]).getAllByRole('cell')[0]).toHaveTextContent('Sel, 22 Des 2026');
  });

  it('shows both days, both totals and the change in a tooltip when a day is hovered', () => {
    renderCompared();
    const [first, second] = dayColumns();

    fireEvent.mouseEnter(first);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Sel, 22 Des 2026: Rp3.574.120');
    expect(tooltip).toHaveTextContent('Sel, 15 Des 2026: Rp2.709.890 (+32%)');
    fireEvent.mouseLeave(first);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(second);
    // A drop reads with its minus sign: 2.000.000 against 2.600.000
    expect(screen.getByRole('tooltip')).toHaveTextContent('Rab, 23 Des 2026: Rp2.000.000');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Rab, 16 Des 2026: Rp2.600.000 (-23%)');
  });

  it('gives a focused day the same tooltip, and reads it as sentences', () => {
    renderCompared();
    const [first] = dayColumns();

    expect(first).toHaveAttribute(
      'aria-label',
      'Sel, 22 Des 2026: Rp3.574.120. Sel, 15 Des 2026: Rp2.709.890 (+32%)',
    );
    fireEvent.focus(first);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Sel, 15 Des 2026: Rp2.709.890 (+32%)');
    fireEvent.blur(first);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('draws the tooltip outside the scrolling box, so the box does not clip it', () => {
    renderCompared();

    fireEvent.mouseEnter(dayColumns()[0]);
    expect(screen.getByRole('tooltip').closest('.overflow-x-auto')).toBeNull();
  });

  it('says New when the previous day had no sales, and leaves out a change between two empty days', () => {
    const previous = weekOf('2026-12-15', [0, 0, 1900000, 3300000, 5250000, 2200000, 2400000]);
    const current = weekOf('2026-12-22', [3574120, 0, 1500000, 2800000, 3100000, 4100000, 3900000]);
    renderCompared({ buckets: previous, from: '2026-12-15', to: '2026-12-21' }, current);
    const [first, second] = dayColumns();

    fireEvent.mouseEnter(first);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Sel, 15 Des 2026: Rp0 (New)');
    fireEvent.mouseLeave(first);

    fireEvent.mouseEnter(second);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Rab, 16 Des 2026: Rp0');
    expect(screen.getByRole('tooltip')).not.toHaveTextContent('Rab, 16 Des 2026: Rp0 (');
  });

  it('draws a point only where the previous period has a day at that index', () => {
    const shorter = PREVIOUS_WEEK.slice(0, 4);
    renderCompared({ buckets: shorter, from: '2026-12-15', to: '2026-12-18' });

    expect(previousPoints()).toHaveLength(4);
    expect(previousLine()?.getAttribute('points')?.trim().split(/\s+/)).toHaveLength(4);
    expect(currentPoints()).toHaveLength(7);

    // A day without a previous day names only itself in its tooltip
    fireEvent.mouseEnter(dayColumns()[5]);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Min, 27 Des 2026: Rp4.100.000');
    expect(tooltip).not.toHaveTextContent('Des 2026: Rp2.200.000');
    expect(tooltip.textContent).not.toContain('(');
    expect(tooltip.textContent).not.toMatch(/NaN|undefined/);

    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    const previousCells = rows.map((row) => {
      const cells = within(row).getAllByRole('cell');
      return cells[cells.length - 1].textContent;
    });
    expect(previousCells).toEqual([
      'Sel, 15 Des 2026: Rp2.709.890',
      'Rab, 16 Des 2026: Rp2.600.000',
      'Kam, 17 Des 2026: Rp1.900.000',
      'Jum, 18 Des 2026: Rp3.300.000',
      '-',
      '-',
      '-',
    ]);
  });

  it('ignores previous days beyond the current range', () => {
    const longer = weekOf('2026-12-15', [1, 2, 3, 4, 5, 6, 7, 99000000, 99000000]);
    renderCompared({ buckets: longer, from: '2026-12-15', to: '2026-12-23' });

    expect(previousPoints()).toHaveLength(7);
    expect(within(chart() as unknown as HTMLElement).queryByText('Rp99.000.000')).not.toBeInTheDocument();
    expect(dayColumns()).toHaveLength(7);
  });

  it('names the previous period total in the chart label', () => {
    renderCompared();

    expect(chart()).toHaveAccessibleName(
      'Total paid per day. 22 Des 2026 to 28 Des 2026. Rp20.974.120 in total. Best day: Min, 27 Des 2026, Rp4.100.000. ' +
        'Previous period: 15 Des 2026 to 21 Des 2026, Rp20.359.890 in total.',
    );
  });

  it('still names no best day when only the previous period had sales', () => {
    const empty = weekOf('2026-12-22', [0, 0, 0, 0, 0, 0, 0]);
    renderCompared(PREVIOUS_WEEK_PROP, empty);

    expect(chart().getAttribute('aria-label')).toContain('No paid orders in this range.');
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('colours through tokens only and keeps the theme guard happy', () => {
    const { container } = renderCompared();

    for (const el of chart().querySelectorAll('*')) {
      expect(el.getAttribute('fill') ?? '', el.tagName).not.toMatch(/^#/);
      expect(el.getAttribute('stroke') ?? '', el.tagName).not.toMatch(/^#/);
    }
    expectNoBorderedControls(container);
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});

describe('DailySalesTrend hover columns', () => {
  it('gives every day a full-height column, at least 48px wide when the card has room', () => {
    stubCardWidth(900);
    renderCompared();

    const columns = dayColumns();
    expect(columns).toHaveLength(7);
    const height = Number(chart().getAttribute('height'));
    for (const column of columns) {
      const rect = hitRect(column);
      expect(Number(rect.getAttribute('y'))).toBe(0);
      expect(Number(rect.getAttribute('height'))).toBe(height);
      expect(Number(rect.getAttribute('width'))).toBeGreaterThanOrEqual(48);
    }
  });

  it('keeps a week at 48px or more even on the narrowest card', () => {
    stubCardWidth(320);
    renderCompared();

    for (const column of dayColumns()) {
      expect(Number(hitRect(column).getAttribute('width'))).toBeGreaterThanOrEqual(48);
    }
  });

  it('centres each column on its day', () => {
    renderCompared();

    const xs = currentPoints().map((p) => Number(p.getAttribute('cx')));
    dayColumns().forEach((column, index) => {
      const rect = hitRect(column);
      const middle = Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) / 2;
      expect(middle).toBeCloseTo(xs[index], 0);
    });
  });

  it.each([7, 31, 120, MAX_TREND_DAYS])(
    'tiles the plot with no gaps for %i days, from the axis to the right padding',
    (days) => {
      stubCardWidth(900);
      const current = makeDays(days, '2026-01-01');
      const previous = makeDays(days, '2025-01-01');
      renderCompared({ buckets: previous, from: '2025-01-01', to: previous[days - 1].date }, current);

      const rects = dayColumns().map(hitRect);
      expect(rects).toHaveLength(days);
      expect(Number(rects[0].getAttribute('x'))).toBe(96);
      for (let i = 1; i < days; i++) {
        const end = Number(rects[i - 1].getAttribute('x')) + Number(rects[i - 1].getAttribute('width'));
        expect(Number(rects[i].getAttribute('x'))).toBeCloseTo(end, 1);
      }
      const last = rects[days - 1];
      expect(Number(last.getAttribute('x')) + Number(last.getAttribute('width'))).toBeCloseTo(
        900 - 24,
        1,
      );
      expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
    },
  );

  it('shows a guide line under the pointer and keeps the lines and points visible', () => {
    renderCompared();

    const column = dayColumns()[0];
    const guide = column.querySelector('line');
    expect(guide?.getAttribute('class')).toContain('group-hover:stroke-[var(--color-border-input)]');
    // The columns come last, so they catch the pointer above the lines and points
    expect(column.parentElement?.lastElementChild).toBe(dayColumns()[6]);
  });
});

describe('DailySalesTrend without a previous period', () => {
  const withoutPrevious: [string, DailySalesTrendProps['previous']][] = [
    ['absent', undefined],
    ['null', null],
    ['empty', { buckets: [], from: '2026-12-15', to: '2026-12-21' }],
  ];

  /** The markup without the generated ids, which differ from one render to the next. */
  function markup(container: HTMLElement): string {
    return container.innerHTML.replace(/ (?:id|aria-controls)="[^"]*"/g, '');
  }

  it.each(withoutPrevious)('draws exactly what it drew before when previous is %s', (_name, previous) => {
    const before = renderWith({});
    const beforeMarkup = markup(before.container);
    before.unmount();

    const { container } = renderWith(previous === undefined ? {} : { previous });
    expect(markup(container)).toBe(beforeMarkup);
    expect(previousLine()).toBeNull();
    expect(previousPoints()).toHaveLength(0);
    expect(dayColumns()).toHaveLength(0);
    expect(screen.queryByText(/This period/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Previous period/)).not.toBeInTheDocument();
    expect(chart()).toHaveAccessibleName(
      'Total paid per day. 22 Des 2026 to 28 Des 2026. Rp20.974.120 in total. Best day: Min, 27 Des 2026, Rp4.100.000.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));
    expect(
      within(screen.getByRole('table'))
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Date', 'Orders', 'Total paid', 'Average paid per order']);
  });

  it('keeps the y axis at the current maximum', () => {
    renderWith({ previous: null });

    expect(within(chart() as unknown as HTMLElement).getByText('Rp4.100.000')).toBeInTheDocument();
  });

  it('still says to pick a shorter range for more than 366 days, whatever the previous period', () => {
    const current = makeDays(MAX_TREND_DAYS + 1);
    renderCompared(
      { buckets: makeDays(MAX_TREND_DAYS + 1, '2025-01-01'), from: '2025-01-01', to: '2026-01-01' },
      current,
    );

    expect(
      screen.getByText('The daily trend shows ranges up to 366 days. Pick a shorter range.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
