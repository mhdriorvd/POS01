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
  type ShiftReportDto,
  type ShiftSummaryDto,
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
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function requestedDays(): string[] {
  return getSummary.mock.calls.map(([range]) => {
    if (!range?.from) throw new Error('getSummary needs a range');
    expect(range.from).toBe(range.to);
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

describe('Daily summary previous-day comparison', () => {
  it('shows net sales 100000 against 80000 as +25% against the previous day', async () => {
    summaryByDay[TODAY] = makeSummary({ netSalesRp: 100000, orderCount: 10 });
    summaryByDay[YESTERDAY] = makeSummary({ netSalesRp: 80000, orderCount: 8 });
    renderPage();
    await waitForLoaded();

    const label = formatDayLabel(YESTERDAY);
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
    const label = formatDayLabel(YESTERDAY);
    expect(within(headline).getAllByText(`-8% vs ${label}`)).toHaveLength(2);
    expect(within(headline).getByText(`Same as ${label}`)).toBeInTheDocument();
  });

  it('says there were no sales when the previous day had none, never Infinity or NaN', async () => {
    summaryByDay[TODAY] = makeSummary({ netSalesRp: 100000, orderCount: 10 });
    summaryByDay[YESTERDAY] = makeEmptySummary();
    renderPage();
    await waitForLoaded();

    const label = formatDayLabel(YESTERDAY);
    const headline = screen.getByRole('region', { name: 'Sales headline' });
    expect(within(headline).getAllByText(`No sales on ${label}`)).toHaveLength(3);
    expect(document.body.textContent).not.toMatch(/Infinity|NaN/);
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
