import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PosWorkspace } from '../../src/client/features/pos/PosPage';
import {
  ApiError,
  authApi,
  setUnauthorizedHandler,
  type CatalogResponseDto,
} from '../../src/client/lib/api';

const sampleCatalog = {
  categories: [
    { id: 'c1', name: 'Kopi', sortOrder: 1 },
    { id: 'c2', name: 'Makanan', sortOrder: 2 },
  ],
  products: [
    {
      id: 'p1',
      categoryId: 'c1',
      name: 'Es Kopi Susu',
      sku: '89912345',
      barcode: '899999990001',
      productType: 'REGULAR' as const,
      station: 'BAR' as const,
      priceRp: 20000,
      channelPrices: { GOFOOD: 26000 },
      isAvailable: true,
      imageUrl: '/kopi.webp',
      variantGroups: [],
      comboItems: [],
    },
    {
      id: 'p2',
      categoryId: 'c2',
      name: 'Croissant Butter',
      sku: 'CRO-001',
      barcode: null,
      productType: 'REGULAR' as const,
      station: 'KITCHEN' as const,
      priceRp: 18000,
      channelPrices: { GOFOOD: 22000 },
      isAvailable: false,
      imageUrl: '/croissant.webp',
      variantGroups: [],
      comboItems: [],
    },
  ],
  taxRules: {
    DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
    TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
    DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
  },
  deliveryChannels: [
    { code: 'GOFOOD' as const, name: 'GoFood', defaultMarkupPct: 25, commissionPct: 20 },
    { code: 'CAFE_COURIER' as const, name: 'Kurir Kafe', defaultMarkupPct: 0, commissionPct: 0 },
  ],
};

const liveShapeCatalog: CatalogResponseDto = {
  categories: [
    {
      id: 'c1',
      outletId: 'outlet-1',
      name: 'Kopi',
      sortOrder: 1,
      isActive: true,
      createdAt: '2026-12-23T00:00:00.000Z',
    },
  ],
  products: [
    {
      id: 'p1',
      outletId: 'outlet-1',
      categoryId: 'c1',
      sku: 'KOPI-01',
      barcode: '899111222333',
      name: 'Kopi Hitam',
      description: 'Espresso dan air panas',
      imageUrl: '/hitam.webp',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
      isActive: true,
      manualAvailableOverride: false,
      sortOrder: 1,
      isAvailable: true,
      unavailableVariantIds: [],
      channelPrices: { GOFOOD: 26000 },
      channelPriceOverrides: [{ channelCode: 'GOFOOD', overridePriceRp: 26000 }],
      estimatedCogsRp: 5000,
      normalMarginPct: 75,
      ojolNetMarginPct: { GOFOOD: 60 },
      baseRecipe: [],
      variantGroups: [],
      comboItems: [],
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    },
  ],
  deliveryChannels: [
    {
      id: 'dc1',
      outletId: 'outlet-1',
      channelCode: 'GOFOOD',
      displayName: 'GoFood',
      isActive: true,
      defaultMarkupPct: 25,
      commissionPct: 20,
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    },
  ],
  taxRules: [
    {
      id: 'tr1',
      outletId: 'outlet-1',
      orderType: 'DINE_IN',
      serviceChargePct: 5,
      taxPct: 10,
      taxIncludesService: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    },
    {
      id: 'tr2',
      outletId: 'outlet-1',
      orderType: 'TAKEAWAY',
      serviceChargePct: 0,
      taxPct: 10,
      taxIncludesService: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    },
    {
      id: 'tr3',
      outletId: 'outlet-1',
      orderType: 'DELIVERY',
      serviceChargePct: 0,
      taxPct: 0,
      taxIncludesService: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    },
  ],
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setUnauthorizedHandler(null);
});

describe('POS Screen (design.md compliance + RF-2.2 + RF-2.5)', () => {
  it('adds item without thumbnail in cart, shows active qty badge on card, and switches price + drops Service Charge on GoFood', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    const productBtn = screen.getByRole('button', { name: /Es Kopi Susu/i });
    fireEvent.click(productBtn);

    // Cart has no product img (AUD-06), Pay CTA shows DINE_IN total (20_000 + 1_000 + 2_100 = 23_100)
    const cart = screen.getByLabelText('Keranjang pesanan');
    expect(cart.querySelectorAll('img')).toHaveLength(0);
    expect(within(cart).getByText(/Layanan \(5%\)/i)).toBeInTheDocument();
    expect(within(cart).getByText(/Pajak PB1 \(10%\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bayar • Rp23\.100/i })).toBeInTheDocument();

    // Active product card displays qty badge "1"
    expect(within(productBtn).getByText('1')).toBeInTheDocument();

    // Switch to Antar -> GoFood (RF-2.2): unit price becomes Rp26.000, Service Charge 0
    fireEvent.click(screen.getByRole('tab', { name: 'Antar' }));
    fireEvent.change(screen.getByLabelText('Channel antar'), { target: { value: 'GOFOOD' } });
    expect(within(cart).queryByText(/Layanan/i)).not.toBeInTheDocument();
    expect(within(cart).queryByText(/Pajak PB1/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bayar • Rp26\.000/i })).toBeInTheDocument();
  });

  it('adds product via rapid barcode scanner keystrokes + Enter when search is unfocused (RF-2.5)', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );
    for (const ch of '89912345') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('button', { name: /Bayar • Rp23\.100/i })).toBeInTheDocument();

    // Also matches barcode field
    for (const ch of '899999990001') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('button', { name: /Bayar • Rp46\.200/i })).toBeInTheDocument();
  });

  it('ignores barcode scanner keystrokes when an input is focused, a dialog is open, or typing is slow (RF-2.5)', () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <div>
          <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
        </div>
      </MemoryRouter>,
    );

    // 1. Input focused
    const searchInput = screen.getByLabelText('Cari menu atau pindai barcode');
    searchInput.focus();
    for (const ch of '89912345') fireEvent.keyDown(searchInput, { key: ch });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Pilih menu dulu' })).toBeDisabled();

    // 2. Dialog open
    searchInput.blur();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    try {
      for (const ch of '89912345') fireEvent.keyDown(window, { key: ch });
      fireEvent.keyDown(window, { key: 'Enter' });
      expect(screen.getByRole('button', { name: 'Pilih menu dulu' })).toBeDisabled();
    } finally {
      document.body.removeChild(dialog);
    }

    // 3. Slow keystrokes (>= 50ms apart)
    for (const ch of '89912345') {
      fireEvent.keyDown(window, { key: ch });
      vi.advanceTimersByTime(60);
    }
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Pilih menu dulu' })).toBeDisabled();
  });

  it('disables unavailable Habis product with solid dark scrim and prevents adding to cart', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    const habisBtn = screen.getByRole('button', { name: /Croissant Butter/i });
    expect(habisBtn).toBeDisabled();
    const habisBadge = within(habisBtn).getByText('Habis');
    expect(habisBadge.parentElement?.className).toContain('bg-[var(--color-scrim-solid)]');
    fireEvent.click(habisBtn);
    expect(screen.getByRole('button', { name: 'Pilih menu dulu' })).toBeDisabled();
  });

  it('shows 4-second Urungkan toast on cart item delete and restores item when clicked', () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Hapus Es Kopi Susu' }));

    expect(screen.getByRole('button', { name: 'Pilih menu dulu' })).toBeDisabled();
    const undoBtn = screen.getByRole('button', { name: 'Urungkan' });
    expect(undoBtn).toBeInTheDocument();

    fireEvent.click(undoBtn);
    expect(screen.getByRole('button', { name: /Bayar • Rp23\.100/i })).toBeInTheDocument();

    // Delete again and let 4s timeout dismiss toast
    fireEvent.click(screen.getByRole('button', { name: 'Hapus Es Kopi Susu' }));
    expect(screen.getByRole('button', { name: 'Urungkan' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByRole('button', { name: 'Urungkan' })).not.toBeInTheDocument();
  });

  it('toggles 4-col photo grid and 5-col compact grid, handles empty search, offline pill, and zero category arrow buttons', () => {
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={sampleCatalog}
          activeShift={{ id: 's1' } as any}
          isOnlineOverride={false}
          pendingOfflineCount={2}
        />
      </MemoryRouter>,
    );

    // Offline pill with count
    expect(screen.getByText('Offline (2 antrean)')).toBeInTheDocument();

    // Category tablist has zero < or > arrow buttons (AUD-10)
    const categoryTablist = screen.getByRole('tablist', { name: 'Kategori menu' });
    expect(within(categoryTablist).queryByRole('button', { name: /^[<>]$/ })).not.toBeInTheDocument();
    expect(within(categoryTablist).queryByText('<')).not.toBeInTheDocument();
    expect(within(categoryTablist).queryByText('>')).not.toBeInTheDocument();

    // Footer unified buttons (AUD-08) and safe area (AUD-02)
    expect(screen.getByRole('button', { name: 'Kupon' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'QR Meja' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pilih menu dulu' })).toBeDisabled();

    // Grid toggle aria-pressed
    const toggleBtn = screen.getByRole('button', { name: /grid/i });
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
    const main = screen.getByRole('main');
    expect(main.querySelectorAll('img').length).toBeGreaterThan(0);

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');
    expect(main.querySelectorAll('img')).toHaveLength(0);

    // Empty search state with Reset pencarian + Item custom
    const searchInput = screen.getByLabelText('Cari menu atau pindai barcode');
    fireEvent.change(searchInput, { target: { value: 'Matcha Unicorn' } });
    expect(screen.getByText('Menu "Matcha Unicorn" tidak ditemukan.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset pencarian' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Item custom/i }).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: 'Reset pencarian' }));
    expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
  });

  it('opens and closes navigation drawer and QR Masuk panel via Escape with focus restored', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    const navTrigger = screen.getByRole('button', { name: 'Buka menu navigasi' });
    navTrigger.focus();
    fireEvent.click(navTrigger);
    expect(screen.getByRole('dialog', { name: 'Menu navigasi kasir' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Menu navigasi kasir' })).not.toBeInTheDocument();
    expect(navTrigger).toHaveFocus();

    const qrTrigger = screen.getByRole('button', { name: /QR Masuk/i });
    fireEvent.click(qrTrigger);
    expect(screen.getByRole('dialog', { name: 'Antrean QR Masuk' })).toBeInTheDocument();
    expect(screen.getByText('Belum ada pesanan QR yang menunggu verifikasi.')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Antrean QR Masuk' })).not.toBeInTheDocument();
    expect(qrTrigger).toHaveFocus();
  });

  it('normalizes live /api/catalog DTO shape (taxRules array + deliveryChannels channelCode/displayName)', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={liveShapeCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Kopi Hitam/i }));
    expect(screen.getByRole('button', { name: /Bayar • Rp23\.100/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Antar' }));
    fireEvent.change(screen.getByLabelText('Channel antar'), { target: { value: 'GOFOOD' } });
    expect(screen.getByRole('button', { name: /Bayar • Rp26\.000/i })).toBeInTheDocument();
  });
});

describe('api.ts 401 unauthorized handler ruling', () => {
  it('does NOT redirect on INVALID_PIN, INVALID_OWNER_PIN, or INVALID_CREDENTIALS, but redirects on UNAUTHORIZED and SESSION_EXPIRED', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    const mockResponse = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    fetchSpy.mockResolvedValueOnce(
      mockResponse(401, { code: 'INVALID_PIN', error: 'PIN salah.' }),
    );
    await expect(authApi.switchPin('0000')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      mockResponse(401, { code: 'INVALID_OWNER_PIN', error: 'PIN Pemilik salah.' }),
    );
    await expect(authApi.verifyOwnerPin('9999')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      mockResponse(401, { code: 'INVALID_CREDENTIALS', error: 'Email atau kata sandi salah.' }),
    );
    await expect(authApi.login('a@b.com', 'wrong')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      mockResponse(401, { code: 'SESSION_EXPIRED', error: 'Sesi berakhir.' }),
    );
    await expect(authApi.switchPin('1234')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    fetchSpy.mockResolvedValueOnce(
      mockResponse(401, { code: 'UNAUTHORIZED', error: 'Belum masuk.' }),
    );
    await expect(authApi.verifyOwnerPin('1234')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(2);
  });
});
