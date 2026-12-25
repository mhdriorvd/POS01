import 'fake-indexeddb/auto';
import { StrictMode, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PosGuard } from '../../src/client/App';
import { PosPage, PosWorkspace } from '../../src/client/features/pos/PosPage';
import { ProductCard, StationPlaceholderIcon } from '../../src/client/features/pos/ProductCard';
import { expectNoBorderedControls } from './helpers/themeGuards';
import {
  ApiError,
  authApi,
  catalogApi,
  ordersApi,
  setUnauthorizedHandler,
  shiftsApi,
  type CatalogResponseDto,
  type CouponDto,
  type OrderRecordDto,
  type PublicUserDto,
  type TableDto,
} from '../../src/client/lib/api';
import {
  cacheCatalogSnapshot,
  clearOfflineDb,
  enqueueOfflineOrder,
  getCachedCatalogSnapshot,
} from '../../src/client/lib/offlineDb';

/**
 * Tap a menu that has options and confirm. Its modal opens with the default options picked, so
 * the common order is the tap and Add to cart.
 */
const addWithDefaults = (menu: RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: menu }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Add to cart/i }));
};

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
    { code: 'CAFE_COURIER' as const, name: 'Cafe courier', defaultMarkupPct: 0, commissionPct: 0 },
  ],
};

/** Es Kopi Susu gains a "Suhu" group defaulting to Dingin; Croissant Butter keeps no temperature group. */
const temperatureCatalog = {
  ...sampleCatalog,
  products: sampleCatalog.products.map((product) =>
    product.id === 'p1'
      ? {
          ...product,
          variantGroups: [
            {
              id: 'vg-suhu',
              name: 'Suhu',
              isRequired: true,
              isMultiSelect: false,
              sortOrder: 1,
              variants: [
                {
                  id: 'v-dingin',
                  name: 'Dingin',
                  priceDeltaRp: 0,
                  isDefault: true,
                  sortOrder: 1,
                  isActive: true,
                  isAvailable: true,
                  rules: [],
                },
                {
                  id: 'v-panas',
                  name: 'Panas',
                  priceDeltaRp: 0,
                  isDefault: false,
                  sortOrder: 2,
                  isActive: true,
                  isAvailable: true,
                  rules: [],
                },
              ],
            },
          ],
        }
      : product,
  ),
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
      highlight: null,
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

const sampleTable: TableDto = {
  id: 't1',
  outletId: 'outlet-1',
  area: 'Indoor',
  code: 'M01',
  label: 'Meja 01',
  qrToken: 'tok-1',
  capacity: 4,
  status: 'AVAILABLE',
  isActive: true,
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
};

const makeCoupon = (overrides: Partial<CouponDto>): CouponDto => ({
  id: 'cp-1',
  outletId: 'outlet-1',
  code: 'HEMAT',
  name: 'Promo Hemat',
  discountType: 'FIXED',
  discountValue: 5000,
  maxDiscountAmount: null,
  minOrderAmount: 0,
  channelScope: 'POS',
  quota: null,
  usedCount: 0,
  validFrom: null,
  validUntil: null,
  isActive: true,
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
  ...overrides,
});

const makeUser = (role: PublicUserDto['role'], name = 'Sari'): PublicUserDto => ({
  id: `u-${role}`,
  outlet_id: 'outlet-1',
  name,
  email: role === 'OWNER' ? 'owner@kafe.test' : null,
  role,
  is_active: true,
  has_pin: true,
  created_at: '2026-12-23T00:00:00.000Z',
  updated_at: '2026-12-23T00:00:00.000Z',
});

beforeEach(async () => {
  await clearOfflineDb();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setUnauthorizedHandler(null);
});

describe('POS Screen (design.md compliance + RF-2.2 + RF-2.5)', () => {
  it('adds an item with its thumbnail in the cart, shows active qty badge on card, and switches price + drops Service Charge on GoFood', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    const productBtn = screen.getByRole('button', { name: /Es Kopi Susu/i });
    fireEvent.click(productBtn);

    const cart = screen.getByLabelText('Order cart');
    // The row carries a decorative 48px thumbnail of the menu photo (the old cart had none).
    expect(cart.querySelectorAll('img')).toHaveLength(1);
    expect(cart.querySelector('img')).toHaveAttribute('alt', '');
    expect(within(cart).getByText(/Service \(5%\)/i)).toBeInTheDocument();
    expect(within(cart).getByText(/PB1 tax \(10%\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay • Rp23\.100/i })).toBeInTheDocument();
    expect(within(productBtn).getByText('1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
    fireEvent.change(screen.getByLabelText('Delivery channel'), { target: { value: 'GOFOOD' } });
    expect(within(cart).queryByText(/Service/i)).not.toBeInTheDocument();
    expect(within(cart).queryByText(/PB1 tax/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay • Rp26\.000/i })).toBeInTheDocument();
  });

  it('adds product via rapid barcode scanner keystrokes + Enter when no field is focused (RF-2.5)', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );
    for (const ch of '89912345') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('button', { name: /Pay • Rp23\.100/i })).toBeInTheDocument();

    for (const ch of '899999990001') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('button', { name: /Pay • Rp46\.200/i })).toBeInTheDocument();

    // Unavailable SKU displays honest notice instead of adding
    for (const ch of 'CRO-001') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByText('"Croissant Butter" is sold out.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay • Rp46\.200/i })).toBeInTheDocument();
  });

  it('opens the options for a scanned menu with variant groups and adds nothing until Add to cart', () => {
    const variantCatalog = {
      ...sampleCatalog,
      products: [
        ...sampleCatalog.products,
        {
          id: 'p3',
          categoryId: 'c1',
          name: 'Caffe Latte',
          sku: 'LAT-01',
          barcode: null,
          productType: 'REGULAR' as const,
          station: 'BAR' as const,
          priceRp: 28000,
          channelPrices: {},
          isAvailable: true,
          imageUrl: null,
          variantGroups: [
            {
              id: 'vg-milk',
              name: 'Pilihan Susu',
              isRequired: true,
              isMultiSelect: false,
              sortOrder: 1,
              variants: [
                {
                  id: 'v-fresh',
                  name: 'Fresh Milk',
                  priceDeltaRp: 0,
                  isDefault: true,
                  sortOrder: 1,
                  isActive: true,
                  isAvailable: true,
                  rules: [],
                },
                {
                  id: 'v-soy',
                  name: 'Soy Milk',
                  priceDeltaRp: 4000,
                  isDefault: false,
                  sortOrder: 2,
                  isActive: true,
                  isAvailable: true,
                  rules: [],
                },
              ],
            },
          ],
          comboItems: [],
        },
      ],
    };
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={variantCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    for (const ch of 'LAT-01') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });

    // Same path as a card tap: the options open with the default picked, the cart stays empty.
    const dialog = screen.getByRole('dialog');
    const cart = screen.getByLabelText('Order cart');
    expect(within(cart).queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole('button', { name: /Add to cart/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(cart).getByText('Fresh Milk')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay • Rp32\.340/i })).toBeInTheDocument();
  });

  it('ignores barcode scanner when input/textarea/select is focused, dialog or nav drawer is open, or typing is slow', () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <div>
          <input aria-label="Input test" />
          <textarea aria-label="Catatan test" />
          <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
        </div>
      </MemoryRouter>,
    );

    const input = screen.getByLabelText('Input test');
    input.focus();
    for (const ch of '89912345') fireEvent.keyDown(input, { key: ch });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();

    // textarea focused
    const textarea = screen.getByLabelText('Catatan test');
    textarea.focus();
    for (const ch of '89912345') fireEvent.keyDown(textarea, { key: ch });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();

    // select focused (on Antar tab)
    fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
    const channelSelect = screen.getByLabelText('Delivery channel');
    channelSelect.focus();
    for (const ch of '89912345') fireEvent.keyDown(channelSelect, { key: ch });
    fireEvent.keyDown(channelSelect, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();

    // nav drawer open (role="dialog")
    channelSelect.blur();
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    for (const ch of '89912345') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });

    // Slow keystrokes (>= 50ms apart)
    for (const ch of '89912345') {
      fireEvent.keyDown(window, { key: ch });
      vi.advanceTimersByTime(60);
    }
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();
  });

  it('disables unavailable Habis product with solid dark scrim and prevents adding to cart', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    const habisBtn = screen.getByRole('button', { name: /Croissant Butter/i });
    expect(habisBtn).toBeDisabled();
    const habisBadge = within(habisBtn).getByText('Sold out');
    expect(habisBadge.parentElement?.className).toContain('bg-[var(--color-scrim-solid)]');
    fireEvent.click(habisBtn);
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();
  });

  it('shows 4s Urungkan toast under StrictMode, restores item repriced for active channel (RF-2.2), and auto-dismisses', () => {
    vi.useFakeTimers();
    render(
      <StrictMode>
        <MemoryRouter>
          <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
        </MemoryRouter>
      </StrictMode>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    expect(screen.getByRole('button', { name: /Pay • Rp23\.100/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Es Kopi Susu' }));
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();

    // Switch channel to Antar -> GoFood before pressing Urungkan
    fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
    fireEvent.change(screen.getByLabelText('Delivery channel'), { target: { value: 'GOFOOD' } });

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('button', { name: /Pay • Rp26\.000/i })).toBeInTheDocument();

    // Delete again and verify 4s dismissal
    fireEvent.click(screen.getByRole('button', { name: 'Remove Es Kopi Susu' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('renders AUD-04 context strip, AUD-02 safe-area footer, AUD-03 tab gap, offline pill, and zero category arrows', () => {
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

    expect(
      screen.getByRole('button', { name: 'Offline (2 queued). View offline queue' }),
    ).toBeInTheDocument();

    // AUD-03 gap-2 on order type tablist & AUD-04 dynamic context strip
    const orderTypeTablist = screen.getByRole('tablist', { name: 'Order type' });
    expect(orderTypeTablist.className).toContain('gap-2');
    expect(screen.getByRole('button', { name: 'Choose table' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Name / queue no.' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
    expect(screen.getByRole('button', { name: 'Name / queue no.' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
    expect(screen.getByLabelText('Delivery channel')).toBeInTheDocument();
    expect(screen.getByLabelText('External order number')).toBeInTheDocument();

    // AUD-02 safe-area bottom calc formula
    const payCta = screen.getByRole('button', { name: 'Add a menu item first' });
    expect(payCta.parentElement?.className).toContain('pb-[calc(20px+env(safe-area-inset-bottom))]');
    expect(payCta).toBeDisabled();

    // AUD-10 zero < or > arrows in the category strip
    const categoryStrip = screen.getByRole('group', { name: 'Menu categories' });
    expect(within(categoryStrip).queryByRole('button', { name: /^[<>]$/ })).not.toBeInTheDocument();

    // AUD-08 secondary actions: the coupon field above the totals, Save in the header, Table QR in the menu
    expect(screen.getByRole('button', { name: 'Coupon code' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Table QR' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Order options' }));
    expect(screen.getByRole('menuitem', { name: 'Table QR' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
  });

  it('marks the active category chip and the in-cart card in terracotta, prices in ink, and keeps controls borderless', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    // No category is selected on load, so no chip wears the terracotta fill yet.
    const strip = screen.getByRole('group', { name: 'Menu categories' });
    const chips = within(strip).getAllByRole('button');
    for (const chip of chips) {
      expect(chip.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(chip.className).not.toContain('bg-[var(--color-accent)]');
    }
    fireEvent.click(within(strip).getByRole('button', { name: 'Kopi' }));
    const active = within(strip).getByRole('button', { name: 'Kopi' });
    const inactive = within(strip).getByRole('button', { name: 'Makanan' });
    expect(active.className).toContain('bg-[var(--color-accent)]');
    expect(inactive.className).toContain('bg-[var(--color-surface-subtle)]');

    const card = screen.getByRole('button', { name: /Es Kopi Susu/i });
    expect(card.className).not.toContain('ring-[var(--color-accent)]');
    fireEvent.click(card);
    expect(card.className).toContain('ring-2');
    expect(card.className).toContain('ring-[var(--color-accent)]');
    expect(within(card).getByText('1').className).toContain('bg-[var(--color-accent)]');
    expect(within(card).getByText(/Rp20\.000/).className).toContain('text-[var(--color-text-primary)]');
    // The grid's scroll container clips at its padding box, so it keeps room for the ring and shadow
    // (padding offset by a negative margin so the cards do not move). jsdom cannot see the clipping.
    const scroller = card.closest('.overflow-y-auto') as HTMLElement;
    expect(scroller.className).toContain('p-1');
    expect(scroller.className).toContain('-m-1');
    expect(scroller.className).not.toContain('pr-0.5');
    expect(screen.getByRole('button', { name: /Pay • Rp/ }).className).toContain('bg-[var(--color-accent)]');
    expectNoBorderedControls(document.body);
  });

  describe('menu cards', () => {
    const renderCatalog = () =>
      render(
        <MemoryRouter>
          <PosWorkspace initialCatalog={temperatureCatalog} activeShift={{ id: 's1' } as any} />
        </MemoryRouter>,
      );

    /** The decorative + circle: the aria-hidden element carrying the tint fill. */
    const plusOf = (card: HTMLElement) =>
      Array.from(card.querySelectorAll('[aria-hidden="true"]')).find((el) =>
        (el.getAttribute('class') ?? '').includes('bg-[var(--color-surface-active)]'),
      );

    it('shows the default temperature tag on the card in ink on soft fill', () => {
      renderCatalog();

      const tag = within(screen.getByRole('button', { name: /Es Kopi Susu/i })).getByText('Iced');
      expect(tag.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(tag.className).toContain('text-[var(--color-text-primary)]');
      expect(tag.className).not.toContain('accent');
      expect(tag.className).not.toContain('text-muted');
      // Shrinkable, so a long tag gives way before the price or the + leaves a 176px card.
      expect(tag.className).toContain('min-w-0');
      expect(tag.className).toContain('truncate');
      expect(tag.className).not.toContain('shrink-0');
      expect(tag).toHaveAttribute('title', 'Iced');

      const plain = screen.getByRole('button', { name: /Croissant Butter/i });
      expect(within(plain).queryByText(/^(Iced|Hot)$/)).not.toBeInTheDocument();
    });

    it('keeps the + affordance decorative inside a single card button', () => {
      renderCatalog();

      const card = screen.getByRole('button', { name: /Es Kopi Susu/i });
      expect(card.querySelectorAll('button')).toHaveLength(0);
      const plus = plusOf(card)!;
      expect(plus).toHaveAttribute('aria-hidden', 'true');
      expect(plus.getAttribute('class')).toContain('bg-[var(--color-surface-active)]');
      expect(plus.getAttribute('class')).toContain('text-[var(--color-accent)]');

      // A sold-out menu cannot be added, so it does not offer the + at all.
      expect(plusOf(screen.getByRole('button', { name: /Croissant Butter/i }))).toBeUndefined();
    });

    it('puts the in-cart badge in the photo\'s top-right corner', () => {
      render(
        <MemoryRouter>
          <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
        </MemoryRouter>,
      );
      // The cart row repeats the name once the menu is added, so the card is found by its price.
      const card = () => screen.getByRole('button', { name: /^(\d+ in cart )?Es Kopi Susu.*Rp\d/ });
      fireEvent.click(card());

      const photoBadge = within(card()).getByLabelText('1 in cart');
      expect(photoBadge.className).toContain('absolute');
      expect(photoBadge.className).toContain('right-2');
      expect(photoBadge.className).toContain('top-2');
      expect(photoBadge.className).not.toContain('left-');
      // Inside the photo box, on top of the picture.
      expect(photoBadge.parentElement!.className).toContain('aspect-[4/3]');
    });

    it('renders a raw temperature name trimmed and ignores a blank tag', () => {
      const product = {
        ...sampleCatalog.products[0],
        description: '',
        manualAvailableOverride: false,
        unavailableVariantIds: [],
        channelOverrides: {},
        sortOrder: 1,
        highlight: null,
      };
      const props = { product, displayPriceRp: 20000, inCartQty: 0, index: 0, onSelect: vi.fn() };

      const { rerender } = render(<ProductCard {...props} temperatureTag="  Hangat " />);
      expect(screen.getByText('Hangat').textContent).toBe('Hangat');

      rerender(<ProductCard {...props} temperatureTag="   " />);
      expect(screen.queryByText('Hangat')).not.toBeInTheDocument();
      expect(screen.getByRole('button').querySelectorAll('[class*="rounded-[var(--radius-pill)]"]')).toHaveLength(0);
    });

    it('calls onSelect once per tap and keeps text selection and the touch callout off', () => {
      const product = {
        ...sampleCatalog.products[0],
        description: '',
        manualAvailableOverride: false,
        unavailableVariantIds: [],
        channelOverrides: {},
        sortOrder: 1,
        highlight: null,
      };
      const onSelect = vi.fn();
      render(
        <ProductCard
          product={product}
          displayPriceRp={20000}
          inCartQty={0}
          index={0}
          temperatureTag={null}
          onSelect={onSelect}
        />,
      );
      const card = screen.getByRole('button');

      fireEvent.click(card);

      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(card.className).toContain('select-none');
      expect(card.className).toContain('[-webkit-touch-callout:none]');
      // A long touch on the photo must not open Android's image menu either: the event is cancelled.
      expect(fireEvent.contextMenu(card)).toBe(false);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('sizes the photo grid columns from the panel width, with no other grid', () => {
      renderCatalog();

      const grid = screen.getByRole('button', { name: /Es Kopi Susu/i }).parentElement!;
      expect(grid.className).toContain('grid-cols-[repeat(auto-fill,minmax(176px,1fr))]');
      expect(grid.className).not.toContain('minmax(136px,1fr)');
      expect(screen.queryByRole('button', { name: /grid/i })).not.toBeInTheDocument();
    });

    it('shows only the chips, the search field and the photo grid: no heading, item count, Custom item or grid toggle', () => {
      renderCatalog();

      const main = screen.getByRole('main', { name: 'Menus' });
      expect(within(main).getAllByRole('searchbox')).toHaveLength(1);
      expect(within(main).queryByRole('heading')).not.toBeInTheDocument();
      expect(within(main).queryByText(/·\s*\d+ items?/)).not.toBeInTheDocument();
      expect(within(main).queryByText(/All menus/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Custom item/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /grid/i })).not.toBeInTheDocument();
      // Every button in the catalog is a chip or a menu card.
      const strip = within(main).getByRole('group', { name: 'Menu categories' });
      const grid = screen.getByRole('button', { name: /Es Kopi Susu/i }).parentElement!;
      for (const button of within(main).getAllByRole('button')) {
        expect(strip.contains(button) || button.parentElement === grid).toBe(true);
      }
    });

    it('has no All chip: with nothing selected every menu shows', () => {
      renderCatalog();

      const strip = screen.getByRole('group', { name: 'Menu categories' });
      const chips = within(strip).getAllByRole('button');
      expect(chips.map((chip) => chip.textContent)).toEqual(['Kopi', 'Makanan']);
      expect(within(strip).queryByRole('button', { name: 'All' })).not.toBeInTheDocument();
      for (const chip of chips) {
        expect(chip).toHaveAttribute('aria-pressed', 'false');
        expect(chip.className).toContain('min-h-[48px]');
      }
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Croissant Butter/i })).toBeInTheDocument();
    });

    it('selects a category on tap and clears it when the active chip is tapped again', () => {
      renderCatalog();

      const strip = screen.getByRole('group', { name: 'Menu categories' });
      const kopi = within(strip).getByRole('button', { name: 'Kopi' });
      fireEvent.click(kopi);
      expect(kopi).toHaveAttribute('aria-pressed', 'true');
      expect(within(strip).getByRole('button', { name: 'Makanan' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Croissant Butter/i })).not.toBeInTheDocument();

      fireEvent.click(kopi);
      expect(kopi).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Croissant Butter/i })).toBeInTheDocument();

      // Tapping another chip while one is active switches to it instead of clearing.
      fireEvent.click(kopi);
      fireEvent.click(within(strip).getByRole('button', { name: 'Makanan' }));
      expect(within(strip).getByRole('button', { name: 'Makanan' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(kopi).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByRole('button', { name: /Croissant Butter/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Es Kopi Susu/i })).not.toBeInTheDocument();
    });

    it('puts natural-width chips on the left of the row and the search field in all the width that is left', () => {
      renderCatalog();

      const main = screen.getByRole('main');
      const strip = screen.getByRole('group', { name: 'Menu categories' });
      const search = within(main).getByLabelText('Search menu or scan a barcode');
      expect(strip.className).toContain('overflow-x-auto');
      expect(strip.className).not.toContain('flex-wrap');
      for (const chip of within(strip).getAllByRole('button')) {
        expect(chip.className).toContain('shrink-0');
        expect(chip.className).toContain('whitespace-nowrap');
      }
      // One row holds the chips first and the search second; below md the search takes its own row.
      const stripBox = strip.parentElement as HTMLElement;
      const row = stripBox.parentElement as HTMLElement;
      expect(row.parentElement).toBe(main);
      expect(row).toContainElement(search);
      expect(row.className).toContain('flex-col');
      expect(row.className).toContain('md:flex-row');
      expect(strip.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // The chips keep their natural width (scrolling when they overflow) under the edge fade.
      expect(stripBox.className).toContain('min-w-0');
      expect(stripBox.className).not.toContain('flex-1');
      const fade = stripBox.querySelector('[aria-hidden="true"]') as HTMLElement;
      expect(fade.className).toContain('bg-gradient-to-l');
      expect(fade.className).toContain('right-0');
      // The search fills the rest of the row, never under 200px, and the full width below md.
      const searchBox = search.parentElement as HTMLElement;
      expect(searchBox.className).toContain('w-full');
      expect(searchBox.className).toContain('md:flex-1');
      expect(searchBox.className).toContain('md:min-w-[200px]');
    });

    it('draws the search field as a 48px input with the input border, a muted placeholder and the magnifier', () => {
      renderCatalog();

      const search = screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' });
      expect(screen.getByText('Search menu or scan a barcode')).toHaveClass('sr-only');
      expect(search).toHaveAttribute('placeholder', 'Search menu…');
      expect(search.className).toContain('placeholder:text-[var(--color-text-muted)]');
      expect(search.className).toContain('border-[var(--color-border-input)]');
      expect(search.className).toContain('min-h-[48px]');
      // Chromium's own cancel x would sit beside the Clear search button, so it is hidden.
      expect(search.className).toContain('[&::-webkit-search-cancel-button]:appearance-none');
      expect((search.parentElement as HTMLElement).querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      expect(within(screen.getByRole('banner')).queryByRole('searchbox')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
      expectNoBorderedControls(screen.getByRole('main'));
    });

    it('filters the grid by name, SKU or barcode within the selected chip', () => {
      renderCatalog();
      const search = screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' });
      const shown = () =>
        ['Es Kopi Susu', 'Croissant Butter'].filter(
          (name) => screen.queryByRole('button', { name: new RegExp(name) }) !== null,
        );

      fireEvent.change(search, { target: { value: 'croiss' } });
      expect(shown()).toEqual(['Croissant Butter']);
      fireEvent.change(search, { target: { value: 'CRO-0' } });
      expect(shown()).toEqual(['Croissant Butter']);
      fireEvent.change(search, { target: { value: '89999999' } });
      expect(shown()).toEqual(['Es Kopi Susu']);
      fireEvent.change(search, { target: { value: '' } });
      expect(shown()).toEqual(['Es Kopi Susu', 'Croissant Butter']);

      // Inside a category the query only looks at that category's menus.
      fireEvent.click(within(screen.getByRole('group', { name: 'Menu categories' })).getByRole('button', { name: 'Kopi' }));
      fireEvent.change(search, { target: { value: 's' } });
      expect(shown()).toEqual(['Es Kopi Susu']);
    });

    it('clears the query from the 48px X and from the empty state, keeping the chip selected', () => {
      renderCatalog();
      const strip = screen.getByRole('group', { name: 'Menu categories' });
      fireEvent.click(within(strip).getByRole('button', { name: 'Kopi' }));
      const search = screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' });

      fireEvent.change(search, { target: { value: 'croissant' } });
      expect(screen.getByText('No menus match "croissant".')).toBeInTheDocument();
      const [clearX, clearEmpty] = screen.getAllByRole('button', { name: 'Clear search' });
      expect(clearX.className).toContain('min-h-[48px]');
      expect(clearX.className).toContain('min-w-[48px]');
      expect(search.parentElement).toContainElement(clearX);
      // The empty state's button is the secondary one, not a money or ink button.
      expect(clearEmpty.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(within(screen.getByRole('main')).queryByRole('heading')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Custom item/i })).not.toBeInTheDocument();

      fireEvent.click(clearEmpty);
      expect(search).toHaveValue('');
      expect(within(strip).getByRole('button', { name: 'Kopi' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();

      fireEvent.change(search, { target: { value: 'zzz' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'Clear search' })[0]);
      expect(search).toHaveValue('');
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
    });

    it('keeps the barcode scanner adding while a query is on screen, and quiet while the field has focus', () => {
      renderCatalog();
      const search = screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' });
      fireEvent.change(search, { target: { value: 'croissant' } });

      // Typing into the field never reaches the scanner.
      search.focus();
      for (const ch of 'CRO-001') fireEvent.keyDown(search, { key: ch });
      fireEvent.keyDown(search, { key: 'Enter' });
      expect(screen.queryByText('"Croissant Butter" is sold out.')).not.toBeInTheDocument();

      // Out of the field, a scan adds the menu even though the grid is filtered to something else.
      search.blur();
      for (const ch of '899999990001') fireEvent.keyDown(window, { key: ch });
      fireEvent.keyDown(window, { key: 'Enter' });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Add to cart/i }));
      expect(within(screen.getByLabelText('Order cart')).getAllByRole('listitem')).toHaveLength(1);
    });

    it('shows a short empty state, without actions, for a category that has no menus', () => {
      render(
        <MemoryRouter>
          <PosWorkspace
            initialCatalog={{
              ...temperatureCatalog,
              categories: [...temperatureCatalog.categories, { id: 'c-empty', name: 'Pastry', sortOrder: 9 }],
            }}
            activeShift={{ id: 's1' } as any}
          />
        </MemoryRouter>,
      );

      fireEvent.click(within(screen.getByRole('group', { name: 'Menu categories' })).getByRole('button', { name: 'Pastry' }));

      expect(screen.getByText('No menus in this category yet.')).toBeInTheDocument();
      const main = screen.getByRole('main');
      const buttons = within(main).getAllByRole('button');
      expect(buttons.every((button) => screen.getByRole('group', { name: 'Menu categories' }).contains(button))).toBe(true);
      expect(screen.queryByRole('button', { name: /Reset/i })).not.toBeInTheDocument();
    });
  });

  describe('rail and top bar', () => {
    const renderCashier = (props: Partial<ComponentProps<typeof PosWorkspace>> = {}) =>
      render(
        <MemoryRouter>
          <PosWorkspace
            initialCatalog={sampleCatalog}
            activeShift={{ id: 's1' } as any}
            currentUser={makeUser('CASHIER', 'Sari Dewi')}
            outletName="Rindang Kopi"
            isOnlineOverride={false}
            onLogout={vi.fn()}
            {...props}
          />
        </MemoryRouter>,
      );

    it('renders the rail with labeled items, the active Cashier marker and owner-only Admin', () => {
      const { unmount } = renderCashier();

      const rail = screen.getByRole('navigation', { name: 'Cashier rail' });
      expect(rail).toHaveClass('hidden', 'lg:flex', 'w-[76px]');

      const cashier = within(rail).getByRole('button', { name: 'Cashier' });
      expect(cashier).toHaveAttribute('aria-current', 'page');
      expect(cashier).toHaveClass(
        'bg-[var(--color-surface-active)]',
        'text-[var(--color-accent)]',
        'font-bold',
      );

      for (const name of ['Drafts', 'History', 'Shift', 'Offline', 'Printer', 'Sign out']) {
        const item = within(rail).getByRole('button', { name });
        expect(item).not.toHaveAttribute('aria-current');
        expect(item.className).not.toContain('text-[var(--color-accent)]');
      }
      expect(within(rail).getByRole('link', { name: 'KDS' })).toHaveAttribute('href', '/kds');

      const items = [...within(rail).getAllByRole('button'), ...within(rail).getAllByRole('link')];
      expect(items).toHaveLength(8);
      for (const item of items) {
        expect(item.className, item.textContent ?? '').toContain('min-h-[56px]');
      }

      expect(within(rail).queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
      expectNoBorderedControls(rail);
      unmount();

      renderCashier({ currentUser: makeUser('OWNER', 'Raka') });
      const ownerRail = screen.getByRole('navigation', { name: 'Cashier rail' });
      const admin = within(ownerRail).getByRole('link', { name: 'Admin' });
      expect(admin).toHaveAttribute('href', '/admin/inventory');
      expect(admin.className).toContain('min-h-[56px]');
    });

    it('puts Printer and a crimson Sign out at the bottom, and omits Sign out without a handler', () => {
      const { unmount } = renderCashier();

      const rail = screen.getByRole('navigation', { name: 'Cashier rail' });
      const labels = within(rail)
        .getAllByRole('button')
        .map((button) => button.textContent);
      expect(labels.slice(-2)).toEqual(['Printer', 'Sign out']);

      const signOut = within(rail).getByRole('button', { name: 'Sign out' });
      expect(signOut).toHaveClass(
        'bg-[var(--color-destructive-bg)]',
        'text-[var(--color-destructive-text)]',
      );
      expect(signOut.querySelector('svg')).not.toBeNull();
      unmount();

      renderCashier({ onLogout: undefined });
      expect(
        within(screen.getByRole('navigation', { name: 'Cashier rail' })).queryByRole('button', {
          name: 'Sign out',
        }),
      ).not.toBeInTheDocument();
    });

    it('signs out from the rail', () => {
      const onLogout = vi.fn();
      renderCashier({ onLogout });

      fireEvent.click(
        within(screen.getByRole('navigation', { name: 'Cashier rail' })).getByRole('button', {
          name: 'Sign out',
        }),
      );
      expect(onLogout).toHaveBeenCalledTimes(1);
    });

    it('shows the queued order count on the rail Offline item only when above zero', () => {
      const { unmount } = renderCashier({ pendingOfflineCount: 3 });
      let rail = screen.getByRole('navigation', { name: 'Cashier rail' });
      const badged = within(rail).getByRole('button', { name: 'Offline orders (3)' });
      expect(within(badged).getByText('3')).toBeInTheDocument();
      // The same 12px badge as the top bar icons.
      expect(within(badged).getByText('3').className).toContain('text-[0.75rem]');
      expect(within(rail).queryByRole('button', { name: 'Offline' })).not.toBeInTheDocument();
      unmount();

      renderCashier({ pendingOfflineCount: 0 });
      rail = screen.getByRole('navigation', { name: 'Cashier rail' });
      const plain = within(rail).getByRole('button', { name: 'Offline' });
      expect(within(plain).queryByText('0')).not.toBeInTheDocument();
    });

    it('opens History, Shift, Offline, Drafts and Printer from the rail', () => {
      renderCashier();
      const rail = screen.getByRole('navigation', { name: 'Cashier rail' });

      const expected: Array<[label: string, dialogName: string]> = [
        ['History', 'Transaction history'],
        ['Shift', 'Cashier shift open'],
        ['Offline', 'Offline queue'],
        ['Drafts', 'Saved drafts'],
        ['Printer', 'Bluetooth printer settings'],
      ];
      for (const [label, dialogName] of expected) {
        fireEvent.click(within(rail).getByRole('button', { name: label }));
        const dialog = screen.getByRole('dialog', { name: dialogName });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      }
    });

    it('hands the rail Drafts, History and Shift to their route overrides', () => {
      const onOpenDrafts = vi.fn();
      const onOpenHistory = vi.fn();
      const onOpenShift = vi.fn();
      renderCashier({ onOpenDrafts, onOpenHistory, onOpenShift });
      const rail = screen.getByRole('navigation', { name: 'Cashier rail' });

      fireEvent.click(within(rail).getByRole('button', { name: 'Drafts' }));
      fireEvent.click(within(rail).getByRole('button', { name: 'History' }));
      fireEvent.click(within(rail).getByRole('button', { name: 'Shift' }));

      expect(onOpenDrafts).toHaveBeenCalledTimes(1);
      expect(onOpenHistory).toHaveBeenCalledTimes(1);
      expect(onOpenShift).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the logged-in name on the switch button with a title and the full accessible name', () => {
      renderCashier();

      const banner = screen.getByRole('banner');
      const nameButton = within(banner).getByRole('button', { name: 'Switch cashier (Sari Dewi)' });
      expect(nameButton).toHaveTextContent('Sari Dewi');
      expect(nameButton).not.toHaveTextContent('SD');
      expect(nameButton).toHaveAttribute('title', 'Sari Dewi');
      expect(nameButton).toHaveClass(
        'min-h-[48px]',
        'rounded-[var(--radius-pill)]',
        'bg-[var(--color-surface-subtle)]',
        'text-[0.875rem]',
        'font-semibold',
        'text-[var(--color-text-primary)]',
      );
      expect(nameButton.className).toContain('max-w-');
      // The name truncates inside the pill instead of widening the top bar.
      expect(within(nameButton).getByText('Sari Dewi').className).toContain('truncate');
      expectNoBorderedControls(nameButton);

      fireEvent.click(nameButton);
      expect(screen.getByRole('dialog', { name: 'Switch cashier' })).toBeInTheDocument();
    });

    it('shows the owner name the same way', () => {
      renderCashier({ currentUser: makeUser('OWNER', 'Pemilik Kafe') });

      const nameButton = within(screen.getByRole('banner')).getByRole('button', {
        name: 'Switch cashier (Pemilik Kafe)',
      });
      expect(nameButton).toHaveTextContent('Pemilik Kafe');
      expect(nameButton).toHaveAttribute('title', 'Pemilik Kafe');
    });

    it('asks the parent to switch cashier when a route override is given', () => {
      const onRequestSwitchPin = vi.fn();
      renderCashier({ onRequestSwitchPin });

      fireEvent.click(screen.getByRole('button', { name: 'Switch cashier (Sari Dewi)' }));
      expect(onRequestSwitchPin).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the pale shift line under the outlet name without the cashier name, and Shift closed in the warning color', () => {
      const { unmount } = renderCashier({ outletName: 'Azhariv Cafe' });
      let banner = screen.getByRole('banner');
      expect(within(banner).getByRole('heading', { level: 1, name: 'Azhariv Cafe' })).toBeInTheDocument();
      const line = within(banner).getByText('Shift open');
      expect(line.textContent).toBe('Shift open');
      expect(line.className).toContain('text-[var(--color-text-muted)]');
      expect(within(banner).queryByText(/Sari Dewi · /)).not.toBeInTheDocument();
      unmount();

      renderCashier({ activeShift: null });
      banner = screen.getByRole('banner');
      expect(within(banner).queryByText(/Shift open/)).not.toBeInTheDocument();
      const closed = within(banner).getByText('Shift closed');
      expect(closed.textContent).toBe('Shift closed');
      expect(closed.className).toContain('text-[var(--color-warning-text)]');
      expect(closed.className).not.toContain('text-muted');
    });

    it('keeps the top bar on one row at lg in the order menu, outlet, QR icon, connection icon, user name', () => {
      renderCashier({ isOnlineOverride: true, qrQueueCount: 2 });

      const banner = screen.getByRole('banner');
      expect(banner).toHaveClass('lg:h-14', 'lg:flex-nowrap');

      const sequence = [
        within(banner).getByRole('button', { name: 'Open navigation menu' }),
        within(banner).getByRole('heading', { level: 1 }),
        within(banner).getByRole('button', { name: 'Incoming QR orders (2)' }),
        within(banner).getByRole('button', { name: 'Online. View offline queue' }),
        within(banner).getByRole('button', { name: 'Switch cashier (Sari Dewi)' }),
      ];
      for (let i = 1; i < sequence.length; i += 1) {
        expect(
          sequence[i - 1].compareDocumentPosition(sequence[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
          `item ${i} follows item ${i - 1}`,
        ).toBeTruthy();
      }
      for (const control of within(banner).getAllByRole('button')) {
        expect(control.className, control.getAttribute('aria-label') ?? '').toMatch(
          /min-h-\[48px\]/,
        );
      }
      // The search field lives in the catalog row, never in the top bar.
      expect(within(banner).queryByRole('searchbox')).not.toBeInTheDocument();
    });

    describe('connection icon', () => {
      const connectionButton = (name: string) =>
        within(screen.getByRole('banner')).getByRole('button', { name });

      it('shows only a wifi icon when online, in the status green on its soft fill, with no badge', () => {
        renderCashier({ isOnlineOverride: true, pendingOfflineCount: 0 });

        const button = connectionButton('Online. View offline queue');
        expect(button).toHaveTextContent('');
        expect(button.querySelector('svg')).not.toBeNull();
        expect(button).toHaveClass(
          'min-h-[48px]',
          'min-w-[48px]',
          'rounded-[var(--radius-pill)]',
          'bg-[var(--color-status-online-bg)]',
        );
        expect(button.className).not.toContain('border');
        expect(button.className).not.toContain('accent');
        expect(within(button).queryByText(/\d/)).not.toBeInTheDocument();
      });

      it('announces the connection through a polite sr-only status that changes when the tablet goes offline', () => {
        const cashier = (isOnline: boolean) => (
          <MemoryRouter>
            <PosWorkspace
              initialCatalog={sampleCatalog}
              activeShift={{ id: 's1' } as any}
              currentUser={makeUser('CASHIER', 'Sari Dewi')}
              outletName="Rindang Kopi"
              isOnlineOverride={isOnline}
              pendingOfflineCount={2}
              onLogout={vi.fn()}
            />
          </MemoryRouter>
        );
        const { rerender } = render(cashier(true));
        const banner = screen.getByRole('banner');
        const status = within(banner).getByRole('status');
        expect(status).toHaveClass('sr-only');
        expect(status).toHaveTextContent('Offline queue (2 waiting to sync)');
        // The button keeps its accessible name and shows only the badge.
        expect(connectionButton('Offline queue (2 waiting to sync)').textContent).toBe('2');

        rerender(cashier(false));
        expect(within(banner).getByRole('status')).toHaveTextContent('Offline (2 queued). View offline queue');
        expect(connectionButton('Offline (2 queued). View offline queue').textContent).toBe('2');
      });

      it('shows a slashed wifi icon and the queue count when offline, in warning colors with the warning border', () => {
        renderCashier({ isOnlineOverride: false, pendingOfflineCount: 12 });

        const button = connectionButton('Offline (12 queued). View offline queue');
        expect(button.textContent).toBe('12');
        expect(button.className).toContain('border-[var(--color-warning-border)]');
        expect(button.className).toContain('bg-[var(--color-warning-bg)]');
        expect(button.className).toContain('text-[var(--color-warning-text)]');
        expect(button).toHaveClass('min-h-[48px]', 'min-w-[48px]');
        const badge = within(button).getByText('12');
        expect(badge).toHaveAttribute('aria-hidden', 'true');
        expect(badge.className).toContain('text-[0.75rem]');
        expect(badge.className).toContain('bg-[var(--color-warning-bg)]');
        expect(badge.className).toContain('text-[var(--color-warning-text)]');
      });

      it('shows no badge when offline with an empty queue', () => {
        renderCashier({ isOnlineOverride: false, pendingOfflineCount: 0 });

        const button = connectionButton('Offline (0 queued). View offline queue');
        expect(button).toHaveTextContent('');
        expect(button.className).toContain('bg-[var(--color-warning-bg)]');
      });

      it('keeps a still refresh icon in warning colors when online with orders waiting, also while syncing', () => {
        const { unmount } = renderCashier({ isOnlineOverride: true, pendingOfflineCount: 3 });

        const waiting = connectionButton('Offline queue (3 waiting to sync)');
        expect(waiting.textContent).toBe('3');
        expect(waiting.className).toContain('bg-[var(--color-warning-bg)]');
        expect(waiting.querySelector('svg')).not.toBeNull();
        expect(waiting.querySelector('svg')?.getAttribute('class') ?? '').not.toContain('animate-spin');
        unmount();

        renderCashier({ isOnlineOverride: true, pendingOfflineCount: 3, syncingOutbox: true });
        const syncing = connectionButton('Offline queue (3 waiting to sync). Syncing now');
        expect(syncing.textContent).toBe('3');
        // MOTION dial 1: no repeating animation; the name already says "Syncing now".
        expect(syncing.querySelector('svg')?.getAttribute('class') ?? '').not.toContain('animate');
      });

      it('opens the offline queue when tapped', () => {
        renderCashier({ isOnlineOverride: true });

        fireEvent.click(connectionButton('Online. View offline queue'));
        expect(screen.getByRole('dialog', { name: 'Offline queue' })).toBeInTheDocument();
      });
    });

    describe('QR icon', () => {
      it('shows only a QR icon with the count in its name and a badge when orders are waiting', () => {
        renderCashier({ qrQueueCount: 2 });

        const button = within(screen.getByRole('banner')).getByRole('button', {
          name: 'Incoming QR orders (2)',
        });
        expect(button.textContent).toBe('2');
        expect(button.querySelector('svg')).not.toBeNull();
        expect(button).toHaveClass('min-h-[48px]', 'min-w-[48px]', 'bg-[var(--color-surface-subtle)]');
        expect(button.className).not.toContain('accent');
        const badge = within(button).getByText('2');
        expect(badge).toHaveAttribute('aria-hidden', 'true');
        expect(badge.className).toContain('text-[0.75rem]');
        expect(badge.className).toContain('bg-[var(--color-warning-bg)]');
        expect(badge.className).toContain('text-[var(--color-warning-text)]');
        expect(badge.className).not.toContain('accent');
      });

      it('shows no badge and no count when nothing is waiting', () => {
        renderCashier({ qrQueueCount: 0 });

        const button = within(screen.getByRole('banner')).getByRole('button', {
          name: 'Incoming QR orders',
        });
        expect(button).toHaveTextContent('');
        expect(button).toHaveAttribute('aria-expanded', 'false');
      });

      it('opens the QR queue drawer and returns focus to the icon when it closes', () => {
        renderCashier({ qrQueueCount: 1 });

        const button = within(screen.getByRole('banner')).getByRole('button', {
          name: 'Incoming QR orders (1)',
        });
        button.focus();
        fireEvent.click(button);
        expect(screen.getByRole('dialog', { name: 'Incoming QR queue' })).toBeInTheDocument();
        expect(button).toHaveAttribute('aria-expanded', 'true');
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Incoming QR queue' })).not.toBeInTheDocument();
        expect(button).toHaveFocus();
      });
    });

    it('keeps the cart near 404px at 1280 so four grid columns still fit beside the rail', () => {
      renderCashier();

      // 1280 - 76 (rail) - 404 = 800px of catalog: four 176px columns plus gaps, padding and a
      // scrollbar. A wider cart (the old 36%, capped at 440) leaves 764px and the grid drops to 3
      // columns, which hides the second and third rows' worth of cards. jsdom cannot measure it.
      expect(screen.getByLabelText('Order cart')).toHaveClass(
        'lg:w-[31.5%]',
        'lg:min-w-[360px]',
        'lg:max-w-[440px]',
      );
    });

    it('hides the menu trigger from lg up, where the rail takes over', () => {
      renderCashier();

      expect(screen.getByRole('button', { name: 'Open navigation menu' })).toHaveClass('lg:hidden');
    });
  });

  describe('cart header, fields and rows', () => {
    const latte = {
      id: 'p3',
      categoryId: 'c1',
      name: 'Caffe Latte',
      sku: 'LAT-01',
      barcode: null,
      productType: 'REGULAR' as const,
      station: 'BAR' as const,
      priceRp: 28000,
      channelPrices: {},
      isAvailable: true,
      imageUrl: null,
      variantGroups: [
        {
          id: 'vg-milk',
          name: 'Pilihan Susu',
          isRequired: true,
          isMultiSelect: false,
          sortOrder: 1,
          variants: [
            {
              id: 'v-fresh',
              name: 'Fresh Milk',
              priceDeltaRp: 0,
              isDefault: true,
              sortOrder: 1,
              isActive: true,
              isAvailable: true,
              rules: [],
            },
          ],
        },
      ],
      comboItems: [],
    };
    const photoAndLatteCatalog = {
      ...sampleCatalog,
      products: [...sampleCatalog.products, latte],
    };

    const renderCart = (props: Partial<ComponentProps<typeof PosWorkspace>> = {}) =>
      render(
        <MemoryRouter>
          <PosWorkspace
            initialCatalog={photoAndLatteCatalog}
            activeShift={{ id: 's1' } as any}
            {...props}
          />
        </MemoryRouter>,
      );

    /**
     * Moves a saved draft holding one custom line back to the cart. The catalog no longer creates
     * custom items; existing custom lines reach the cart from drafts and resumed orders.
     */
    const resumeDraftWithCustomLine = async () => {
      const draft: OrderRecordDto = {
        id: 'draft-custom',
        outletId: 'outlet-1',
        orderNumber: '#D-009',
        offlineClientId: null,
        source: 'POS',
        orderType: 'DINE_IN',
        deliveryChannel: null,
        externalOrderRef: null,
        tableId: null,
        shiftId: null,
        cashierId: 'u1',
        customerName: '',
        queueNumber: null,
        status: 'DRAFT',
        subtotalRp: 7000,
        discountRp: 0,
        couponId: null,
        serviceChargePct: 0,
        serviceChargeRp: 0,
        taxPct: 0,
        taxRp: 0,
        totalRp: 7000,
        platformCommissionPct: 0,
        platformCommissionRp: 0,
        notes: '',
        paidAt: null,
        completedAt: null,
        createdAt: '2026-12-23T02:00:00.000Z',
        updatedAt: '2026-12-23T02:05:00.000Z',
        items: [
          {
            id: 'di-custom',
            orderId: 'draft-custom',
            productId: null,
            comboParentItemId: null,
            isCustom: true,
            productName: 'Sirup Ekstra',
            station: 'BAR',
            qty: 1,
            unitPriceRp: 7000,
            variantTotalDeltaRp: 0,
            lineTotalRp: 7000,
            notes: '',
            variants: [],
          },
        ],
        payments: [],
        refund: null,
      };
      vi.spyOn(ordersApi, 'listDrafts').mockResolvedValueOnce({ drafts: [draft] });
      fireEvent.click(
        within(screen.getByRole('navigation', { name: 'Cashier rail' })).getByRole('button', { name: 'Drafts' }),
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
      await waitFor(() => {
        expect(within(screen.getByLabelText('Order cart')).getByText('Sirup Ekstra')).toBeInTheDocument();
      });
    };

    /** The smallest element that holds both nodes, so the test does not depend on wrapper depth. */
    const commonAncestor = (a: HTMLElement, b: HTMLElement): HTMLElement => {
      let node: HTMLElement | null = a.parentElement;
      while (node && !node.contains(b)) node = node.parentElement;
      return node!;
    };

    it('puts Save and the order menu in the cart header', async () => {
      let finishSave: () => void = () => {};
      const onSaveDraft = vi.fn(
        () => new Promise<void>((resolve) => void (finishSave = resolve)),
      );
      renderCart({ onSaveDraft });

      const title = screen.getByRole('heading', { level: 2, name: 'New order' });
      const save = screen.getByRole('button', { name: 'Save' });
      const options = screen.getByRole('button', { name: 'Order options' });
      const header = commonAncestor(title, save);
      expect(header).toContainElement(options);
      expect(within(header).queryByRole('tablist')).not.toBeInTheDocument();
      expect(header.closest('aside')).toBe(screen.getByLabelText('Order cart'));

      // The count is pale and announced politely; Save waits for a first item.
      const count = within(header).getByText('0 items');
      expect(count.className).toContain('text-[var(--color-text-muted)]');
      expect(count).toHaveAttribute('aria-live', 'polite');
      expect(save).toBeDisabled();
      expect(save.querySelector('svg')).not.toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      expect(within(header).getByText('1 item')).toBe(count);
      expect(save).toBeEnabled();

      // The menu keeps the note, table QR and clearing; drafts live in the rail and the drawer.
      fireEvent.click(options);
      const menu = screen.getByRole('menu', { name: 'Order options' });
      expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Order note',
        'Table QR',
        'Clear cart',
      ]);
      expect(within(menu).queryByText('Saved drafts')).not.toBeInTheDocument();
      fireEvent.click(within(menu).getByRole('menuitem', { name: 'Table QR' }));
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Table QR' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

      // While the draft saves the button says so and cannot be pressed again.
      fireEvent.click(save);
      expect(onSaveDraft).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(save).toHaveTextContent('Saving...'));
      expect(save).toBeDisabled();
      await act(async () => finishSave());
      await waitFor(() => expect(save).toHaveTextContent('Save'));
      expect(save).toBeEnabled();
    });

    it('draws the delivery channel and order number like the other fields: leading icon, caret, muted placeholder', () => {
      renderCart();
      fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));

      const select = screen.getByLabelText('Delivery channel');
      expect(select.className).toContain('appearance-none');
      const selectIcons = Array.from(select.parentElement!.querySelectorAll('svg'));
      expect(selectIcons).toHaveLength(2);
      const [channelIcon, caret] = selectIcons;
      // The channel icon leads the field at the name and coupon icons' offset (1px border + 10px padding).
      expect(channelIcon.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(channelIcon.getAttribute('class')).toContain('left-[11px]');
      expect(channelIcon.getAttribute('class')).toContain('text-[var(--color-text-secondary)]');
      expect(caret.getAttribute('class')).toContain('right-[11px]');
      expect(caret.getAttribute('class')).toContain('pointer-events-none');
      // Room on both sides so the channel name never runs under an icon.
      expect(select.className).toContain('pl-[34px]');
      expect(select.className).toContain('pr-8');

      const orderNo = screen.getByLabelText('External order number');
      expect(orderNo).toHaveAttribute('placeholder', 'Order no…');
      expect(orderNo.className).toContain('placeholder:text-[var(--color-text-muted)]');
      expect(orderNo.className).toContain('pl-[34px]');
      const hash = orderNo.parentElement!.querySelector('svg')!;
      expect(hash.getAttribute('class')).toContain('left-[11px]');
      expect(hash.getAttribute('class')).toContain('text-[var(--color-text-secondary)]');

      for (const icon of [channelIcon, caret, hash]) {
        expect(icon).toHaveAttribute('aria-hidden', 'true');
      }
      expectNoBorderedControls(screen.getByLabelText('Order cart'));
    });

    it('uses one text size and the 48px height in every cart field', () => {
      renderCart();
      const textSize = (el: HTMLElement) => el.className.match(/(?:^|\s)text-\[[\d.]+rem\]/)?.[0].trim();
      const fields = [
        screen.getByRole('button', { name: 'Name / queue no.' }),
        screen.getByRole('button', { name: 'Choose table' }),
        screen.getByRole('button', { name: 'Coupon code' }),
      ];
      fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
      fields.push(screen.getByLabelText('Delivery channel'), screen.getByLabelText('External order number'));

      const sizes = fields.map(textSize);
      expect(sizes).toEqual(Array(5).fill('text-[0.875rem]'));
      for (const field of fields) {
        expect(field.className).toContain('min-h-[48px]');
      }
    });

    it('draws a disabled Save without a fill, in the muted token, still 48px tall', () => {
      renderCart();
      const save = screen.getByRole('button', { name: 'Save' });
      expect(save).toBeDisabled();
      const fills = save.className.split(/\s+/).filter((cls) => /^bg-/.test(cls) && !/^bg-transparent/.test(cls));
      expect(fills).toEqual([]);
      expect(save.className).toContain('text-[var(--color-text-muted)]');
      expect(save.className).toContain('min-h-[48px]');

      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      expect(save).toBeEnabled();
      expect(save.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(save.className).not.toContain('text-[var(--color-text-muted)]');
    });

    it('draws the disabled Pay on the soft fill in secondary text, not a faded terracotta', () => {
      renderCart();
      const pay = screen.getByRole('button', { name: 'Add a menu item first' });
      expect(pay).toBeDisabled();
      expect(pay.className).toContain('disabled:bg-[var(--color-surface-subtle)]');
      expect(pay.className).toContain('disabled:text-[var(--color-text-secondary)]');
      expect(pay.className).not.toContain('opacity');
      // Enabled it is the terracotta money button again.
      expect(pay.className).toContain('bg-[var(--color-accent)]');
    });

    it('spaces the payment tiles 12px from the coupon field and from Subtotal', () => {
      renderCart();
      const cart = screen.getByLabelText('Order cart');
      const tiles = within(cart).getByRole('group', { name: 'Payment method' });
      const footer = within(cart).getByRole('button', { name: 'Coupon code' }).parentElement!.parentElement!;
      // The footer stacks its parts 8px apart; the tiles' wrapper adds 4px above and below them.
      expect(footer.className).toContain('space-y-2');
      expect(tiles.parentElement!.parentElement).toBe(footer);
      expect(tiles.parentElement!.className).toContain('py-1');
    });

    it('draws the name and table as input-style fields with a warning when a table is needed', () => {
      renderCart({ initialTables: [sampleTable] });

      const name = screen.getByRole('button', { name: 'Name / queue no.' });
      const table = screen.getByRole('button', { name: 'Choose table' });
      for (const field of [name, table]) {
        expect(field).toHaveAttribute('data-input-field');
        expect(field.className).toContain('border-[var(--color-border-input)]');
        expect(field.className).toContain('bg-[var(--color-surface)]');
        expect(field.className).toContain('rounded-[var(--radius-md)]');
        expect(field.className).toContain('min-h-[48px]');
        expect(within(field).getByText(/^(Name \/ queue no\.|Choose table)$/).className).toContain(
          'text-[var(--color-text-muted)]',
        );
      }
      // An empty cart asks for nothing yet.
      expect(table.className).not.toContain('bg-[var(--color-warning-bg)]');
      expectNoBorderedControls(document.body);

      // With an item and no table the field turns to the warning state, still a text field.
      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      const warned = screen.getByRole('button', { name: 'Choose table' });
      expect(warned).toHaveAttribute('data-input-field');
      expect(warned.className).toContain('bg-[var(--color-warning-bg)]');
      expect(warned.className).toContain('border-[var(--color-warning-border)]');
      expect(warned.className).not.toContain('border-[var(--color-border-input)]');
      expect(warned.querySelector('svg')).not.toBeNull();
      expectNoBorderedControls(document.body);

      // A chosen table reads in ink; the name reads in ink once typed.
      fireEvent.click(warned);
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Choose table' })).getByRole('button', {
          name: /Meja 01/i,
        }),
      );
      const chosen = screen.getByRole('button', { name: 'Meja 01' });
      expect(chosen.className).not.toContain('bg-[var(--color-warning-bg)]');
      expect(chosen.className).toContain('border-[var(--color-border-input)]');
      expect(within(chosen).getByText('Meja 01').className).toContain('text-[var(--color-text-primary)]');
      expect(within(chosen).getByText('Meja 01').className).not.toContain('text-muted');

      fireEvent.click(name);
      fireEvent.change(screen.getByLabelText('Customer name (optional)'), {
        target: { value: 'Rina' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
      const named = screen.getByRole('button', { name: 'Rina' });
      expect(within(named).getByText('Rina').className).toContain('text-[var(--color-text-primary)]');
      expect(named).toHaveAttribute('data-input-field');
      expectNoBorderedControls(document.body);

      // Takeaway keeps only the name field.
      fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
      expect(screen.getByRole('button', { name: 'Rina' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Meja 01' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Choose table' })).not.toBeInTheDocument();
    });

    it('shows a 48px thumbnail, keeps the variant summary in secondary text, and falls back to the station icon', async () => {
      renderCart();

      await resumeDraftWithCustomLine();
      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      addWithDefaults(/Caffe Latte/i);

      const rows = within(screen.getByLabelText('Order cart')).getAllByRole('listitem');
      expect(rows).toHaveLength(3);
      const [customRow, photoRow, variantRow] = rows;
      const thumbOf = (row: HTMLElement) =>
        row.querySelector<HTMLElement>('[class*="rounded-[var(--radius-thumb)]"]')!;

      // A menu with a photo shows it, decorative because the name sits right beside it.
      const photo = photoRow.querySelector('img')!;
      expect(photo).toHaveAttribute('src', '/kopi.webp');
      expect(photo).toHaveAttribute('alt', '');
      expect(thumbOf(photoRow)).toContainElement(photo);
      expect(thumbOf(photoRow).className).toContain('h-12');
      expect(thumbOf(photoRow).className).toContain('w-12');

      // No photo, and a custom item: the station icon on a soft fill, never a broken image.
      for (const row of [variantRow, customRow]) {
        expect(row.querySelector('img')).toBeNull();
        const thumb = thumbOf(row);
        expect(thumb.className).toContain('h-12');
        expect(thumb.className).toContain('w-12');
        expect(thumb.className).toContain('bg-[var(--color-surface-subtle)]');
        expect(thumb.querySelector('svg')).not.toBeNull();
      }

      // The variant summary is secondary text, not the pale token reserved for counts and placeholders.
      const summary = within(variantRow).getByText('Fresh Milk');
      expect(summary.className).toContain('text-[var(--color-text-secondary)]');
      expect(summary.className).not.toContain('text-muted');
      // Names and prices stay in ink.
      expect(within(variantRow).getByText('Caffe Latte').className).toContain(
        'text-[var(--color-text-primary)]',
      );
      expect(within(variantRow).getByText('Rp28.000').className).toContain(
        'text-[var(--color-text-primary)]',
      );
    });

    it('still edits a custom line from a resumed draft through Edit in the cart', async () => {
      renderCart();
      await resumeDraftWithCustomLine();

      const row = within(screen.getByLabelText('Order cart')).getByRole('listitem');
      fireEvent.click(within(row).getByRole('button', { name: 'Edit Sirup Ekstra' }));

      const dialog = screen.getByRole('dialog', { name: 'Edit custom item' });
      expect(within(dialog).getByLabelText('Custom item name')).toHaveValue('Sirup Ekstra');
      fireEvent.change(within(dialog).getByLabelText('Custom item name'), {
        target: { value: 'Sirup Karamel' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: /Save custom item/i }));

      // The same line changes in place; nothing is added.
      const rows = within(screen.getByLabelText('Order cart')).getAllByRole('listitem');
      expect(rows).toHaveLength(1);
      expect(within(rows[0]).getByText('Sirup Karamel')).toBeInTheDocument();
    });

    it('puts the payment tile back on the default when a draft of the same order type is resumed', async () => {
      renderCart();
      const tiles = () =>
        within(screen.getByLabelText('Order cart')).getByRole('group', { name: 'Payment method' });
      fireEvent.click(within(tiles()).getByRole('button', { name: 'Card' }));
      expect(within(tiles()).getByRole('button', { name: 'Card' })).toHaveAttribute('aria-pressed', 'true');

      // The draft is a Dine in order too, so the order type does not change; the tile still resets.
      await resumeDraftWithCustomLine();

      expect(within(tiles()).getByRole('button', { name: 'Cash' })).toHaveAttribute('aria-pressed', 'true');
      expect(within(tiles()).getByRole('button', { name: 'Card' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('shows the package icon for a combo without a photo, even before it has component selections', async () => {
      const combo = {
        id: 'p-combo',
        categoryId: 'c1',
        name: 'Paket Pagi',
        sku: 'CMB-01',
        barcode: null,
        productType: 'COMBO' as const,
        station: 'NONE' as const,
        priceRp: 60000,
        channelPrices: {},
        isAvailable: true,
        imageUrl: null,
        variantGroups: [],
        comboItems: [],
      };
      renderCart({ initialCatalog: { ...sampleCatalog, products: [...sampleCatalog.products, combo] } });

      await resumeDraftWithCustomLine();
      addWithDefaults(/Paket Pagi/i);

      const [customRow, comboRow] = within(screen.getByLabelText('Order cart')).getAllByRole('listitem');
      const iconOf = (row: HTMLElement) =>
        row.querySelector<HTMLElement>('[class*="rounded-[var(--radius-thumb)]"] svg')!.innerHTML;
      const markup = (props: ComponentProps<typeof StationPlaceholderIcon>) => {
        const { container, unmount } = render(<StationPlaceholderIcon {...props} />);
        const html = container.querySelector('svg')!.innerHTML;
        unmount();
        return html;
      };

      expect(within(comboRow).getByText('Paket Pagi')).toBeInTheDocument();
      expect(iconOf(comboRow)).toBe(markup({ station: 'NONE', isCombo: true }));
      // A custom item with the same station keeps the cup, so the combo icon is not a default.
      expect(iconOf(customRow)).not.toBe(iconOf(comboRow));
    });

    it('keeps the variant summary, Edit and the stepper on one line beside the thumbnail', () => {
      renderCart();

      addWithDefaults(/Caffe Latte/i);
      const row = within(screen.getByLabelText('Order cart')).getByRole('listitem');
      const name = within(row).getByText('Caffe Latte');
      const price = within(row).getByText('Rp28.000');
      const summary = within(row).getByText('Fresh Milk');
      const edit = within(row).getByRole('button', { name: 'Edit Caffe Latte' });
      const stepper = within(row).getByRole('button', { name: 'Change Caffe Latte quantity' });

      // Line 1 pairs the name with the price; line 2 pairs the summary with Edit and the stepper.
      const line1 = commonAncestor(name, price);
      const line2 = commonAncestor(summary, edit);
      expect(line2).toContainElement(stepper);
      expect(line2).not.toContainElement(name);
      expect(line2).not.toContainElement(price);
      expect(line1).not.toContainElement(summary);
      // Both lines sit to the right of the 48px thumbnail, so the row is one thumbnail tall plus a line.
      const thumb = row.querySelector<HTMLElement>('[class*="rounded-[var(--radius-thumb)]"]')!;
      const beside = commonAncestor(thumb, summary);
      expect(beside).toContainElement(line1);
      expect(beside).toContainElement(line2);
      expect(beside).toContainElement(thumb);
      expect(beside.className).toContain('flex');
    });

    it('sets the item note as a chip and keeps Edit and the stepper at 48px', () => {
      renderCart();

      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      const row = () => within(screen.getByLabelText('Order cart')).getByRole('listitem');
      expect(within(row()).queryByText(/^Note:/)).not.toBeInTheDocument();

      const edit = within(row()).getByRole('button', { name: 'Edit Es Kopi Susu' });
      expect(edit.className).toContain('min-h-[48px]');
      expect(edit.className).toContain('min-w-[48px]');
      expect(edit.className).toContain('bg-transparent');
      fireEvent.click(edit);
      fireEvent.change(screen.getByLabelText('Item note'), { target: { value: 'less sugar' } });
      fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));

      const chip = within(row()).getByText('Note: less sugar');
      expect(chip.className).toContain('rounded-[var(--radius-pill)]');
      expect(chip.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(chip.className).toContain('text-[0.75rem]');
      expect(chip.className).not.toContain('text-muted');

      for (const name of ['Remove Es Kopi Susu', 'Change Es Kopi Susu quantity', 'Increase Es Kopi Susu quantity']) {
        expect(within(row()).getByRole('button', { name }).className, name).toContain('min-h-[48px]');
        expect(within(row()).getByRole('button', { name }).className, name).toContain('min-w-[48px]');
      }
      expectNoBorderedControls(document.body);
    });

    it('applies and removes a coupon from the coupon field', () => {
      renderCart({ initialCoupons: [makeCoupon({ id: 'cp-ok', code: 'HEMAT' })] });
      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));

      const empty = screen.getByRole('button', { name: 'Coupon code' });
      expect(empty).toHaveAttribute('data-input-field');
      expect(empty.className).toContain('border-[var(--color-border-input)]');
      expect(empty.className).toContain('min-h-[48px]');
      expect(within(empty).getByText('Coupon code').className).toContain('text-[var(--color-text-muted)]');
      expect(empty.querySelector('svg')).not.toBeNull();

      fireEvent.click(empty);
      fireEvent.change(screen.getByLabelText('Coupon code'), { target: { value: 'HEMAT' } });
      fireEvent.click(screen.getByRole('button', { name: 'Use coupon' }));

      const applied = screen.getByRole('button', { name: 'Coupon HEMAT' });
      const chip = within(applied).getByText('HEMAT');
      expect(chip.className).toContain('rounded-[var(--radius-pill)]');
      expect(chip.className).toContain('text-[var(--color-text-primary)]');
      expect(screen.getByText('Discount (HEMAT)')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Coupon code' })).not.toBeInTheDocument();

      // Taking a coupon off deletes no data, so the button is a plain ghost, not a danger one.
      const remove = screen.getByRole('button', { name: 'Remove coupon HEMAT' });
      expect(remove.className).toContain('bg-transparent');
      expect(remove.className).toContain('min-h-[48px]');
      expect(remove.className).toContain('min-w-[48px]');
      expect(remove.className).not.toContain('destructive');
      expectNoBorderedControls(document.body);

      fireEvent.click(remove);
      expect(screen.queryByRole('button', { name: 'Remove coupon HEMAT' })).not.toBeInTheDocument();
      expect(screen.queryByText('Discount (HEMAT)')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Coupon code' })).toBeInTheDocument();
    });
  });

  it('keeps the offline icon button in warning colors with its warning border', () => {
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

    const pill = screen.getByRole('button', { name: 'Offline (2 queued). View offline queue' });
    expect(pill.className).toContain('border-[var(--color-warning-border)]');
    expect(pill.className).toContain('bg-[var(--color-warning-bg)]');
    expect(pill.className).toContain('text-[var(--color-warning-text)]');
  });

  it('shows the active order type as a raised white segment and keeps the drawer and toast borderless', () => {
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={sampleCatalog}
          activeShift={{ id: 's1' } as any}
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );

    const dineIn = screen.getByRole('tab', { name: 'Dine in' });
    const takeaway = screen.getByRole('tab', { name: 'Takeaway' });
    expect(dineIn.className).toContain('shadow-[var(--shadow-raised)]');
    expect(dineIn.className).toContain('font-bold');
    expect(takeaway.className).toContain('bg-transparent');
    expect(takeaway.className).not.toContain('shadow-[var(--shadow-raised)]');

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));

    // Undo toast (ink fill, borderless button) and the navigation drawer with its active item.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Es Kopi Susu' }));
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.className).toContain('bg-[var(--color-ink-hover)]');
    expect(undo.parentElement?.className).toContain('bg-[var(--color-ink)]');
    // The base focus ring is ink, so on the ink toast the Undo ring must flip to the on-ink color.
    expect(undo.className).toContain('focus-visible:outline-[var(--color-on-ink)]');

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const dialog = screen.getByRole('dialog', { name: 'Cashier navigation menu' });
    const cashierItem = within(dialog).getByRole('button', { name: 'Cashier' });
    expect(cashierItem.className).toContain('bg-[var(--color-surface-active)]');
    expect(cashierItem.className).toContain('text-[var(--color-accent)]');
    expect(cashierItem).toHaveAttribute('aria-current', 'page');
    expectNoBorderedControls(document.body);
  });

  it('cycles Tab and Shift+Tab inside navigation drawer and closes both drawers via Escape with focus restore', () => {
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={sampleCatalog}
          activeShift={{ id: 's1' } as any}
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );

    const navTrigger = screen.getByRole('button', { name: 'Open navigation menu' });
    navTrigger.focus();
    fireEvent.click(navTrigger);

    // The rail has its own Sign out, so look inside the drawer.
    const drawer = screen.getByRole('dialog', { name: 'Cashier navigation menu' });
    const closeBtn = within(drawer).getByRole('button', { name: 'Close navigation menu' });
    const logoutBtn = within(drawer).getByRole('button', { name: 'Sign out' });
    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(logoutBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Cashier navigation menu' })).not.toBeInTheDocument();
    expect(navTrigger).toHaveFocus();

    const qrTrigger = screen.getByRole('button', { name: /Incoming QR/i });
    fireEvent.click(qrTrigger);
    expect(screen.getByRole('dialog', { name: 'Incoming QR queue' })).toBeInTheDocument();
    expect(screen.getByText('No QR orders waiting for verification.')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Incoming QR queue' })).not.toBeInTheDocument();
    expect(qrTrigger).toHaveFocus();
  });

  it('sanitizes deliveryChannel and externalOrderRef in onSaveDraft payload when not DELIVERY', async () => {
    const onSaveDraft = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={sampleCatalog}
          activeShift={{ id: 's1' } as any}
          onSaveDraft={onSaveDraft}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
    fireEvent.change(screen.getByLabelText('Delivery channel'), { target: { value: 'GOFOOD' } });
    fireEvent.change(screen.getByLabelText('External order number'), {
      target: { value: 'GF-999' },
    });

    // Switch back to Makan di Tempat before saving draft
    fireEvent.click(screen.getByRole('tab', { name: 'Dine in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onSaveDraft).toHaveBeenCalledTimes(1);
    });
    expect(onSaveDraft.mock.calls[0][0]).toMatchObject({
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
    });
  });

  it('rejects expired and quota-exhausted coupons inline with exact Indonesian errors', () => {
    const expiredCoupon = makeCoupon({
      id: 'cp-exp',
      code: 'LAMA',
      validUntil: '2020-01-01',
    });
    const exhaustedCoupon = makeCoupon({
      id: 'cp-full',
      code: 'HABIS1',
      quota: 5,
      usedCount: 5,
    });

    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={sampleCatalog}
          activeShift={{ id: 's1' } as any}
          initialCoupons={[expiredCoupon, exhaustedCoupon]}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Coupon code' }));

    fireEvent.change(screen.getByLabelText('Coupon code'), { target: { value: 'LAMA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use coupon' }));
    expect(screen.getByText('This coupon code has expired.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Coupon code'), { target: { value: 'HABIS1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use coupon' }));
    expect(screen.getByText("This coupon's quota is used up.")).toBeInTheDocument();
  });

  it('normalizes live /api/catalog DTO shape (taxRules array + deliveryChannels channelCode/displayName)', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={liveShapeCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Kopi Hitam/i }));
    expect(screen.getByRole('button', { name: /Pay • Rp23\.100/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
    fireEvent.change(screen.getByLabelText('Delivery channel'), { target: { value: 'GOFOOD' } });
    expect(screen.getByRole('button', { name: /Pay • Rp26\.000/i })).toBeInTheDocument();
  });
});

describe('menu labels Best Seller and New Menu', () => {
  const BEST_SELLER_CHIP = { name: 'Best Seller' };
  const NEW_MENU_CHIP = { name: 'New Menu' };
  const esTeh = {
    ...sampleCatalog.products[0],
    id: 'p3',
    name: 'Es Teh Manis',
    sku: 'TEH-001',
    barcode: null,
    imageUrl: '/teh.webp',
  };
  /** Es Kopi Susu (p1) and Es Teh Manis (p3) are available, Croissant Butter (p2) is sold out; none has a label. */
  const threeMenus = { ...sampleCatalog, products: [...sampleCatalog.products, esTeh] };
  const withLabels = (labels: Record<string, 'BEST_SELLER' | 'NEW_MENU'>) => ({
    ...threeMenus,
    products: threeMenus.products.map((product) => ({ ...product, highlight: labels[product.id] ?? null })),
  });

  const workspace = (catalog: object, props: Record<string, unknown> = {}) => (
    <MemoryRouter>
      <PosWorkspace
        initialCatalog={catalog as never}
        activeShift={{ id: 's1' } as never}
        isOnlineOverride={true}
        {...props}
      />
    </MemoryRouter>
  );
  const renderCashier = (catalog: object, props: Record<string, unknown> = {}) => render(workspace(catalog, props));

  /** The menu card button: its name is its photo alt, an optional "N in cart" badge, the name and the price. */
  const cardOf = (name: string) =>
    screen.getByRole('button', { name: new RegExp(`^(\\d+ in cart )?${name}.*Rp\\d`) });
  const strip = () => screen.getByRole('group', { name: 'Menu categories' });
  const chips = () => within(strip()).getAllByRole('button').map((chip) => chip.textContent);
  /** Names of the menu cards on screen, in grid order. */
  const shownMenus = () =>
    ['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis'].filter(
      (name) => screen.queryByRole('button', { name: new RegExp(`^(\\d+ in cart )?${name}.*Rp\\d`) }) !== null,
    );

  it('puts Best Seller then New Menu first in the chip row, each only while some menu has that label', () => {
    const { rerender } = renderCashier(threeMenus);
    expect(chips()).toEqual(['Kopi', 'Makanan']);

    rerender(workspace(withLabels({ p1: 'BEST_SELLER', p3: 'NEW_MENU' })));
    expect(chips()).toEqual(['Best Seller', 'New Menu', 'Kopi', 'Makanan']);

    rerender(workspace(withLabels({ p3: 'NEW_MENU' })));
    expect(chips()).toEqual(['New Menu', 'Kopi', 'Makanan']);

    rerender(workspace(withLabels({ p1: 'BEST_SELLER', p2: 'BEST_SELLER' })));
    expect(chips()).toEqual(['Best Seller', 'Kopi', 'Makanan']);
  });

  it('draws the label chips like the category chips: text only, 48px, pale until pressed', () => {
    renderCashier(withLabels({ p1: 'BEST_SELLER', p3: 'NEW_MENU' }));
    const kopi = within(strip()).getByRole('button', { name: 'Kopi' });

    for (const name of ['Best Seller', 'New Menu']) {
      const chip = within(strip()).getByRole('button', { name });
      expect(chip).toHaveAttribute('aria-pressed', 'false');
      expect(chip.className).toBe(kopi.className);
      expect(chip.className).toContain('min-h-[48px]');
      expect(chip.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(chip.querySelector('svg')).toBeNull();
    }
  });

  it('filters the grid to the menus of each label, and a second tap shows every menu again', () => {
    renderCashier(withLabels({ p1: 'BEST_SELLER', p2: 'BEST_SELLER', p3: 'NEW_MENU' }));
    expect(shownMenus()).toEqual(['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis']);
    const best = within(strip()).getByRole('button', BEST_SELLER_CHIP);
    const fresh = within(strip()).getByRole('button', NEW_MENU_CHIP);

    fireEvent.click(best);
    expect(best).toHaveAttribute('aria-pressed', 'true');
    expect(best.className).toContain('bg-[var(--color-accent)]');
    expect(best.className).toContain('text-[var(--color-on-accent)]');
    expect(shownMenus()).toEqual(['Es Kopi Susu', 'Croissant Butter']);

    fireEvent.click(fresh);
    expect(best).toHaveAttribute('aria-pressed', 'false');
    expect(fresh).toHaveAttribute('aria-pressed', 'true');
    expect(shownMenus()).toEqual(['Es Teh Manis']);

    fireEvent.click(fresh);
    expect(fresh).toHaveAttribute('aria-pressed', 'false');
    expect(shownMenus()).toEqual(['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis']);
  });

  it('switches between a label chip and a category in one tap', () => {
    renderCashier(withLabels({ p3: 'NEW_MENU' }));
    const fresh = within(strip()).getByRole('button', NEW_MENU_CHIP);
    const makanan = within(strip()).getByRole('button', { name: 'Makanan' });

    fireEvent.click(fresh);
    fireEvent.click(makanan);
    expect(fresh).toHaveAttribute('aria-pressed', 'false');
    expect(makanan).toHaveAttribute('aria-pressed', 'true');
    expect(shownMenus()).toEqual(['Croissant Butter']);

    fireEvent.click(fresh);
    expect(makanan).toHaveAttribute('aria-pressed', 'false');
    expect(shownMenus()).toEqual(['Es Teh Manis']);
  });

  it('puts no label badge on the cards', () => {
    renderCashier(withLabels({ p1: 'BEST_SELLER', p3: 'NEW_MENU' }));

    const grid = cardOf('Es Kopi Susu').parentElement!;
    expect(grid.querySelectorAll('button')).toHaveLength(3);
    expect(within(grid).queryByText(/Best Seller|New Menu/)).not.toBeInTheDocument();
  });

  it('takes the owner\'s labels again whenever the catalog is refreshed', () => {
    const { rerender } = renderCashier(withLabels({ p1: 'BEST_SELLER' }));
    fireEvent.click(within(strip()).getByRole('button', BEST_SELLER_CHIP));
    expect(shownMenus()).toEqual(['Es Kopi Susu']);

    // The owner moved the label from Es Kopi Susu to Es Teh Manis in Admin.
    rerender(workspace(withLabels({ p3: 'BEST_SELLER' })));

    expect(within(strip()).getByRole('button', BEST_SELLER_CHIP)).toHaveAttribute('aria-pressed', 'true');
    expect(shownMenus()).toEqual(['Es Teh Manis']);
  });

  it.each([
    ['Best Seller', 'BEST_SELLER' as const],
    ['New Menu', 'NEW_MENU' as const],
  ])('falls back to every menu when a refresh leaves no %s menu while that chip is selected', (name, label) => {
    const { rerender } = renderCashier(withLabels({ p1: label }));
    fireEvent.click(within(strip()).getByRole('button', { name }));
    expect(shownMenus()).toEqual(['Es Kopi Susu']);

    rerender(workspace(threeMenus));

    expect(within(strip()).queryByRole('button', { name })).not.toBeInTheDocument();
    expect(shownMenus()).toEqual(['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis']);
    for (const chip of within(strip()).getAllByRole('button')) {
      expect(chip).toHaveAttribute('aria-pressed', 'false');
    }

    // The owner labels a menu again later: the old selection does not come back.
    rerender(workspace(withLabels({ p1: label })));
    expect(within(strip()).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    expect(shownMenus()).toEqual(['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis']);
  });

  it('falls back to every menu when a refresh removes the selected category', () => {
    const { rerender } = renderCashier(threeMenus);
    fireEvent.click(within(strip()).getByRole('button', { name: 'Makanan' }));
    expect(shownMenus()).toEqual(['Croissant Butter']);

    rerender(workspace({ ...threeMenus, categories: [threeMenus.categories[0]] }));

    expect(chips()).toEqual(['Kopi']);
    expect(shownMenus()).toEqual(['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis']);
    expect(within(strip()).getByRole('button', { name: 'Kopi' })).toHaveAttribute('aria-pressed', 'false');

    // The category comes back later: the old selection does not.
    rerender(workspace(threeMenus));
    expect(within(strip()).getByRole('button', { name: 'Makanan' })).toHaveAttribute('aria-pressed', 'false');
    expect(shownMenus()).toEqual(['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis']);
  });

  it('searches inside a label chip', () => {
    renderCashier(withLabels({ p1: 'BEST_SELLER', p3: 'BEST_SELLER' }));
    fireEvent.click(within(strip()).getByRole('button', BEST_SELLER_CHIP));
    expect(shownMenus()).toEqual(['Es Kopi Susu', 'Es Teh Manis']);

    const search = screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' });
    fireEvent.change(search, { target: { value: 'teh' } });
    expect(shownMenus()).toEqual(['Es Teh Manis']);
    // Croissant matches "o" too, but it carries no label.
    fireEvent.change(search, { target: { value: 'o' } });
    expect(shownMenus()).toEqual(['Es Kopi Susu']);
    expect(within(strip()).getByRole('button', BEST_SELLER_CHIP)).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the label chips while offline: the labels come from the cached catalog', () => {
    renderCashier(withLabels({ p3: 'BEST_SELLER' }), { isOnlineOverride: false });

    expect(chips()[0]).toBe('Best Seller');
    fireEvent.click(within(strip()).getByRole('button', BEST_SELLER_CHIP));
    expect(shownMenus()).toEqual(['Es Teh Manis']);
  });

  it('keeps the catalog free of bordered controls with the label chips on screen', () => {
    renderCashier(withLabels({ p1: 'BEST_SELLER', p3: 'NEW_MENU' }));
    expectNoBorderedControls(screen.getByRole('main'));
  });

  it('shows the labels a PosPage load serves and caches them as served', async () => {
    const served: CatalogResponseDto = {
      ...liveShapeCatalog,
      products: liveShapeCatalog.products.map((product) => ({ ...product, highlight: 'NEW_MENU' as const })),
    };
    vi.spyOn(catalogApi, 'getCatalog').mockResolvedValueOnce(served);
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValueOnce({ shift: null, summary: null, cashMovements: [] });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValueOnce({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValueOnce({ coupons: [] });
    // Every other request (queue, settings) is unreachable here.
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    render(
      <MemoryRouter>
        <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('button', { name: /^Kopi Hitam.*Rp\d/ })).toBeInTheDocument();
    expect(chips()).toEqual(['New Menu', 'Kopi']);
    expect((await getCachedCatalogSnapshot())?.products[0].highlight).toBe('NEW_MENU');
  });
});

describe('PosPage IndexedDB cache & offline fallback', () => {
  it('preserves prior cached tables/coupons when listTables/listCoupons reject, and falls back offline with pending count', async () => {
    const validCoupon = makeCoupon({ id: 'cp-ok', code: 'NGOPI5' });
    await cacheCatalogSnapshot({
      categories: liveShapeCatalog.categories,
      products: liveShapeCatalog.products,
      deliveryChannels: liveShapeCatalog.deliveryChannels,
      taxRules: liveShapeCatalog.taxRules,
      tables: [sampleTable],
      coupons: [validCoupon],
    });
    await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'p1', qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 20000 }],
    });

    vi.spyOn(catalogApi, 'getCatalog').mockResolvedValueOnce(liveShapeCatalog);
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValueOnce({
      shift: null,
      summary: null,
      cashMovements: [],
    });
    vi.spyOn(catalogApi, 'listTables').mockRejectedValueOnce(new ApiError(500, 'ERR', 'Gagal'));
    vi.spyOn(catalogApi, 'listCoupons').mockRejectedValueOnce(new ApiError(500, 'ERR', 'Gagal'));

    const { unmount } = render(
      <MemoryRouter>
        <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Kopi Hitam/i })).toBeInTheDocument();
    });

    const afterPartial = await getCachedCatalogSnapshot();
    expect(afterPartial?.tables).toEqual([sampleTable]);
    expect(afterPartial?.coupons).toEqual([validCoupon]);
    unmount();

    // Now simulate full offline catalog failure -> falls back to IndexedDB cache + pending count
    vi.spyOn(catalogApi, 'getCatalog').mockRejectedValueOnce(
      new ApiError(0, 'NETWORK_ERROR', 'Offline'),
    );
    vi.spyOn(shiftsApi, 'getActive').mockRejectedValueOnce(
      new ApiError(0, 'NETWORK_ERROR', 'Offline'),
    );
    vi.spyOn(catalogApi, 'listTables').mockRejectedValueOnce(
      new ApiError(0, 'NETWORK_ERROR', 'Offline'),
    );
    vi.spyOn(catalogApi, 'listCoupons').mockRejectedValueOnce(
      new ApiError(0, 'NETWORK_ERROR', 'Offline'),
    );

    render(
      <MemoryRouter>
        <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Offline (1 queued). View offline queue' }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Kopi Hitam/i })).toBeInTheDocument();
  });

  it('keeps header single-row flex-nowrap, refreshes silently on online event even when syncedCount === 0, and refreshes catalog after RESTOCK void', async () => {
    await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'p1', qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22000 }],
    });

    const getCatalogSpy = vi
      .spyOn(catalogApi, 'getCatalog')
      .mockResolvedValue(liveShapeCatalog);
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValue({
      shift: {
        id: 'shift-1',
        outletId: 'outlet-1',
        openedByUserId: 'u-CASHIER',
        closedByUserId: null,
        openedAt: '2026-12-23T00:00:00.000Z',
        closedAt: null,
        openingCashRp: 100000,
        expectedCashRp: 100000,
        actualCashRp: null,
        varianceRp: null,
        status: 'OPEN',
        notes: '',
      },
      summary: null,
      cashMovements: [],
    });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValue({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValue({ coupons: [] });
    vi.spyOn(ordersApi, 'syncOffline').mockResolvedValueOnce({
      results: [
        {
          offlineClientId: 'other-id',
          localOrderNumber: '#OFF-001',
          ok: false,
          duplicate: false,
          hasStockAnomaly: false,
          error: 'Gagal sementara',
        },
      ],
    });
    vi.spyOn(ordersApi, 'listOrders').mockResolvedValueOnce({
      orders: [
        {
          id: 'ord-restock-1',
          outletId: 'outlet-1',
          orderNumber: '#050',
          offlineClientId: null,
          source: 'POS',
          orderType: 'TAKEAWAY',
          deliveryChannel: null,
          externalOrderRef: null,
          tableId: null,
          shiftId: 'shift-1',
          cashierId: 'u-CASHIER',
          customerName: '',
          queueNumber: null,
          status: 'PAID',
          subtotalRp: 20000,
          discountRp: 0,
          couponId: null,
          serviceChargePct: 0,
          serviceChargeRp: 0,
          taxPct: 10,
          taxRp: 2000,
          totalRp: 22000,
          platformCommissionPct: 0,
          platformCommissionRp: 0,
          notes: '',
          paidAt: '2026-12-23T01:00:00.000Z',
          completedAt: null,
          createdAt: '2026-12-23T01:00:00.000Z',
          updatedAt: '2026-12-23T01:00:00.000Z',
          items: [],
          payments: [
            {
              id: 'pay-1',
              orderId: 'ord-restock-1',
              method: 'CASH',
              amountRp: 22000,
              cashReceivedRp: 22000,
              cashChangeRp: 0,
              referenceNo: null,
              provider: 'MANUAL',
              providerRef: null,
              status: 'PAID',
              confirmedByUserId: 'u-CASHIER',
              paidAt: '2026-12-23T01:00:00.000Z',
            },
          ],
          refund: null,
        },
      ],
    });
    vi.spyOn(ordersApi, 'voidRefund').mockResolvedValueOnce({
      refund: {
        id: 'ref-1',
        outletId: 'outlet-1',
        orderId: 'ord-restock-1',
        orderStatus: 'REFUNDED',
        refundShiftId: 'shift-1',
        refundMethod: 'CASH',
        amountRp: 22000,
        reason: 'Restock test',
        restockDecision: 'RESTOCK',
        approvedByUserId: 'u-OWNER',
        processedByUserId: 'u-CASHIER',
        refundedAt: '2026-12-23T01:05:00.000Z',
        createdAt: '2026-12-23T01:05:00.000Z',
      },
      order: {} as any,
    });

    render(
      <MemoryRouter>
        <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Kopi Hitam/i })).toBeInTheDocument();
    });
    const header = screen.getByRole('banner');
    expect(header).toHaveClass('lg:flex-nowrap', 'lg:h-14');

    const callsAfterMount = getCatalogSpy.mock.calls.length;

    // Fire online event while sync yields syncedCount === 0 => still refreshes catalog silently!
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(getCatalogSpy.mock.calls.length).toBeGreaterThan(callsAfterMount);
    });
    expect(screen.getByRole('button', { name: /Kopi Hitam/i })).toBeInTheDocument();

    const callsBeforeVoid = getCatalogSpy.mock.calls.length;

    // Perform void/refund with RESTOCK => silently refreshes catalog
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Transaction history' }));
    expect(await screen.findByText('#050')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Void & refund/i }));
    fireEvent.change(screen.getByLabelText('Owner / supervisor PIN'), {
      target: { value: '1234' },
    });
    fireEvent.change(screen.getByLabelText('Void reason'), {
      target: { value: 'Restock test' },
    });
    fireEvent.click(screen.getByLabelText(/Not made yet \(return to stock\)/i));
    fireEvent.click(screen.getByRole('button', { name: /Confirm void & refund/i }));

    await waitFor(() => {
      expect(getCatalogSpy.mock.calls.length).toBeGreaterThan(callsBeforeVoid);
    });
  });
});

describe('PosGuard RBAC', () => {
  const renderGuard = (user: PublicUserDto | null) =>
    render(
      <MemoryRouter initialEntries={['/pos']}>
        <Routes>
          <Route path="/login" element={<div>Halaman Login</div>} />
          <Route
            path="/pos"
            element={
              <PosGuard
                user={user}
                checking={false}
                authError=""
                outletName="Kopi Uji"
                onRetry={vi.fn()}
                onUserSwitched={vi.fn()}
                onLogout={vi.fn()}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );

  it('redirects unauthenticated users to /login, denies BARISTA/KITCHEN, and allows OWNER/CASHIER', async () => {
    vi.spyOn(catalogApi, 'getCatalog').mockResolvedValue(liveShapeCatalog);
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValue({
      shift: null,
      summary: null,
      cashMovements: [],
    });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValue({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValue({ coupons: [] });

    const r1 = renderGuard(null);
    expect(screen.getByText('Halaman Login')).toBeInTheDocument();
    r1.unmount();

    const r2 = renderGuard(makeUser('BARISTA', 'Bima'));
    expect(screen.getByText('Only cashiers and the cafe owner can open this screen.')).toBeInTheDocument();
    r2.unmount();

    const r3 = renderGuard(makeUser('KITCHEN', 'Dini'));
    expect(screen.getByText('Only cashiers and the cafe owner can open this screen.')).toBeInTheDocument();
    r3.unmount();

    const r4 = renderGuard(makeUser('CASHIER', 'Sari'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Switch cashier (Sari)' })).toBeInTheDocument();
    });
    r4.unmount();

    renderGuard(makeUser('OWNER', 'Raka'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Switch cashier (Raka)' })).toBeInTheDocument();
    });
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
