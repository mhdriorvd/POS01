import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { SalesHeadline } from '../../src/client/features/admin/SalesHeadline';

const LABEL = 'Rab, 30 Des 2026';

function figure(name: string): HTMLElement {
  const term = screen.getByText(name);
  const card = term.closest('div');
  expect(card).not.toBeNull();
  return card as HTMLElement;
}

describe('SalesHeadline', () => {
  it('shows net sales, paid orders and the rounded average per order', () => {
    render(<SalesHeadline current={{ netSalesRp: 100000, orderCount: 3 }} />);

    const headline = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(figure('Net sales')).getByText('Rp100.000')).toBeInTheDocument();
    expect(within(figure('Paid orders')).getByText('3')).toBeInTheDocument();
    // 100000 / 3 = 33333.33 rounds to 33333
    expect(within(figure('Average per order')).getByText('Rp33.333')).toBeInTheDocument();
    expect(headline.textContent).not.toMatch(/vs |Same as|No sales on/);
  });

  it('shows Rp0 as the average when there are no orders', () => {
    render(<SalesHeadline current={{ netSalesRp: 0, orderCount: 0 }} />);

    expect(within(figure('Average per order')).getByText('Rp0')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('shows no comparison for a null previous day', () => {
    render(<SalesHeadline current={{ netSalesRp: 100000, orderCount: 5 }} previous={null} />);

    expect(screen.getByRole('region', { name: 'Sales headline' }).textContent).not.toMatch(
      /vs |Same as|No sales on/,
    );
  });

  it('marks an increase green with an up arrow and a plus sign', () => {
    render(
      <SalesHeadline
        current={{ netSalesRp: 112000, orderCount: 10 }}
        previous={{ figures: { netSalesRp: 100000, orderCount: 10 }, label: LABEL }}
      />,
    );

    const change = within(figure('Net sales')).getByText(`+12% vs ${LABEL}`);
    expect(change.parentElement?.className).toContain('text-[var(--color-status-online-text)]');
    const icon = change.parentElement?.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('marks a decrease with the destructive text colour, a down arrow and a minus sign', () => {
    render(
      <SalesHeadline
        current={{ netSalesRp: 92000, orderCount: 10 }}
        previous={{ figures: { netSalesRp: 100000, orderCount: 10 }, label: LABEL }}
      />,
    );

    const change = within(figure('Net sales')).getByText(`-8% vs ${LABEL}`);
    expect(change.parentElement?.className).toContain('text-[var(--color-destructive-text)]');
    expect(change.parentElement?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('rounds the change to a whole number and calls a rounded 0 the same', () => {
    render(
      <SalesHeadline
        current={{ netSalesRp: 100300, orderCount: 10 }}
        previous={{ figures: { netSalesRp: 100000, orderCount: 10 }, label: LABEL }}
      />,
    );

    // +0.3% rounds to 0, so there is no "+0%"
    expect(within(figure('Net sales')).getByText(`Same as ${LABEL}`)).toBeInTheDocument();
    expect(screen.queryByText(/\+0%|-0%/)).not.toBeInTheDocument();
  });

  it('says there were no sales when the previous value is 0, never Infinity or NaN', () => {
    render(
      <SalesHeadline
        current={{ netSalesRp: 100000, orderCount: 4 }}
        previous={{ figures: { netSalesRp: 0, orderCount: 0 }, label: LABEL }}
      />,
    );

    for (const name of ['Net sales', 'Paid orders', 'Average per order']) {
      expect(within(figure(name)).getByText(`No sales on ${LABEL}`)).toBeInTheDocument();
    }
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('compares the average per order as well', () => {
    render(
      <SalesHeadline
        current={{ netSalesRp: 150000, orderCount: 10 }}
        previous={{ figures: { netSalesRp: 100000, orderCount: 10 }, label: LABEL }}
      />,
    );

    // Rp15.000 per order against Rp10.000 is +50%
    expect(within(figure('Average per order')).getByText(`+50% vs ${LABEL}`)).toBeInTheDocument();
    expect(within(figure('Paid orders')).getByText(`Same as ${LABEL}`)).toBeInTheDocument();
  });
});
