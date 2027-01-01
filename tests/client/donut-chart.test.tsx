import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DonutChart, type DonutSlice } from '../../src/client/features/admin/DonutChart';
import { CHART_SERIES_COLORS } from '../../src/client/features/admin/chartColors';
import { expectNoBorderedControls } from './helpers/themeGuards';

const SLICES: DonutSlice[] = [
  { key: 'dine-in', label: 'Dine in', valueRp: 60000, previousRp: 50000, color: CHART_SERIES_COLORS[0] },
  { key: 'takeaway', label: 'Takeaway', valueRp: 30000, previousRp: 40000, color: CHART_SERIES_COLORS[1] },
  { key: 'delivery', label: 'Delivery', valueRp: 10000, previousRp: 0, color: CHART_SERIES_COLORS[2] },
];

function renderDonut(slices: DonutSlice[] = SLICES, showPrevious = true) {
  return render(
    <DonutChart
      ariaTitle="Sales by order type"
      centerLabel="Total paid"
      slices={slices}
      showPrevious={showPrevious}
    />,
  );
}

function chart(): SVGElement {
  return screen.getByRole('img') as unknown as SVGElement;
}

function legendRows(): string[][] {
  return within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent ?? ''),
    );
}

describe('DonutChart', () => {
  it('is an image named after the chart and its total', () => {
    renderDonut();

    const label = chart().getAttribute('aria-label') ?? '';
    expect(label).toContain('Sales by order type');
    expect(label).toContain('Rp100.000');
  });

  it('draws one path per slice, filled with the slice colour', () => {
    renderDonut();

    const paths = Array.from(chart().querySelectorAll('path'));
    expect(paths).toHaveLength(3);
    expect(paths.map((path) => path.getAttribute('fill'))).toEqual([
      'var(--color-chart-1)',
      'var(--color-chart-2)',
      'var(--color-chart-3)',
    ]);
    // A 2px surface line between neighbouring slices
    for (const path of paths) {
      expect(path.getAttribute('class')).toContain('stroke-[var(--color-surface)]');
      expect(path.getAttribute('stroke-width')).toBe('2');
    }
  });

  it('starts at the top and spans the slices in proportion', () => {
    renderDonut();

    const [dineIn] = Array.from(chart().querySelectorAll('path'));
    // Outer arc of the first slice (60%) starts straight up, at the top of the ring
    expect(dineIn.getAttribute('d')).toMatch(/^M90 2A88 88 0 1 1 /);
  });

  it('shows the label and the total in the centre', () => {
    renderDonut();

    const svg = within(chart() as unknown as HTMLElement);
    expect(svg.getByText('Total paid')).toBeInTheDocument();
    expect(svg.getByText('Rp100.000')).toBeInTheDocument();
  });

  it('lists every slice with its amount, share and change against the previous period', () => {
    renderDonut();

    expect(
      within(screen.getByRole('table'))
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Name', 'Amount', 'Share of sales', 'vs previous period']);
    expect(legendRows()).toEqual([
      ['Dine in', 'Rp60.000', '60%', '+20%'],
      ['Takeaway', 'Rp30.000', '30%', '-25%'],
      ['Delivery', 'Rp10.000', '10%', 'New'],
    ]);
  });

  it('draws the change as an arrow plus the signed text, coloured by direction', () => {
    renderDonut();

    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    const changeCell = (index: number) => within(rows[index]).getAllByRole('cell')[3];

    expect(changeCell(0).querySelector('svg')).not.toBeNull();
    expect(changeCell(0).querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(changeCell(0).innerHTML).toContain('text-[var(--color-status-online-text)]');
    expect(changeCell(1).querySelector('svg')).not.toBeNull();
    expect(changeCell(1).innerHTML).toContain('text-[var(--color-destructive-text)]');
    // "New" has no percentage and no arrow
    expect(changeCell(2).querySelector('svg')).toBeNull();
    expect(changeCell(2).innerHTML).toContain('text-[var(--color-text-secondary)]');
  });

  it('shows one decimal in a share that is not a whole number', () => {
    renderDonut([
      { key: 'a', label: 'Coffee', valueRp: 1, color: CHART_SERIES_COLORS[0] },
      { key: 'b', label: 'Tea', valueRp: 2, color: CHART_SERIES_COLORS[1] },
    ], false);

    expect(legendRows().map((cells) => cells[2])).toEqual(['33,3%', '66,7%']);
  });

  it('scrolls the legend table inside its own box, so a narrow card never clips or overflows it', () => {
    renderDonut();

    // The box that holds the table is the scroller, the same way the report tables are wrapped;
    // without it the table spills past the card when the card is narrower than its columns
    const box = screen.getByRole('table').parentElement as HTMLElement;
    expect(box).toHaveClass('overflow-x-auto');
    // It keeps its room beside the ring (16rem) and still grows to fill the row
    expect(box).toHaveClass('min-w-[16rem]', 'flex-1');
    // The ring is not inside the scroller
    expect(box).not.toContainElement(chart() as unknown as HTMLElement);
  });

  it('puts the legend under the ring when stacked, full width and still scrolling in its own box', () => {
    render(
      <DonutChart
        ariaTitle="Menu sold by category"
        centerLabel="Item sales"
        slices={SLICES}
        showPrevious
        stacked
      />,
    );

    const box = screen.getByRole('table').parentElement as HTMLElement;
    expect(box).toHaveClass('w-full', 'overflow-x-auto');
    expect(box).not.toHaveClass('min-w-[16rem]');
    // Ring and legend sit in one column, not a wrapping row
    expect(box.parentElement).toHaveClass('flex-col');
    expect(box.parentElement).not.toHaveClass('flex-wrap');
  });

  it('drops the previous period column when there is nothing to compare with', () => {
    renderDonut(SLICES, false);

    expect(screen.queryByText('vs previous period')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('table'))
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Name', 'Amount', 'Share of sales']);
    expect(legendRows()).toEqual([
      ['Dine in', 'Rp60.000', '60%'],
      ['Takeaway', 'Rp30.000', '30%'],
      ['Delivery', 'Rp10.000', '10%'],
    ]);
  });

  it('draws no path for a slice of 0 but keeps its legend row with a dash for the share', () => {
    renderDonut([
      { key: 'dine-in', label: 'Dine in', valueRp: 60000, previousRp: 50000, color: CHART_SERIES_COLORS[0] },
      { key: 'takeaway', label: 'Takeaway', valueRp: 0, previousRp: 0, color: CHART_SERIES_COLORS[1] },
    ]);

    expect(chart().querySelectorAll('path')).toHaveLength(1);
    expect(legendRows()).toEqual([
      ['Dine in', 'Rp60.000', '100%', '+20%'],
      // Both periods are 0: nothing to compare, so the change is a dash too
      ['Takeaway', 'Rp0', '-', '-'],
    ]);
  });

  it('treats a missing previous amount as 0', () => {
    renderDonut([
      { key: 'a', label: 'Coffee', valueRp: 5000, color: CHART_SERIES_COLORS[0] },
    ]);

    expect(legendRows()).toEqual([['Coffee', 'Rp5.000', '100%', 'New']]);
  });

  it('keeps a slice with a net refund in the legend but out of the ring and the shares', () => {
    renderDonut([
      { key: 'a', label: 'Coffee', valueRp: 50000, previousRp: 50000, color: CHART_SERIES_COLORS[0] },
      { key: 'b', label: 'Tea', valueRp: -4000, previousRp: 0, color: CHART_SERIES_COLORS[1] },
    ]);

    expect(chart().querySelectorAll('path')).toHaveLength(1);
    expect(chart().getAttribute('aria-label')).toContain('Rp50.000');
    expect(legendRows()).toEqual([
      ['Coffee', 'Rp50.000', '100%', '0%'],
      ['Tea', '-Rp4.000', '-', '-'],
    ]);
  });

  it('draws a single slice as a whole ring without NaN', () => {
    const { container } = renderDonut([
      { key: 'a', label: 'Coffee', valueRp: 50000, previousRp: 40000, color: CHART_SERIES_COLORS[0] },
    ]);

    const paths = chart().querySelectorAll('path');
    expect(paths).toHaveLength(1);
    expect(paths[0].getAttribute('d')).not.toMatch(/NaN|Infinity/);
    expect(paths[0].getAttribute('fill-rule')).toBe('evenodd');
    expect(container.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('says there are no sales, and draws no chart, when every slice is 0', () => {
    const { container } = renderDonut([
      { key: 'a', label: 'Coffee', valueRp: 0, previousRp: 0, color: CHART_SERIES_COLORS[0] },
      { key: 'b', label: 'Tea', valueRp: 0, previousRp: 10000, color: CHART_SERIES_COLORS[1] },
    ]);

    expect(screen.getByText('No sales in this date range.')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says there are no sales when there are no slices at all', () => {
    const { container } = renderDonut([]);

    expect(screen.getByText('No sales in this date range.')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('shows the label, amount and share of a slice in a tooltip on hover and on focus', () => {
    renderDonut();
    const [dineIn, takeaway] = Array.from(chart().querySelectorAll('path'));

    expect(dineIn).toHaveAttribute('tabindex', '0');
    expect(dineIn).toHaveAttribute('aria-label', 'Dine in: Rp60.000 (60%)');

    fireEvent.mouseEnter(dineIn);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dine in: Rp60.000 (60%)');
    fireEvent.mouseLeave(dineIn);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.focus(takeaway);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Takeaway: Rp30.000 (30%)');
    fireEvent.blur(takeaway);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('colours text and lines through tokens only', () => {
    const { container } = renderDonut();

    for (const el of chart().querySelectorAll('*')) {
      expect(el.getAttribute('fill') ?? '', el.tagName).not.toMatch(/^#/);
      expect(el.getAttribute('stroke') ?? '', el.tagName).not.toMatch(/^#/);
    }
    expect(container.innerHTML).not.toMatch(/\[#[0-9a-fA-F]{3,6}\]/);
    expectNoBorderedControls(container);
  });
});
