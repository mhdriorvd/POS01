import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  ProfitLossList,
  type ProfitLossSummary,
} from '../../src/client/features/admin/ProfitLossList';

function makeSummary(overrides: Partial<ProfitLossSummary> = {}): ProfitLossSummary {
  return {
    grossSalesRp: 420000,
    discountRp: 20000,
    ojolCommissionRp: 30000,
    netSalesRp: 370000,
    serviceChargeRp: 15000,
    taxRp: 38500,
    totalCogsRp: 148000,
    grossProfitRp: 222000,
    grossMarginPct: 60,
    refundsRp: 0,
    refundedNetSubtotalRp: 0,
    ...overrides,
  };
}

function labelsInOrder(): string[] {
  return Array.from(document.querySelectorAll('dt')).map((dt) => dt.textContent ?? '');
}

function follows(first: HTMLElement, second: HTMLElement): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe('ProfitLossList', () => {
  it('lists the profit rows in order and leaves service charge and PB1 out of them', () => {
    render(<ProfitLossList summary={makeSummary()} />);

    expect(labelsInOrder()).toEqual([
      'Gross sales',
      'Discount',
      'Estimated delivery app commission',
      'Net sales',
      'Cost of goods (at time of sale)',
      expect.stringMatching(/^Gross profit\s*Gross margin 60%$/),
      'Service charge',
      'PB1 tax',
    ]);
    expect(screen.getByText('Gross sales').nextElementSibling).toHaveTextContent('Rp420.000');
    expect(screen.getByText('Discount').nextElementSibling).toHaveTextContent('-Rp20.000');
    expect(screen.getByText('Net sales').nextElementSibling).toHaveTextContent('Rp370.000');
    expect(screen.getByText('Net sales')).toHaveClass('font-bold');
    expect(screen.getByText('Gross margin 60%')).toBeInTheDocument();
  });

  it('shows the cost of goods as a deduction, like the discount and the commission', () => {
    render(<ProfitLossList summary={makeSummary()} />);

    expect(
      screen.getByText('Cost of goods (at time of sale)').nextElementSibling,
    ).toHaveTextContent('-Rp148.000');
    expect(screen.getByText('Discount').nextElementSibling).toHaveTextContent('-Rp20.000');
    expect(
      screen.getByText('Estimated delivery app commission').nextElementSibling,
    ).toHaveTextContent('-Rp30.000');
  });

  it('shows Rp0 for no cost of goods and an unsigned amount for a restocked refund', () => {
    const { unmount } = render(<ProfitLossList summary={makeSummary({ totalCogsRp: 0 })} />);
    expect(
      screen.getByText('Cost of goods (at time of sale)').nextElementSibling,
    ).toHaveTextContent(/^Rp0$/);
    unmount();

    // A refund that puts the stock back takes the cost back out: net -40.000, cost -4.000, profit -36.000
    render(
      <ProfitLossList
        summary={makeSummary({ netSalesRp: -40000, totalCogsRp: -4000, grossProfitRp: -36000 })}
      />,
    );
    expect(
      screen.getByText('Cost of goods (at time of sale)').nextElementSibling,
    ).toHaveTextContent(/^Rp4\.000$/);
    expect(screen.getByText('Net sales').nextElementSibling).toHaveTextContent('-Rp40.000');
  });

  it('keeps the gross profit label block and figure on one baseline, wrapping only on a phone', () => {
    render(<ProfitLossList summary={makeSummary()} />);

    const figure = screen.getByText('Rp222.000');
    const row = figure.parentElement as HTMLElement;
    expect(row).toHaveClass('flex', 'items-baseline', 'justify-between', 'sm:flex-nowrap');
    // The label may wrap inside its own box, but the figure keeps its line
    expect(figure).toHaveClass('shrink-0', 'whitespace-nowrap');
    expect(screen.getByText('Gross profit').closest('dt')).toHaveClass('min-w-0');
  });

  it('puts service charge and PB1 tax after gross profit under their own heading', () => {
    render(<ProfitLossList summary={makeSummary()} />);

    const heading = screen.getByText('Added on top of the bill (not part of profit)');
    expect(heading).toHaveClass('text-meta');
    expect(heading).toHaveClass('text-[var(--color-text-secondary)]');
    expect(follows(screen.getByText('Gross profit'), heading)).toBe(true);
    expect(follows(heading, screen.getByText('Service charge'))).toBe(true);
    expect(follows(screen.getByText('Service charge'), screen.getByText('PB1 tax'))).toBe(true);
    expect(screen.getByText('Service charge').nextElementSibling).toHaveTextContent('Rp15.000');
    expect(screen.getByText('PB1 tax').nextElementSibling).toHaveTextContent('Rp38.500');
    // Net sales and cost of goods sit above the heading, so neither line reads as part of profit
    expect(follows(screen.getByText('Cost of goods (at time of sale)'), heading)).toBe(true);
  });

  it('hides the refunds row when nothing was refunded', () => {
    render(<ProfitLossList summary={makeSummary()} />);

    expect(screen.queryByText('Refunds (subtotal)')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Total cash refunded (incl. service & PB1)'),
    ).not.toBeInTheDocument();
  });

  it('shows the refunds row in the destructive colour, between discount and commission, when refunded', () => {
    render(
      <ProfitLossList
        summary={makeSummary({ refundedNetSubtotalRp: 100000, refundsRp: 115500 })}
      />,
    );

    const value = screen.getByText('Refunds (subtotal)').nextElementSibling as HTMLElement;
    expect(value).toHaveTextContent('-Rp100.000');
    expect(value).toHaveClass('text-[var(--color-destructive-text)]');
    expect(follows(screen.getByText('Discount'), screen.getByText('Refunds (subtotal)'))).toBe(
      true,
    );
    expect(
      follows(
        screen.getByText('Refunds (subtotal)'),
        screen.getByText('Estimated delivery app commission'),
      ),
    ).toBe(true);

    const note = screen.getByText('Total cash refunded (incl. service & PB1)');
    expect(note.nextElementSibling).toHaveTextContent('Rp115.500');
    expect(follows(screen.getByText('PB1 tax'), note)).toBe(true);
  });

  it('falls back to refundsRp for the refunds row when the subtotal is not provided, with no cash note', () => {
    render(<ProfitLossList summary={makeSummary({ refundedNetSubtotalRp: undefined, refundsRp: 50000 })} />);

    expect(screen.getByText('Refunds (subtotal)').nextElementSibling).toHaveTextContent(
      '-Rp50.000',
    );
    expect(
      screen.queryByText('Total cash refunded (incl. service & PB1)'),
    ).not.toBeInTheDocument();
  });

  it('accepts a summary without any refund fields', () => {
    const { refundsRp: _refunds, refundedNetSubtotalRp: _subtotal, ...withoutRefunds } =
      makeSummary();
    render(<ProfitLossList summary={withoutRefunds} />);

    expect(screen.queryByText('Refunds (subtotal)')).not.toBeInTheDocument();
    expect(screen.getByText('Gross profit')).toBeInTheDocument();
  });

  it('shows Rp0 for a discount and a commission of zero', () => {
    render(
      <ProfitLossList summary={makeSummary({ discountRp: 0, ojolCommissionRp: 0 })} />,
    );

    expect(screen.getByText('Discount').nextElementSibling).toHaveTextContent('Rp0');
    expect(
      screen.getByText('Estimated delivery app commission').nextElementSibling,
    ).toHaveTextContent('Rp0');
  });
});
