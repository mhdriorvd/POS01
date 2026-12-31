import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ReportsPage } from '../../src/client/features/admin/ReportsPage';
import {
  reportsApi,
  type FinancialSummaryDto,
  type InventoryReportDto,
  type ProductPerformanceReportDto,
  type ShiftReportDto,
} from '../../src/client/lib/api';
import { expectNoBorderedControls } from './helpers/themeGuards';

// 2026-12-31 12:00 WIB, a Thursday. "Today" in every test below is 2026-12-31.
const NOW = new Date('2026-12-31T05:00:00.000Z');
const TODAY = '2026-12-31';

function makeSummary(overrides: Partial<FinancialSummaryDto> = {}): FinancialSummaryDto {
  return {
    fromIso: '2026-12-30T17:00:00.000Z',
    toIso: '2026-12-31T16:59:59.999Z',
    orderCount: 14,
    refundCount: 0,
    grossSalesRp: 420000,
    discountRp: 20000,
    refundsRp: 0,
    refundedNetSubtotalRp: 0,
    ojolCommissionRp: 30000,
    netSalesRp: 370000,
    serviceChargeRp: 15000,
    taxRp: 38500,
    totalCogsRp: 148000,
    grossProfitRp: 222000,
    grossMarginPct: 60,
    byPaymentMethod: {
      CASH: 120000,
      QRIS_POS: 80000,
      QRIS_TABLE: 40000,
      CARD: 30000,
      TRANSFER: 20000,
      GOFOOD_SETTLEMENT: 45000,
      GRABFOOD_SETTLEMENT: 25000,
      SHOPEEFOOD_SETTLEMENT: 10000,
    },
    byOrderType: {
      DINE_IN: { orderCount: 7, subtotalRp: 200000, totalRp: 231000 },
      TAKEAWAY: { orderCount: 4, subtotalRp: 120000, totalRp: 132000 },
      DELIVERY: { orderCount: 3, subtotalRp: 100000, totalRp: 110000 },
    },
    bySource: {
      POS: { orderCount: 11, subtotalRp: 340000, totalRp: 385000 },
      QR: { orderCount: 3, subtotalRp: 80000, totalRp: 88000 },
    },
    hourlyOrderCounts: [],
    dailyBuckets: [],
    paymentMethodCounts: {
      CASH: 0,
      QRIS_POS: 0,
      QRIS_TABLE: 0,
      CARD: 0,
      TRANSFER: 0,
      GOFOOD_SETTLEMENT: 0,
      GRABFOOD_SETTLEMENT: 0,
      SHOPEEFOOD_SETTLEMENT: 0,
    },
    ...overrides,
  };
}

function makeProducts(): ProductPerformanceReportDto {
  return {
    fromIso: '',
    toIso: '',
    items: [
      {
        productId: 'prod-1',
        productName: 'Kopi Susu Gula Aren',
        productType: 'REGULAR',
        qtySold: 10,
        grossSalesRp: 250000,
        totalCogsRp: 80000,
        grossProfitRp: 170000,
        marginPct: 68,
      },
    ],
  };
}

function makeInventory(): InventoryReportDto {
  return {
    fromIso: '',
    toIso: '',
    lowStockItems: [],
    totalInventoryValuationRp: 0,
    ingredientsValuation: [],
    wasteSummary: { totalEvents: 0, totalCostRp: 0, items: [] },
    opnameSummary: { totalEvents: 0, totalAbsDiffQty: 0, items: [] },
    batchProductions: [],
  };
}

function makeShifts(): ShiftReportDto {
  return {
    fromIso: '',
    toIso: '',
    activeShift: null,
    shifts: [
      {
        id: 'shift-0',
        outletId: 'out-1',
        openedByUserId: 'u-1',
        closedByUserId: 'u-2',
        openingCashRp: 300000,
        cashSalesRp: 120000,
        cashInRp: 50000,
        cashOutRp: 20000,
        cashRefundsRp: 0,
        expectedCashRp: 450000,
        actualCashRp: 445000,
        varianceRp: -5000,
        notes: 'Selisih uang koin',
        status: 'CLOSED',
        openedAt: '2026-12-22T01:00:00.000Z',
        closedAt: '2026-12-22T15:00:00.000Z',
        openedByName: 'Budi',
        closedByName: 'Ani',
      },
    ],
  };
}

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{`${location.pathname}${location.search}`}</p>;
}

function renderPage(entry = '/admin/reports') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <ReportsPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

let getSummary: ReturnType<typeof vi.spyOn>;
let getProducts: ReturnType<typeof vi.spyOn>;
let getInventory: ReturnType<typeof vi.spyOn>;
let getShifts: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // Only Date is faked, so waitFor and React keep their real timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  getSummary = vi.spyOn(reportsApi, 'getSummary').mockResolvedValue(makeSummary());
  getProducts = vi.spyOn(reportsApi, 'getProducts').mockResolvedValue(makeProducts());
  getInventory = vi.spyOn(reportsApi, 'getInventory').mockResolvedValue(makeInventory());
  getShifts = vi.spyOn(reportsApi, 'getShifts').mockResolvedValue(makeShifts());
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function lastRequestedRange(): unknown {
  const calls = getSummary.mock.calls;
  return calls[calls.length - 1]?.[0];
}

describe('ReportsPage URL-synced tab and range', () => {
  it('opens the shift tab and requests the range from ?tab=shifts&from=&to=', async () => {
    renderPage('/admin/reports?tab=shifts&from=2026-12-01&to=2026-12-31');

    expect(screen.getByRole('tab', { name: 'Cashier shift history' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Finance & payments' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(await screen.findByText('Selisih uang koin')).toBeInTheDocument();

    const range = { from: '2026-12-01', to: '2026-12-31' };
    expect(getSummary).toHaveBeenCalledWith(range);
    expect(getShifts).toHaveBeenCalledWith(range);
    expect(getProducts).toHaveBeenCalledWith(range);
    expect(getInventory).toHaveBeenCalledWith(range);
    expect(screen.getByDisplayValue('2026-12-01')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2026-12-31')).toBeInTheDocument();
  });

  it('starts on the finance tab for today when the URL has no params', async () => {
    renderPage();

    expect(screen.getByRole('tab', { name: 'Finance & payments' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByText('Profit and loss summary')).toBeInTheDocument();
    expect(getSummary).toHaveBeenCalledWith({ from: TODAY, to: TODAY });
  });

  it.each([
    ['a malformed date', '?from=bad&to=2026-12-31'],
    ['a missing end date', '?from=2026-12-01'],
    ['an impossible date', '?from=2026-02-30&to=2026-03-01'],
    ['a reversed range', '?from=2026-12-31&to=2026-12-01'],
  ])('falls back to today for %s', async (_name, query) => {
    renderPage(`/admin/reports${query}`);

    expect(await screen.findByText('Profit and loss summary')).toBeInTheDocument();
    expect(getSummary).toHaveBeenCalledTimes(1);
    expect(getSummary).toHaveBeenCalledWith({ from: TODAY, to: TODAY });
    expect(screen.getByLabelText('From date')).toHaveValue(TODAY);
    expect(screen.getByLabelText('To date')).toHaveValue(TODAY);
  });

  it('falls back to the finance tab for an unknown tab', async () => {
    renderPage('/admin/reports?tab=nope&from=2026-12-01&to=2026-12-31');

    expect(screen.getByRole('tab', { name: 'Finance & payments' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByText('Profit and loss summary')).toBeInTheDocument();
    expect(getSummary).toHaveBeenCalledWith({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('writes the tab into the URL together with the applied range', async () => {
    renderPage('/admin/reports?from=2026-12-01&to=2026-12-31');
    await screen.findByText('Profit and loss summary');

    fireEvent.click(screen.getByRole('tab', { name: 'Menu & combo performance' }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/admin/reports?tab=products&from=2026-12-01&to=2026-12-31',
    );
    expect(screen.getByRole('tab', { name: 'Menu & combo performance' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByText('Kopi Susu Gula Aren')).toBeInTheDocument();

    const productsTab = screen.getByRole('tab', { name: 'Menu & combo performance' });
    productsTab.focus();
    fireEvent.keyDown(productsTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Inventory & waste' })).toHaveFocus();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/admin/reports?tab=inventory&from=2026-12-01&to=2026-12-31',
    );
  });

  it('keeps the tab in the URL when a preset or Apply changes the range', async () => {
    renderPage('/admin/reports?tab=shifts&from=2026-12-01&to=2026-12-31');
    await screen.findByText('Selisih uang koin');

    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/admin/reports?tab=shifts&from=2026-12-30&to=2026-12-30',
    );

    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-12-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/admin/reports?tab=shifts&from=2026-12-10&to=2026-12-20',
    );
    await waitFor(() => {
      expect(lastRequestedRange()).toEqual({ from: '2026-12-10', to: '2026-12-20' });
    });
    expect(screen.getByRole('tab', { name: 'Cashier shift history' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });
});

describe('ReportsPage date presets', () => {
  it('lists the presets in order', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    const group = screen.getByRole('group', { name: 'Quick date ranges' });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Today',
      'Yesterday',
      'Last 7 days',
      'Last 30 days',
      'This month',
      'Last month',
    ]);
  });

  it.each([
    ['Today', '2026-12-31', '2026-12-31'],
    ['Yesterday', '2026-12-30', '2026-12-30'],
    ['Last 7 days', '2026-12-25', '2026-12-31'],
    ['Last 30 days', '2026-12-02', '2026-12-31'],
    ['This month', '2026-12-01', '2026-12-31'],
    ['Last month', '2026-11-01', '2026-11-30'],
  ])('%s requests %s to %s and marks only itself pressed', async (label, from, to) => {
    // Start on a custom range so every preset is a real change
    renderPage('/admin/reports?from=2026-10-05&to=2026-10-06');
    await screen.findByText('Profit and loss summary');
    const requestsBefore = getSummary.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: label }));

    await waitFor(() => {
      expect(getSummary.mock.calls.length).toBeGreaterThan(requestsBefore);
    });
    expect(lastRequestedRange()).toEqual({ from, to });
    expect(screen.getByTestId('location')).toHaveTextContent(
      `/admin/reports?tab=financial&from=${from}&to=${to}`,
    );
    expect(screen.getByLabelText('From date')).toHaveValue(from);
    expect(screen.getByLabelText('To date')).toHaveValue(to);

    const group = screen.getByRole('group', { name: 'Quick date ranges' });
    const pressed = within(group)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.textContent);
    expect(pressed).toEqual([label]);
  });

  it('presses Today by default and no preset for a custom range', async () => {
    const { unmount } = renderPage();
    await screen.findByText('Profit and loss summary');
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
    unmount();

    renderPage('/admin/reports?from=2026-12-01&to=2026-12-15');
    await screen.findByText('Profit and loss summary');
    const group = screen.getByRole('group', { name: 'Quick date ranges' });
    for (const button of within(group).getAllByRole('button')) {
      expect(button).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('marks a preset pressed when the URL range matches it exactly', async () => {
    renderPage('/admin/reports?from=2026-11-01&to=2026-11-30');
    await screen.findByText('Profit and loss summary');

    expect(screen.getByRole('button', { name: 'Last month' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('ReportsPage active range', () => {
  it('shows the applied range under the filter in a polite live region', async () => {
    renderPage('/admin/reports?from=2026-12-01&to=2026-12-31');
    await screen.findByText('Profit and loss summary');

    const line = screen.getByText('Showing 1 Des 2026 to 31 Des 2026');
    expect(line).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('region', { name: 'Report date range filter' })).toContainElement(
      line,
    );
  });

  it('names the single day when from and to are the same', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    expect(screen.getByText('Showing Kam, 31 Des 2026')).toBeInTheDocument();
  });

  it('asks for Apply after a date edit and clears the hint once applied', async () => {
    renderPage('/admin/reports?from=2026-12-01&to=2026-12-31');
    await screen.findByText('Profit and loss summary');

    expect(screen.queryByText('Press Apply to show these dates.')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-12-10' } });
    expect(screen.getByText('Press Apply to show these dates.')).toBeInTheDocument();
    // The line still names the range that is on screen
    expect(screen.getByText('Showing 1 Des 2026 to 31 Des 2026')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.queryByText('Press Apply to show these dates.')).not.toBeInTheDocument();
    expect(screen.getByText('Showing 10 Des 2026 to 31 Des 2026')).toBeInTheDocument();
    await waitFor(() => {
      expect(lastRequestedRange()).toEqual({ from: '2026-12-10', to: '2026-12-31' });
    });
  });

  it('drops the hint when a preset replaces the edited dates', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2027-01-05' } });
    expect(screen.getByText('Press Apply to show these dates.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    expect(screen.queryByText('Press Apply to show these dates.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('To date')).toHaveValue(TODAY);
  });

  it('shows the validation error instead of the hint for a reversed draft', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-12-25' } });
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-12-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      "The start date can't be later than the end date.",
    );
    expect(screen.queryByText('Press Apply to show these dates.')).not.toBeInTheDocument();
    expect(getSummary).toHaveBeenCalledTimes(1);
  });

  it('writes the empty-state range as readable dates', async () => {
    getSummary.mockResolvedValue(makeSummary({ orderCount: 0, hourlyOrderCounts: [] }));
    renderPage('/admin/reports?from=2026-12-01&to=2026-12-31');

    expect(
      await screen.findByText('Current range: 1 Des 2026 to 31 Des 2026.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/2026-12-01 to 2026-12-31/)).not.toBeInTheDocument();
  });
});

const PAYMENT_COUNTS: FinancialSummaryDto['paymentMethodCounts'] = {
  CASH: 6,
  QRIS_POS: 3,
  QRIS_TABLE: 2,
  CARD: 1,
  TRANSFER: 0,
  GOFOOD_SETTLEMENT: 1,
  GRABFOOD_SETTLEMENT: 1,
  SHOPEEFOOD_SETTLEMENT: 0,
};

const THREE_DAY_BUCKETS: FinancialSummaryDto['dailyBuckets'] = [
  { date: '2026-12-29', orderCount: 5, totalRp: 200000 },
  { date: '2026-12-30', orderCount: 0, totalRp: 0 },
  { date: '2026-12-31', orderCount: 9, totalRp: 420000 },
];

const HOURLY_BUCKETS: FinancialSummaryDto['hourlyOrderCounts'] = [
  { hour: 8, label: '08:00', count: 2, totalRp: 61000 },
  { hour: 9, label: '09:00', count: 5, totalRp: 150000 },
  { hour: 10, label: '10:00', count: 3, totalRp: 93000 },
  { hour: 12, label: '12:00', count: 9, totalRp: 270000 },
];

function follows(first: HTMLElement, second: HTMLElement): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function tableRows(region: HTMLElement): string[][] {
  return within(region)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent ?? ''),
    );
}

describe('ReportsPage finance tab headline', () => {
  it('opens with net sales, paid orders and the average per order, above the profit and loss', async () => {
    renderPage();

    const headline = await screen.findByRole('region', { name: 'Sales headline' });
    expect(within(headline).getByText('Net sales').nextElementSibling).toHaveTextContent(
      'Rp370.000',
    );
    expect(within(headline).getByText('Paid orders').nextElementSibling).toHaveTextContent('14');
    // 370000 / 14 = 26428.57 rounds to 26429
    expect(
      within(headline).getByText('Average per order').nextElementSibling,
    ).toHaveTextContent('Rp26.429');
    expect(headline.textContent).not.toMatch(/vs |Same as|No sales on/);
    expect(
      follows(headline, screen.getByRole('region', { name: 'Profit and loss summary' })),
    ).toBe(true);
  });

  it('is left out of the other tabs and of an empty range', async () => {
    const { unmount } = renderPage('/admin/reports?tab=products');
    await screen.findByText('Kopi Susu Gula Aren');
    expect(screen.queryByRole('region', { name: 'Sales headline' })).not.toBeInTheDocument();
    unmount();

    getSummary.mockResolvedValue(makeSummary({ orderCount: 0 }));
    renderPage();
    await screen.findByText(/No transactions in this date range/);
    expect(screen.queryByRole('region', { name: 'Sales headline' })).not.toBeInTheDocument();
  });
});

describe('ReportsPage finance tab profit and loss', () => {
  it('leaves the refunds row out when nothing was refunded', async () => {
    renderPage();
    const pnl = await screen.findByRole('region', { name: 'Profit and loss summary' });

    expect(within(pnl).queryByText('Refunds (subtotal)')).not.toBeInTheDocument();
    expect(within(pnl).queryByText(/Total cash refunded/)).not.toBeInTheDocument();
  });

  it('shows the refunds row in red, with the cash refund note, when something was refunded', async () => {
    getSummary.mockResolvedValue(
      makeSummary({ refundCount: 1, refundedNetSubtotalRp: 100000, refundsRp: 115500 }),
    );
    renderPage();
    const pnl = await screen.findByRole('region', { name: 'Profit and loss summary' });

    const value = within(pnl).getByText('Refunds (subtotal)').nextElementSibling as HTMLElement;
    expect(value).toHaveTextContent('-Rp100.000');
    expect(value).toHaveClass('text-[var(--color-destructive-text)]');
    expect(
      within(pnl).getByText('Total cash refunded (incl. service & PB1)').nextElementSibling,
    ).toHaveTextContent('Rp115.500');
    expect(within(pnl).getByText('(1 refund)', { exact: false })).toBeInTheDocument();
  });

  it('lists service charge and PB1 tax after gross profit, under their own heading', async () => {
    renderPage();
    const pnl = await screen.findByRole('region', { name: 'Profit and loss summary' });

    const heading = within(pnl).getByText('Added on top of the bill (not part of profit)');
    expect(follows(within(pnl).getByText('Gross profit'), heading)).toBe(true);
    expect(follows(heading, within(pnl).getByText('Service charge'))).toBe(true);
    expect(follows(within(pnl).getByText('Service charge'), within(pnl).getByText('PB1 tax'))).toBe(
      true,
    );
    expect(within(pnl).getByText('Service charge').nextElementSibling).toHaveTextContent(
      'Rp15.000',
    );
    expect(within(pnl).getByText('PB1 tax').nextElementSibling).toHaveTextContent('Rp38.500');
    // Cost of goods and net sales stay above the heading, so neither reads as profit-bearing
    expect(follows(within(pnl).getByText('Net sales'), heading)).toBe(true);
    expect(follows(within(pnl).getByText('Cost of goods (at time of sale)'), heading)).toBe(true);
    expect(within(pnl).getByText('Gross margin 60%')).toBeInTheDocument();
  });
});

describe('ReportsPage finance tab payments and order types', () => {
  it('shows each method with its payment count, share and net amount', async () => {
    getSummary.mockResolvedValue(makeSummary({ paymentMethodCounts: PAYMENT_COUNTS }));
    renderPage();
    const payments = await screen.findByRole('region', { name: 'Payment method breakdown' });

    expect(
      within(payments)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Payment method', 'Payments', 'Share', 'Net amount']);
    // Amounts add up to Rp370.000, so each share is amount / 370.000, to one decimal
    expect(tableRows(payments)).toEqual([
      ['Cash', '6', '32,4%', 'Rp120.000'],
      ['Cashier QRIS', '3', '21,6%', 'Rp80.000'],
      ['Table QRIS', '2', '10,8%', 'Rp40.000'],
      ['Debit/credit card', '1', '8,1%', 'Rp30.000'],
      ['Bank transfer', '0', '5,4%', 'Rp20.000'],
      ['GoFood settlement', '1', '12,2%', 'Rp45.000'],
      ['GrabFood settlement', '1', '6,8%', 'Rp25.000'],
      ['ShopeeFood settlement', '0', '2,7%', 'Rp10.000'],
    ]);
  });

  it('keeps methods with no payments in the table but in secondary text', async () => {
    getSummary.mockResolvedValue(makeSummary({ paymentMethodCounts: PAYMENT_COUNTS }));
    renderPage();
    const payments = await screen.findByRole('region', { name: 'Payment method breakdown' });

    const row = (label: string) => within(payments).getByText(label).closest('tr') as HTMLElement;
    for (const label of ['Bank transfer', 'ShopeeFood settlement']) {
      expect(row(label)).toHaveClass('text-[var(--color-text-secondary)]');
    }
    for (const label of ['Cash', 'GoFood settlement']) {
      expect(row(label)).toHaveClass('text-[var(--color-text-primary)]');
      expect(row(label)).not.toHaveClass('text-[var(--color-text-secondary)]');
    }
  });

  it('shows a dash instead of a share when no method has a positive amount', async () => {
    getSummary.mockResolvedValue(
      makeSummary({
        byPaymentMethod: {
          CASH: 0,
          QRIS_POS: 0,
          QRIS_TABLE: 0,
          CARD: 0,
          TRANSFER: 0,
          GOFOOD_SETTLEMENT: 0,
          GRABFOOD_SETTLEMENT: 0,
          SHOPEEFOOD_SETTLEMENT: 0,
        },
      }),
    );
    renderPage();
    const payments = await screen.findByRole('region', { name: 'Payment method breakdown' });

    for (const [, , share] of tableRows(payments)) {
      expect(share).toBe('-');
    }
    expect(payments.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('adds a share of orders to the order type table', async () => {
    renderPage();
    const byType = await screen.findByRole('region', { name: 'Sales by order type' });

    expect(
      within(byType)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Type', 'Orders', 'Share', 'Subtotal', 'Total']);
    expect(tableRows(byType)).toEqual([
      ['Dine in', '7', '50%', 'Rp200.000', 'Rp231.000'],
      ['Takeaway', '4', '28,6%', 'Rp120.000', 'Rp132.000'],
      ['Delivery', '3', '21,4%', 'Rp100.000', 'Rp110.000'],
    ]);
  });

  it('shows a dash for the order type share when no order was paid', async () => {
    getSummary.mockResolvedValue(
      makeSummary({
        orderCount: 0,
        refundCount: 1,
        byOrderType: {
          DINE_IN: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
          TAKEAWAY: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
          DELIVERY: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
        },
      }),
    );
    renderPage();
    const byType = await screen.findByRole('region', { name: 'Sales by order type' });

    for (const [, , share] of tableRows(byType)) {
      expect(share).toBe('-');
    }
    expect(byType.textContent).not.toMatch(/NaN|Infinity/);
  });
});

describe('ReportsPage finance tab daily trend', () => {
  it('draws the trend above the hourly chart when the range has two or more days', async () => {
    getSummary.mockResolvedValue(
      makeSummary({ dailyBuckets: THREE_DAY_BUCKETS, hourlyOrderCounts: HOURLY_BUCKETS }),
    );
    renderPage('/admin/reports?from=2026-12-29&to=2026-12-31');

    const trend = await screen.findByText('Total paid per day');
    const figures = screen.getAllByRole('figure');
    expect(figures).toHaveLength(2);
    expect(figures[0]).toContainElement(trend);
    expect(within(figures[1]).getByText('Orders by hour in this date range')).toBeInTheDocument();

    const svg = within(figures[0]).getByRole('img');
    expect(svg).toHaveAccessibleName(
      'Total paid per day. 29 Des 2026 to 31 Des 2026. Rp620.000 in total. Best day: Kam, 31 Des 2026, Rp420.000.',
    );
    expect(svg.querySelectorAll('circle')).toHaveLength(3);
  });

  it('shows the zero day in the table and toggles the table open and closed', async () => {
    getSummary.mockResolvedValue(
      makeSummary({ dailyBuckets: THREE_DAY_BUCKETS, hourlyOrderCounts: HOURLY_BUCKETS }),
    );
    renderPage('/admin/reports?from=2026-12-29&to=2026-12-31');
    const [trend] = await waitFor(() => {
      const found = screen.getAllByRole('figure');
      expect(found).toHaveLength(2);
      return found;
    });

    const toggle = within(trend).getByRole('button', { name: 'Show table' });
    fireEvent.click(toggle);
    expect(within(trend).getByRole('button', { name: 'Hide table' })).toBeInTheDocument();
    expect(tableRows(trend)).toEqual([
      ['Sel, 29 Des 2026', '5', 'Rp200.000', 'Rp40.000'],
      ['Rab, 30 Des 2026', '0', 'Rp0', '-'],
      ['Kam, 31 Des 2026', '9', 'Rp420.000', 'Rp46.667'],
    ]);
  });

  const NO_TREND_CASES: [string, FinancialSummaryDto['dailyBuckets']][] = [
    ['a single day', [{ date: '2026-12-31', orderCount: 14, totalRp: 420000 }]],
    ['no days', []],
  ];

  it.each(NO_TREND_CASES)('leaves the trend out for %s', async (_name, buckets) => {
    getSummary.mockResolvedValue(
      makeSummary({ dailyBuckets: buckets, hourlyOrderCounts: HOURLY_BUCKETS }),
    );
    renderPage();

    await screen.findByText('Orders by hour in this date range');
    expect(screen.queryByText('Total paid per day')).not.toBeInTheDocument();
    expect(screen.getAllByRole('figure')).toHaveLength(1);
  });

  it('keeps every day of a 31 day range as a point', async () => {
    const days = Array.from({ length: 31 }, (_unused, index) => ({
      date: `2026-12-${String(index + 1).padStart(2, '0')}`,
      orderCount: index % 3 === 0 ? 0 : 2,
      totalRp: index % 3 === 0 ? 0 : 50000,
    }));
    getSummary.mockResolvedValue(
      makeSummary({ dailyBuckets: days, hourlyOrderCounts: HOURLY_BUCKETS }),
    );
    renderPage('/admin/reports?from=2026-12-01&to=2026-12-31');

    await screen.findByText('Total paid per day');
    expect(screen.getAllByRole('figure')[0].querySelectorAll('svg circle')).toHaveLength(31);
  });

  it('keeps the finance tab free of bordered controls', async () => {
    getSummary.mockResolvedValue(
      makeSummary({
        dailyBuckets: THREE_DAY_BUCKETS,
        hourlyOrderCounts: HOURLY_BUCKETS,
        paymentMethodCounts: PAYMENT_COUNTS,
      }),
    );
    const { container } = renderPage('/admin/reports?from=2026-12-29&to=2026-12-31');
    await screen.findByText('Total paid per day');

    expectNoBorderedControls(container);
  });
});

describe('ReportsPage underline tabs', () => {
  it('draws the selected tab as bold text on a 3px ink underline, with no fill', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    const selected = screen.getByRole('tab', { selected: true });
    expect(selected).toHaveTextContent('Finance & payments');
    expect(selected).toHaveClass(
      'min-h-[48px]',
      'font-bold',
      'text-[var(--color-text-primary)]',
      'border-b-[3px]',
      'border-[var(--color-ink)]',
    );
    expect(selected.className).not.toMatch(/bg-/);

    const others = screen.getAllByRole('tab', { selected: false });
    expect(others).toHaveLength(3);
    for (const tab of others) {
      expect(tab).toHaveClass(
        'min-h-[48px]',
        'font-semibold',
        'text-[var(--color-text-secondary)]',
        'border-b-[3px]',
        'border-transparent',
      );
      expect(tab.className).not.toMatch(/bg-/);
      expect(tab.className).not.toContain('border-[var(--color-ink)]');
    }
  });

  it('sits the underline on the divider line and moves it to the tab that is picked', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    expect(screen.getByRole('tablist')).toHaveClass(
      'border-b',
      'border-[var(--color-border-divider)]',
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Menu & combo performance' }));
    expect(screen.getByRole('tab', { name: 'Menu & combo performance' })).toHaveClass(
      'border-[var(--color-ink)]',
      'font-bold',
    );
    const finance = screen.getByRole('tab', { name: 'Finance & payments' });
    expect(finance).toHaveClass('border-transparent', 'font-semibold');
    expect(finance).not.toHaveClass('border-[var(--color-ink)]');
  });

  it('keeps the tabs free of bordered controls', async () => {
    const { container } = renderPage();
    await screen.findByText('Profit and loss summary');

    expectNoBorderedControls(container);
  });
});

const CSV_BUTTON_NAME = /^Download .* CSV$/;

function csvButtonLabels(root: HTMLElement): string[] {
  return within(root)
    .queryAllByRole('button', { name: CSV_BUTTON_NAME })
    .map((button) => button.textContent ?? '');
}

describe('ReportsPage CSV downloads per tab', () => {
  it.each([
    ['financial', 'Profit and loss summary', ['Download transactions CSV']],
    ['products', 'Kopi Susu Gula Aren', ['Download menu CSV']],
    ['inventory', 'Waste log', ['Download stock CSV', 'Download waste CSV']],
    ['shifts', 'Selisih uang koin', ['Download shifts CSV']],
  ])(
    'puts only the %s downloads at the top of its own panel, right-aligned',
    async (tab, marker, labels) => {
      renderPage(`/admin/reports?tab=${tab}`);
      await screen.findByText(marker);

      const panel = screen.getByRole('tabpanel');
      expect(csvButtonLabels(panel)).toEqual(labels);
      // No stray CSV button outside the panel
      expect(csvButtonLabels(document.body)).toEqual(labels);

      const row = panel.firstElementChild as HTMLElement;
      expect(row).toHaveClass('flex', 'flex-wrap', 'justify-end', 'gap-2');
      expect(csvButtonLabels(row)).toEqual(labels);
      expect(screen.queryByRole('region', { name: 'Export report CSV' })).not.toBeInTheDocument();
    },
  );

  it('swaps the downloads when another tab is picked', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');
    expect(csvButtonLabels(document.body)).toEqual(['Download transactions CSV']);

    fireEvent.click(screen.getByRole('tab', { name: 'Inventory & waste' }));
    expect(csvButtonLabels(document.body)).toEqual([
      'Download stock CSV',
      'Download waste CSV',
    ]);
  });

  const EMPTY_PANELS: [string, string, () => void, string, string[]][] = [
    [
      'financial',
      'financial',
      () => getSummary.mockResolvedValue(makeSummary({ orderCount: 0 })),
      'No transactions in this date range. Change the date filter or open a shift at the cashier.',
      ['Download transactions CSV'],
    ],
    [
      'products',
      'products',
      () => getProducts.mockResolvedValue({ fromIso: '', toIso: '', items: [] }),
      'No menu sales in this date range.',
      ['Download menu CSV'],
    ],
    [
      'shifts',
      'shifts',
      () =>
        getShifts.mockResolvedValue({ fromIso: '', toIso: '', activeShift: null, shifts: [] }),
      'No cashier shifts in this date range.',
      ['Download shifts CSV'],
    ],
  ];

  it.each(EMPTY_PANELS)(
    'keeps the %s downloads above the empty state',
    async (_name, tab, arrange, emptyTitle, labels) => {
      arrange();
      renderPage(`/admin/reports?tab=${tab}`);

      const empty = await screen.findByText(emptyTitle);
      const panel = screen.getByRole('tabpanel');
      expect(csvButtonLabels(panel)).toEqual(labels);
      expect(follows(panel.firstElementChild as HTMLElement, empty)).toBe(true);
    },
  );

  it('shows no downloads while the report is loading', async () => {
    getSummary.mockReturnValue(new Promise(() => {}));
    renderPage();

    expect(await screen.findByText('Calculating sales and cost of goods...')).toBeInTheDocument();
    expect(csvButtonLabels(document.body)).toEqual([]);
  });

  it('shows no downloads when the report failed to load', async () => {
    getSummary.mockRejectedValue(new Error('boom'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't calculate the report/);
    expect(csvButtonLabels(document.body)).toEqual([]);
  });

  it('downloads the clicked file for the applied range, locks every button meanwhile and reports it', async () => {
    let finish: (value: { filename: string }) => void = () => {};
    const downloadCsv = vi.spyOn(reportsApi, 'downloadCsv').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderPage('/admin/reports?tab=inventory&from=2026-12-01&to=2026-12-31');
    await screen.findByText('Waste log');

    fireEvent.click(screen.getByRole('button', { name: 'Download waste CSV' }));

    expect(downloadCsv).toHaveBeenCalledWith('waste', { from: '2026-12-01', to: '2026-12-31' });
    expect(screen.getByRole('button', { name: 'Downloading...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Download stock CSV' })).toBeDisabled();

    finish({ filename: 'report-waste-2026-12.csv' });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'CSV downloaded: report-waste-2026-12.csv',
    );
    expect(screen.getByRole('button', { name: 'Download waste CSV' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Download stock CSV' })).toBeEnabled();
  });

  it('shows the banner directly above the tab panel and names a failed download', async () => {
    vi.spyOn(reportsApi, 'downloadCsv').mockRejectedValue(new Error('nope'));
    renderPage('/admin/reports?tab=shifts');
    await screen.findByText('Selisih uang koin');

    fireEvent.click(screen.getByRole('button', { name: 'Download shifts CSV' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't download the CSV file. Try again.");
    expect(follows(screen.getByRole('tablist'), alert)).toBe(true);
    expect(follows(alert, screen.getByRole('tabpanel'))).toBe(true);
  });
});

describe('ReportsPage shift history In / out cell', () => {
  it('drops a zero side and shows a dash when nothing moved', async () => {
    const [base] = makeShifts().shifts;
    getShifts.mockResolvedValue({
      fromIso: '',
      toIso: '',
      activeShift: null,
      shifts: [
        { ...base, id: 'shift-a', cashInRp: 0, cashOutRp: 0 },
        { ...base, id: 'shift-b', cashInRp: 200000, cashOutRp: 0 },
        { ...base, id: 'shift-c', cashInRp: 0, cashOutRp: 20000 },
        { ...base, id: 'shift-d', cashInRp: 50000, cashOutRp: 20000 },
      ],
    });
    renderPage('/admin/reports?tab=shifts');

    const table = await screen.findByRole('table');
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    const column = headers.indexOf('In / out');
    expect(column).toBeGreaterThan(-1);

    expect(tableRows(table).map((cells) => cells[column])).toEqual([
      '-',
      '+Rp200.000',
      '-Rp20.000',
      '+Rp50.000 / -Rp20.000',
    ]);
  });
});

describe('ReportsPage name', () => {
  it('calls the page Reports', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    expect(screen.getByRole('heading', { level: 1, name: 'Reports' })).toBeInTheDocument();
    expect(screen.queryByText('Report summary')).not.toBeInTheDocument();
  });
});
