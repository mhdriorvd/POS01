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
