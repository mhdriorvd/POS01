import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AdminShell } from '../../src/client/features/admin/AdminShell';
import { CouponSettingsPage } from '../../src/client/features/admin/CouponSettingsPage';
import { InventoryBatchPage } from '../../src/client/features/admin/InventoryBatchPage';
import { MenuRecipePage } from '../../src/client/features/admin/MenuRecipePage';
import { TableQrPage } from '../../src/client/features/admin/TableQrPage';
import { LoginPage } from '../../src/client/features/auth/LoginPage';
import {
  authApi,
  catalogApi,
  setUnauthorizedHandler,
} from '../../src/client/lib/api';

const originalFetch = globalThis.fetch;

beforeEach(() => {
  setUnauthorizedHandler(null);
  globalThis.sessionStorage?.clear();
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

describe('AdminShell navigation accessibility', () => {
  it('groups destinations, toggles collapse with aria-expanded, and marks active route with aria-current', () => {
    const onLogout = vi.fn();
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Pemilik" onLogout={onLogout}>
          <h1>Stok dan Sub-Resep</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getByText('Katalog & Resep')).toBeInTheDocument();
    expect(screen.getByText('Inventory')).toBeInTheDocument();
    expect(screen.getByText('Operasional')).toBeInTheDocument();
    expect(screen.getByText('Laporan')).toBeInTheDocument();
    expect(screen.getByText('Pengaturan')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Stok & Bahan/i })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: /Menu & Resep/i })).not.toHaveAttribute(
      'aria-current',
    );

    const toggle = screen.getByRole('button', { name: /Ciutkan menu/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Collapsed rail keeps accessible names and active marker
    expect(screen.getByRole('link', { name: /Stok & Bahan/i })).toHaveAttribute(
      'aria-current',
      'page',
    );

    expect(screen.getByText('Kafe Uji')).toBeInTheDocument();
    expect(screen.getByText('Pemilik')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Keluar/i }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('uses [LOGO KAFE] fallback when outlet name is empty', () => {
    render(
      <MemoryRouter initialEntries={['/admin/menu']}>
        <AdminShell outletName="   " userName="Pemilik" onLogout={vi.fn()}>
          <h1>Menu</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getAllByText('[LOGO KAFE]').length).toBeGreaterThanOrEqual(1);
  });

  it('opens mobile drawer, closes on Escape, and restores focus to trigger button', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/tables']}>
        <AdminShell outletName="Kafe Uji" userName="Pemilik" onLogout={vi.fn()}>
          <h1>Meja & QR</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: /Buka menu navigasi/i });
    trigger.focus();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog', { name: /Menu navigasi/i });
    expect(dialog).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Menu navigasi/i })).not.toBeInTheDocument();
    });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });
});

describe('InventoryBatchPage states', () => {
  it('shows loading state and then empty state with add ingredient action', async () => {
    let resolveIngredients!: (value: Response) => void;
    globalThis.fetch = vi.fn().mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveIngredients = resolve;
      }),
    );

    render(
      <MemoryRouter>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/Memuat daftar bahan/i);

    resolveIngredients(jsonResponse({ ingredients: [] }));

    await waitFor(() => {
      expect(screen.getByText(/Belum ada bahan baku atau sub-resep/i)).toBeInTheDocument();
    });
    expect(
      screen.getAllByRole('button', { name: /Tambah bahan/i }).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('shows error state with retry action when API fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: 'Server tidak merespons.', code: 'SERVER_ERROR' }, 500),
      )
      .mockResolvedValueOnce(jsonResponse({ ingredients: [] }));
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Daftar bahan gagal dimuat/i);
    });

    fireEvent.click(screen.getByRole('button', { name: /Coba lagi/i }));

    await waitFor(() => {
      expect(screen.getByText(/Belum ada bahan baku atau sub-resep/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('LoginPage validation', () => {
  it('validates email and password inline before sending request', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Masuk ke sistem/i }));

    expect(screen.getByText(/Email wajib diisi/i)).toBeInTheDocument();
    expect(screen.getByText(/Kata sandi wajib diisi/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Email/i), {
      target: { value: 'bukan-email' },
    });
    fireEvent.change(screen.getByLabelText(/Kata sandi/i), {
      target: { value: 'rahasia123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke sistem/i }));

    expect(screen.getByText(/Format email tidak valid/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('displays server error message when login returns 401', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      jsonResponse({ error: 'Email atau kata sandi salah.', code: 'INVALID_CREDENTIALS' }, 401),
    );

    render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), {
      target: { value: 'pemilik@kafe.id' },
    });
    fireEvent.change(screen.getByLabelText(/Kata sandi/i), {
      target: { value: 'salah123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke sistem/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Email atau kata sandi salah.');
    });
  });
});

describe('Fix Round 1 regression tests', () => {
  it('supports WAI-ARIA ArrowRight keyboard tab navigation and renders error state across InventoryBatchPage tabs', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ error: 'Basis data sibuk.', code: 'DB_BUSY' }, 500),
      );
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    const firstTab = screen.getByRole('tab', { name: 'Daftar Bahan' });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Daftar bahan gagal dimuat/i);
    });

    expect(firstTab).toHaveAttribute('tabindex', '0');
    const stockInTab = screen.getByRole('tab', { name: 'Stok Masuk' });
    expect(stockInTab).toHaveAttribute('tabindex', '-1');

    firstTab.focus();
    fireEvent.keyDown(firstTab, { key: 'ArrowRight' });
    expect(stockInTab).toHaveFocus();
    expect(stockInTab).toHaveAttribute('aria-selected', 'true');
    expect(stockInTab).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      stockInTab.getAttribute('id'),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Daftar bahan gagal dimuat/i);

    fireEvent.keyDown(stockInTab, { key: 'ArrowRight' });
    const subRecipeTab = screen.getByRole('tab', { name: 'Sub-Resep & Produksi Batch' });
    expect(subRecipeTab).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/Daftar sub-resep gagal dimuat/i);

    fireEvent.keyDown(subRecipeTab, { key: 'ArrowRight' });
    const opnameTab = screen.getByRole('tab', { name: 'Stok Opname & Waste' });
    expect(opnameTab).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/Daftar bahan gagal dimuat/i);
  });

  it('rejects incomplete opname rows inline and clears stale formula on sub-recipe fetch error', async () => {
    const mockIngredients = [
      {
        id: 'ing-1',
        outletId: 'out-1',
        sku: 'SKU-RAW-1',
        name: 'Gula Pasir',
        ingredientType: 'RAW',
        baseUnit: 'gram',
        purchaseUnit: 'kg',
        purchaseConversion: 1000,
        currentStock: 500,
        minStock: 100,
        wacCostMicros: 15000,
        subRecipeYieldQty: null,
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'sr-1',
        outletId: 'out-1',
        sku: 'SKU-SR-1',
        name: 'Sirup A',
        ingredientType: 'SUB_RECIPE',
        baseUnit: 'ml',
        purchaseUnit: 'ml',
        purchaseConversion: 1,
        currentStock: 100,
        minStock: 50,
        wacCostMicros: 20000,
        subRecipeYieldQty: 1000,
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'sr-2',
        outletId: 'out-1',
        sku: 'SKU-SR-2',
        name: 'Sirup B',
        ingredientType: 'SUB_RECIPE',
        baseUnit: 'ml',
        purchaseUnit: 'ml',
        purchaseConversion: 1,
        currentStock: 50,
        minStock: 20,
        wacCostMicros: 25000,
        subRecipeYieldQty: 500,
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
    ];

    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(jsonResponse({ ingredients: mockIngredients }));
      }
      if (url.includes('/api/inventory/sub-recipes/sr-1')) {
        return Promise.resolve(
          jsonResponse({
            ingredientId: 'sr-1',
            yieldQty: 1000,
            lines: [
              {
                ingredientId: 'ing-1',
                ingredientName: 'Gula Pasir',
                ingredientSku: 'SKU-RAW-1',
                baseUnit: 'gram',
                qty: 500,
              },
            ],
          }),
        );
      }
      if (url.includes('/api/inventory/sub-recipes/sr-2')) {
        return Promise.resolve(
          jsonResponse({ error: 'Formula korup.', code: 'FORMULA_ERROR' }, 500),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Gula Pasir')).toBeInTheDocument();
    });

    // Opname incomplete row validation
    fireEvent.click(screen.getByRole('tab', { name: 'Stok Opname & Waste' }));
    const opSelect = screen.getByLabelText(/Bahan #1/i);
    fireEvent.change(opSelect, { target: { value: 'ing-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Simpan stok opname/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Baris opname #1 belum lengkap/i);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/api/inventory/opname')),
    ).toBe(false);

    // Sub-recipe stale formula cleared on error
    fireEvent.click(screen.getByRole('tab', { name: 'Sub-Resep & Produksi Batch' }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Hasil teoritis per 1 batch/i)).toHaveValue(1000);
    });

    fireEvent.change(screen.getByLabelText(/Pilih sub-resep/i), { target: { value: 'sr-2' } });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Formula korup.');
    });
    expect(screen.getByLabelText(/Hasil teoritis per 1 batch/i)).toHaveValue(null);
    expect(screen.getByText(/Belum ada komponen bahan pada formula ini/i)).toBeInTheDocument();
  });

  it('uses aria-pressed filter group on TableQrPage and shows empty filtered StateView with reset action', async () => {
    let tablesState = [
      {
        id: 'tbl-1',
        outletId: 'out-1',
        area: 'Indoor',
        code: 'T01',
        label: 'Meja 01',
        qrToken: 'abcdef1234567890',
        capacity: 4,
        status: 'AVAILABLE',
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'tbl-2',
        outletId: 'out-1',
        area: 'Outdoor',
        code: 'T02',
        label: 'Meja 02',
        qrToken: '1234567890abcdef',
        capacity: 2,
        status: 'AVAILABLE',
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
    ];

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/catalog/tables/tbl-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { area: string };
        tablesState = tablesState.map((t) => (t.id === 'tbl-1' ? { ...t, area: body.area } : t));
        return Promise.resolve(jsonResponse({ table: tablesState[0] }));
      }
      if (url.includes('/api/catalog/tables')) {
        return Promise.resolve(jsonResponse({ tables: tablesState }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <TableQrPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Meja 01')).toBeInTheDocument();
    });

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    const filterGroup = screen.getByRole('group', { name: /Filter area meja/i });
    expect(filterGroup).toBeInTheDocument();

    const indoorBtn = screen.getByRole('button', { name: 'Indoor' });
    fireEvent.click(indoorBtn);
    expect(indoorBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Meja 02')).not.toBeInTheDocument();

    // Move sole Indoor table to Outdoor while Indoor filter stays active
    fireEvent.click(screen.getByRole('button', { name: 'Ubah Meja 01' }));
    fireEvent.change(screen.getByLabelText('Area'), { target: { value: 'Outdoor' } });
    fireEvent.click(screen.getByRole('button', { name: /Simpan meja/i }));

    await waitFor(() => {
      expect(screen.getByText(/Tidak ada meja pada area ini/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Tampilkan semua area/i }));
    expect(screen.getByText('Meja 01')).toBeInTheDocument();
    expect(screen.getByText('Meja 02')).toBeInTheDocument();
  });

  it('loads inactive ingredients, matches server Ojol net margin formula, and clears stale rule fields in MenuRecipePage', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/catalog')) {
        return Promise.resolve(
          jsonResponse({
            categories: [],
            products: [
              {
                id: 'prod-1',
                outletId: 'out-1',
                categoryId: null,
                sku: 'MNU-1',
                barcode: null,
                name: 'Kopi Susu',
                description: '',
                imageUrl: null,
                productType: 'REGULAR',
                station: 'BAR',
                priceRp: 20000,
                isActive: true,
                manualAvailableOverride: false,
                sortOrder: 0,
                isAvailable: true,
                unavailableVariantIds: [],
                channelPrices: { GOFOOD: 25000 },
                channelPriceOverrides: [{ channelCode: 'GOFOOD', overridePriceRp: 25000 }],
                estimatedCogsRp: 10000,
                normalMarginPct: 50,
                ojolNetMarginPct: { GOFOOD: 50 },
                baseRecipe: [
                  {
                    ingredientId: 'ing-inactive',
                    ingredientName: 'Susu Lama',
                    baseUnit: 'ml',
                    qty: 100,
                    roleTag: 'MILK',
                  },
                ],
                variantGroups: [
                  {
                    id: 'vg-1',
                    name: 'Ukuran',
                    isRequired: true,
                    isMultiSelect: false,
                    sortOrder: 0,
                    variants: [
                      {
                        id: 'vo-1',
                        name: 'Large',
                        priceDeltaRp: 5000,
                        isDefault: false,
                        sortOrder: 0,
                        isActive: true,
                        isAvailable: true,
                        rules: [
                          {
                            id: 'vr-1',
                            ruleType: 'ADD',
                            targetRoleTag: null,
                            targetIngredientId: 'ing-inactive',
                            replacementIngredientId: null,
                            qty: 50,
                            scaleFactor: null,
                          },
                        ],
                      },
                    ],
                  },
                ],
                comboItems: [],
                createdAt: '2026-12-23T00:00:00.000Z',
                updatedAt: '2026-12-23T00:00:00.000Z',
              },
            ],
            deliveryChannels: [
              {
                id: 'ch-1',
                outletId: 'out-1',
                channelCode: 'GOFOOD',
                displayName: 'GoFood',
                isActive: true,
                defaultMarkupPct: 20,
                commissionPct: 20,
                createdAt: '2026-12-23T00:00:00.000Z',
                updatedAt: '2026-12-23T00:00:00.000Z',
              },
            ],
          }),
        );
      }
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(
          jsonResponse({
            ingredients: [
              {
                id: 'ing-inactive',
                outletId: 'out-1',
                sku: 'SKU-OLD',
                name: 'Susu Lama',
                ingredientType: 'RAW',
                baseUnit: 'ml',
                purchaseUnit: 'ml',
                purchaseConversion: 1,
                currentStock: 0,
                minStock: 0,
                wacCostMicros: 100000,
                subRecipeYieldQty: null,
                isActive: false,
                createdAt: '2026-12-23T00:00:00.000Z',
                updatedAt: '2026-12-23T00:00:00.000Z',
              },
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <MenuRecipePage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Kopi Susu')).toBeInTheDocument();
    });

    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/api/inventory/ingredients?includeInactive=true'),
      ),
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Ubah Kopi Susu' }));
    // Inactive ingredient remains labeled and feeds accurate COGS (100 * 100 = Rp10.000)
    expect(screen.getAllByRole('option', { name: /Susu Lama \(ml\) \(Nonaktif\)/i }).length).toBeGreaterThanOrEqual(1);
    // GoFood override 25.000, komisi 20% = 5.000, netRevenue = 20.000, cogs = 10.000 => margin 50%
    expect(screen.getByText(/Harga efektif: Rp25\.000 \| Est\. margin bersih:/i)).toBeInTheDocument();
    expect(screen.getByText(/Harga efektif: Rp25\.000 \| Est\. margin bersih:/i)).toHaveTextContent('50%');

    // Negative/invalid override never shows RpNaN
    fireEvent.change(screen.getByLabelText(/GoFood \(markup/i), { target: { value: 'abc' } });
    expect(screen.queryByText(/RpNaN/i)).not.toBeInTheDocument();

    // Switching ruleType clears stale targetIngredientId
    const ruleSelect = screen.getByLabelText(/Aturan #1/i);
    fireEvent.change(ruleSelect, { target: { value: 'REMOVE' } });
    expect(screen.getByLabelText(/Atau bahan target/i)).toHaveValue('');
  });
});

describe('Final fix wave regression tests', () => {
  it('uses cookie-only credentials without sessionStorage/Bearer and invokes unauthorized handler on non-auth 401', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/login') {
        return Promise.resolve(
          jsonResponse({
            token: 'raw-secret-token',
            expiresAt: '2026-12-24T00:00:00.000Z',
            user: {
              id: 'u-1',
              outlet_id: 'out-1',
              name: 'Pemilik',
              email: 'owner@kafe.id',
              role: 'OWNER',
              is_active: true,
              has_pin: true,
              created_at: '2026-12-23T00:00:00.000Z',
              updated_at: '2026-12-23T00:00:00.000Z',
            },
          }),
        );
      }
      if (url === '/api/auth/me') {
        return Promise.resolve(
          jsonResponse({ error: 'Belum masuk.', code: 'UNAUTHORIZED' }, 401),
        );
      }
      return Promise.resolve(
        jsonResponse({ error: 'Sesi berakhir.', code: 'UNAUTHORIZED' }, 401),
      );
    });
    globalThis.fetch = fetchMock;

    await authApi.login('owner@kafe.id', 'rahasia123');
    expect(globalThis.sessionStorage.length).toBe(0);

    await expect(authApi.me()).rejects.toThrow();
    expect(onUnauthorized).not.toHaveBeenCalled();

    const catalogCall = catalogApi.getCatalog(true);
    await expect(catalogCall).rejects.toThrow();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const lastInit = fetchMock.mock.calls[2][1] as RequestInit;
    expect(lastInit.credentials).toBe('include');
    const hdrs = (lastInit.headers ?? {}) as Record<string, string>;
    expect(hdrs.Authorization).toBeUndefined();
  });

  it('rejects /admin-evil redirect targets on LoginPage and allows /admin/tables', async () => {
    const ownerUser = {
      id: 'u-1',
      outlet_id: 'out-1',
      name: 'Pemilik',
      email: 'owner@kafe.id',
      role: 'OWNER',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };
    globalThis.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          token: 'tok',
          expiresAt: '2026-12-24T00:00:00.000Z',
          user: ownerUser,
        }),
      ),
    );

    const { unmount } = render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/admin-evil' } }]}>
        <Routes>
          <Route path="/login" element={<LoginPage onLoginSuccess={vi.fn()} />} />
          <Route path="/admin/inventory" element={<div>Halaman Inventori</div>} />
          <Route path="/admin-evil" element={<div>Halaman Salah</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'owner@kafe.id' } });
    fireEvent.change(screen.getByLabelText(/Kata sandi/i), { target: { value: 'rahasia123' } });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke sistem/i }));

    await waitFor(() => {
      expect(screen.getByText('Halaman Inventori')).toBeInTheDocument();
    });
    expect(screen.queryByText('Halaman Salah')).not.toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/admin/tables' } }]}>
        <Routes>
          <Route path="/login" element={<LoginPage onLoginSuccess={vi.fn()} />} />
          <Route path="/admin/tables" element={<div>Halaman Meja</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'owner@kafe.id' } });
    fireEvent.change(screen.getByLabelText(/Kata sandi/i), { target: { value: 'rahasia123' } });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke sistem/i }));

    await waitFor(() => {
      expect(screen.getByText('Halaman Meja')).toBeInTheDocument();
    });
  });

  it('keeps numeric drafts, preserves coupon ISO datetimes, excludes CAFE_COURIER, and keeps canonical order in CouponSettingsPage', async () => {
    let couponPatchBody: Record<string, unknown> | null = null;
    let channelPutBody: { channels: Array<{ channelCode: string }> } | null = null;

    const initialTaxRules = [
      { id: 't1', outletId: 'out-1', orderType: 'DELIVERY', serviceChargePct: 0, taxPct: 10, taxIncludesService: false, updatedAt: '' },
      { id: 't2', outletId: 'out-1', orderType: 'DINE_IN', serviceChargePct: 5, taxPct: 10, taxIncludesService: true, updatedAt: '' },
      { id: 't3', outletId: 'out-1', orderType: 'TAKEAWAY', serviceChargePct: 0, taxPct: 10, taxIncludesService: false, updatedAt: '' },
    ];
    const initialChannels = [
      { id: 'c0', outletId: 'out-1', channelCode: 'CAFE_COURIER', displayName: 'Kurir Kafe', isActive: true, defaultMarkupPct: 0, commissionPct: 0, createdAt: '', updatedAt: '' },
      { id: 'c1', outletId: 'out-1', channelCode: 'GOFOOD', displayName: 'GoFood', isActive: true, defaultMarkupPct: 20, commissionPct: 20, createdAt: '', updatedAt: '' },
      { id: 'c2', outletId: 'out-1', channelCode: 'GRABFOOD', displayName: 'GrabFood', isActive: true, defaultMarkupPct: 20, commissionPct: 20, createdAt: '', updatedAt: '' },
      { id: 'c3', outletId: 'out-1', channelCode: 'SHOPEEFOOD', displayName: 'ShopeeFood', isActive: true, defaultMarkupPct: 20, commissionPct: 20, createdAt: '', updatedAt: '' },
    ];

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/catalog/coupons/cpn-1') && init?.method === 'PATCH') {
        couponPatchBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve(
          jsonResponse({
            coupon: {
              id: 'cpn-1',
              outletId: 'out-1',
              code: 'PAGI10',
              name: 'Promo Pagi',
              discountType: 'PERCENT',
              discountValue: 10,
              maxDiscountAmount: null,
              minOrderAmount: 0,
              channelScope: 'BOTH',
              quota: null,
              usedCount: 0,
              validFrom: '2026-12-01T08:00:00+07:00',
              validUntil: '2026-12-31T23:59:59+07:00',
              isActive: true,
              createdAt: '',
              updatedAt: '',
            },
          }),
        );
      }
      if (url.includes('/api/catalog/coupons')) {
        return Promise.resolve(
          jsonResponse({
            coupons: [
              {
                id: 'cpn-1',
                outletId: 'out-1',
                code: 'PAGI10',
                name: 'Promo Pagi',
                discountType: 'PERCENT',
                discountValue: 10,
                maxDiscountAmount: null,
                minOrderAmount: 0,
                channelScope: 'BOTH',
                quota: null,
                usedCount: 0,
                validFrom: '2026-12-01T08:00:00+07:00',
                validUntil: '2026-12-31T23:59:59+07:00',
                isActive: true,
                createdAt: '',
                updatedAt: '',
              },
            ],
          }),
        );
      }
      if (url === '/api/settings/tax-rules' && init?.method === 'PUT') {
        return Promise.resolve(jsonResponse({ taxRules: initialTaxRules }));
      }
      if (url === '/api/settings/delivery-channels' && init?.method === 'PUT') {
        channelPutBody = JSON.parse(String(init.body)) as { channels: Array<{ channelCode: string }> };
        return Promise.resolve(
          jsonResponse({
            deliveryChannels: [
              initialChannels[0],
              initialChannels[1],
              initialChannels[2],
              initialChannels[3],
            ],
          }),
        );
      }
      if (url === '/api/settings') {
        return Promise.resolve(
          jsonResponse({
            outlet: {
              id: 'out-1',
              name: 'Kafe Uji',
              address: 'Jl. Uji',
              phone: '0812',
              logoUrl: null,
              staticQrisUrl: null,
              demoPaymentEnabled: false,
              kdsSlaWarnMin: 5,
              kdsSlaCriticalMin: 10,
              printerConfig: {},
              language: 'id',
              createdAt: '',
              updatedAt: '',
            },
            taxRules: initialTaxRules,
            deliveryChannels: initialChannels,
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <CouponSettingsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('PAGI10')).toBeInTheDocument();
    });

    // Preserve ISO datetime when unchanged on edit
    fireEvent.click(screen.getByRole('button', { name: /Ubah/i }));
    const couponForm = document.getElementById('coupon-form');
    expect(couponForm).toHaveAttribute('novalidate');
    fireEvent.click(screen.getByRole('button', { name: /Simpan kupon/i }));
    await waitFor(() => {
      expect(couponPatchBody).not.toBeNull();
    });
    expect(couponPatchBody!.validFrom).toBe('2026-12-01T08:00:00+07:00');
    expect(couponPatchBody!.validUntil).toBe('2026-12-31T23:59:59+07:00');

    // Outlet SLA clears cleanly without snapping back to 1
    fireEvent.click(screen.getByRole('tab', { name: 'Profil Outlet & QRIS' }));
    const slaInput = screen.getByLabelText(/Peringatan SLA KDS/i);
    fireEvent.change(slaInput, { target: { value: '' } });
    expect(slaInput).toHaveValue(null);
    fireEvent.click(screen.getByRole('button', { name: /Simpan profil outlet/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Batas SLA KDS/i);

    // Tax rules preserve canonical order after save and allow clearing input
    fireEvent.click(screen.getByRole('tab', { name: 'Pajak & Layanan' }));
    const taxLabelsBefore = screen.getAllByText(/Makan di Tempat|Bungkus|Antar/);
    expect(taxLabelsBefore.map((el) => el.textContent)).toEqual([
      'Makan di Tempat',
      'Bungkus',
      'Antar',
    ]);
    const svcInput = document.getElementById('tax-svc-DINE_IN') as HTMLInputElement;
    fireEvent.change(svcInput, { target: { value: '' } });
    expect(svcInput.value).toBe('');
    fireEvent.change(svcInput, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /Simpan aturan pajak/i }));
    await waitFor(() => {
      expect(screen.getByText(/Aturan pajak dan biaya layanan berhasil disimpan/i)).toBeInTheDocument();
    });
    expect(
      screen.getAllByText(/Makan di Tempat|Bungkus|Antar/).map((el) => el.textContent),
    ).toEqual(['Makan di Tempat', 'Bungkus', 'Antar']);

    // Ojol channels exclude CAFE_COURIER and preserve canonical order after save
    fireEvent.click(screen.getByRole('tab', { name: 'Channel Ojol' }));
    expect(screen.queryByText(/Kurir Kafe/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/^(GoFood|GrabFood|ShopeeFood) \(/).map((el) => el.textContent?.split(' (')[0]),
    ).toEqual(['GoFood', 'GrabFood', 'ShopeeFood']);
    fireEvent.click(screen.getByRole('button', { name: /Simpan pengaturan channel/i }));
    await waitFor(() => {
      expect(channelPutBody).not.toBeNull();
    });
    expect(channelPutBody!.channels.map((ch) => ch.channelCode)).toEqual([
      'GOFOOD',
      'GRABFOOD',
      'SHOPEEFOOD',
    ]);
    expect(
      screen.getAllByText(/^(GoFood|GrabFood|ShopeeFood) \(/).map((el) => el.textContent?.split(' (')[0]),
    ).toEqual(['GoFood', 'GrabFood', 'ShopeeFood']);
  });

  it('clears popup.opener immediately when printing QR sticker and marks #table-form noValidate', async () => {
    const fakePopup = {
      opener: window,
      document: {
        open: vi.fn(),
        write: vi.fn(),
        close: vi.fn(),
      },
    };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(fakePopup as unknown as Window);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:qr-preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/qr-svg')) {
        return Promise.resolve(
          new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
            status: 200,
            headers: { 'Content-Type': 'image/svg+xml' },
          }),
        );
      }
      if (url.includes('/api/catalog/tables')) {
        return Promise.resolve(
          jsonResponse({
            tables: [
              {
                id: 'tbl-1',
                outletId: 'out-1',
                area: 'Indoor',
                code: 'T01',
                label: 'Meja 01',
                qrToken: 'abcdef1234567890',
                capacity: 4,
                status: 'AVAILABLE',
                isActive: true,
                createdAt: '',
                updatedAt: '',
              },
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <TableQrPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Meja 01')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Ubah Meja 01' }));
    expect(document.getElementById('table-form')).toHaveAttribute('novalidate');
    fireEvent.click(screen.getByRole('button', { name: 'Batal' }));

    fireEvent.click(screen.getByRole('button', { name: /Lihat QR/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Cetak stiker/i })).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole('button', { name: /Cetak stiker/i }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(fakePopup.opener).toBeNull();
  });
});
