import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DailyDecisionDashboard } from '../../src/client/features/admin/DailyDecisionDashboard';
import { formatDayLabel } from '../../src/client/features/admin/reportDates';
import {
  reportsApi,
  shiftsApi,
  type FinancialSummaryDto,
  type InventoryReportDto,
  type ProductPerformanceItemDto,
  type ProductPerformanceReportDto,
  type ShiftReportDto,
  type ShiftSummaryDto,
  type VoidRefundEntryDto,
  type VoidRefundReportDto,
} from '../../src/client/lib/api';
import { expectNoBorderedControls } from './helpers/themeGuards';

// 2026-12-31 12:00 WIB. "Today" in every test below is 2026-12-31.
const NOW = new Date('2026-12-31T05:00:00.000Z');
const TODAY = '2026-12-31';
const YESTERDAY = '2026-12-30';
const TWO_DAYS_AGO = '2026-12-29';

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
      CASH: 0,
      QRIS_POS: 0,
      QRIS_TABLE: 0,
      CARD: 0,
      TRANSFER: 0,
      GOFOOD_SETTLEMENT: 0,
      GRABFOOD_SETTLEMENT: 0,
      SHOPEEFOOD_SETTLEMENT: 0,
    },
    byOrderType: {
      DINE_IN: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
      TAKEAWAY: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
      DELIVERY: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
    },
    bySource: {
      POS: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
      QR: { orderCount: 0, subtotalRp: 0, totalRp: 0 },
    },
    hourlyOrderCounts: [
      { hour: 8, label: '08:00', count: 2, totalRp: 61000 },
      { hour: 9, label: '09:00', count: 5, totalRp: 150000 },
      { hour: 10, label: '10:00', count: 3, totalRp: 93000 },
      { hour: 12, label: '12:00', count: 9, totalRp: 270000 },
    ],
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

function makeEmptySummary(): FinancialSummaryDto {
  return makeSummary({
    orderCount: 0,
    grossSalesRp: 0,
    discountRp: 0,
    ojolCommissionRp: 0,
    netSalesRp: 0,
    serviceChargeRp: 0,
    taxRp: 0,
    totalCogsRp: 0,
    grossProfitRp: 0,
    grossMarginPct: 0,
    hourlyOrderCounts: [],
  });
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

function makeShift(overrides: Partial<ShiftSummaryDto> = {}): ShiftSummaryDto {
  return {
    id: 'shift-1',
    outletId: 'out-1',
    openedByUserId: 'u-1',
    closedByUserId: null,
    openingCashRp: 300000,
    cashSalesRp: 120000,
    cashInRp: 50000,
    cashOutRp: 20000,
    cashRefundsRp: 0,
    expectedCashRp: 450000,
    actualCashRp: null,
    varianceRp: null,
    notes: '',
    status: 'OPEN',
    openedAt: '2026-12-31T01:00:00.000Z',
    closedAt: null,
    openedByName: 'Budi',
    closedByName: null,
    ...overrides,
  };
}

function makeShiftReport(overrides: Partial<ShiftReportDto> = {}): ShiftReportDto {
  return { fromIso: '', toIso: '', activeShift: null, shifts: [], ...overrides };
}

function makeProduct(
  name: string,
  qtySold: number,
  grossSalesRp: number,
): ProductPerformanceItemDto {
  return {
    productId: `p-${name}`,
    productName: name,
    productType: 'REGULAR',
    qtySold,
    grossSalesRp,
    totalCogsRp: 0,
    grossProfitRp: grossSalesRp,
    marginPct: 100,
  };
}

function makeProducts(items: ProductPerformanceItemDto[]): ProductPerformanceReportDto {
  return { fromIso: '', toIso: '', items };
}

function makeRefundEntry(overrides: Partial<VoidRefundEntryDto> = {}): VoidRefundEntryDto {
  return {
    orderId: 'ord-1',
    orderNumber: 'POS-0042',
    kind: 'REFUND',
    amountRp: 38500,
    refundMethod: 'QRIS_POS',
    reason: 'Wrong order',
    restockDecision: 'WASTE',
    approvedByName: 'Owner',
    processedByName: 'Budi',
    at: '2026-12-31 04:05:00',
    ...overrides,
  };
}

function makeRefunds(entries: VoidRefundEntryDto[]): VoidRefundReportDto {
  return {
    fromIso: '',
    toIso: '',
    entries,
    totalRefundedRp: entries.reduce((sum, e) => sum + e.amountRp, 0),
  };
}

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{`${location.pathname}${location.search}`}</p>;
}

function renderPage(entry = '/admin') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <DailyDecisionDashboard />
      <LocationProbe />
    </MemoryRouter>,
  );
}

let getSummary: MockInstance<typeof reportsApi.getSummary>;
let getShifts: MockInstance<typeof reportsApi.getShifts>;
let getProducts: MockInstance<typeof reportsApi.getProducts>;
let getRefunds: MockInstance<typeof reportsApi.getRefunds>;
/** Per-day summary the mock returns; days that are not listed return `makeSummary()`. */
let summaryByDay: Record<string, FinancialSummaryDto>;

beforeEach(() => {
  // Only Date is faked, so waitFor and React keep their real timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  summaryByDay = {};
  getSummary = vi
    .spyOn(reportsApi, 'getSummary')
    .mockImplementation(async (range) => summaryByDay[range?.from ?? ''] ?? makeSummary());
  vi.spyOn(reportsApi, 'getInventory').mockResolvedValue(makeInventory());
  getShifts = vi.spyOn(reportsApi, 'getShifts').mockResolvedValue(makeShiftReport());
  vi.spyOn(shiftsApi, 'history').mockResolvedValue({ shifts: [] });
  getProducts = vi.spyOn(reportsApi, 'getProducts').mockResolvedValue(makeProducts([]));
  getRefunds = vi.spyOn(reportsApi, 'getRefunds').mockResolvedValue(makeRefunds([]));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The first day of every summary request, in call order. */
function requestedDays(): string[] {
  return getSummary.mock.calls.map(([range]) => {
    if (!range?.from) throw new Error('getSummary needs a range');
    return range.from;
  });
}

async function waitForLoaded() {
  await screen.findByRole('heading', { level: 2, name: /finances/i });
}

describe('Daily summary date picker', () => {
  it('loads today and the previous day, with Next day disabled and no Today button', async () => {
    renderPage();
    await waitForLoaded();

    expect(requestedDays().sort()).toEqual([YESTERDAY, TODAY]);
    expect(screen.getByLabelText('Date')).toHaveValue(TODAY);
    expect(screen.getByLabelText('Date')).toHaveAttribute('max', TODAY);
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous day' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: "Today's finances" })).toBeInTheDocument();
    expect(screen.getByText('Orders by hour today')).toBeInTheDocument();
    // The default does not write the date into the URL
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/admin$/);
  });

  it('loads the day and the day before it from ?date=', async () => {
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(requestedDays().sort()).toEqual([TWO_DAYS_AGO, YESTERDAY]);
    expect(screen.getByLabelText('Date')).toHaveValue(YESTERDAY);
    expect(screen.getByRole('button', { name: 'Next day' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument();
    const label = formatDayLabel(YESTERDAY);
    expect(
      screen.getByRole('heading', { level: 2, name: `Finances on ${label}` }),
    ).toBeInTheDocument();
    expect(screen.getByText(`Orders by hour on ${label}`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Low-stock ingredients right now' })).toBeInTheDocument();
  });

  it('names the shift card after the past day, because it lists that day\'s shifts', async () => {
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: `Cashier shifts on ${formatDayLabel(YESTERDAY)}`,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: 'Cashier shift status' })).toBeNull();
    expect(screen.queryByText('Cashier shift status right now')).toBeNull();
  });

  it('keeps the plain shift card title for today', async () => {
    renderPage();
    await waitForLoaded();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Cashier shift status' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Cashier shift status right now')).not.toBeInTheDocument();
  });

  it.each([
    ['a malformed date', '?date=bad'],
    ['an impossible date', '?date=2026-02-30'],
    ['a future date', '?date=2027-01-05'],
    ['an empty date', '?date='],
  ])('falls back to today for %s', async (_name, query) => {
    renderPage(`/admin${query}`);
    await waitForLoaded();

    expect(requestedDays().sort()).toEqual([YESTERDAY, TODAY]);
    expect(screen.getByLabelText('Date')).toHaveValue(TODAY);
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
  });

  it('walks back and forward with Previous day, Next day and Today, requesting each day', async () => {
    renderPage();
    await waitForLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(requestedDays()).toContain(TWO_DAYS_AGO));
    await waitForLoaded();
    expect(screen.getByTestId('location')).toHaveTextContent(`/admin?date=${YESTERDAY}`);
    expect(screen.getByLabelText('Date')).toHaveValue(YESTERDAY);
    expect(getSummary).toHaveBeenCalledWith({ from: YESTERDAY, to: YESTERDAY });
    expect(getSummary).toHaveBeenCalledWith({ from: TWO_DAYS_AGO, to: TWO_DAYS_AGO });

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(requestedDays()).toContain('2026-12-28'));
    await waitForLoaded();
    expect(screen.getByLabelText('Date')).toHaveValue(TWO_DAYS_AGO);

    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    await waitForLoaded();
    expect(screen.getByLabelText('Date')).toHaveValue(YESTERDAY);
    expect(screen.getByTestId('location')).toHaveTextContent(`/admin?date=${YESTERDAY}`);

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitForLoaded();
    expect(screen.getByLabelText('Date')).toHaveValue(TODAY);
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: "Today's finances" })).toBeInTheDocument();
  });

  it('writes no ?date= when Today or Next day lands on today, as for a plain visit', async () => {
    renderPage(`/admin?date=${TWO_DAYS_AGO}`);
    await waitForLoaded();
    expect(screen.getByTestId('location')).toHaveTextContent(`/admin?date=${TWO_DAYS_AGO}`);

    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    await waitForLoaded();
    expect(screen.getByTestId('location')).toHaveTextContent(`/admin?date=${YESTERDAY}`);

    // Next day onto today: the parameter goes, it is not rewritten as today's date
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    await waitForLoaded();
    expect(screen.getByLabelText('Date')).toHaveValue(TODAY);
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/admin$/);

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitForLoaded();
    expect(screen.getByTestId('location')).toHaveTextContent(`/admin?date=${YESTERDAY}`);

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitForLoaded();
    expect(screen.getByLabelText('Date')).toHaveValue(TODAY);
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/admin$/);
  });

  it('keeps other query parameters when the day changes', async () => {
    renderPage(`/admin?foo=bar&date=${YESTERDAY}`);
    await waitForLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitForLoaded();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/admin\?foo=bar$/);
  });

  it('moves focus to the date field when Next day or Today reach today and leave nothing to focus', async () => {
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    const next = screen.getByRole('button', { name: 'Next day' });
    next.focus();
    fireEvent.click(next);
    await waitForLoaded();
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
    expect(screen.getByLabelText('Date')).toHaveFocus();

    // The same for the Today button, which is removed once today is shown
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitForLoaded();
    const today = screen.getByRole('button', { name: 'Today' });
    today.focus();
    fireEvent.click(today);
    await waitForLoaded();
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveFocus();
  });

  it('leaves focus where it is when Next day lands on another past day', async () => {
    renderPage(`/admin?date=${TWO_DAYS_AGO}`);
    await waitForLoaded();

    const next = screen.getByRole('button', { name: 'Next day' });
    next.focus();
    fireEvent.click(next);
    await waitForLoaded();
    expect(screen.getByLabelText('Date')).toHaveValue(YESTERDAY);
    expect(screen.getByRole('button', { name: 'Next day' })).toBeEnabled();
    expect(screen.getByLabelText('Date')).not.toHaveFocus();
  });

  it('opens the day typed into the date field and clamps a future day to today', async () => {
    renderPage();
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-20' } });
    await waitFor(() => expect(requestedDays()).toContain('2026-12-20'));
    await waitForLoaded();
    expect(requestedDays()).toContain('2026-12-19');
    expect(screen.getByTestId('location')).toHaveTextContent('/admin?date=2026-12-20');

    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-02-01' } });
    await waitForLoaded();
    expect(screen.getByLabelText('Date')).toHaveValue(TODAY);
    expect(screen.getByRole('heading', { level: 2, name: "Today's finances" })).toBeInTheDocument();
  });

  it('ignores a cleared date field without leaving the current day', async () => {
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();
    const calls = getSummary.mock.calls.length;

    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '' } });
    expect(getSummary.mock.calls.length).toBe(calls);
    expect(screen.getByTestId('location')).toHaveTextContent(`/admin?date=${YESTERDAY}`);
    expect(screen.getByRole('heading', { level: 2, name: /Finances on/ })).toBeInTheDocument();

    // Leaving the field empty puts the day being shown back, so it never reads blank
    fireEvent.blur(screen.getByLabelText('Date'));
    expect(screen.getByLabelText('Date')).toHaveValue(YESTERDAY);
  });
});

// It is 12:00 WIB in these tests, so today is compared with the day before up to 12.00
const YESTERDAY_BY_NOW = `${formatDayLabel(YESTERDAY)} by 12.00`;
const YESTERDAY_CUTOFF_ISO = '2026-12-30T05:00:00.000Z';

describe('Daily summary previous-day comparison', () => {
  it('shows net sales 100000 against 80000 as +25% against the previous day', async () => {
    summaryByDay[TODAY] = makeSummary({ netSalesRp: 100000, orderCount: 10 });
    summaryByDay[YESTERDAY] = makeSummary({ netSalesRp: 80000, orderCount: 8 });
    renderPage();
    await waitForLoaded();

    const label = YESTERDAY_BY_NOW;
    const headline = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(headline).getByText('Net sales')).toBeInTheDocument();
    expect(within(headline).getByText('Rp100.000')).toBeInTheDocument();
    // 10 vs 8 orders is +25% too, and Rp10.000 vs Rp10.000 per order is the same
    expect(within(headline).getAllByText(`+25% vs ${label}`)).toHaveLength(2);
    expect(within(headline).getByText(`Same as ${label}`)).toBeInTheDocument();
  });

  it('shows a decrease with a minus sign', async () => {
    summaryByDay[TODAY] = makeSummary({ netSalesRp: 92000, orderCount: 10 });
    summaryByDay[YESTERDAY] = makeSummary({ netSalesRp: 100000, orderCount: 10 });
    renderPage();
    await waitForLoaded();

    const headline = screen.getByRole('region', { name: 'Sales headline' });
    // Net sales and the average per order both fell 8%; the order count did not move
    const label = YESTERDAY_BY_NOW;
    expect(within(headline).getAllByText(`-8% vs ${label}`)).toHaveLength(2);
    expect(within(headline).getByText(`Same as ${label}`)).toBeInTheDocument();
  });

  it('says there were no sales when the previous day had none, never Infinity or NaN', async () => {
    summaryByDay[TODAY] = makeSummary({ netSalesRp: 100000, orderCount: 10 });
    summaryByDay[YESTERDAY] = makeEmptySummary();
    renderPage();
    await waitForLoaded();

    const label = YESTERDAY_BY_NOW;
    const headline = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(headline).getAllByText(`No sales on ${label}`)).toHaveLength(3);
    expect(document.body.textContent).not.toMatch(/Infinity|NaN/);
  });

  it('reads the day before only up to the same time of day when today is shown', async () => {
    renderPage();
    await waitForLoaded();

    // Today as a whole day, the day before from midnight to this time yesterday (12:00 WIB)
    expect(getSummary).toHaveBeenCalledWith({ from: TODAY, to: TODAY });
    expect(getSummary).toHaveBeenCalledWith({ from: YESTERDAY, to: YESTERDAY_CUTOFF_ISO });
    expect(getSummary).not.toHaveBeenCalledWith({ from: YESTERDAY, to: YESTERDAY });
    expect(getSummary).toHaveBeenCalledTimes(2);

    // Both days have the same figures here, so every line is "Same as ... by 12.00"
    const headline = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(headline).getAllByText(`Same as ${YESTERDAY_BY_NOW}`)).toHaveLength(3);
  });

  it('names the cut-off on every comparison line, whatever they say', async () => {
    summaryByDay[TODAY] = makeSummary({ netSalesRp: 100000, orderCount: 10 });
    summaryByDay[YESTERDAY] = makeSummary({ netSalesRp: 80000, orderCount: 10 });
    renderPage();
    await waitForLoaded();

    const headline = screen.getByRole('region', { name: 'Sales headline' });
    // Net sales and the average +25%, the order count unchanged
    expect(within(headline).getAllByText(`+25% vs ${YESTERDAY_BY_NOW}`)).toHaveLength(2);
    expect(within(headline).getByText(`Same as ${YESTERDAY_BY_NOW}`)).toBeInTheDocument();
  });

  it('uses the time of the latest load for the cut-off when the page is reloaded', async () => {
    renderPage();
    await waitForLoaded();

    // 12:45 WIB: the day before is now read up to 12.45
    vi.setSystemTime(new Date('2026-12-31T05:45:00.000Z'));
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => {
      expect(getSummary).toHaveBeenCalledWith({
        from: YESTERDAY,
        to: '2026-12-30T05:45:00.000Z',
      });
    });
    await waitForLoaded();
    expect(
      screen.getByRole('region', { name: 'Sales headline' }).textContent,
    ).toContain(`${formatDayLabel(YESTERDAY)} by 12.45`);
  });

  it('compares a past day with the whole day before it, with no cut-off', async () => {
    summaryByDay[YESTERDAY] = makeSummary({ netSalesRp: 100000, orderCount: 10 });
    summaryByDay[TWO_DAYS_AGO] = makeSummary({ netSalesRp: 80000, orderCount: 8 });
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(getSummary).toHaveBeenCalledWith({ from: YESTERDAY, to: YESTERDAY });
    expect(getSummary).toHaveBeenCalledWith({ from: TWO_DAYS_AGO, to: TWO_DAYS_AGO });
    expect(getSummary).toHaveBeenCalledTimes(2);

    const label = formatDayLabel(TWO_DAYS_AGO);
    const headline = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(headline).getAllByText(`+25% vs ${label}`)).toHaveLength(2);
    expect(headline.textContent).not.toContain(' by ');
  });

  it('shows the page without a comparison when the previous day fails to load', async () => {
    getSummary.mockImplementation(async (range) => {
      if (range?.from === YESTERDAY) throw new Error('boom');
      return makeSummary();
    });
    renderPage();
    await waitForLoaded();

    const headline = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(headline).getByText('Rp370.000')).toBeInTheDocument();
    expect(headline.textContent).not.toMatch(/vs |Same as|No sales on/);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Daily summary empty state', () => {
  it('names the day and points to the date picker for a past day with no sales', async () => {
    summaryByDay[YESTERDAY] = makeEmptySummary();
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(screen.getByText(`No transactions on ${formatDayLabel(YESTERDAY)}.`)).toBeInTheDocument();
    expect(screen.getByText('Pick another date or open the full report.')).toBeInTheDocument();
    expect(screen.queryByText(/Open a shift on the cashier screen to start recording/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open full report' })).toHaveAttribute(
      'href',
      `/admin/reports?from=${YESTERDAY}&to=${YESTERDAY}`,
    );
    expect(screen.getByText(`Orders by hour on ${formatDayLabel(YESTERDAY)}`)).toBeInTheDocument();
    expect(screen.getByText(`No hourly orders on ${formatDayLabel(YESTERDAY)}.`)).toBeInTheDocument();
  });

  it('does not tell the owner to open a shift when one is already open today', async () => {
    summaryByDay[TODAY] = makeEmptySummary();
    getShifts.mockResolvedValue(makeShiftReport({ activeShift: makeShift() }));
    renderPage();
    await waitForLoaded();

    expect(screen.getByText('No transactions yet today.')).toBeInTheDocument();
    expect(
      screen.getByText('The shift is open. Sales show up here after the first payment.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Open a shift on the cashier screen to start recording/)).not.toBeInTheDocument();
    expect(screen.getByText('No hourly orders to show yet today.')).toBeInTheDocument();
  });

  it('keeps the open-a-shift guidance for today when no shift is open', async () => {
    summaryByDay[TODAY] = makeEmptySummary();
    renderPage();
    await waitForLoaded();

    expect(screen.getByText('No transactions yet today.')).toBeInTheDocument();
    expect(
      screen.getByText(/Open a shift on the cashier screen to start recording sales/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open cashier' })).toHaveAttribute('href', '/pos');
  });
});

describe('Daily summary links', () => {
  it('opens the shift tab of the report for the viewed day from every shift link', async () => {
    getShifts.mockResolvedValue(makeShiftReport({ activeShift: makeShift() }));
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(screen.getByRole('link', { name: 'See shift history' })).toHaveAttribute(
      'href',
      `/admin/reports?tab=shifts&from=${YESTERDAY}&to=${YESTERDAY}`,
    );
  });

  it('uses the same shift link for a closed shift and for no shift at all', async () => {
    getShifts.mockResolvedValue(
      makeShiftReport({
        shifts: [
          makeShift({
            status: 'CLOSED',
            closedByName: 'Ani',
            actualCashRp: 445000,
            varianceRp: -5000,
            closedAt: '2026-12-30T15:00:00.000Z',
          }),
        ],
      }),
    );
    const closed = renderPage();
    await waitForLoaded();
    expect(screen.getByRole('link', { name: 'See shift history' })).toHaveAttribute(
      'href',
      `/admin/reports?tab=shifts&from=${TODAY}&to=${TODAY}`,
    );
    closed.unmount();

    getShifts.mockResolvedValue(makeShiftReport());
    renderPage();
    await waitForLoaded();
    expect(screen.getByRole('link', { name: 'Shift history' })).toHaveAttribute(
      'href',
      `/admin/reports?tab=shifts&from=${TODAY}&to=${TODAY}`,
    );
  });

  it('sends See full report to the viewed day and Open cashier screen to the cashier', async () => {
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    const seeReport = screen.getByRole('link', { name: /See full report/ });
    expect(seeReport).toHaveAttribute('href', `/admin/reports?from=${YESTERDAY}&to=${YESTERDAY}`);
    expect(seeReport.className).toContain('bg-[var(--color-surface-subtle)]');
    const openCashier = screen.getByRole('link', { name: /Open cashier screen/ });
    expect(openCashier).toHaveAttribute('href', '/pos');
    expect(openCashier.className).toContain('bg-[var(--color-ink)]');
  });
});

describe('Daily summary header', () => {
  function headerOf(): HTMLElement {
    const header = screen.getByRole('heading', { level: 1, name: 'Daily summary' }).closest('header');
    expect(header).not.toBeNull();
    return header as HTMLElement;
  }

  it('keeps the date controls and Reload in the header while loading', () => {
    getSummary.mockImplementation(() => new Promise(() => {}));
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent(/Loading the daily summary/i);
    const header = headerOf();
    expect(within(header).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(within(header).getByLabelText('Date')).toHaveValue(TODAY);
    expect(within(header).getByRole('button', { name: 'Previous day' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Next day' })).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: /See full report/ })).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: /Open cashier screen/ })).toBeInTheDocument();
  });

  it('keeps Reload in the header once loaded and reloads both days', async () => {
    renderPage();
    await waitForLoaded();

    const header = headerOf();
    // Nothing floats above the header any more
    expect(header.parentElement?.firstElementChild).toBe(header);
    const calls = getSummary.mock.calls.length;
    fireEvent.click(within(header).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(getSummary.mock.calls.length).toBe(calls + 2));
    await waitForLoaded();
  });

  it('keeps the date controls on the error state so another day can be picked', async () => {
    getSummary.mockImplementation(async (range) => {
      if (range?.from === TODAY) throw new Error('boom');
      return makeSummary();
    });
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load the daily summary/i);
    const header = headerOf();
    expect(within(header).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Previous day' })).toBeInTheDocument();

    fireEvent.click(within(header).getByRole('button', { name: 'Previous day' }));
    await waitForLoaded();
    expect(screen.getByLabelText('Date')).toHaveValue(YESTERDAY);
  });

  it('shows the error with Try again when moving to another day fails after a good load', async () => {
    renderPage();
    await waitForLoaded();

    // Today loaded fine; the day before it does not
    getSummary.mockImplementation(async (range) => {
      if (range?.from === YESTERDAY) throw new Error('boom');
      return makeSummary();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load the daily summary/i);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveValue(YESTERDAY);

    getSummary.mockImplementation(async (range) => summaryByDay[range?.from ?? ''] ?? makeSummary());
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitForLoaded();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: `Finances on ${formatDayLabel(YESTERDAY)}` }),
    ).toBeInTheDocument();
  });

  it('uses no bordered controls and keeps every control at least 48px tall', async () => {
    const { container } = renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expectNoBorderedControls(container);
    for (const name of ['Previous day', 'Next day', 'Today', 'Reload']) {
      expect(screen.getByRole('button', { name }).className).toContain('min-h-[48px]');
    }
    expect(screen.getByRole('button', { name: 'Previous day' }).className).toContain('min-w-[48px]');
    expect(screen.getByRole('button', { name: 'Next day' }).className).toContain('min-w-[48px]');
    for (const icon of container.querySelectorAll('header svg')) {
      expect(icon).toHaveAttribute('aria-hidden', 'true');
    }
  });
});

describe('Daily summary shifts of a past day', () => {
  it('asks for the shifts of the viewed day and lists them, not the shift open right now', async () => {
    getShifts.mockResolvedValue(
      makeShiftReport({
        activeShift: makeShift({ id: 'shift-now', openedByName: 'Citra' }),
        shifts: [
          makeShift({
            id: 'shift-yesterday',
            status: 'CLOSED',
            openedByName: 'Budi',
            closedByName: 'Budi',
            openedAt: '2026-12-30 01:00:00',
            closedAt: '2026-12-30 14:30:00',
            expectedCashRp: 450000,
            actualCashRp: 445000,
            varianceRp: -5000,
            notes: 'Kembalian kurang',
          }),
        ],
      }),
    );
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(getShifts).toHaveBeenCalledWith({ from: YESTERDAY, to: YESTERDAY });
    const card = screen.getByRole('region', {
      name: `Cashier shifts on ${formatDayLabel(YESTERDAY)}`,
    });
    expect(within(card).getByText('Budi')).toBeInTheDocument();
    expect(within(card).queryByText('Citra')).toBeNull();
    expect(within(card).getByText('Closed')).toBeInTheDocument();
    expect(within(card).getByText('08.00 to 21.30')).toBeInTheDocument();
    expect(within(card).getByText('Rp445.000')).toBeInTheDocument();
    expect(within(card).getByText('Short Rp5.000')).toBeInTheDocument();
    expect(within(card).getByText('Note: Kembalian kurang')).toBeInTheDocument();
  });

  it('says so when no shift was opened on the past day', async () => {
    getShifts.mockResolvedValue(makeShiftReport({ activeShift: makeShift() }));
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(
      screen.getByText(`No cashier shift was opened on ${formatDayLabel(YESTERDAY)}.`),
    ).toBeInTheDocument();
    expect(screen.queryByText('Open shift')).toBeNull();
  });

  it('keeps showing the shift open right now for today', async () => {
    getShifts.mockResolvedValue(makeShiftReport({ activeShift: makeShift() }));
    renderPage();
    await waitForLoaded();

    expect(getShifts).toHaveBeenCalledWith({ from: TODAY, to: TODAY });
    expect(screen.getByText('Open shift')).toBeInTheDocument();
    expect(screen.getByText('Expected cash in drawer')).toBeInTheDocument();
  });
});

describe('Daily summary payment methods', () => {
  it('compares each payment method with the day before and has a table view', async () => {
    summaryByDay[TODAY] = makeSummary({
      byPaymentMethod: { ...makeSummary().byPaymentMethod, CASH: 150000, QRIS_POS: 250000 },
      paymentMethodCounts: { ...makeSummary().paymentMethodCounts, CASH: 5, QRIS_POS: 9 },
    });
    summaryByDay[YESTERDAY] = makeSummary({
      byPaymentMethod: { ...makeSummary().byPaymentMethod, CASH: 100000, QRIS_POS: 250000 },
    });
    renderPage();
    await waitForLoaded();

    const card = screen.getByRole('region', { name: 'Payment methods' });
    // Largest first, each with the day before beside it
    expect(within(card).getByRole('img', { name: /^Payment methods\./ })).toHaveAccessibleName(
      'Payment methods. Cashier QRIS Rp250.000, previous Rp250.000. Cash Rp150.000, previous Rp100.000.',
    );
    expect(within(card).getByText('+50%')).toBeInTheDocument();
    expect(
      within(card)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Today', 'Rab, 30 Des 2026 by 12.00']);
    expect(within(card).getByRole('button', { name: 'Show table' })).toBeInTheDocument();
    expect(within(card).getByRole('table', { name: 'Data table Payment methods' })).toBeInTheDocument();
  });

  it('leaves the payment and best-seller cards out on a day with no transactions', async () => {
    summaryByDay[TODAY] = makeEmptySummary();
    renderPage();
    await waitForLoaded();

    expect(screen.queryByRole('region', { name: 'Payment methods' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Best sellers today' })).toBeNull();
  });
});

describe('Daily summary best sellers', () => {
  it('lists the five menus that sold the most, by quantity then sales, and links to the menu report', async () => {
    getProducts.mockResolvedValue(
      makeProducts([
        makeProduct('Latte', 12, 336000),
        makeProduct('Americano', 20, 400000),
        makeProduct('Croissant', 12, 360000),
        makeProduct('Matcha', 3, 90000),
        makeProduct('Refunded away', 0, 0),
        makeProduct('Tea', 5, 75000),
        makeProduct('Cookie', 1, 15000),
      ]),
    );
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(getProducts).toHaveBeenCalledWith({ from: YESTERDAY, to: YESTERDAY });
    const card = screen.getByRole('region', {
      name: `Best sellers on ${formatDayLabel(YESTERDAY)}`,
    });
    const bodyRows = within(card).getAllByRole('row').slice(1);
    expect(bodyRows.map((row) => within(row).getAllByRole('cell')[1].textContent)).toEqual([
      'Americano',
      'Croissant',
      'Latte',
      'Tea',
      'Matcha',
    ]);
    expect(within(bodyRows[0]).getByText('Rp400.000')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'See all menu performance' })).toHaveAttribute(
      'href',
      `/admin/reports?tab=products&from=${YESTERDAY}&to=${YESTERDAY}`,
    );
  });

  it('keeps the page open and says so when the menu figures fail to load', async () => {
    getProducts.mockRejectedValue(new Error('offline'));
    renderPage();
    await waitForLoaded();

    const card = screen.getByRole('region', { name: 'Best sellers today' });
    expect(within(card).getByText(/Couldn't load the menu figures/)).toBeInTheDocument();
  });
});

describe('Daily summary voids and refunds', () => {
  it('lists each void and refund of the day with time, reason, method, stock and approver', async () => {
    getRefunds.mockResolvedValue(
      makeRefunds([
        makeRefundEntry(),
        makeRefundEntry({
          orderId: 'ord-2',
          orderNumber: 'POS-0040',
          kind: 'VOID',
          amountRp: 0,
          refundMethod: null,
          reason: 'Tester',
          restockDecision: 'RESTOCK',
          approvedByName: null,
          processedByName: null,
          at: '2026-12-31 02:00:00',
        }),
      ]),
    );
    renderPage();
    await waitForLoaded();

    expect(getRefunds).toHaveBeenCalledWith({ from: TODAY, to: TODAY });
    const card = screen.getByRole('region', { name: 'Voids and refunds today' });
    expect(within(card).getByText('2 orders, Rp38.500 paid back')).toBeInTheDocument();

    const [, refundRow, voidRow] = within(card).getAllByRole('row');
    expect(within(refundRow).getByText('11.05')).toBeInTheDocument();
    expect(within(refundRow).getByText('POS-0042')).toBeInTheDocument();
    expect(within(refundRow).getByText('Refund')).toBeInTheDocument();
    expect(within(refundRow).getByText('Wrong order')).toBeInTheDocument();
    expect(within(refundRow).getByText('Rp38.500')).toBeInTheDocument();
    expect(within(refundRow).getByText('Cashier QRIS')).toBeInTheDocument();
    expect(within(refundRow).getByText('Wasted')).toBeInTheDocument();
    expect(within(refundRow).getByText('Owner')).toBeInTheDocument();

    expect(within(voidRow).getByText('09.00')).toBeInTheDocument();
    expect(within(voidRow).getByText('Void (Rp0 order)')).toBeInTheDocument();
    expect(within(voidRow).getByText('Back to stock')).toBeInTheDocument();
  });

  it('says there were none, and shows the card even on a day without sales', async () => {
    summaryByDay[YESTERDAY] = makeEmptySummary();
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    expect(
      screen.getByText(`No voids or refunds on ${formatDayLabel(YESTERDAY)}.`),
    ).toBeInTheDocument();
  });

  it('keeps the page open and says so when the list fails to load', async () => {
    getRefunds.mockRejectedValue(new Error('offline'));
    renderPage();
    await waitForLoaded();

    expect(screen.getByText(/Couldn't load the voids and refunds/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /finances/i })).toBeInTheDocument();
  });
});

describe('Daily summary menu sold donut', () => {
  it('splits the day\'s item sales by menu category beside the hourly chart, compared with the day before', async () => {
    summaryByDay[YESTERDAY] = makeSummary({
      salesByCategory: [
        { categoryId: 'c-coffee', categoryName: 'Coffee', sortOrder: 1, qtySold: 20, itemSalesRp: 300000 },
        { categoryId: 'c-food', categoryName: 'Food', sortOrder: 2, qtySold: 8, itemSalesRp: 100000 },
      ],
    });
    summaryByDay[TWO_DAYS_AGO] = makeSummary({
      salesByCategory: [
        { categoryId: 'c-coffee', categoryName: 'Coffee', sortOrder: 1, qtySold: 10, itemSalesRp: 200000 },
        { categoryId: 'c-food', categoryName: 'Food', sortOrder: 2, qtySold: 8, itemSalesRp: 100000 },
      ],
    });
    renderPage(`/admin?date=${YESTERDAY}`);
    await waitForLoaded();

    const card = screen.getByRole('region', { name: `Menu sold on ${formatDayLabel(YESTERDAY)}` });
    expect(within(card).getByText('Rp400.000')).toBeInTheDocument();
    const legend = within(card).getByRole('table');
    const rows = within(legend).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^Coffee.*Rp300\.000.*75%.*\+50%$/),
      expect.stringMatching(/^Food.*Rp100\.000.*25%.*0%$/),
    ]);
  });

  it('leaves the donut out on a day with no transactions', async () => {
    summaryByDay[TODAY] = makeEmptySummary();
    renderPage();
    await waitForLoaded();

    expect(screen.queryByRole('region', { name: 'Menu sold today' })).toBeNull();
    expect(screen.getByText('No hourly orders to show yet today.')).toBeInTheDocument();
  });
});
