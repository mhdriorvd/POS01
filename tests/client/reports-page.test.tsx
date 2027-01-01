import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ReportsPage } from '../../src/client/features/admin/ReportsPage';
import { shiftDateSlug } from '../../src/client/features/admin/reportDates';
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
    salesByCategory: [],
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

// Every load asks for the summary of the range, then for the one of the days before it.
function lastRequestedRange(): unknown {
  const calls = getSummary.mock.calls;
  return calls[calls.length - 2]?.[0];
}

/** The summary of the applied range for the first load; the days before it cannot be loaded. */
function mockRangeWithoutPrevious(summary: FinancialSummaryDto) {
  getSummary.mockResolvedValueOnce(summary).mockRejectedValueOnce(new Error('offline'));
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
    // One load: today, and the day before it to compare with
    expect(getSummary).toHaveBeenCalledTimes(2);
    expect(getSummary).toHaveBeenNthCalledWith(1, { from: TODAY, to: TODAY });
    expect(getSummary).toHaveBeenNthCalledWith(2, { from: '2026-12-30', to: '2026-12-30' });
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

  it('runs This month from the 1st to today when today is mid-month, not to the month end', async () => {
    // 2026-12-15 12:00 WIB
    vi.setSystemTime(new Date('2026-12-15T05:00:00.000Z'));
    renderPage('/admin/reports?from=2026-10-05&to=2026-10-06');
    await screen.findByText('Profit and loss summary');
    const requestsBefore = getSummary.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'This month' }));

    await waitFor(() => {
      expect(getSummary.mock.calls.length).toBeGreaterThan(requestsBefore);
    });
    expect(lastRequestedRange()).toEqual({ from: '2026-12-01', to: '2026-12-15' });
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/admin/reports?tab=financial&from=2026-12-01&to=2026-12-15',
    );
    expect(
      await screen.findByText(
        'Showing 1 Des 2026 to 15 Des 2026, compared with 16 Nov 2026 to 30 Nov 2026',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'This month' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Last month is still the whole of November
    fireEvent.click(screen.getByRole('button', { name: 'Last month' }));
    await waitFor(() => {
      expect(lastRequestedRange()).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    });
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

    const line = screen.getByText(
      'Showing 1 Des 2026 to 31 Des 2026, compared with 31 Okt 2026 to 30 Nov 2026',
    );
    expect(line).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('region', { name: 'Report date range filter' })).toContainElement(
      line,
    );
  });

  it('names the single day when from and to are the same', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    expect(
      screen.getByText('Showing Kam, 31 Des 2026, compared with Rab, 30 Des 2026'),
    ).toBeInTheDocument();
  });

  it('asks for Apply after a date edit and clears the hint once applied', async () => {
    renderPage('/admin/reports?from=2026-12-01&to=2026-12-31');
    await screen.findByText('Profit and loss summary');

    expect(screen.queryByText('Press Apply to show these dates.')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-12-10' } });
    expect(screen.getByText('Press Apply to show these dates.')).toBeInTheDocument();
    // The line still names the range that is on screen
    expect(screen.getByText(/^Showing 1 Des 2026 to 31 Des 2026,/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.queryByText('Press Apply to show these dates.')).not.toBeInTheDocument();
    // While the new range loads the line names it alone, and the comparison joins it once loaded
    expect(screen.getByText('Showing 10 Des 2026 to 31 Des 2026')).toBeInTheDocument();
    await waitFor(() => {
      expect(lastRequestedRange()).toEqual({ from: '2026-12-10', to: '2026-12-31' });
    });
    expect(
      await screen.findByText(/^Showing 10 Des 2026 to 31 Des 2026, compared with /),
    ).toBeInTheDocument();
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
    // Only the first load asked: the range and the one before it, none for the invalid draft
    expect(getSummary).toHaveBeenCalledTimes(2);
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

// 14 paid orders, 14 payments, Rp370.000 in all: a method with a count has money, one without has none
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

const PAYMENT_AMOUNTS: FinancialSummaryDto['byPaymentMethod'] = {
  CASH: 140000,
  QRIS_POS: 90000,
  QRIS_TABLE: 40000,
  CARD: 30000,
  TRANSFER: 0,
  GOFOOD_SETTLEMENT: 45000,
  GRABFOOD_SETTLEMENT: 25000,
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

describe('ReportsPage previous period', () => {
  const RANGE = { from: '2026-12-22', to: '2026-12-28' };
  const BEFORE = { from: '2026-12-15', to: '2026-12-21' };
  const ENTRY = `/admin/reports?from=${RANGE.from}&to=${RANGE.to}`;

  it('asks for the range and for the same number of days before it, and names both', async () => {
    renderPage(ENTRY);
    await screen.findByText('Profit and loss summary');

    expect(getSummary).toHaveBeenCalledTimes(2);
    expect(getSummary).toHaveBeenCalledWith(RANGE);
    expect(getSummary).toHaveBeenCalledWith(BEFORE);
    expect(
      screen.getByText(
        'Showing 22 Des 2026 to 28 Des 2026, compared with 15 Des 2026 to 21 Des 2026',
      ),
    ).toBeInTheDocument();
  });

  it('compares each headline figure with the previous period and shows what it was', async () => {
    getSummary.mockImplementation(async (range: { from: string; to: string }) =>
      range.from === BEFORE.from
        ? makeSummary({ netSalesRp: 300000, orderCount: 10 })
        : makeSummary(),
    );
    renderPage(ENTRY);

    const headline = await screen.findByRole('region', { name: 'Sales headline' });
    const netSales = within(within(headline).getByText('Net sales').closest('div') as HTMLElement);
    // 370000 against 300000 is +23.3%
    expect(netSales.getByText('+23% vs previous period')).toBeInTheDocument();
    expect(netSales.getByText('Previous period: Rp300.000')).toBeInTheDocument();
    const paidOrders = within(
      within(headline).getByText('Paid orders').closest('div') as HTMLElement,
    );
    expect(paidOrders.getByText('+40% vs previous period')).toBeInTheDocument();
    expect(paidOrders.getByText('Previous period: 10')).toBeInTheDocument();
  });

  it('says there were no sales when the previous period had none', async () => {
    getSummary.mockImplementation(async (range: { from: string; to: string }) =>
      range.from === BEFORE.from ? makeSummary({ netSalesRp: 0, orderCount: 0 }) : makeSummary(),
    );
    renderPage(ENTRY);

    const headline = await screen.findByRole('region', { name: 'Sales headline' });
    expect(within(headline).getAllByText('No sales in the previous period')).toHaveLength(3);
    expect(headline.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('keeps the page working, without a comparison, when the previous period cannot be loaded', async () => {
    getSummary.mockImplementation(async (range: { from: string; to: string }) => {
      if (range.from === BEFORE.from) throw new Error('boom');
      return makeSummary();
    });
    renderPage(ENTRY);

    const headline = await screen.findByRole('region', { name: 'Sales headline' });
    expect(within(headline).getByText('Rp370.000')).toBeInTheDocument();
    expect(headline.textContent).not.toMatch(/vs |Same as|No sales|Previous period/);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't calculate the report because of a server problem."),
    ).not.toBeInTheDocument();
    // The line does not claim a comparison that is not there
    expect(screen.getByText('Showing 22 Des 2026 to 28 Des 2026')).toBeInTheDocument();
  });

  it('still shows an error when the range itself cannot be loaded', async () => {
    getSummary.mockImplementation(async (range: { from: string; to: string }) => {
      if (range.from === RANGE.from) throw new Error('boom');
      return makeSummary();
    });
    renderPage(ENTRY);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't calculate the report because of a server problem.",
    );
    expect(screen.queryByRole('region', { name: 'Sales headline' })).not.toBeInTheDocument();
  });

  it('ignores the previous period of a range that was replaced while it was loading', async () => {
    // The first range asks for 2026-12-15..21, and that answer is held back until the end
    let answerFirstBefore: (summary: FinancialSummaryDto) => void = () => {};
    getSummary.mockImplementation((range: { from: string; to: string }) => {
      if (range.from === BEFORE.from) {
        return new Promise<FinancialSummaryDto>((resolve) => {
          answerFirstBefore = resolve;
        });
      }
      // The day before Yesterday (30 Dec) is 29 Dec
      if (range.from === '2026-12-29') {
        return Promise.resolve(makeSummary({ netSalesRp: 200000, orderCount: 10 }));
      }
      return Promise.resolve(makeSummary());
    });
    renderPage(ENTRY);
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));

    const headline = await screen.findByRole('region', { name: 'Sales headline' });
    // 370000 against 200000 is +85%
    expect(within(headline).getByText('+85% vs previous period')).toBeInTheDocument();
    expect(within(headline).getByText('Previous period: Rp200.000')).toBeInTheDocument();

    await act(async () => {
      answerFirstBefore(makeSummary({ netSalesRp: 111000, orderCount: 1 }));
    });

    const after = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(after).getByText('+85% vs previous period')).toBeInTheDocument();
    expect(within(after).getByText('Previous period: Rp200.000')).toBeInTheDocument();
    expect(after.textContent).not.toContain('Rp111.000');
    expect(
      screen.getByText(/^Showing Rab, 30 Des 2026, compared with .*, 29 Des 2026$/),
    ).toBeInTheDocument();
  });

  describe('the "compared with" part of the range line', () => {
    it('is left out on the tabs that compare nothing', async () => {
      renderPage(`/admin/reports?tab=shifts&from=${RANGE.from}&to=${RANGE.to}`);
      await screen.findByText('Selisih uang koin');

      // The previous period was loaded, but nothing on this tab is set against it
      expect(getSummary).toHaveBeenCalledWith(BEFORE);
      expect(screen.getByText('Showing 22 Des 2026 to 28 Des 2026')).toBeInTheDocument();
      expect(screen.queryByText(/compared with/)).not.toBeInTheDocument();
    });

    it('comes back when the finance tab is opened again', async () => {
      renderPage(`/admin/reports?tab=shifts&from=${RANGE.from}&to=${RANGE.to}`);
      await screen.findByText('Selisih uang koin');
      expect(screen.queryByText(/compared with/)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('tab', { name: 'Finance & payments' }));

      expect(
        await screen.findByText(
          'Showing 22 Des 2026 to 28 Des 2026, compared with 15 Des 2026 to 21 Des 2026',
        ),
      ).toBeInTheDocument();
    });

    it('is left out while a new range is loading, so it does not name dates over the old figures', async () => {
      renderPage(ENTRY);
      await screen.findByText('Profit and loss summary');
      expect(screen.getByText(/compared with 15 Des 2026 to 21 Des 2026$/)).toBeInTheDocument();

      // The next range is never answered, so the page stays in its loading state
      getSummary.mockImplementation(() => new Promise<FinancialSummaryDto>(() => {}));
      fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));

      expect(
        await screen.findByText('Calculating sales and cost of goods...'),
      ).toBeInTheDocument();
      expect(screen.getByText('Showing Rab, 30 Des 2026')).toBeInTheDocument();
      expect(screen.queryByText(/compared with/)).not.toBeInTheDocument();
    });

    it('is left out when the range could not be loaded', async () => {
      renderPage(ENTRY);
      await screen.findByText('Profit and loss summary');
      expect(screen.getByText(/compared with 15 Des 2026 to 21 Des 2026$/)).toBeInTheDocument();

      getSummary.mockRejectedValue(new Error('boom'));
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "Couldn't calculate the report because of a server problem.",
      );
      expect(screen.getByText('Showing 22 Des 2026 to 28 Des 2026')).toBeInTheDocument();
      expect(screen.queryByText(/compared with/)).not.toBeInTheDocument();
    });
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
    getSummary.mockResolvedValue(
      makeSummary({ byPaymentMethod: PAYMENT_AMOUNTS, paymentMethodCounts: PAYMENT_COUNTS }),
    );
    renderPage();
    const payments = await screen.findByRole('region', { name: 'Payment methods' });

    expect(
      within(payments)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Payment method', 'Payments', 'Share', 'Net amount']);
    // Amounts add up to Rp370.000, so each share is amount / 370.000, to one decimal;
    // a method nothing was paid with has no share
    expect(tableRows(payments)).toEqual([
      ['Cash', '6', '37,8%', 'Rp140.000'],
      ['Cashier QRIS', '3', '24,3%', 'Rp90.000'],
      ['Table QRIS', '2', '10,8%', 'Rp40.000'],
      ['Debit/credit card', '1', '8,1%', 'Rp30.000'],
      ['Bank transfer', '0', '-', 'Rp0'],
      ['GoFood settlement', '1', '12,2%', 'Rp45.000'],
      ['GrabFood settlement', '1', '6,8%', 'Rp25.000'],
      ['ShopeeFood settlement', '0', '-', 'Rp0'],
    ]);
  });

  it('shows no share for a method whose net amount is below zero and keeps the others whole', async () => {
    // Cash was refunded here without any cash payment in the range: -Rp22.000 net
    getSummary.mockResolvedValue(
      makeSummary({
        refundCount: 1,
        byPaymentMethod: { ...PAYMENT_AMOUNTS, CASH: -22000, QRIS_POS: 100000 },
        paymentMethodCounts: { ...PAYMENT_COUNTS, CASH: 0 },
      }),
    );
    renderPage();
    const payments = await screen.findByRole('region', { name: 'Payment methods' });

    const rows = tableRows(payments);
    expect(rows[0]).toEqual(['Cash', '0', '-', '-Rp22.000']);
    // Shares are of the money that came in (100.000 + 40.000 + 30.000 + 45.000 + 25.000 = 240.000),
    // so the refund does not shrink them and nothing negative is printed
    expect(rows[1]).toEqual(['Cashier QRIS', '3', '41,7%', 'Rp100.000']);
    expect(rows[2]).toEqual(['Table QRIS', '2', '16,7%', 'Rp40.000']);
    expect(rows.map((row) => row[2]).filter((share) => share.startsWith('-') && share !== '-')).toEqual([]);
    expect(payments.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('keeps methods with no payments in the table but in secondary text', async () => {
    getSummary.mockResolvedValue(
      makeSummary({ byPaymentMethod: PAYMENT_AMOUNTS, paymentMethodCounts: PAYMENT_COUNTS }),
    );
    renderPage();
    const payments = await screen.findByRole('region', { name: 'Payment methods' });

    // The chart names the methods too, so the rows are looked up in the table
    const table = within(payments).getByRole('table', { name: 'Data table Payment methods' });
    const row = (label: string) => within(table).getByText(label).closest('tr') as HTMLElement;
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
    const payments = await screen.findByRole('region', { name: 'Payment methods' });

    for (const [, , share] of tableRows(payments)) {
      expect(share).toBe('-');
    }
    expect(payments.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('adds a share of orders to the order type table', async () => {
    renderPage();
    const byType = await screen.findByRole('region', { name: 'Sales by order type' });
    const table = within(byType).getByRole('table', { name: 'Data table Sales by order type' });

    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Type', 'Orders', 'Share of orders', 'Subtotal', 'Total']);
    expect(tableRows(table)).toEqual([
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
    const table = within(byType).getByRole('table', { name: 'Data table Sales by order type' });

    for (const [, , share] of tableRows(table)) {
      expect(share).toBe('-');
    }
    // The donut has nothing to draw either, and says so instead of printing NaN
    expect(within(byType).getByText('No sales in this date range.')).toBeInTheDocument();
    expect(byType.textContent).not.toMatch(/NaN|Infinity/);
  });
});

describe('ReportsPage finance tab layout', () => {
  it('sets the profit and loss beside the payments only from the 2xl width, where the chart fits', async () => {
    renderPage();
    const pnl = await screen.findByRole('region', { name: 'Profit and loss summary' });
    const payments = screen.getByRole('region', { name: 'Payment methods' });

    // The payment chart needs 520px. At xl (1280px with the sidebar open) the 7/12 column is
    // about 505px inside its padding, so until 2xl the two cards stack, each as wide as the page.
    expect(pnl.parentElement).toBe(payments.parentElement);
    expect(pnl.parentElement).toHaveClass('grid', 'grid-cols-1', '2xl:grid-cols-12');
    expect(pnl.parentElement?.className).not.toMatch(/(^|\s)(?:lg|xl):grid-cols/);
    expect(pnl).toHaveClass('2xl:col-span-5');
    expect(payments).toHaveClass('2xl:col-span-7');
    expect(pnl.className).not.toMatch(/(^|\s)(?:lg|xl):col-span/);
    expect(payments.className).not.toMatch(/(^|\s)(?:lg|xl):col-span/);
  });

  it('gives order type, menu category and order source a full-width card each, every column shown', async () => {
    renderPage();
    const byType = await screen.findByRole('region', { name: 'Sales by order type' });
    const byCategory = screen.getByRole('region', { name: 'Sales by menu category' });
    const bySource = screen.getByRole('region', { name: 'Sales by order source' });

    // None is squeezed into a half-width cell of a two-column grid
    expect(byType.parentElement).toBe(bySource.parentElement);
    expect(byCategory.parentElement).toBe(bySource.parentElement);
    expect(byType.parentElement).not.toHaveClass('grid');
    for (const card of [byType, byCategory, bySource]) {
      expect(card.className).not.toMatch(/col-span/);
    }
    expect(follows(byType, byCategory)).toBe(true);
    expect(follows(byCategory, bySource)).toBe(true);

    expect(
      within(bySource)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Source', 'Orders', 'Subtotal', 'Total']);
    expect(tableRows(bySource)).toEqual([
      ['POS cashier', '11', 'Rp340.000', 'Rp385.000'],
      ['Table QR', '3', 'Rp80.000', 'Rp88.000'],
    ]);
  });

  it('shows the cost of goods as a deduction in the profit and loss', async () => {
    renderPage();
    const pnl = await screen.findByRole('region', { name: 'Profit and loss summary' });

    expect(
      within(pnl).getByText('Cost of goods (at time of sale)').nextElementSibling,
    ).toHaveTextContent('-Rp148.000');
    expect(within(pnl).getByText('Discount').nextElementSibling).toHaveTextContent('-Rp20.000');
  });
});

describe('ReportsPage finance tab comparison charts', () => {
  const WEEK = { from: '2026-12-22', to: '2026-12-28' };
  const BEFORE = { from: '2026-12-15', to: '2026-12-21' };
  const ENTRY = `/admin/reports?tab=financial&from=${WEEK.from}&to=${WEEK.to}`;

  function weekBuckets(start: string, totals: number[]): FinancialSummaryDto['dailyBuckets'] {
    return totals.map((totalRp, index) => ({
      date: shiftDateSlug(start, index),
      orderCount: totalRp > 0 ? 2 : 0,
      totalRp,
    }));
  }

  // This week: Rp473.000 by order type, Rp970.000 of item sales in 4 categories
  const THIS_WEEK: Partial<FinancialSummaryDto> = {
    byPaymentMethod: PAYMENT_AMOUNTS,
    paymentMethodCounts: PAYMENT_COUNTS,
    dailyBuckets: weekBuckets('2026-12-22', [80000, 0, 120000, 60000, 90000, 70000, 53000]),
    hourlyOrderCounts: HOURLY_BUCKETS,
    salesByCategory: [
      { categoryId: 'c1', categoryName: 'Coffee', sortOrder: 1, qtySold: 20, itemSalesRp: 500000 },
      { categoryId: 'c2', categoryName: 'Non coffee', sortOrder: 2, qtySold: 12, itemSalesRp: 300000 },
      { categoryId: 'c3', categoryName: 'Pastry', sortOrder: 3, qtySold: 9, itemSalesRp: 150000 },
      { categoryId: null, categoryName: null, sortOrder: null, qtySold: 1, itemSalesRp: 20000 },
    ],
  };
  // The week before: dine in 210.000 and takeaway 165.000 (so +10% and -20%), no delivery at all
  const WEEK_BEFORE: Partial<FinancialSummaryDto> = {
    byOrderType: {
      DINE_IN: { orderCount: 6, subtotalRp: 190000, totalRp: 210000 },
      TAKEAWAY: { orderCount: 5, subtotalRp: 150000, totalRp: 165000 },
      DELIVERY: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
    },
    byPaymentMethod: {
      ...PAYMENT_AMOUNTS,
      CASH: 112000,
      TRANSFER: 0,
      SHOPEEFOOD_SETTLEMENT: 15000,
    },
    dailyBuckets: weekBuckets('2026-12-15', [70000, 50000, 100000, 0, 80000, 90000, 60000]),
    salesByCategory: [
      { categoryId: 'c1', categoryName: 'Coffee', sortOrder: 1, qtySold: 16, itemSalesRp: 400000 },
      { categoryId: 'c2', categoryName: 'Non coffee', sortOrder: 2, qtySold: 12, itemSalesRp: 300000 },
      { categoryId: 'c4', categoryName: 'Seasonal', sortOrder: 4, qtySold: 2, itemSalesRp: 50000 },
      { categoryId: null, categoryName: null, sortOrder: null, qtySold: 2, itemSalesRp: 40000 },
    ],
  };

  /** This week for the range, and `before` for the days before it; `null` makes that request fail. */
  function mockWeeks(before: Partial<FinancialSummaryDto> | null) {
    getSummary.mockImplementation(async (range: { from: string; to: string }) => {
      if (range.from === BEFORE.from) {
        if (before === null) throw new Error('offline');
        return makeSummary(before);
      }
      return makeSummary(THIS_WEEK);
    });
  }

  async function renderWeek(before: Partial<FinancialSummaryDto> | null = WEEK_BEFORE) {
    mockWeeks(before);
    const view = renderPage(ENTRY);
    await screen.findByRole('region', { name: 'Sales by order type' });
    return view;
  }

  it('puts the cards in order: headline, profit and loss, payments, order type, category, source, trend, hour', async () => {
    await renderWeek();

    const cards = [
      screen.getByRole('region', { name: 'Sales headline' }),
      screen.getByRole('region', { name: 'Profit and loss summary' }),
      screen.getByRole('region', { name: 'Payment methods' }),
      screen.getByRole('region', { name: 'Sales by order type' }),
      screen.getByRole('region', { name: 'Sales by menu category' }),
      screen.getByRole('region', { name: 'Sales by order source' }),
      screen.getAllByRole('figure')[0],
      screen.getAllByRole('figure')[1],
    ];
    expect(within(cards[6]).getByText('Total paid per day')).toBeInTheDocument();
    expect(within(cards[7]).getByText('Orders by hour in this date range')).toBeInTheDocument();
    for (let i = 0; i < cards.length - 1; i += 1) {
      expect(follows(cards[i], cards[i + 1])).toBe(true);
    }
  });

  describe('sales by order type', () => {
    it('draws a donut of the three types in a fixed order, in colour slots 1 to 3', async () => {
      await renderWeek();
      const byType = screen.getByRole('region', { name: 'Sales by order type' });

      const donut = within(byType).getByRole('img', {
        name: 'Sales by order type. Rp473.000 in total.',
      });
      expect(
        Array.from(donut.querySelectorAll('path')).map((slice) => slice.getAttribute('fill')),
      ).toEqual(['var(--color-chart-1)', 'var(--color-chart-2)', 'var(--color-chart-3)']);
      // The centre says what the total is
      expect(within(donut).getByText('Total paid')).toBeInTheDocument();
      expect(within(donut).getByText('Rp473.000')).toBeInTheDocument();
    });

    it('lists each type with its amount, share and change against the previous period', async () => {
      await renderWeek();
      const byType = screen.getByRole('region', { name: 'Sales by order type' });
      const legend = within(byType).getByRole('table', { name: 'Sales by order type' });

      expect(
        within(legend)
          .getAllByRole('columnheader')
          .map((h) => h.textContent),
      ).toEqual(['Name', 'Amount', 'Share of sales', 'vs previous period']);
      // 231.000 of 473.000 is 48,8%; 210.000 to 231.000 is +10%. Delivery sold nothing before.
      expect(tableRows(legend)).toEqual([
        ['Dine in', 'Rp231.000', '48,8%', '+10%'],
        ['Takeaway', 'Rp132.000', '27,9%', '-20%'],
        ['Delivery', 'Rp110.000', '23,3%', 'New'],
      ]);
    });

    it('names the legend share by sales and the table share by orders, so the two never read as one', async () => {
      await renderWeek();
      const byType = screen.getByRole('region', { name: 'Sales by order type' });

      const headers = within(byType)
        .getAllByRole('columnheader')
        .map((h) => h.textContent);
      expect(headers).toContain('Share of sales');
      expect(headers).toContain('Share of orders');
      expect(headers).not.toContain('Share');
      // Dine in is 48,8% of the money paid and 50% of the orders
      const legend = within(byType).getByRole('table', { name: 'Sales by order type' });
      const table = within(byType).getByRole('table', { name: 'Data table Sales by order type' });
      expect(tableRows(legend)[0]).toContain('48,8%');
      expect(tableRows(table)[0]).toContain('50%');
    });

    it('reveals the order type table behind Show table', async () => {
      await renderWeek();
      const byType = screen.getByRole('region', { name: 'Sales by order type' });

      const toggle = within(byType).getByRole('button', { name: 'Show table' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const table = within(byType).getByRole('table', { name: 'Data table Sales by order type' });
      const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
      expect(panel).not.toBeNull();
      expect(panel).toContainElement(table);
      // Closed, the table is only there for screen readers
      expect(panel).toHaveClass('sr-only');

      fireEvent.click(toggle);

      expect(within(byType).getByRole('button', { name: 'Hide table' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(panel).not.toHaveClass('sr-only');
      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((h) => h.textContent),
      ).toEqual(['Type', 'Orders', 'Share of orders', 'Subtotal', 'Total']);
      expect(tableRows(table)[0]).toEqual(['Dine in', '7', '50%', 'Rp200.000', 'Rp231.000']);

      fireEvent.click(within(byType).getByRole('button', { name: 'Hide table' }));
      expect(panel).toHaveClass('sr-only');
    });
  });

  describe('sales by menu category', () => {
    it('says what the amounts include and leave out', async () => {
      await renderWeek();
      const byCategory = screen.getByRole('region', { name: 'Sales by menu category' });

      expect(
        within(byCategory).getByText(
          'Item sales before discounts, service charge and PB1 tax. Refunds are not subtracted.',
        ),
      ).toBeInTheDocument();
    });

    it('draws a donut of item sales per category in catalog order, Uncategorised last', async () => {
      await renderWeek();
      const byCategory = screen.getByRole('region', { name: 'Sales by menu category' });

      const donut = within(byCategory).getByRole('img', {
        name: 'Sales by menu category. Rp970.000 in total.',
      });
      expect(
        Array.from(donut.querySelectorAll('path')).map((slice) => slice.getAttribute('fill')),
      ).toEqual([
        'var(--color-chart-1)',
        'var(--color-chart-2)',
        'var(--color-chart-3)',
        // Seasonal (slot 4) sold nothing this week, so it has no arc; Uncategorised keeps slot 5
        'var(--color-chart-5)',
      ]);
      expect(within(donut).getByText('Item sales')).toBeInTheDocument();
      // Coffee 500.000 of 970.000 is 51,5%; a category that sold nothing this week shows -100%
      expect(tableRows(within(byCategory).getByRole('table', { name: 'Sales by menu category' }))).toEqual([
        ['Coffee', 'Rp500.000', '51,5%', '+25%'],
        ['Non coffee', 'Rp300.000', '30,9%', '0%'],
        ['Pastry', 'Rp150.000', '15,5%', 'New'],
        ['Seasonal', 'Rp0', '-', '-100%'],
        ['Uncategorised', 'Rp20.000', '2,1%', '-50%'],
      ]);
    });

    it('sets the same categories against the previous period in paired bars', async () => {
      await renderWeek();
      const byCategory = screen.getByRole('region', { name: 'Sales by menu category' });

      const bars = within(byCategory).getByRole('img', {
        name: /^Category sales, this vs previous period\./,
      });
      expect(
        Array.from(bars.querySelectorAll('[data-part="label"]')).map((label) => label.textContent),
      ).toEqual(['Coffee', 'Non coffee', 'Pastry', 'Seasonal', 'Uncategorised']);
      expect(
        Array.from(bars.querySelectorAll('[data-part="value"]')).map((value) => value.textContent),
      ).toEqual(['Rp500.000', 'Rp300.000', 'Rp150.000', 'Rp0', 'Rp20.000']);
      expect(bars.querySelectorAll('[data-part="previous-bar"]')).toHaveLength(5);
      // The legend names both periods by their dates
      expect(within(byCategory).getByText('This period (22 Des 2026 to 28 Des 2026)')).toBeInTheDocument();
      expect(
        within(byCategory).getByText('Previous period (15 Des 2026 to 21 Des 2026)'),
      ).toBeInTheDocument();
      // A heading above the bars tells them apart from the donut
      expect(
        within(byCategory).getByRole('heading', { name: 'Category sales, this vs previous period' }),
      ).toBeInTheDocument();
    });

    it('folds the smallest categories into Other when there are more than 6', async () => {
      const eight = Array.from({ length: 8 }, (_unused, index) => ({
        categoryId: `c${index + 1}`,
        categoryName: `Category ${index + 1}`,
        sortOrder: index + 1,
        qtySold: 1,
        // Category 1 is the smallest, category 8 the largest
        itemSalesRp: (index + 1) * 10000,
      }));
      getSummary.mockImplementation(async (range: { from: string; to: string }) =>
        makeSummary({ salesByCategory: range.from === BEFORE.from ? [] : eight }),
      );
      renderPage(ENTRY);
      const byCategory = await screen.findByRole('region', { name: 'Sales by menu category' });

      const legend = within(byCategory).getByRole('table', { name: 'Sales by menu category' });
      // The 5 largest (4 to 8) keep their order; 1, 2 and 3 (10.000 + 20.000 + 30.000) fold together
      expect(tableRows(legend).map((row) => [row[0], row[1]])).toEqual([
        ['Category 4', 'Rp40.000'],
        ['Category 5', 'Rp50.000'],
        ['Category 6', 'Rp60.000'],
        ['Category 7', 'Rp70.000'],
        ['Category 8', 'Rp80.000'],
        ['Other', 'Rp60.000'],
      ]);
      // The table groups them the same way, with the folded ones as one row; nothing sold before
      const table = within(byCategory).getByRole('table', { name: 'Data table Sales by menu category' });
      expect(tableRows(table).map((row) => row[0])).toEqual([
        'Category 4',
        'Category 5',
        'Category 6',
        'Category 7',
        'Category 8',
        'Other',
      ]);
      expect(tableRows(table)[5]).toEqual(['Other', 'Rp60.000', 'Rp0', 'New']);
    });

    it('reveals the same categories as a table, with the previous period, behind Show table', async () => {
      await renderWeek();
      const byCategory = screen.getByRole('region', { name: 'Sales by menu category' });

      const toggle = within(byCategory).getByRole('button', { name: 'Show table' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const table = within(byCategory).getByRole('table', {
        name: 'Data table Sales by menu category',
      });
      const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
      expect(panel).not.toBeNull();
      expect(panel).toContainElement(table);
      // Closed, the table is only there for screen readers
      expect(panel).toHaveClass('sr-only');

      fireEvent.click(toggle);

      expect(within(byCategory).getByRole('button', { name: 'Hide table' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(panel).not.toHaveClass('sr-only');
      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((h) => h.textContent),
      ).toEqual(['Category', 'This period', 'Previous period', 'Change']);
      // The rows and the change text are the chart's: Seasonal sold nothing this week, Pastry
      // nothing the week before, and Uncategorised comes last
      expect(tableRows(table)).toEqual([
        ['Coffee', 'Rp500.000', 'Rp400.000', '+25%'],
        ['Non coffee', 'Rp300.000', 'Rp300.000', '0%'],
        ['Pastry', 'Rp150.000', 'Rp0', 'New'],
        ['Seasonal', 'Rp0', 'Rp50.000', '-100%'],
        ['Uncategorised', 'Rp20.000', 'Rp40.000', '-50%'],
      ]);
      expect(table.textContent).not.toMatch(/NaN|Infinity/);

      fireEvent.click(within(byCategory).getByRole('button', { name: 'Hide table' }));
      expect(panel).toHaveClass('sr-only');
    });

    it('says there are no sales instead of drawing empty charts', async () => {
      getSummary.mockResolvedValue(makeSummary({ salesByCategory: [] }));
      renderPage(ENTRY);
      const byCategory = await screen.findByRole('region', { name: 'Sales by menu category' });

      expect(within(byCategory).getByText('No sales in this date range.')).toBeInTheDocument();
      expect(within(byCategory).queryByRole('img')).not.toBeInTheDocument();
      // There is no chart, so there is no table to toggle
      expect(within(byCategory).queryByRole('button')).not.toBeInTheDocument();
      expect(byCategory.textContent).not.toMatch(/NaN|Infinity/);
    });

    it('puts the donut beside the bars only from the 2xl width, and stacks them below it', async () => {
      await renderWeek();
      const byCategory = screen.getByRole('region', { name: 'Sales by menu category' });
      const donut = within(byCategory).getByRole('img', {
        name: 'Sales by menu category. Rp970.000 in total.',
      });
      const bars = within(byCategory).getByRole('img', {
        name: /^Category sales, this vs previous period\./,
      });

      // The donut and the bars are the two cells of one grid, one column until 2xl. Side by side
      // at xl (1280px with the sidebar open) the 4-column legend and the 520px bars do not both fit.
      const grid = donut.closest('div.grid') as HTMLElement;
      expect(grid).not.toBeNull();
      expect(grid).toContainElement(bars);
      expect(grid).toHaveClass('grid-cols-1');
      expect(grid.className).toMatch(/2xl:grid-cols-\[/);
      expect(grid.className).not.toMatch(/(^|\s)(?:lg|xl):grid-cols/);
    });
  });

  describe('payment methods', () => {
    it('draws paired bars, largest first, leaving out a method that has 0 in both periods', async () => {
      await renderWeek();
      const payments = screen.getByRole('region', { name: 'Payment methods' });

      const bars = within(payments).getByRole('img', { name: /^Payment methods\./ });
      // Bank transfer is 0 this week and the week before. ShopeeFood sold nothing this week but
      // 15.000 before, so it stays, last.
      expect(
        Array.from(bars.querySelectorAll('[data-part="label"]')).map((label) => label.textContent),
      ).toEqual([
        'Cash',
        'Cashier QRIS',
        'GoFood settlement',
        'Table QRIS',
        'Debit/credit card',
        'GrabFood settlement',
        'ShopeeFood settlement',
      ]);
      expect(
        Array.from(bars.querySelectorAll('[data-part="value"]')).map((value) => value.textContent),
      ).toEqual([
        'Rp140.000',
        'Rp90.000',
        'Rp45.000',
        'Rp40.000',
        'Rp30.000',
        'Rp25.000',
        'Rp0',
      ]);
      // Cash: 112.000 to 140.000 is +25%; ShopeeFood: 15.000 to nothing is -100%
      const changes = Array.from(bars.querySelectorAll('[data-part="change"]')).map(
        (change) => change.textContent,
      );
      expect(changes[0]).toBe('+25%');
      expect(changes[changes.length - 1]).toBe('-100%');
      expect(within(payments).getByText('This period (22 Des 2026 to 28 Des 2026)')).toBeInTheDocument();
      expect(
        within(payments).getByText('Previous period (15 Des 2026 to 21 Des 2026)'),
      ).toBeInTheDocument();
    });

    it('reveals the payment table, every method, behind Show table', async () => {
      await renderWeek();
      const payments = screen.getByRole('region', { name: 'Payment methods' });

      const toggle = within(payments).getByRole('button', { name: 'Show table' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const table = within(payments).getByRole('table', { name: 'Data table Payment methods' });
      const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
      expect(panel).toContainElement(table);
      expect(panel).toHaveClass('sr-only');

      fireEvent.click(toggle);

      expect(panel).not.toHaveClass('sr-only');
      expect(within(payments).getByRole('button', { name: 'Hide table' })).toBeInTheDocument();
      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((h) => h.textContent),
      ).toEqual(['Payment method', 'Payments', 'Share', 'Net amount']);
      // The table still lists the method the chart leaves out
      expect(tableRows(table).map((row) => row[0])).toContain('Bank transfer');
    });

    it('says there are no sales when no method took any money in either period', async () => {
      const none = {
        CASH: 0,
        QRIS_POS: 0,
        QRIS_TABLE: 0,
        CARD: 0,
        TRANSFER: 0,
        GOFOOD_SETTLEMENT: 0,
        GRABFOOD_SETTLEMENT: 0,
        SHOPEEFOOD_SETTLEMENT: 0,
      };
      getSummary.mockResolvedValue(makeSummary({ byPaymentMethod: none }));
      renderPage(ENTRY);
      const payments = await screen.findByRole('region', { name: 'Payment methods' });

      expect(within(payments).getByText('No sales in this date range.')).toBeInTheDocument();
      expect(within(payments).queryByRole('img')).not.toBeInTheDocument();
    });
  });

  describe('daily trend', () => {
    it('receives the days of the previous period', async () => {
      await renderWeek();

      const [trend] = screen.getAllByRole('figure');
      expect(trend.querySelector('[data-part="previous-line"]')).not.toBeNull();
      expect(within(trend).getByText('This period (22 Des 2026 to 28 Des 2026)')).toBeInTheDocument();
      expect(
        within(trend).getByText('Previous period (15 Des 2026 to 21 Des 2026)'),
      ).toBeInTheDocument();
      fireEvent.click(within(trend).getByRole('button', { name: 'Show table' }));
      expect(within(trend).getByText('Sel, 15 Des 2026: Rp70.000')).toBeInTheDocument();
    });
  });

  describe('without the previous period', () => {
    it('draws every chart on its own, with no previous data and no error', async () => {
      await renderWeek(null);
      const byType = screen.getByRole('region', { name: 'Sales by order type' });
      const byCategory = screen.getByRole('region', { name: 'Sales by menu category' });
      const payments = screen.getByRole('region', { name: 'Payment methods' });

      // Donuts: no "vs previous period" column
      for (const [card, name] of [
        [byType, 'Sales by order type'],
        [byCategory, 'Sales by menu category'],
      ] as const) {
        const legend = within(card).getByRole('table', { name });
        expect(
          within(legend)
            .getAllByRole('columnheader')
            .map((h) => h.textContent),
        ).toEqual(['Name', 'Amount', 'Share of sales']);
      }
      // Paired bars: this period only, and the legend does not name dates it has no figures for
      for (const bars of [
        // And the bars are not named as a comparison
        within(byCategory).getByRole('img', { name: /^Category sales\./ }),
        within(payments).getByRole('img', { name: /^Payment methods\./ }),
      ]) {
        expect(bars.querySelectorAll('[data-part="current-bar"]').length).toBeGreaterThan(0);
        expect(bars.querySelector('[data-part="previous-bar"]')).toBeNull();
        expect(bars.querySelector('[data-part="change"]')).toBeNull();
      }
      // The category table has this period only: no previous amount, and no change to show
      const categoryTable = within(byCategory).getByRole('table', {
        name: 'Data table Sales by menu category',
      });
      expect(
        within(categoryTable)
          .getAllByRole('columnheader')
          .map((h) => h.textContent),
      ).toEqual(['Category', 'This period']);
      expect(tableRows(categoryTable)[0]).toEqual(['Coffee', 'Rp500.000']);
      expect(within(payments).queryByText(/15 Des 2026/)).not.toBeInTheDocument();
      expect(within(payments).getByText('Previous period (not available)')).toBeInTheDocument();
      // Trend: one line
      const [trend] = screen.getAllByRole('figure');
      expect(trend.querySelector('[data-part="previous-line"]')).toBeNull();
      expect(within(trend).queryByText(/^Previous period/)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('leaves sales by order source, the profit and loss and the hourly chart as they were', async () => {
    await renderWeek();
    const bySource = screen.getByRole('region', { name: 'Sales by order source' });

    expect(tableRows(bySource)).toEqual([
      ['POS cashier', '11', 'Rp340.000', 'Rp385.000'],
      ['Table QR', '3', 'Rp80.000', 'Rp88.000'],
    ]);
    // No chart, no Show table: it is still one plain table
    expect(within(bySource).queryByRole('button')).not.toBeInTheDocument();
    expect(within(bySource).queryByRole('img')).not.toBeInTheDocument();
    const pnl = screen.getByRole('region', { name: 'Profit and loss summary' });
    expect(within(pnl).getByText('Net sales').nextElementSibling).toHaveTextContent('Rp370.000');
    expect(within(pnl).queryByRole('button')).not.toBeInTheDocument();
    expect(within(pnl).queryByRole('img')).not.toBeInTheDocument();
    // The hourly chart keeps its own title and its single existing Show table button
    const hourly = screen.getByText('Orders by hour in this date range').closest('figure');
    expect(hourly).not.toBeNull();
    expect(within(hourly as HTMLElement).getAllByRole('button')).toHaveLength(1);
  });

  it('keeps the charts free of bordered controls', async () => {
    const { container } = await renderWeek();

    expectNoBorderedControls(container);
  });
});

describe('ReportsPage finance tab daily trend', () => {
  it('draws the trend above the hourly chart when the range has two or more days', async () => {
    mockRangeWithoutPrevious(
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
    mockRangeWithoutPrevious(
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

  it('says what the trend counts and names its average so it is not read as the headline average', async () => {
    mockRangeWithoutPrevious(
      makeSummary({ dailyBuckets: THREE_DAY_BUCKETS, hourlyOrderCounts: HOURLY_BUCKETS }),
    );
    renderPage('/admin/reports?from=2026-12-29&to=2026-12-31');
    const [trend] = await waitFor(() => {
      const found = screen.getAllByRole('figure');
      expect(found).toHaveLength(2);
      return found;
    });

    expect(
      within(trend).getByText('Includes service charge and PB1 tax. Refunds are not subtracted.'),
    ).toBeInTheDocument();
    fireEvent.click(within(trend).getByRole('button', { name: 'Show table' }));
    expect(
      within(trend)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Date', 'Orders', 'Total paid', 'Average paid per order']);
    // The headline keeps its own figure: net sales over paid orders
    const headline = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(headline).getByText('Average per order')).toBeInTheDocument();
    expect(within(trend).queryByText('Average per order')).not.toBeInTheDocument();
  });

  it('asks for a shorter range instead of drawing a trend of more than 366 days', async () => {
    const days = Array.from({ length: 367 }, (_unused, index) => ({
      date: shiftDateSlug('2025-12-01', index),
      orderCount: 1,
      totalRp: 50000,
    }));
    getSummary.mockResolvedValue(
      makeSummary({ dailyBuckets: days, hourlyOrderCounts: HOURLY_BUCKETS }),
    );
    renderPage('/admin/reports?from=2025-12-01&to=2026-12-02');

    expect(await screen.findByText('Total paid per day')).toBeInTheDocument();
    expect(
      screen.getByText('The daily trend shows ranges up to 366 days. Pick a shorter range.'),
    ).toBeInTheDocument();
    // Only the hourly chart is left as a chart
    const figures = screen.getAllByRole('figure');
    expect(figures).toHaveLength(2);
    expect(within(figures[0]).queryByRole('img')).not.toBeInTheDocument();
    expect(within(figures[0]).queryByRole('table', { hidden: true })).not.toBeInTheDocument();
    expect(within(figures[1]).getByRole('img')).toBeInTheDocument();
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
    mockRangeWithoutPrevious(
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

    // The divider line belongs to the box around the row; the row is lowered 1px onto it
    const tablist = screen.getByRole('tablist');
    expect(tablist.parentElement).toHaveClass('border-b', 'border-[var(--color-border-divider)]');
    expect(tablist).toHaveClass('-mb-px');

    fireEvent.click(screen.getByRole('tab', { name: 'Menu & combo performance' }));
    expect(screen.getByRole('tab', { name: 'Menu & combo performance' })).toHaveClass(
      'border-[var(--color-ink)]',
      'font-bold',
    );
    const finance = screen.getByRole('tab', { name: 'Finance & payments' });
    expect(finance).toHaveClass('border-transparent', 'font-semibold');
    expect(finance).not.toHaveClass('border-[var(--color-ink)]');
  });

  it('keeps the tabs on one row that scrolls sideways, so the underline never floats mid-container', async () => {
    renderPage();
    await screen.findByText('Profit and loss summary');

    const tablist = screen.getByRole('tablist');
    expect(tablist).toHaveClass('flex', 'flex-nowrap', 'overflow-x-auto');
    expect(tablist.className).not.toContain('flex-wrap');
    for (const tab of screen.getAllByRole('tab')) {
      // A tab never shrinks or breaks its label, and its focus ring stays inside the scrolling row
      expect(tab).toHaveClass('shrink-0', 'whitespace-nowrap', 'focus-visible:outline-offset-[-3px]');
      // The -mb-px sits on the row: on a tab it would be clipped by the scrolling box
      expect(tab.className).not.toContain('-mb-px');
    }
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

  it('clears the download notice when another tab or a quick range is picked', async () => {
    vi.spyOn(reportsApi, 'downloadCsv').mockResolvedValue({ filename: 'report-orders.csv' });
    renderPage();
    await screen.findByText('Profit and loss summary');

    fireEvent.click(screen.getByRole('button', { name: 'Download transactions CSV' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'CSV downloaded: report-orders.csv',
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Menu & combo performance' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText(/CSV downloaded/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download menu CSV' }));
    expect(await screen.findByText('CSV downloaded: report-orders.csv')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    expect(screen.queryByText(/CSV downloaded/)).not.toBeInTheDocument();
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
