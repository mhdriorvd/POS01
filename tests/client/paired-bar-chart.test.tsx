import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  PairedBarChart,
  type PairedBarRow,
} from '../../src/client/features/admin/PairedBarChart';
import { CHART_PREVIOUS_COLOR } from '../../src/client/features/admin/chartColors';
import { expectNoBorderedControls } from './helpers/themeGuards';

const ROWS: PairedBarRow[] = [
  { key: 'qris', label: 'Cashier QRIS', currentRp: 10386505, previousRp: 8458845 },
  { key: 'cash', label: 'Cash', currentRp: 8497855, previousRp: 8020915 },
  { key: 'card', label: 'Debit/credit card', currentRp: 2118875, previousRp: 2707980 },
];

function renderBars(rows: PairedBarRow[] = ROWS) {
  return render(
    <PairedBarChart
      ariaTitle="Payment methods"
      rows={rows}
      currentLabel="22 Des - 28 Des"
      previousLabel="15 Des - 21 Des"
    />,
  );
}

function chart(): SVGElement {
  return screen.getByRole('img') as unknown as SVGElement;
}

/** The focusable row groups, in order. */
function rowElements(): SVGGElement[] {
  return Array.from(chart().querySelectorAll<SVGGElement>('g[tabindex="0"]'));
}

function part(row: Element, name: string): SVGElement | null {
  return row.querySelector<SVGElement>(`[data-part="${name}"]`);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PairedBarChart', () => {
  it('draws, for each row, the label, a current bar, a previous bar, the current value and the change', () => {
    renderBars();

    const rows = rowElements();
    expect(rows).toHaveLength(3);
    const first = within(rows[0] as unknown as HTMLElement);
    expect(first.getByText('Cashier QRIS')).toBeInTheDocument();
    expect(first.getByText('Rp10.386.505')).toBeInTheDocument();
    expect(first.getByText('+23%')).toBeInTheDocument();
    expect(part(rows[0], 'current-bar')).not.toBeNull();
    expect(part(rows[0], 'previous-bar')).not.toBeNull();

    expect(within(rows[1] as unknown as HTMLElement).getByText('+6%')).toBeInTheDocument();
    expect(within(rows[2] as unknown as HTMLElement).getByText('-22%')).toBeInTheDocument();
  });

  it('names the chart, the rows and both values in the image label', () => {
    renderBars();

    const label = chart().getAttribute('aria-label') ?? '';
    expect(label).toContain('Payment methods');
    expect(label).toContain('Cashier QRIS Rp10.386.505, previous Rp8.458.845');
    expect(label).toContain('Cash Rp8.497.855, previous Rp8.020.915');
  });

  it('draws the current bar in ink, 14px tall, and the previous bar in the previous colour, 10px tall', () => {
    renderBars();

    const [row] = rowElements();
    const current = part(row, 'current-bar');
    const previous = part(row, 'previous-bar');
    expect(current?.getAttribute('class')).toContain('fill-[var(--color-ink)]');
    expect(current?.getAttribute('height')).toBe('14');
    expect(current?.getAttribute('rx')).toBe('4');
    expect(previous?.getAttribute('fill')).toBe(CHART_PREVIOUS_COLOR);
    expect(previous?.getAttribute('height')).toBe('10');
  });

  it('scales every bar against the longest one, so the biggest current value is the widest bar', () => {
    renderBars();

    const widths = rowElements().map((row) => ({
      current: Number(part(row, 'current-bar')?.getAttribute('width')),
      previous: Number(part(row, 'previous-bar')?.getAttribute('width')),
    }));
    expect(widths[0].current).toBeGreaterThan(widths[1].current);
    expect(widths[1].current).toBeGreaterThan(widths[2].current);
    expect(widths[0].current).toBeGreaterThan(widths[0].previous);
    // A falling row: the previous bar is the longer one
    expect(widths[2].previous).toBeGreaterThan(widths[2].current);
    // Bar lengths follow the amounts: 8.497.855 / 10.386.505 of the longest bar
    expect(widths[1].current / widths[0].current).toBeCloseTo(8497855 / 10386505, 1);
  });

  it('draws no previous bar and no change when there is no previous value', () => {
    renderBars([
      { key: 'qris', label: 'Cashier QRIS', currentRp: 10386505, previousRp: null },
    ]);

    const [row] = rowElements();
    expect(part(row, 'current-bar')).not.toBeNull();
    expect(part(row, 'previous-bar')).toBeNull();
    expect(row.textContent).toBe('Cashier QRISRp10.386.505');
    expect(row.querySelector('svg')).toBeNull();
  });

  it('says New when the previous value is 0 and there are sales now', () => {
    renderBars([{ key: 'new', label: 'GoFood', currentRp: 500000, previousRp: 0 }]);

    const [row] = rowElements();
    expect(within(row as unknown as HTMLElement).getByText('New')).toBeInTheDocument();
    // The previous bar exists but has no length
    expect(part(row, 'previous-bar')?.getAttribute('width')).toBe('0');
  });

  it('shows a dash when both periods are 0', () => {
    renderBars([
      { key: 'idle', label: 'GoFood', currentRp: 0, previousRp: 0 },
      { key: 'busy', label: 'Cash', currentRp: 5000, previousRp: 4000 },
    ]);

    const [idle] = rowElements();
    expect(idle.textContent).toBe('GoFoodRp0-');
    expect(part(idle, 'current-bar')?.getAttribute('width')).toBe('0');
  });

  it('draws a negative current value as a bar of width 0 with the signed amount', () => {
    renderBars([
      { key: 'refund', label: 'Bank transfer', currentRp: -22000, previousRp: 10000 },
      { key: 'cash', label: 'Cash', currentRp: 50000, previousRp: 40000 },
    ]);

    const [refund] = rowElements();
    expect(part(refund, 'current-bar')?.getAttribute('width')).toBe('0');
    expect(within(refund as unknown as HTMLElement).getByText('-Rp22.000')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('colours a rise green, a fall red and a missing percentage grey, with an arrow for rises and falls', () => {
    renderBars([
      { key: 'up', label: 'Up', currentRp: 120, previousRp: 100 },
      { key: 'down', label: 'Down', currentRp: 80, previousRp: 100 },
      { key: 'same', label: 'Same', currentRp: 100, previousRp: 100 },
      { key: 'new', label: 'New one', currentRp: 100, previousRp: 0 },
    ]);

    const [up, down, same, fresh] = rowElements();
    const changeGroup = (row: Element) => part(row, 'change');
    expect(changeGroup(up)?.getAttribute('class')).toContain('text-[var(--color-status-online-text)]');
    expect(changeGroup(up)?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(changeGroup(down)?.getAttribute('class')).toContain('text-[var(--color-destructive-text)]');
    expect(changeGroup(down)?.querySelector('svg')).not.toBeNull();
    expect(changeGroup(same)?.getAttribute('class')).toContain('text-[var(--color-text-secondary)]');
    expect(changeGroup(same)?.querySelector('svg')).toBeNull();
    expect(changeGroup(fresh)?.getAttribute('class')).toContain('text-[var(--color-text-secondary)]');
    expect(changeGroup(fresh)?.querySelector('svg')).toBeNull();
  });

  it('shows what the two bars stand for in a legend', () => {
    renderBars();

    expect(screen.getByText('22 Des - 28 Des')).toBeInTheDocument();
    expect(screen.getByText('15 Des - 21 Des')).toBeInTheDocument();
  });

  it('gives every row at least 48px, so it is a comfortable target', () => {
    renderBars();

    const rows = rowElements();
    for (const row of rows) {
      expect(Number(part(row, 'row-hit')?.getAttribute('height'))).toBeGreaterThanOrEqual(48);
    }
    expect(Number(chart().getAttribute('height'))).toBeGreaterThanOrEqual(48 * rows.length);
  });

  it('shows both periods in a tooltip when a row is hovered or focused', () => {
    renderBars();
    const [qris, cash] = rowElements();

    expect(qris).toHaveAttribute('aria-label');
    fireEvent.mouseEnter(qris);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Cashier QRIS');
    expect(tooltip).toHaveTextContent('22 Des - 28 Des: Rp10.386.505');
    expect(tooltip).toHaveTextContent('15 Des - 21 Des: Rp8.458.845');
    expect(tooltip).toHaveTextContent('+23%');
    fireEvent.mouseLeave(qris);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.focus(cash);
    expect(screen.getByRole('tooltip')).toHaveTextContent('15 Des - 21 Des: Rp8.020.915');
    fireEvent.blur(cash);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('leaves the previous period out of the tooltip when the row has none', () => {
    renderBars([{ key: 'qris', label: 'Cashier QRIS', currentRp: 10386505, previousRp: null }]);

    fireEvent.mouseEnter(rowElements()[0]);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('22 Des - 28 Des: Rp10.386.505');
    expect(tooltip).not.toHaveTextContent('15 Des - 21 Des');
  });

  it('draws the tooltip outside the scrolling box, so the box does not clip it', () => {
    renderBars();

    fireEvent.mouseEnter(rowElements()[0]);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.closest('.overflow-x-auto')).toBeNull();
  });

  it('says there are no sales, and draws no chart, when there are no rows', () => {
    const { container } = renderBars([]);

    expect(screen.getByText('No sales in this date range.')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('never prints NaN or Infinity, even when every value is 0', () => {
    const { container } = renderBars([
      { key: 'a', label: 'Cash', currentRp: 0, previousRp: 0 },
      { key: 'b', label: 'QRIS', currentRp: 0, previousRp: null },
    ]);

    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it('colours through tokens only', () => {
    const { container } = renderBars();

    for (const el of chart().querySelectorAll('*')) {
      expect(el.getAttribute('fill') ?? '', el.tagName).not.toMatch(/^#/);
      expect(el.getAttribute('stroke') ?? '', el.tagName).not.toMatch(/^#/);
    }
    expect(container.innerHTML).not.toMatch(/\[#[0-9a-fA-F]{3,6}\]/);
    expectNoBorderedControls(container);
  });

  it('keeps the 13px text size however wide the card is', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    renderBars();

    for (const text of chart().querySelectorAll('text')) {
      expect(text.getAttribute('font-size')).toBe('13');
    }
  });
});

describe('PairedBarChart width', () => {
  function svgWidth(): number {
    return Number(chart().getAttribute('width'));
  }

  it('is drawn as wide as its card, at 1:1', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
    renderBars();

    expect(svgWidth()).toBe(900);
    expect(chart().getAttribute('viewBox')).toBe(`0 0 900 ${chart().getAttribute('height')}`);
  });

  it('keeps a readable minimum and scrolls sideways inside a card narrower than it', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(320);
    renderBars();

    expect(svgWidth()).toBe(520);
    expect(chart().parentElement).toHaveClass('overflow-x-auto');
    expect(chart().getAttribute('class')).toContain('max-w-none');
  });

  it('falls back to a fixed width where nothing can be measured', () => {
    renderBars();

    expect(svgWidth()).toBe(720);
  });

  it('never lets a bar or its value run past the card', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
    renderBars();

    for (const row of rowElements()) {
      const bar = part(row, 'current-bar');
      const value = part(row, 'value');
      const barEnd = Number(bar?.getAttribute('x')) + Number(bar?.getAttribute('width'));
      expect(barEnd).toBeLessThan(900);
      // The value starts after the bar, and the change column starts after the value
      expect(Number(value?.getAttribute('x'))).toBeGreaterThan(barEnd);
      const changeText = part(row, 'change')?.querySelector('text');
      expect(Number(value?.getAttribute('x'))).toBeLessThan(Number(changeText?.getAttribute('x')));
    }
  });

  it('shortens a very long label with an ellipsis and keeps the full name in the tooltip', () => {
    renderBars([
      {
        key: 'long',
        label: 'A very long payment method name that cannot fit',
        currentRp: 10000,
        previousRp: 9000,
      },
    ]);

    const [row] = rowElements();
    const shown = part(row, 'label')?.textContent ?? '';
    expect(shown.endsWith('\u2026')).toBe(true);
    expect(shown.length).toBeLessThan('A very long payment method name that cannot fit'.length);
    fireEvent.mouseEnter(row);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'A very long payment method name that cannot fit',
    );
  });
});
