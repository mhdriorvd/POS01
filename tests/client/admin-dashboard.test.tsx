import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  DailyDecisionDashboard,
  DailyDecisionDashboardView,
} from '../../src/client/features/admin/DailyDecisionDashboard';
import { ReportsPage } from '../../src/client/features/admin/ReportsPage';
import { AdminShell } from '../../src/client/features/admin/AdminShell';
import { InventoryBatchPage } from '../../src/client/features/admin/InventoryBatchPage';
import type {
  FinancialSummaryDto,
  IngredientDto,
  InventoryReportDto,
  ProductPerformanceReportDto,
  ShiftReportDto,
  ShiftSummaryDto,
} from '../../src/client/lib/api';

const originalFetch = globalThis.fetch;

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSummary(overrides: Partial<FinancialSummaryDto> = {}): FinancialSummaryDto {
  return {
    fromIso: '2026-12-23T00:00:00.000Z',
    toIso: '2026-12-23T16:59:59.999Z',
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
    hourlyOrderCounts: [
      { hour: 9, label: '09:00', count: 5, totalRp: 150000 },
      { hour: 12, label: '12:00', count: 9, totalRp: 270000 },
    ],
    ...overrides,
  };
}

function makeInventoryReport(overrides: Partial<InventoryReportDto> = {}): InventoryReportDto {
  return {
    fromIso: '2026-12-23T00:00:00.000Z',
    toIso: '2026-12-23T16:59:59.999Z',
    lowStockItems: [
      {
        id: 'ing-1',
        sku: 'RAW-OAT',
        name: 'Susu Oat Barista',
        ingredientType: 'RAW',
        baseUnit: 'ml',
        currentStock: 250,
        minStock: 1000,
        deficitQty: 750,
        wacCostMicros: 35000,
      },
    ],
    totalInventoryValuationRp: 540000,
    ingredientsValuation: [
      {
        id: 'ing-1',
        sku: 'RAW-OAT',
        name: 'Susu Oat Barista',
        ingredientType: 'RAW',
        baseUnit: 'ml',
        currentStock: 250,
        minStock: 1000,
        wacCostMicros: 35000,
        valuationRp: 8750,
      },
    ],
    wasteSummary: {
      totalEvents: 1,
      totalCostRp: 12000,
      items: [
        {
          id: 'w-1',
          ingredientId: 'ing-1',
          ingredientName: 'Susu Oat Barista',
          baseUnit: 'ml',
          qtyLost: 200,
          unitCostMicros: 60000,
          totalCostRp: 12000,
          notes: 'Tumpah saat steaming',
          userName: 'Raka',
          createdAt: '2026-12-23T05:10:00.000Z',
        },
      ],
    },
    opnameSummary: {
      totalEvents: 1,
      totalAbsDiffQty: 50,
      items: [
        {
          id: 'op-1',
          ingredientId: 'ing-1',
          ingredientName: 'Susu Oat Barista',
          baseUnit: 'ml',
          systemQty: 300,
          actualQty: 250,
          diffQty: -50,
          reason: 'Selisih ukur pagi',
          userName: 'Pemilik',
          createdAt: '2026-12-23T02:00:00.000Z',
        },
      ],
    },
    batchProductions: [
      {
        id: 'b-1',
        subRecipeIngredientId: 'sr-1',
        subRecipeName: 'Sirup Gula Aren',
        baseUnit: 'ml',
        batchMultiplier: 2,
        theoreticalYield: 1000,
        actualYield: 980,
        totalCostRp: 35000,
        unitCostMicros: 35714,
        notes: 'Batch pagi',
        userName: 'Sinta',
        createdAt: '2026-12-23T01:30:00.000Z',
      },
    ],
    ...overrides,
  };
}

function makeProductReport(): ProductPerformanceReportDto {
  return {
    fromIso: '2026-12-23T00:00:00.000Z',
    toIso: '2026-12-23T16:59:59.999Z',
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

function makeShiftSummary(overrides: Partial<ShiftSummaryDto> = {}): ShiftSummaryDto {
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
    openedAt: '2026-12-23T01:00:00.000Z',
    closedAt: null,
    openedByName: 'Budi',
    closedByName: null,
    ...overrides,
  };
}

function makeShiftReport(overrides: Partial<ShiftReportDto> = {}): ShiftReportDto {
  const closedShift = makeShiftSummary({
    id: 'shift-0',
    status: 'CLOSED',
    closedByUserId: 'u-2',
    closedByName: 'Ani',
    actualCashRp: 445000,
    varianceRp: -5000,
    notes: 'Selisih uang koin',
    closedAt: '2026-12-22T15:00:00.000Z',
  });
  return {
    fromIso: '2026-12-23T00:00:00.000Z',
    toIso: '2026-12-23T16:59:59.999Z',
    activeShift: makeShiftSummary(),
    shifts: [closedShift],
    ...overrides,
  };
}

describe('DailyDecisionDashboard Anti-Slop compliance (RF-4.5)', () => {
  it('renders honest empty guidance with zero invented deltas when outlet has 0 transactions', () => {
    render(
      <MemoryRouter>
        <DailyDecisionDashboardView
          summary={{
            grossSalesRp: 0,
            discountRp: 0,
            ojolCommissionRp: 0,
            netSalesRp: 0,
            serviceChargeRp: 0,
            taxRp: 0,
            totalCogsRp: 0,
            grossProfitRp: 0,
            grossMarginPct: 0,
            orderCount: 0,
            hourlyOrderCounts: [],
          }}
          lowStockItems={[]}
          latestShift={null}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Belum ada transaksi hari ini/i)).toBeInTheDocument();
    expect(screen.queryByText(/\+\d+%/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Buka kasir/i })).toHaveAttribute('href', '/pos');
    expect(screen.getByText(/Semua stok bahan baku berada di atas batas minimum/i)).toBeInTheDocument();
    expect(screen.getByText(/Belum ada shift kasir tercatat/i)).toBeInTheDocument();
    expect(screen.getByText('Jam ramai pesanan hari ini (per jam)')).toBeInTheDocument();
  });

  it('renders P&L ledger, named-question SVG chart with toggleable table, low-stock action link, and active/closed shift status', () => {
    const summary = makeSummary();
    const inventory = makeInventoryReport();
    const activeShift = makeShiftSummary();

    const { rerender } = render(
      <MemoryRouter>
        <DailyDecisionDashboardView
          summary={summary}
          lowStockItems={inventory.lowStockItems}
          latestShift={activeShift}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Ringkasan Harian' })).toBeInTheDocument();
    expect(screen.getByText('Rp420.000')).toBeInTheDocument();
    expect(screen.getByText('-Rp20.000')).toBeInTheDocument();
    expect(screen.getByText('-Rp30.000')).toBeInTheDocument();
    expect(screen.getByText('Rp370.000')).toBeInTheDocument();
    expect(screen.getByText('Rp15.000')).toBeInTheDocument();
    expect(screen.getByText('Rp38.500')).toBeInTheDocument();
    expect(screen.getByText('Rp148.000')).toBeInTheDocument();
    expect(screen.getByText('Rp222.000')).toBeInTheDocument();
    expect(screen.getByText(/60%/)).toBeInTheDocument();
    expect(screen.queryByText(/\+\d+%/)).not.toBeInTheDocument();

    // Low stock actionable row links straight to the Stok Masuk tab with the ingredient preselected
    expect(screen.getByText('Susu Oat Barista')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Stok Masuk/i })).toHaveAttribute(
      'href',
      '/admin/inventory?tab=stock-in&ingredientId=ing-1',
    );

    // Active shift status
    expect(screen.getByText('Shift Aktif')).toBeInTheDocument();
    expect(screen.getByText('Budi')).toBeInTheDocument();
    expect(screen.getByText('Rp450.000')).toBeInTheDocument();

    // Named-question figure + high-contrast SVG bars + accessible table
    const figure = screen.getByRole('figure');
    expect(within(figure).getByText('Jam ramai pesanan hari ini (per jam)')).toBeInTheDocument();
    const rect = figure.querySelector('rect');
    expect(rect).not.toBeNull();
    expect(rect?.getAttribute('fill')).toBe('#292524');

    const toggleTableBtn = within(figure).getByRole('button', { name: /Tampilkan tabel/i });
    expect(toggleTableBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggleTableBtn);
    expect(toggleTableBtn).toHaveAttribute('aria-expanded', 'true');
    const dataTable = within(figure).getByRole('table');
    expect(within(dataTable).getByText('12:00')).toBeInTheDocument();
    expect(within(dataTable).getByText('Rp270.000')).toBeInTheDocument();

    // Closed shift with shortage variance
    rerender(
      <MemoryRouter>
        <DailyDecisionDashboardView
          summary={summary}
          lowStockItems={[]}
          latestShift={makeShiftSummary({
            status: 'CLOSED',
            closedByName: 'Ani',
            actualCashRp: 445000,
            varianceRp: -5000,
            closedAt: '2026-12-23T12:00:00.000Z',
          })}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText('Shift Terakhir Ditutup')).toBeInTheDocument();
    expect(screen.getByText('Ani')).toBeInTheDocument();
    expect(screen.getByText(/Kurang Rp5\.000/i)).toBeInTheDocument();
  });

  it('loads data, handles error retry, and falls back to latest shift history when no active shift exists', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'Server sibuk.', code: 'ERR' }, 500))
      .mockResolvedValueOnce(jsonResponse(makeInventoryReport()))
      .mockResolvedValueOnce(jsonResponse(makeShiftReport()))
      .mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/reports/summary')) {
          return Promise.resolve(jsonResponse(makeSummary()));
        }
        if (url.includes('/api/reports/inventory')) {
          return Promise.resolve(jsonResponse(makeInventoryReport()));
        }
        if (url.includes('/api/reports/shifts')) {
          return Promise.resolve(jsonResponse({ fromIso: '', toIso: '', activeShift: null, shifts: [] }));
        }
        if (url.includes('/api/shifts/history')) {
          return Promise.resolve(
            jsonResponse({
              shifts: [
                makeShiftSummary({
                  status: 'CLOSED',
                  closedByName: 'Citra',
                  actualCashRp: 455000,
                  varianceRp: 5000,
                  closedAt: '2026-12-22T15:00:00.000Z',
                }),
              ],
            }),
          );
        }
        return Promise.resolve(jsonResponse({}));
      });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <DailyDecisionDashboard />
      </MemoryRouter>,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/Memuat ringkasan harian/i);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Ringkasan harian gagal dimuat/i);
    });

    fireEvent.click(screen.getByRole('button', { name: /Coba lagi/i }));
    await waitFor(() => {
      expect(screen.getByText('Rp222.000')).toBeInTheDocument();
    });
    expect(screen.getByText('Citra')).toBeInTheDocument();
    expect(screen.getByText(/Lebih Rp5\.000/i)).toBeInTheDocument();
    expect(document.title).toBe('Ringkasan Harian | POS01');
  });
});

describe('ReportsPage filtering, payment separation, tabs, and CSV export', () => {
  it('filters by date range, separates all 8 payment methods, supports keyboard tabs, and downloads CSV via fetch', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/reports/summary')) {
        return Promise.resolve(jsonResponse(makeSummary()));
      }
      if (url.includes('/api/reports/products')) {
        return Promise.resolve(jsonResponse(makeProductReport()));
      }
      if (url.includes('/api/reports/inventory')) {
        return Promise.resolve(jsonResponse(makeInventoryReport()));
      }
      if (url.includes('/api/reports/shifts')) {
        return Promise.resolve(jsonResponse(makeShiftReport()));
      }
      if (url.includes('/api/reports/export.csv')) {
        return Promise.resolve(
          new Response('order_number,total\nPOS-1,50000\n', {
            status: 200,
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': 'attachment; filename="laporan-orders-2026-12-23.csv"',
            },
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock;

    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv-file');
    const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Rp370.000')).toBeInTheDocument();
    });
    expect(document.title).toBe('Laporan | POS01');

    // Verify all 8 payment methods are separated cleanly
    expect(screen.getByText('Tunai')).toBeInTheDocument();
    expect(screen.getByText('QRIS Kasir')).toBeInTheDocument();
    expect(screen.getByText('QRIS Meja')).toBeInTheDocument();
    expect(screen.getByText('Kartu Debit/Kredit')).toBeInTheDocument();
    expect(screen.getByText('Transfer')).toBeInTheDocument();
    expect(screen.getByText('Settlement GoFood')).toBeInTheDocument();
    expect(screen.getByText('Settlement GrabFood')).toBeInTheDocument();
    expect(screen.getByText('Settlement ShopeeFood')).toBeInTheDocument();

    // Date validation: from > to shows inline alert
    fireEvent.change(screen.getByLabelText('Dari tanggal'), { target: { value: '2026-12-25' } });
    fireEvent.change(screen.getByLabelText('Sampai tanggal'), { target: { value: '2026-12-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Terapkan' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Tanggal awal tidak boleh lebih besar dari tanggal akhir/i,
    );

    // Quick range button triggers fetch with updated params
    fireEvent.click(screen.getByRole('button', { name: '7 hari terakhir' }));
    await waitFor(() => {
      expect(requestedUrls.filter((u) => u.includes('/api/reports/summary')).length).toBeGreaterThanOrEqual(2);
    });

    // CSV download uses fetch with credentials: 'include'
    fireEvent.click(screen.getByRole('button', { name: /Unduh CSV Transaksi/i }));
    await waitFor(() => {
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    });
    const csvCall = fetchMock.mock.calls.find(([url]) =>
      String(url).includes('/api/reports/export.csv?type=orders'),
    );
    expect(csvCall).toBeDefined();
    expect((csvCall?.[1] as RequestInit)?.credentials).toBe('include');
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 1050));
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:csv-file');

    // Keyboard tab navigation across all 4 tabs
    const finTab = screen.getByRole('tab', { name: 'Keuangan & Pembayaran' });
    finTab.focus();
    fireEvent.keyDown(finTab, { key: 'ArrowRight' });
    const prodTab = screen.getByRole('tab', { name: 'Performa Menu & Paket' });
    expect(prodTab).toHaveFocus();
    expect(prodTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Kopi Susu Gula Aren')).toBeInTheDocument();

    fireEvent.keyDown(prodTab, { key: 'ArrowRight' });
    const invTab = screen.getByRole('tab', { name: 'Inventory, Waste & Sub-Resep' });
    expect(invTab).toHaveFocus();
    expect(screen.getByText('Sirup Gula Aren')).toBeInTheDocument();
    expect(screen.getByText('Tumpah saat steaming')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Stok Masuk/i })).toHaveAttribute(
      'href',
      '/admin/inventory?tab=stock-in&ingredientId=ing-1',
    );

    fireEvent.keyDown(invTab, { key: 'ArrowRight' });
    const shiftTab = screen.getByRole('tab', { name: 'Riwayat Shift Kasir' });
    expect(shiftTab).toHaveFocus();
    expect(screen.getByText('Selisih uang koin')).toBeInTheDocument();
  });

  it('surfaces Indonesian error alert when CSV download fails instead of navigating away', async () => {
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/reports/summary')) {
        return Promise.resolve(jsonResponse(makeSummary({ orderCount: 0, hourlyOrderCounts: [] })));
      }
      if (url.includes('/api/reports/products')) {
        return Promise.resolve(jsonResponse({ fromIso: '', toIso: '', items: [] }));
      }
      if (url.includes('/api/reports/inventory')) {
        return Promise.resolve(
          jsonResponse(
            makeInventoryReport({
              lowStockItems: [],
              wasteSummary: { totalEvents: 0, totalCostRp: 0, items: [] },
              opnameSummary: { totalEvents: 0, totalAbsDiffQty: 0, items: [] },
              batchProductions: [],
            }),
          ),
        );
      }
      if (url.includes('/api/reports/shifts')) {
        return Promise.resolve(jsonResponse({ fromIso: '', toIso: '', activeShift: null, shifts: [] }));
      }
      if (url.includes('/api/reports/export.csv')) {
        return Promise.resolve(
          jsonResponse({ error: 'Sesi berakhir. Silakan masuk kembali.', code: 'UNAUTHORIZED' }, 401),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Belum ada transaksi pada rentang tanggal ini/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Unduh CSV Transaksi/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Sesi berakhir. Silakan masuk kembali.');
    });
  });

  it('shows error state with Muat ulang laporan button when report endpoints fail', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ error: 'Gangguan basis data.', code: 'DB_ERR' }, 500),
    );
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Laporan gagal dihitung/i);
    });
    expect(screen.getByRole('button', { name: /Muat ulang laporan/i })).toBeInTheDocument();
  });
});

describe('Stok Masuk deep link from the dashboard into InventoryBatchPage', () => {
  function makeIngredient(id: string, name: string, sku: string): IngredientDto {
    return {
      id,
      outletId: 'outlet-1',
      sku,
      name,
      ingredientType: 'RAW',
      baseUnit: 'ml',
      purchaseUnit: 'liter',
      purchaseConversion: 1000,
      currentStock: 250,
      minStock: 1000,
      wacCostMicros: 35000,
      subRecipeYieldQty: null,
      isActive: true,
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    };
  }

  it('opens the Stok Masuk tab with the low-stock ingredient preselected from ?tab=stock-in&ingredientId=', async () => {
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(
          jsonResponse({
            ingredients: [
              makeIngredient('ing-0', 'Kopi Arabika', 'RAW-KOPI'),
              makeIngredient('ing-1', 'Susu Oat Barista', 'RAW-OAT'),
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=stock-in&ingredientId=ing-1']}>
        <Routes>
          <Route path="/admin/inventory" element={<InventoryBatchPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const stockInTab = screen.getByRole('tab', { name: 'Stok Masuk' });
    expect(stockInTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Daftar Bahan' })).toHaveAttribute(
      'aria-selected',
      'false',
    );

    const select = await screen.findByLabelText('Pilih bahan');
    // The select first renders with the default first option; the reconcile effect
    // then applies the deep-linked ingredient, so wait for it instead of asserting once.
    await waitFor(() => expect(select).toHaveValue('ing-1'));
    expect(screen.getByRole('heading', { name: 'Catat Stok Masuk' })).toBeInTheDocument();
  });

  it('falls back to the Daftar Bahan tab and the first ingredient for an unknown tab or ingredient', async () => {
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(
          jsonResponse({ ingredients: [makeIngredient('ing-0', 'Kopi Arabika', 'RAW-KOPI')] }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=tidak-ada&ingredientId=ing-hilang']}>
        <Routes>
          <Route path="/admin/inventory" element={<InventoryBatchPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('tab', { name: 'Daftar Bahan' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByText('Kopi Arabika')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Stok Masuk' }));
    expect(await screen.findByLabelText('Pilih bahan')).toHaveValue('ing-0');
  });
});

describe('AdminShell route matching for /admin index', () => {
  it('marks only Ringkasan Harian active on /admin and never on /admin/inventory, with no Segera tersedia badge', () => {
    const first = render(
      <MemoryRouter initialEntries={['/admin']}>
        <AdminShell outletName="Kafe Uji" userName="Pemilik" onLogout={vi.fn()}>
          <h1>Ringkasan Harian</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Ringkasan Harian' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Stok & Bahan' })).not.toHaveAttribute('aria-current');
    expect(screen.queryByText('Segera tersedia')).not.toBeInTheDocument();
    first.unmount();

    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Pemilik" onLogout={vi.fn()}>
          <h1>Stok & Bahan</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Ringkasan Harian' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(screen.getByRole('link', { name: 'Stok & Bahan' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});

describe('Fix Round 1: refund P&L reconciliation and deferred CSV object URL revocation', () => {
  it('deducts refundedNetSubtotalRp above Omzet Bersih and notes tax-inclusive refundsRp separately on DailyDecisionDashboardView', () => {
    render(
      <MemoryRouter>
        <DailyDecisionDashboardView
          summary={makeSummary({
            orderCount: 1,
            refundCount: 1,
            grossSalesRp: 100000,
            discountRp: 0,
            refundedNetSubtotalRp: 100000,
            refundsRp: 115500,
            ojolCommissionRp: 0,
            netSalesRp: 0,
            serviceChargeRp: 0,
            taxRp: 0,
            totalCogsRp: 0,
            grossProfitRp: 0,
            grossMarginPct: 0,
            hourlyOrderCounts: [],
          })}
          lowStockItems={[]}
          latestShift={null}
        />
      </MemoryRouter>,
    );

    const netRefundLabel = screen.getByText('Pengembalian Dana (subtotal)');
    expect(netRefundLabel.nextElementSibling).toHaveTextContent('-Rp100.000');

    const netSalesLabel = screen.getByText('Omzet Bersih');
    expect(netSalesLabel.nextElementSibling).toHaveTextContent('Rp0');

    const cashRefundNote = screen.getByText('Total kas refund (termasuk layanan & PB1)');
    expect(cashRefundNote.nextElementSibling).toHaveTextContent('Rp115.500');
  });

  it('reconciles refundedNetSubtotalRp and Total kas refund on ReportsPage', async () => {
    globalThis.fetch = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/reports/summary')) {
        return Promise.resolve(
          jsonResponse(
            makeSummary({
              orderCount: 1,
              refundCount: 1,
              grossSalesRp: 100000,
              discountRp: 0,
              refundedNetSubtotalRp: 100000,
              refundsRp: 115500,
              ojolCommissionRp: 0,
              netSalesRp: 0,
              serviceChargeRp: 0,
              taxRp: 0,
              totalCogsRp: 0,
              grossProfitRp: 0,
              grossMarginPct: 0,
              hourlyOrderCounts: [],
            }),
          ),
        );
      }
      if (url.includes('/api/reports/products')) {
        return Promise.resolve(jsonResponse({ fromIso: '', toIso: '', items: [] }));
      }
      if (url.includes('/api/reports/inventory')) {
        return Promise.resolve(
          jsonResponse(
            makeInventoryReport({
              lowStockItems: [],
              wasteSummary: { totalEvents: 0, totalCostRp: 0, items: [] },
              opnameSummary: { totalEvents: 0, totalAbsDiffQty: 0, items: [] },
              batchProductions: [],
            }),
          ),
        );
      }
      if (url.includes('/api/reports/shifts')) {
        return Promise.resolve(jsonResponse({ fromIso: '', toIso: '', activeShift: null, shifts: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Pengembalian Dana (subtotal)')).toBeInTheDocument();
    });
    expect(screen.getByText('Pengembalian Dana (subtotal)').nextElementSibling).toHaveTextContent(
      '-Rp100.000',
    );
    expect(screen.getByText('Omzet Bersih').nextElementSibling).toHaveTextContent('Rp0');
    expect(
      screen.getByText('Total kas refund (termasuk layanan & PB1)').nextElementSibling,
    ).toHaveTextContent('Rp115.500');
  });
});
