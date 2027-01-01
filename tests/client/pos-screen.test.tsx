import 'fake-indexeddb/auto';
import { StrictMode, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PosGuard } from '../../src/client/App';
import { PosPage, PosWorkspace } from '../../src/client/features/pos/PosPage';
import { CartItemRow } from '../../src/client/features/pos/CartItemRow';
import type { AndroidHardwareBridge } from '../../src/client/lib/hardware/androidBridge';
import type { PosCartItem, SelectedCartVariant } from '../../src/client/features/pos/CartPanel';
import { ProductCard, StationPlaceholderIcon } from '../../src/client/features/pos/ProductCard';
import { expectNoBorderedControls } from './helpers/themeGuards';
import {
  ApiError,
  authApi,
  catalogApi,
  ordersApi,
  setUnauthorizedHandler,
  settingsApi,
  shiftsApi,
  type ActiveOrderSummaryDto,
  type CatalogResponseDto,
  type CouponDto,
  type OrderRecordDto,
  type PaidOrderResultDto,
  type PublicUserDto,
  type SettingsResponseDto,
  type ShiftDto,
  type TableDto,
} from '../../src/client/lib/api';
import {
  cacheCatalogSnapshot,
  clearOfflineDb,
  enqueueOfflineOrder,
  getCachedCatalogSnapshot,
  getPendingOfflineOrders,
} from '../../src/client/lib/offlineDb';

/** Dine-in shows Pay only after a stand number: open the stand picker from the cart and pick one. */
const pickStandFromCart = (stand = 12) => {
  fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Choose stand number' })).getByRole('button', {
      name: `Stand ${stand}`,
    }),
  );
};

/** The options popup (a modal dialog over the screen). */
const optionsPanel = () => screen.getByRole('dialog', { name: /^Options for / });
const queryOptionsPanel = () => screen.queryByRole('dialog', { name: /^Options for / });

/**
 * Tap a menu that has options and confirm. Its options panel opens with the default options
 * picked, so the common order is the tap and Add to cart.
 */
/** Adds the menu with Soy Milk, a pick that differs from the default, so its Bill line has a summary. */
const addWithSoyMilk = (menu: RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: menu }));
  fireEvent.click(within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
  fireEvent.click(within(optionsPanel()).getByRole('button', { name: /Add to cart/i }));
};

/**
 * jsdom applies no CSS, so both category controls are in the DOM: the category column (xl and
 * wider) and the chip row that takes its place below xl (inside an `xl:hidden` box). A browser
 * shows only one at a time, so both carry the same group name.
 */
const categoryControls = () => screen.getAllByRole('group', { name: 'Menu categories' });
const pickControl = (belowXl: boolean) => {
  const found = categoryControls().filter((group) => (group.closest('.xl\\:hidden') !== null) === belowXl);
  expect(found).toHaveLength(1);
  return found[0];
};
/** The xl+ category column: photo tiles grouped under Drinks, Food and Bundles. */
const categoryColumn = () => pickControl(false);
/** The chip row that stands in for the column below xl. */
const chipRow = () => pickControl(true);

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

/** A saved draft holding one plain line; only the id changes between drafts. */
const makeDraft = (id: string): OrderRecordDto => ({
  id,
  outletId: 'outlet-1',
  orderNumber: `#D-${id}`,
  offlineClientId: null,
  source: 'POS',
  orderType: 'TAKEAWAY',
  deliveryChannel: null,
  externalOrderRef: null,
  tableId: null,
  standNumber: null,
  shiftId: null,
  cashierId: 'u1',
  customerName: '',
  queueNumber: null,
  status: 'DRAFT',
  subtotalRp: 20000,
  discountRp: 0,
  couponId: null,
  serviceChargePct: 0,
  serviceChargeRp: 0,
  taxPct: 0,
  taxRp: 0,
  totalRp: 20000,
  platformCommissionPct: 0,
  platformCommissionRp: 0,
  notes: '',
  paidAt: null,
  completedAt: null,
  createdAt: '2026-12-23T02:00:00.000Z',
  updatedAt: '2026-12-23T02:05:00.000Z',
  items: [],
  payments: [],
  refund: null,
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
  it('adds an item to the Bill with a small photo, shows active qty badge on card, and switches price + drops Service Charge on GoFood', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    const productBtn = screen.getByRole('button', { name: /Es Kopi Susu/i });
    fireEvent.click(productBtn);
    pickStandFromCart();

    const cart = screen.getByLabelText('Order cart');
    // The Bill line repeats the menu photo small at its start.
    expect(within(cart).getAllByRole('listitem')).toHaveLength(1);
    expect(cart.querySelectorAll('img')).toHaveLength(1);
    expect(cart.querySelector('img')!.className).toContain('h-12');
    fireEvent.click(within(cart).getByRole('button', { name: 'Show price details and coupon' }));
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
    pickStandFromCart();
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

  it('blocks a menu still at Rp0 on its card and from the scanner, so it never sells at Rp0', () => {
    const noPriceCatalog = {
      ...sampleCatalog,
      products: [
        ...sampleCatalog.products,
        {
          ...sampleCatalog.products[0],
          id: 'p-fried-rice',
          categoryId: 'c2',
          name: 'Fried Rice',
          sku: 'FRIER',
          barcode: null,
          station: 'KITCHEN' as const,
          priceRp: 0,
          channelPrices: {},
          imageUrl: null,
        },
      ],
    };
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={noPriceCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );
    const card = screen.getByRole('button', { name: /Fried Rice/i });
    expect(card).toBeDisabled();
    expect(within(card).getByText('No price')).toBeInTheDocument();
    expect(within(card).getByText('Set the price in admin')).toBeInTheDocument();
    expect(within(card).queryByText('Rp0')).not.toBeInTheDocument();

    for (const ch of 'FRIER') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByText('"Fried Rice" has no price yet. Set it in admin first.')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Order cart')).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('opens the options panel for a scanned menu with variant groups and adds nothing until Add to cart', () => {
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
    const panel = screen.getByRole('dialog', { name: 'Options for Caffe Latte' });
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(document.activeElement).toBe(within(panel).getByRole('heading', { name: 'Caffe Latte' }));
    const cart = screen.getByLabelText('Order cart');
    expect(within(cart).queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();

    // The popup is a dialog, so the scanner pauses while it is open, as it does for every dialog: a
    // scan adds nothing and the choice made in the popup stays.
    fireEvent.click(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    for (const ch of '899999990001') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(within(cart).queryAllByRole('listitem')).toHaveLength(0);
    expect(within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true })).toHaveAttribute('aria-checked', 'true');

    // Closed without adding, the same scan opens it afresh, defaults picked.
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: 'Close options' }));
    for (const ch of 'LAT-01') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(within(optionsPanel()).getByRole('radio', { name: /Fresh Milk/i, hidden: true })).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(within(optionsPanel()).getByRole('button', { name: /Add to cart/i }));
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(within(cart).getByText('Caffe Latte')).toBeInTheDocument();

    // With the popup gone the scanner works again: a plain menu goes straight in.
    for (const ch of '899999990001') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(within(cart).getAllByRole('listitem')).toHaveLength(2);
    expect(within(cart).getByText('Es Kopi Susu')).toBeInTheDocument();
    pickStandFromCart();
    expect(screen.getByRole('button', { name: /Pay • Rp55\.440/i })).toBeInTheDocument();
  });

  it('ignores a scan while the options popup is open; after it closes a scan opens the next menu from its defaults', () => {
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
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{ ...temperatureCatalog, products: [...temperatureCatalog.products, combo] }}
          activeShift={{ id: 's1' } as any}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    expect(optionsPanel()).toHaveAccessibleName('Options for Es Kopi Susu');
    fireEvent.click(within(optionsPanel()).getByRole('radio', { name: /Panas/, hidden: true }));

    // The scanner pauses under the popup: the combo's scan changes nothing.
    for (const ch of 'CMB-01') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getAllByRole('dialog', { name: /^Options for / })).toHaveLength(1);
    expect(optionsPanel()).toHaveAccessibleName('Options for Es Kopi Susu');
    expect(within(optionsPanel()).getByRole('radio', { name: /Panas/, hidden: true })).toHaveAttribute('aria-checked', 'true');

    // Escape closes it without adding; now the same scan opens the combo.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    for (const ch of 'CMB-01') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(optionsPanel()).toHaveAccessibleName('Options for Paket Pagi');

    // Back on Es Kopi Susu the Panas pick is gone: Dingin, the default, is picked again.
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: 'Close options' }));
    for (const ch of '899999990001') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(optionsPanel()).toHaveAccessibleName('Options for Es Kopi Susu');
    expect(within(optionsPanel()).getByRole('radio', { name: /Dingin/, hidden: true })).toHaveAttribute('aria-checked', 'true');
    expect(within(screen.getByLabelText('Order cart')).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('ignores barcode scanner when input/textarea/select is focused, a dialog or drawer is open, or typing is slow', () => {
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

    // QR queue drawer open (role="dialog")
    channelSelect.blur();
    fireEvent.click(screen.getByRole('button', { name: /^Incoming QR orders/ }));
    expect(screen.getByRole('dialog', { name: 'Incoming QR queue' })).toBeInTheDocument();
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
    pickStandFromCart();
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
    expect(screen.getByRole('button', { name: 'Stand no.' })).toBeInTheDocument();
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

    // AUD-10 zero < or > arrows in the category column or the chip row
    expect(categoryControls()).toHaveLength(2);
    for (const control of categoryControls()) {
      expect(within(control).queryByRole('button', { name: /^[<>]$/ })).not.toBeInTheDocument();
    }

    // AUD-08 secondary actions: the coupon field folded behind the Total row's toggle (coupons are
    // rare), Save in the header, Table QR in the menu
    expect(screen.queryByRole('button', { name: 'Coupon code' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show price details and coupon' }));
    expect(screen.getByRole('button', { name: 'Coupon code' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Table QR' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Order options' }));
    expect(screen.getByRole('menuitem', { name: 'Table QR' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
  });

  it('marks the active category tile and chip and the in-cart card in the brown accent, prices in ink, and keeps controls borderless', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    // All is selected on load, so only the All tile and chip wear the accent fill.
    for (const tile of within(categoryColumn()).getAllByRole('button')) {
      if (tile.textContent === 'All') expect(tile.className).toContain('bg-[var(--color-accent)]');
      else expect(tile.className).not.toContain('bg-[var(--color-accent)]');
    }
    for (const chip of within(chipRow()).getAllByRole('button')) {
      if (chip.textContent === 'All') {
        expect(chip.className).toContain('bg-[var(--color-accent)]');
        continue;
      }
      expect(chip.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(chip.className).not.toContain('bg-[var(--color-accent)]');
    }
    fireEvent.click(within(categoryColumn()).getByRole('button', { name: 'Kopi' }));
    expect(within(categoryColumn()).getByRole('button', { name: 'Kopi' }).className).toContain(
      'bg-[var(--color-accent)]',
    );
    expect(within(categoryColumn()).getByRole('button', { name: 'Makanan' }).className).not.toContain(
      'bg-[var(--color-accent)]',
    );
    // The chip row below xl shares the selection.
    const active = within(chipRow()).getByRole('button', { name: 'Kopi' });
    const inactive = within(chipRow()).getByRole('button', { name: 'Makanan' });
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
    // The Bill's Pay is the brown `pay` button, apart from the dark green Complete payment of the
    // payment popup (owner's call 2027-01-01, swapped from 2026-12-30).
    pickStandFromCart();
    const billPay = screen.getByRole('button', { name: /Pay • Rp/ });
    expect(billPay.className).toContain('bg-[var(--color-accent)]');
    expect(billPay.className).not.toContain('bg-[var(--color-pay-confirm)]');
    expectNoBorderedControls(document.body);
  });

  describe('menu cards', () => {
    const renderCatalog = () =>
      render(
        <MemoryRouter>
          <PosWorkspace initialCatalog={temperatureCatalog} activeShift={{ id: 's1' } as any} />
        </MemoryRouter>,
      );

    /** The decorative + circle: the aria-hidden round span holding the plus icon. */
    const plusOf = (card: HTMLElement) =>
      Array.from(card.querySelectorAll('span[aria-hidden="true"]')).find(
        (el) => (el.getAttribute('class') ?? '').includes('rounded-full') && el.querySelector('svg') !== null,
      );

    it('draws a plain card: no temperature tag and no + circle, also once in the cart', () => {
      render(
        <MemoryRouter>
          <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
        </MemoryRouter>,
      );
      const card = () => screen.getByRole('button', { name: /^(\d+ in cart )?Es Kopi Susu.*Rp\d/ });
      expect(card().querySelectorAll('button')).toHaveLength(0);
      expect(within(card()).queryByText(/^(Iced|Hot)$/)).not.toBeInTheDocument();
      expect(plusOf(card())).toBeUndefined();

      fireEvent.click(card());
      expect(card().className).toContain('bg-[var(--color-surface-active)]');
      expect(plusOf(card())).toBeUndefined();
    });

    it('sets the name and the price in tight lines close together', () => {
      renderCatalog();
      const card = screen.getByRole('button', { name: /Es Kopi Susu/i });
      const name = within(card).getByText(/^Es Kopi Susu/);
      expect(name.className).toContain('leading-tight');
      expect(name.className).not.toContain('leading-snug');
      const price = within(card).getByText(/^Rp\d/);
      expect(price.className).toContain('leading-tight');
      expect(name.closest('div')!.parentElement!.className).toContain('gap-1');
      expect(name.closest('div')!.parentElement!.className).not.toContain('gap-2');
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

    it('shows only the category controls and the photo grid: no search field, section heading, item count, Custom item or grid toggle', () => {
      renderCatalog();

      const main = screen.getByRole('main', { name: 'Menus' });
      // The search moved to the top bar.
      expect(within(main).queryByRole('searchbox')).not.toBeInTheDocument();
      expect(within(main).queryByRole('heading')).not.toBeInTheDocument();
      expect(within(main).queryByText(/·\s*\d+ items?/)).not.toBeInTheDocument();
      expect(within(main).queryByText(/All menus/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Custom item/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /grid/i })).not.toBeInTheDocument();
      // Every button in the catalog is a category tile, a chip or a menu card.
      const grid = screen.getByRole('button', { name: /Es Kopi Susu/i }).parentElement!;
      for (const button of within(main).getAllByRole('button')) {
        expect(
          categoryColumn().contains(button) || chipRow().contains(button) || button.parentElement === grid,
        ).toBe(true);
      }
    });

    it('leads with an All tile and chip, pressed on load, that show every menu', () => {
      renderCatalog();

      const tiles = within(categoryColumn()).getAllByRole('button');
      expect(tiles.map((tile) => tile.textContent)).toEqual(['All', 'Kopi', 'Makanan']);
      for (const tile of tiles) {
        expect(tile).toHaveAttribute('aria-pressed', tile.textContent === 'All' ? 'true' : 'false');
        expect(tile.className).toContain('h-16');
      }
      const chips = within(chipRow()).getAllByRole('button');
      expect(chips.map((chip) => chip.textContent)).toEqual(['All', 'Kopi', 'Makanan']);
      for (const chip of chips) {
        expect(chip).toHaveAttribute('aria-pressed', chip.textContent === 'All' ? 'true' : 'false');
        expect(chip.className).toContain('min-h-[48px]');
      }
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Croissant Butter/i })).toBeInTheDocument();

      // A category narrows the grid; All (tile or chip) brings every menu back, and a second tap keeps it.
      const allTile = within(categoryColumn()).getByRole('button', { name: 'All' });
      fireEvent.click(within(categoryColumn()).getByRole('button', { name: 'Makanan' }));
      expect(allTile).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByRole('button', { name: /Es Kopi Susu/i })).not.toBeInTheDocument();
      fireEvent.click(allTile);
      expect(allTile).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(allTile);
      expect(allTile).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
      fireEvent.click(within(chipRow()).getByRole('button', { name: 'Kopi' }));
      fireEvent.click(within(chipRow()).getByRole('button', { name: 'All' }));
      expect(screen.getByRole('button', { name: /Croissant Butter/i })).toBeInTheDocument();
    });

    it('selects a category from its tile and clears it when the active tile is tapped again; the chip row follows', () => {
      renderCatalog();

      const tile = (name: string) => within(categoryColumn()).getByRole('button', { name });
      const chip = (name: string) => within(chipRow()).getByRole('button', { name });
      fireEvent.click(tile('Kopi'));
      expect(tile('Kopi')).toHaveAttribute('aria-pressed', 'true');
      expect(tile('Makanan')).toHaveAttribute('aria-pressed', 'false');
      expect(chip('Kopi')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Croissant Butter/i })).not.toBeInTheDocument();

      fireEvent.click(tile('Kopi'));
      expect(tile('Kopi')).toHaveAttribute('aria-pressed', 'false');
      expect(chip('Kopi')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Croissant Butter/i })).toBeInTheDocument();

      // Tapping another tile while one is active switches to it instead of clearing.
      fireEvent.click(tile('Kopi'));
      fireEvent.click(tile('Makanan'));
      expect(tile('Makanan')).toHaveAttribute('aria-pressed', 'true');
      expect(tile('Kopi')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByRole('button', { name: /Croissant Butter/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Es Kopi Susu/i })).not.toBeInTheDocument();

      // The chip row (below xl) follows the same rule on the same selection.
      fireEvent.click(chip('Makanan'));
      expect(tile('Makanan')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByRole('button', { name: /Es Kopi Susu/i })).toBeInTheDocument();
      fireEvent.click(chip('Kopi'));
      expect(tile('Kopi')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByRole('button', { name: /Croissant Butter/i })).not.toBeInTheDocument();
    });

    it('keeps the chip row below xl only: one swipeable row under a right fade, above the grid', () => {
      renderCatalog();

      const main = screen.getByRole('main');
      const strip = chipRow();
      expect(strip.className).toContain('overflow-x-auto');
      expect(strip.className).not.toContain('flex-wrap');
      for (const chip of within(strip).getAllByRole('button')) {
        expect(chip.className).toContain('shrink-0');
        expect(chip.className).toContain('whitespace-nowrap');
      }
      // The chip row box hides from xl up, where the column takes over, and sits in the catalog
      // above the grid scroller.
      const stripBox = strip.parentElement as HTMLElement;
      expect(stripBox.className).toContain('xl:hidden');
      // 1024-1279 (lg) keeps the chip row: the column would cut the grid to two columns there.
      expect(stripBox.className).not.toContain('lg:hidden');
      expect(stripBox.className).toContain('min-w-0');
      expect(main).toContainElement(stripBox);
      const scroller = screen.getByRole('button', { name: /Es Kopi Susu/i }).closest('.overflow-y-auto') as HTMLElement;
      expect(stripBox.nextElementSibling).toBe(scroller);
      const fade = stripBox.querySelector('[aria-hidden="true"]') as HTMLElement;
      expect(fade.className).toContain('bg-gradient-to-l');
      expect(fade.className).toContain('right-0');
      expect(within(main).queryByRole('searchbox')).not.toBeInTheDocument();
    });

    it('draws the search field in the top bar as a 48px input with the input border, a muted placeholder and the magnifier', () => {
      renderCatalog();

      const banner = screen.getByRole('banner');
      const search = within(banner).getByRole('searchbox', { name: 'Search menu or scan a barcode' });
      expect(within(screen.getByRole('main')).queryByRole('searchbox')).not.toBeInTheDocument();
      expect(search).toHaveAttribute('id', 'pos-search');
      expect(screen.getByText('Search menu or scan a barcode')).toHaveClass('sr-only');
      expect(search).toHaveAttribute('placeholder', 'Search menu...');
      expect(search.className).toContain('min-h-[48px]');
      // At rest it is a 48px magnifier at the left of the middle; focus widens it to the right.
      const box = within(banner).getByRole('search');
      expect(box).toHaveAttribute('data-open', 'false');
      expect(box.style.width).toBe('48px');
      expect(box.parentElement).toHaveClass('justify-start');
      expect(search).toHaveAttribute('title', 'Search menu or scan a barcode');
      expect(search.className).toContain('placeholder:text-transparent');
      fireEvent.focus(search);
      expect(box).toHaveAttribute('data-open', 'true');
      expect(box.style.width).toBe('100%');
      expect(box.className).toContain('transition-[width]');
      expect(box.className).toContain('motion-reduce:transition-none');
      expect(search.className).toContain('placeholder:text-[var(--color-text-muted)]');
      expect(search.className).toContain('border-[var(--color-border-input)]');
      // With a query it stays open after focus leaves; Esc clears it, a second Esc closes it.
      fireEvent.change(search, { target: { value: 'kopi' } });
      fireEvent.blur(search);
      expect(box).toHaveAttribute('data-open', 'true');
      search.focus();
      fireEvent.keyDown(search, { key: 'Escape' });
      expect(search).toHaveValue('');
      expect(box).toHaveAttribute('data-open', 'true');
      fireEvent.keyDown(search, { key: 'Escape' });
      expect(document.activeElement).not.toBe(search);
      expect(box).toHaveAttribute('data-open', 'false');
      // Chromium's own cancel x would sit beside the Clear search button, so it is hidden.
      expect(search.className).toContain('[&::-webkit-search-cancel-button]:appearance-none');
      expect((search.parentElement as HTMLElement).querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
      expectNoBorderedControls(screen.getByRole('main'));
      expectNoBorderedControls(banner);
    });

    it('filters the grid from the top bar by name, SKU or barcode within the selected chip', () => {
      renderCatalog();
      const search = within(screen.getByRole('banner')).getByRole('searchbox', {
        name: 'Search menu or scan a barcode',
      });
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

      // Inside a category tile the query only looks at that category's menus.
      fireEvent.click(within(categoryColumn()).getByRole('button', { name: 'Kopi' }));
      fireEvent.change(search, { target: { value: 's' } });
      expect(shown()).toEqual(['Es Kopi Susu']);
      fireEvent.click(within(categoryColumn()).getByRole('button', { name: 'Makanan' }));
      expect(shown()).toEqual(['Croissant Butter']);
      fireEvent.change(search, { target: { value: 'kopi' } });
      expect(shown()).toEqual([]);
      expect(screen.getByText('No menus match "kopi".')).toBeInTheDocument();
    });

    it('clears the query from the 48px X and from the empty state, keeping the tile selected', () => {
      renderCatalog();
      const strip = categoryColumn();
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
      expect(optionsPanel()).toBeInTheDocument();
      fireEvent.click(within(optionsPanel()).getByRole('button', { name: /Add to cart/i }));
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

      fireEvent.click(within(categoryColumn()).getByRole('button', { name: 'Pastry' }));

      expect(screen.getByText('No menus in this category yet.')).toBeInTheDocument();
      const main = screen.getByRole('main');
      const buttons = within(main).getAllByRole('button');
      expect(buttons.every((button) => categoryColumn().contains(button) || chipRow().contains(button))).toBe(true);
      expect(screen.queryByRole('button', { name: /Reset/i })).not.toBeInTheDocument();
    });
  });

  describe('top bar and profile menu', () => {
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

    const profileButton = (name = 'Sari Dewi') =>
      within(screen.getByRole('banner')).getByRole('button', { name: `Profile (${name})` });
    const openProfileMenu = () => {
      fireEvent.click(profileButton());
      return screen.getByRole('menu', { name: 'Profile' });
    };

    it('has no rail, menu button, navigation drawer, Cashier or Offline item, and no KDS or Admin link', () => {
      for (const role of ['CASHIER', 'OWNER'] as const) {
        const { unmount } = renderCashier({ currentUser: makeUser(role, 'Sari Dewi') });

        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /navigation menu/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Cashier' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Offline orders/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /KDS/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /Admin/ })).not.toBeInTheDocument();

        const menu = openProfileMenu();
        expect(within(menu).queryByText(/KDS|Admin/)).not.toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        unmount();
      }
    });

    it('opens a profile menu from the user name with Switch cashier, Shift, Printer settings, Offline queue and a crimson Sign out', () => {
      renderCashier({ isOnlineOverride: true });

      const button = profileButton();
      expect(button).toHaveTextContent('Sari Dewi');
      expect(button).toHaveAttribute('title', 'Sari Dewi');
      expect(button).toHaveAttribute('aria-haspopup', 'menu');
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(button).toHaveClass(
        'min-h-[48px]',
        'rounded-[var(--radius-pill)]',
        'bg-[var(--color-surface-subtle)]',
        'text-body',
        'font-semibold',
        'text-[var(--color-text-primary)]',
      );
      expect(button.className).toContain('max-w-');
      // The name truncates inside the pill instead of widening the top bar.
      expect(within(button).getByText('Sari Dewi').className).toContain('truncate');
      expectNoBorderedControls(button);

      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      const menu = screen.getByRole('menu', { name: 'Profile' });
      expect(button).toHaveAttribute('aria-controls', menu.id);
      const items = within(menu).getAllByRole('menuitem');
      expect(items.map((item) => item.textContent)).toEqual([
        'Switch cashier',
        'Shift',
        'Printer settings',
        'Offline queue',
        'Sign out',
      ]);
      for (const item of items) {
        expect(item.className, item.textContent ?? '').toContain('min-h-[48px]');
        expect(item.querySelector('svg'), item.textContent ?? '').not.toBeNull();
      }
      expect(items[4].className).toContain('text-[var(--color-destructive-text)]');
      expect(items[0].className).not.toContain('destructive');
      // Opening moves focus to the first item, as a menu button does.
      expect(items[0]).toHaveFocus();
      expectNoBorderedControls(menu);
    });

    it('runs each profile menu item, closes the menu and returns focus to the name when the dialog closes', () => {
      const onLogout = vi.fn();
      renderCashier({ onLogout });

      const expected: Array<[item: string, dialogName: string]> = [
        ['Switch cashier', 'Switch cashier'],
        ['Shift', 'Cashier shift open'],
      ];
      for (const [item, dialogName] of expected) {
        fireEvent.click(within(openProfileMenu()).getByRole('menuitem', { name: item }));
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        const dialog = screen.getByRole('dialog', { name: dialogName });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(profileButton()).toHaveFocus();
      }

      fireEvent.click(within(openProfileMenu()).getByRole('menuitem', { name: 'Sign out' }));
      expect(onLogout).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('hands Shift and Switch cashier to their route overrides', () => {
      const onOpenShift = vi.fn();
      const onRequestSwitchPin = vi.fn();
      renderCashier({ onOpenShift, onRequestSwitchPin });

      fireEvent.click(within(openProfileMenu()).getByRole('menuitem', { name: 'Shift' }));
      fireEvent.click(within(openProfileMenu()).getByRole('menuitem', { name: 'Switch cashier' }));

      expect(onOpenShift).toHaveBeenCalledTimes(1);
      expect(onRequestSwitchPin).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('leaves Sign out out of the menu without a sign-out handler', () => {
      renderCashier({ onLogout: undefined });

      expect(
        within(openProfileMenu())
          .getAllByRole('menuitem')
          .map((item) => item.textContent),
      ).toEqual(['Switch cashier', 'Shift', 'Printer settings', 'Offline queue']);
    });

    it('moves through the profile menu with arrows, Home and End, and closes on Escape, Tab, a tap outside or a second tap', () => {
      renderCashier();
      const button = profileButton();

      button.focus();
      fireEvent.keyDown(button, { key: 'ArrowDown' });
      const items = within(screen.getByRole('menu', { name: 'Profile' })).getAllByRole('menuitem');
      for (const item of items) {
        expect(item).toHaveAttribute('tabindex', '-1');
      }
      expect(items[0]).toHaveFocus();
      fireEvent.keyDown(items[0], { key: 'ArrowDown' });
      expect(items[1]).toHaveFocus();
      fireEvent.keyDown(items[1], { key: 'ArrowUp' });
      expect(items[0]).toHaveFocus();
      fireEvent.keyDown(items[0], { key: 'ArrowUp' });
      expect(items[4]).toHaveFocus();
      fireEvent.keyDown(items[4], { key: 'ArrowDown' });
      expect(items[0]).toHaveFocus();
      fireEvent.keyDown(items[0], { key: 'End' });
      expect(items[4]).toHaveFocus();
      fireEvent.keyDown(items[4], { key: 'Home' });
      expect(items[0]).toHaveFocus();

      fireEvent.keyDown(items[0], { key: 'Escape' });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(button).toHaveFocus();

      // ArrowUp on the name opens the menu on its last item.
      fireEvent.keyDown(button, { key: 'ArrowUp' });
      const reopened = within(screen.getByRole('menu')).getAllByRole('menuitem');
      expect(reopened[4]).toHaveFocus();

      // Tab leaves the menu from the name, so focus moves on from there.
      fireEvent.keyDown(reopened[4], { key: 'Tab' });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(button).toHaveFocus();

      fireEvent.click(button);
      expect(screen.getByRole('menu')).toBeInTheDocument();
      fireEvent.mouseDown(screen.getByRole('main'));
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();

      fireEvent.click(button);
      fireEvent.click(button);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    it('closes the profile menu on Escape and returns focus to the name even when focus has left the menu', () => {
      renderCashier();
      const button = profileButton();

      openProfileMenu();
      // Focus moves out without a tap outside (a script, a scanner, a screen reader cursor).
      const search = screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' });
      search.focus();
      expect(screen.getByRole('menu', { name: 'Profile' })).toBeInTheDocument();

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(button).toHaveFocus();

      // Closed, Escape is not the menu's to handle: focus stays where it is.
      search.focus();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(search).toHaveFocus();
    });

    it('shows the owner name the same way, and drops the name while the Offline warning needs the room', () => {
      const { unmount } = renderCashier({ currentUser: makeUser('OWNER', 'Owner') });
      expect(profileButton('Owner')).not.toHaveTextContent('Owner');
      expect(profileButton('Owner')).toHaveAttribute('title', 'Owner');
      unmount();

      renderCashier({ currentUser: makeUser('OWNER', 'Owner'), isOnlineOverride: true });
      const nameButton = profileButton('Owner');
      expect(nameButton).toHaveTextContent('Owner');
      expect(nameButton).toHaveAttribute('title', 'Owner');
      // A profile icon before the name, a small connection icon after it.
      expect(nameButton.firstElementChild?.tagName.toLowerCase()).toBe('svg');
      expect(nameButton.lastElementChild).toHaveAttribute('data-connection-icon');
      expect(nameButton.querySelectorAll('svg')).toHaveLength(2);
    });

    it('shows no shift line under the brand, whether the shift is open or closed', () => {
      const { unmount } = renderCashier({ outletName: 'Azhariv Coffee' });
      let banner = screen.getByRole('banner');
      expect(within(banner).getByRole('heading', { level: 1, name: 'Azhariv Coffee' })).toBeInTheDocument();
      expect(within(banner).queryByText(/Shift open/)).not.toBeInTheDocument();
      expect(within(banner).queryByText(/Sari Dewi · /)).not.toBeInTheDocument();
      unmount();

      renderCashier({ activeShift: null });
      banner = screen.getByRole('banner');
      expect(within(banner).queryByText(/Shift open|Shift closed/)).not.toBeInTheDocument();
    });

    it('shows the outlet logo in place of the name and keeps the name as its accessible name', () => {
      renderCashier({ outletName: 'Azhariv Coffee', outletLogoUrl: '/brand/azhariv-logo-kata-espresso.svg' });

      const banner = screen.getByRole('banner');
      const heading = within(banner).getByRole('heading', { level: 1, name: 'Azhariv Coffee' });
      const logo = within(heading).getByRole('img', { name: 'Azhariv Coffee' });
      expect(logo).toHaveAttribute('src', '/brand/azhariv-logo-kata-espresso.svg');
      // The wordmark fills the brand column from xl (176px wide, about 41px tall).
      expect(logo.className).toContain('xl:w-full');
      expect(heading).not.toHaveTextContent('Azhariv Coffee');
    });

    it('falls back to the outlet name as text when the logo fails to load or is blank', () => {
      const { unmount } = renderCashier({ outletName: 'Azhariv Coffee', outletLogoUrl: '/missing.svg' });
      let heading = within(screen.getByRole('banner')).getByRole('heading', { level: 1 });
      fireEvent.error(within(heading).getByRole('img'));
      expect(within(heading).queryByRole('img')).not.toBeInTheDocument();
      expect(heading).toHaveTextContent('Azhariv Coffee');
      unmount();

      renderCashier({ outletName: 'Azhariv Coffee', outletLogoUrl: '   ' });
      heading = within(screen.getByRole('banner')).getByRole('heading', { level: 1 });
      expect(within(heading).queryByRole('img')).not.toBeInTheDocument();
      expect(heading).toHaveTextContent('Azhariv Coffee');
    });

    it('opens the printer settings from the profile menu and returns focus to the name', () => {
      renderCashier();
      expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Printer settings' })).toBeNull();

      fireEvent.click(within(openProfileMenu()).getByRole('menuitem', { name: 'Printer settings' }));
      const dialog = screen.getByRole('dialog', { name: 'Bluetooth printer settings' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(profileButton()).toHaveFocus();
    });

    it('keeps the top bar on one row at lg: outlet, search, QR queue, ready orders, history, profile', () => {
      renderCashier({ isOnlineOverride: true, qrQueueCount: 2, outletName: 'Azhariv Coffee' });

      const banner = screen.getByRole('banner');
      expect(banner).toHaveClass('lg:h-14', 'lg:flex-nowrap');

      const outlet = within(banner).getByRole('heading', { level: 1, name: 'Azhariv Coffee' });
      // A long outlet name truncates with its full text in the title, never clipped bare.
      expect(outlet.className).toContain('truncate');
      expect(outlet).toHaveAttribute('title', 'Azhariv Coffee');

      const search = within(banner).getByRole('searchbox', { name: 'Search menu or scan a barcode' });
      const sequence = [
        outlet,
        search,
        within(banner).getByRole('button', { name: 'Incoming QR orders (2)' }),
        within(banner).getByRole('button', { name: 'Ready orders' }),
        within(banner).getByRole('button', { name: 'History' }),
        within(banner).getByRole('button', { name: 'Profile (Sari Dewi)' }),
      ];
      // All synced: no connection button and no printer icon in the bar.
      expect(within(banner).getAllByRole('button')).toHaveLength(4);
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

      // Below lg the search fills the middle up to 560px, never under 200px from md (160px below
      // md). From lg it spans the menu column with the menu's 16px inset: the brand block matches
      // the 208px category column (xl) and the icons block matches the cart width.
      const searchBox = within(banner).getByRole('search');
      expect(searchBox).toContainElement(search);
      const searchColumn = searchBox.parentElement!.parentElement!;
      expect(searchColumn).toHaveClass(
        'flex-1',
        'max-w-[560px]',
        'min-w-[160px]',
        'md:min-w-[200px]',
        'lg:max-w-none',
        'lg:mx-0',
        'lg:px-4',
      );
      const brand = within(banner).getByRole('heading', { level: 1 }).parentElement!;
      expect(brand).toHaveClass('xl:w-[208px]', 'lg:px-4');
      const icons = within(banner).getByRole('button', { name: 'Profile (Sari Dewi)' }).closest('div.shrink-0')!;
      // At least the cart's width (31.5% held between 360 and 440px); it may grow when busy.
      expect(icons).toHaveClass('lg:min-w-[clamp(360px,31.5%,440px)]', 'lg:justify-end');
      // A QR pill is showing, so the profile drops the name and keeps it in its label.
      expect(within(banner).getByRole('button', { name: 'Profile (Sari Dewi)' })).not.toHaveTextContent('Sari Dewi');

      // The bar spans the page above one row holding the catalog and the cart.
      const row = banner.nextElementSibling as HTMLElement;
      expect(row).toContainElement(screen.getByRole('main'));
      expect(row).toContainElement(screen.getByLabelText('Order cart'));
      expect(row.className).toContain('lg:flex-row');
    });

    describe('connection status', () => {
      const connectionButton = (name: string) =>
        within(screen.getByRole('banner')).getByRole('button', { name });
      const smallIcon = () =>
        profileButton().querySelector('[data-connection-icon]') as HTMLElement;

      it('shows only a small green wifi icon in the profile button when everything is synced', () => {
        renderCashier({ isOnlineOverride: true, pendingOfflineCount: 0 });

        expect(within(screen.getByRole('banner')).queryByRole('button', { name: /offline queue/i })).toBeNull();
        expect(smallIcon().className).toContain('text-[var(--color-status-online-dot)]');
        expect(smallIcon().querySelector('svg')).toHaveAttribute('width', '16');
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
        // The button keeps its full accessible name; on screen it says what is wrong in two words.
        expect(connectionButton('Offline queue (2 waiting to sync)')).toHaveTextContent('Not synced · 2');

        rerender(cashier(false));
        expect(within(banner).getByRole('status')).toHaveTextContent('Offline (2 queued). View offline queue');
        expect(connectionButton('Offline (2 queued). View offline queue')).toHaveTextContent('Offline · 2');
      });

      it('shows an Offline warning button with the queue count, in warning colors with the warning border', () => {
        renderCashier({ isOnlineOverride: false, pendingOfflineCount: 12 });

        const button = connectionButton('Offline (12 queued). View offline queue');
        expect(button).toHaveTextContent('Offline · 12');
        expect(button.className).toContain('border-[var(--color-warning-border)]');
        expect(button.className).toContain('bg-[var(--color-warning-bg)]');
        expect(button.className).toContain('text-[var(--color-warning-text)]');
        expect(button).toHaveClass('min-h-[48px]', 'min-w-[48px]');
        // It sits first on the right, before the order queues.
        const qr = within(screen.getByRole('banner')).getByRole('button', { name: /Incoming QR orders/ });
        expect(button.compareDocumentPosition(qr) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(smallIcon().className).toContain('text-[var(--color-warning-text)]');
      });

      it('says only Offline when offline with an empty queue', () => {
        renderCashier({ isOnlineOverride: false, pendingOfflineCount: 0 });

        expect(connectionButton('Offline (0 queued). View offline queue')).toHaveTextContent(/^Offline$/);
      });

      it('keeps a still refresh icon in warning colors when online with orders waiting, also while syncing', () => {
        const { unmount } = renderCashier({ isOnlineOverride: true, pendingOfflineCount: 3 });

        const waiting = connectionButton('Offline queue (3 waiting to sync)');
        expect(waiting).toHaveTextContent('Not synced · 3');
        expect(waiting.className).toContain('bg-[var(--color-warning-bg)]');
        expect(waiting.querySelector('svg')?.getAttribute('class') ?? '').not.toContain('animate-spin');
        unmount();

        renderCashier({ isOnlineOverride: true, pendingOfflineCount: 3, syncingOutbox: true });
        const syncing = connectionButton('Offline queue (3 waiting to sync). Syncing now');
        expect(syncing).toHaveTextContent('Syncing · 3');
        // MOTION dial 1: no repeating animation; the words already say "Syncing".
        expect(syncing.querySelector('svg')?.getAttribute('class') ?? '').not.toContain('animate');
      });

      it('opens the offline queue from the warning button, and from the profile menu when all is synced', () => {
        const { unmount } = renderCashier({ isOnlineOverride: false, pendingOfflineCount: 1 });
        fireEvent.click(connectionButton('Offline (1 queued). View offline queue'));
        expect(screen.getByRole('dialog', { name: 'Offline queue' })).toBeInTheDocument();
        unmount();

        renderCashier({ isOnlineOverride: true });
        fireEvent.click(within(openProfileMenu()).getByRole('menuitem', { name: 'Offline queue' }));
        expect(screen.getByRole('dialog', { name: 'Offline queue' })).toBeInTheDocument();
      });
    });

    describe('QR icon', () => {
      it('turns into a brown "QR 2" pill with the count in its name when orders are waiting', () => {
        renderCashier({ qrQueueCount: 2 });

        const button = within(screen.getByRole('banner')).getByRole('button', {
          name: 'Incoming QR orders (2)',
        });
        expect(button).toHaveTextContent('QR 2');
        expect(within(button).getByText('QR 2')).toHaveAttribute('aria-hidden', 'true');
        expect(button.querySelector('svg')).not.toBeNull();
        expect(button).toHaveClass(
          'min-h-[48px]',
          'min-w-[48px]',
          'bg-[var(--color-ink)]',
          'text-[var(--color-on-ink)]',
        );
        expect(button.className).not.toContain('accent');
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

    it('keeps the cart near 404px at 1280 and below the top bar instead of the full screen height', () => {
      renderCashier();

      // 1280 - 404 = 876px of catalog: four 176px columns plus gaps, padding and a scrollbar.
      // jsdom cannot measure it. The cart starts under the top bar, so it fills the row's height.
      const cart = screen.getByLabelText('Order cart');
      expect(cart).toHaveClass('lg:w-[31.5%]', 'lg:min-w-[360px]', 'lg:max-w-[440px]', 'lg:min-h-0');
      expect(cart.className).not.toContain('h-screen');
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
        standNumber: null,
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
        within(screen.getByLabelText('Order cart')).getByRole('button', { name: /^Drafts/ }),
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

    it('puts the title over the count, then Save, Drafts and the order menu in the Bill header', async () => {
      let finishSave: () => void = () => {};
      const onSaveDraft = vi.fn(
        () => new Promise<void>((resolve) => void (finishSave = resolve)),
      );
      renderCart({ onSaveDraft });

      const title = screen.getByRole('heading', { level: 2, name: 'New order' });
      const save = screen.getByRole('button', { name: 'Save' });
      const drafts = screen.getByRole('button', { name: 'Drafts' });
      const options = screen.getByRole('button', { name: 'Order options' });
      const header = commonAncestor(title, options);
      expect(within(header).queryByRole('tablist')).not.toBeInTheDocument();
      expect(header.closest('aside')).toBe(screen.getByLabelText('Order cart'));
      // History lives in the top bar now, not in the Bill header.
      expect(within(header).queryByRole('button', { name: 'History' })).not.toBeInTheDocument();
      const sequence = [title, save, drafts, options];
      for (let i = 1; i < sequence.length; i += 1) {
        expect(header).toContainElement(sequence[i]);
        expect(
          sequence[i - 1].compareDocumentPosition(sequence[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
          `item ${i} follows item ${i - 1}`,
        ).toBeTruthy();
      }

      // The count sits under the title, pale and announced politely; Save waits for a first item.
      const count = within(header).getByText('0 items');
      expect(count.className).toContain('text-[var(--color-text-muted)]');
      expect(count).toHaveAttribute('aria-live', 'polite');
      expect(commonAncestor(title, count).className).toContain('flex-col');
      expect(save).toBeDisabled();

      // Save keeps its 13px text; Drafts is a 48x48 icon that names itself in the title.
      expect(save).toHaveTextContent('Save');
      expect(save.className).toContain('text-meta!');
      for (const button of [drafts]) {
        expect(button.textContent, button.getAttribute('aria-label') ?? '').toBe('');
        expect(button).toHaveAttribute('title', button.getAttribute('aria-label'));
      }
      for (const button of [save, drafts, options]) {
        expect(button.className, button.getAttribute('aria-label') ?? '').toContain('min-h-[48px]');
        expect(button.className, button.getAttribute('aria-label') ?? '').toContain('min-w-[48px]');
        expect(button.querySelector('svg')).not.toBeNull();
      }
      expectNoBorderedControls(header);

      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      expect(within(header).getByText('1 item')).toBe(count);
      expect(save).toBeEnabled();

      // The menu keeps the note, table QR and clearing; drafts and history have their own buttons.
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
      // Saved, the cart starts over like after a payment: no lines, Save waits for an item again.
      expect(within(header).getByText('0 items')).toBe(count);
      expect(save).toBeDisabled();
      expect(screen.getByText('Draft saved.')).toBeInTheDocument();
    });

    it('badges Drafts with the saved draft count and opens the drafts and the history from the Bill header', () => {
      const { unmount } = renderCart({ draftCount: 3, isOnlineOverride: false });

      const cart = screen.getByLabelText('Order cart');
      const badged = within(cart).getByRole('button', { name: 'Drafts (3)' });
      expect(badged).toHaveAttribute('title', 'Drafts (3)');
      const badge = within(badged).getByText('3');
      expect(badge).toHaveAttribute('aria-hidden', 'true');
      // The same 12px count badge as the top bar icons.
      expect(badge.className).toContain('text-caption');
      expect(badge.className).toContain('bg-[var(--color-warning-bg)]');
      expect(badge.className).not.toContain('accent');
      unmount();

      renderCart({ draftCount: 0, isOnlineOverride: false });
      const drafts = within(screen.getByLabelText('Order cart')).getByRole('button', { name: 'Drafts' });
      expect(drafts.textContent).toBe('');

      // A tap focuses the button in a browser; jsdom's click does not, so focus it first.
      drafts.focus();
      fireEvent.click(drafts);
      let dialog = screen.getByRole('dialog', { name: 'Saved drafts' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(drafts).toHaveFocus();

      const history = within(screen.getByRole('banner')).getByRole('button', { name: 'History' });
      history.focus();
      fireEvent.click(history);
      dialog = screen.getByRole('dialog', { name: 'Transaction history' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(history).toHaveFocus();
    });

    it('hands the count the drafts modal loads to the parent and badges only the parent count', async () => {
      vi.spyOn(ordersApi, 'listDrafts').mockResolvedValueOnce({
        drafts: [makeDraft('d1'), makeDraft('d2')],
      });
      const onDraftsCounted = vi.fn();
      renderCart({ isOnlineOverride: true, draftCount: 1, onDraftsCounted });

      fireEvent.click(screen.getByRole('button', { name: 'Drafts (1)' }));
      expect(await screen.findByText('#D-d2')).toBeInTheDocument();
      expect(onDraftsCounted).toHaveBeenCalledWith(2);
      // No local copy that could go stale: the badge waits for the parent to pass the new count.
      expect(screen.getByRole('button', { name: 'Drafts (1)' })).toBeInTheDocument();
    });

    it('hands Drafts in the Bill header and History in the top bar to their route overrides', () => {
      const onOpenDrafts = vi.fn();
      const onOpenHistory = vi.fn();
      renderCart({ onOpenDrafts, onOpenHistory });

      fireEvent.click(screen.getByRole('button', { name: 'Drafts' }));
      fireEvent.click(screen.getByRole('button', { name: 'History' }));

      expect(onOpenDrafts).toHaveBeenCalledTimes(1);
      expect(onOpenHistory).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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
      expect(orderNo).toHaveAttribute('placeholder', 'Order no...');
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
      const textSize = (el: HTMLElement) => el.className.match(/(?:^|\s)text-(?:caption|meta|body|lead|title|heading|display)(?=\s|$)/)?.[0].trim();
      fireEvent.click(screen.getByRole('button', { name: 'Show price details and coupon' }));
      const fields = [
        screen.getByRole('button', { name: 'Name / queue no.' }),
        screen.getByRole('button', { name: 'Stand no.' }),
        screen.getByRole('button', { name: 'Coupon code' }),
      ];
      fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
      fields.push(screen.getByLabelText('Delivery channel'), screen.getByLabelText('External order number'));

      const sizes = fields.map(textSize);
      expect(sizes).toEqual(Array(5).fill('text-body'));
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

    it('draws the disabled Pay on the soft fill in secondary text, not a faded accent', () => {
      renderCart();
      const pay = screen.getByRole('button', { name: 'Add a menu item first' });
      expect(pay).toBeDisabled();
      expect(pay.className).toContain('disabled:bg-[var(--color-surface-subtle)]');
      expect(pay.className).toContain('disabled:text-[var(--color-text-secondary)]');
      expect(pay.className).not.toContain('opacity');
      // Enabled it is the brown pay button, without the green gradient of Complete payment.
      expect(pay.className).toContain('bg-[var(--color-accent)]');
      expect(pay.className).toContain('text-[var(--color-on-accent)]');
      expect(pay.className).not.toContain('gradient-pay-confirm');
    });

    it('keeps the footer to the Total row and Pay, with no payment buttons and the safe-area padding', () => {
      renderCart();
      const cart = screen.getByLabelText('Order cart');
      expect(within(cart).queryByRole('group', { name: 'Payment method' })).not.toBeInTheDocument();
      const pay = within(cart).getByRole('button', { name: 'Add a menu item first' });
      const footer = pay.parentElement!;
      // The Total row opens the footer and Pay closes it: nothing else sits between them.
      expect(footer.children).toHaveLength(2);
      expect(within(footer.firstElementChild as HTMLElement).getByText('Total')).toBeInTheDocument();
      expect(footer.lastElementChild).toBe(pay);
      expect(footer.className).toContain('space-y-2');
      expect(footer.className).toContain('pb-[calc(20px+env(safe-area-inset-bottom))]');
    });

    it('sets the Total label and amount at the 18px title size, the same as the Pay label', () => {
      renderCart();
      const cart = screen.getByLabelText('Order cart');
      const textSize = (el: HTMLElement) => el.className.match(/(?:^|\s)text-(?:caption|meta|body|lead|title|heading|display)(?=\s|$)/)?.[0].trim();
      const label = within(cart).getByText('Total');
      const amount = within(label.parentElement!.parentElement as HTMLElement).getByText('Rp0');
      expect(textSize(label)).toBe('text-title');
      expect(textSize(amount)).toBe('text-title');
      expect(label.className).toContain('font-bold');
      expect(amount.className).toContain('font-bold');
      expect(amount.className).toContain('tabular-nums');
    });

    it('draws the name and stand as input-style fields with a warning when a stand is needed', () => {
      renderCart();

      const name = screen.getByRole('button', { name: 'Name / queue no.' });
      const stand = screen.getByRole('button', { name: 'Stand no.' });
      for (const field of [name, stand]) {
        expect(field).toHaveAttribute('data-input-field');
        expect(field.className).toContain('border-[var(--color-border-input)]');
        expect(field.className).toContain('bg-[var(--color-surface)]');
        expect(field.className).toContain('rounded-[var(--radius-md)]');
        expect(field.className).toContain('min-h-[48px]');
        expect(within(field).getByText(/^(Name \/ queue no\.|Stand no\.)$/).className).toContain(
          'text-[var(--color-text-muted)]',
        );
      }
      // An empty cart asks for nothing yet.
      expect(stand.className).not.toContain('bg-[var(--color-warning-bg)]');
      expect(stand).not.toHaveAttribute('aria-describedby');
      expect(screen.queryByText('Dine-in orders need a stand number.')).not.toBeInTheDocument();
      expectNoBorderedControls(document.body);

      // With an item and no stand the field turns to the warning state, still a text field.
      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      const warned = screen.getByRole('button', { name: 'Stand no.' });
      expect(warned).toHaveAttribute('data-input-field');
      expect(warned.className).toContain('bg-[var(--color-warning-bg)]');
      expect(warned.className).toContain('border-[var(--color-warning-border)]');
      expect(warned.className).not.toContain('border-[var(--color-border-input)]');
      expect(warned.querySelector('svg')).not.toBeNull();
      expect(warned).toHaveAttribute('aria-describedby', 'pos-stand-required-hint');
      expect(screen.getByText('Dine-in orders need a stand number.')).toHaveAttribute(
        'id',
        'pos-stand-required-hint',
      );
      expectNoBorderedControls(document.body);

      // A chosen stand reads in ink; the name reads in ink once typed.
      fireEvent.click(warned);
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Choose stand number' })).getByRole('button', {
          name: 'Stand 12',
        }),
      );
      const chosen = screen.getByRole('button', { name: 'Stand 12' });
      expect(chosen.className).not.toContain('bg-[var(--color-warning-bg)]');
      expect(chosen.className).toContain('border-[var(--color-border-input)]');
      expect(within(chosen).getByText('Stand 12').className).toContain('text-[var(--color-text-primary)]');
      expect(within(chosen).getByText('Stand 12').className).not.toContain('text-muted');
      expect(screen.queryByText('Dine-in orders need a stand number.')).not.toBeInTheDocument();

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
      expect(screen.queryByRole('button', { name: 'Stand 12' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Stand no.' })).not.toBeInTheDocument();
    });

    it('draws a small photo or the station icon on each line and sums up the options in one short line', async () => {
      renderCart();

      await resumeDraftWithCustomLine();
      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      addWithSoyMilk(/Caffe Latte/i);

      const cart = screen.getByLabelText('Order cart');
      const rows = within(cart).getAllByRole('listitem');
      expect(rows).toHaveLength(3);
      const [customRow, photoRow, variantRow] = rows;

      // A menu with a photo shows it small; a custom item shows the station icon instead.
      expect(customRow.querySelector('img')).toBeNull();
      expect(customRow.querySelector('[data-cart-photo]')).not.toBeNull();
      expect(photoRow.querySelector('img')).not.toBeNull();
      expect(cart.querySelector('[class*="radius-thumb"]')).toBeNull();

      // The options: one short line of values in secondary text, no group names, never the pale token.
      const summary = within(variantRow).getByText('Soy Milk');
      expect(summary).toHaveAttribute('data-bill-summary');
      expect(summary.className).toContain('text-[var(--color-text-secondary)]');
      expect(summary.className).toContain('text-meta');
      expect(summary.className).not.toContain('text-muted');
      expect(within(variantRow).queryByText('Pilihan Susu')).not.toBeInTheDocument();

      // A plain menu and a custom item have no summary.
      for (const row of [customRow, photoRow]) {
        expect(row.querySelector('[data-bill-summary]')).toBeNull();
      }

      // Names and prices stay in ink.
      expect(within(variantRow).getByText('Caffe Latte').className).toContain(
        'text-[var(--color-text-primary)]',
      );
      expect(within(variantRow).getByText('Rp32.000').className).toContain(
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

    it('puts the name and total on line 1, the short summary under it, then the stepper and Edit', () => {
      renderCart();

      addWithSoyMilk(/Caffe Latte/i);
      const row = within(screen.getByLabelText('Order cart')).getByRole('listitem');
      const name = within(row).getByText('Caffe Latte');
      const price = within(row).getByText('Rp32.000');
      const summary = within(row).getByText('Soy Milk');
      const edit = within(row).getByRole('button', { name: 'Edit Caffe Latte' });
      const stepper = within(row).getByRole('button', { name: 'Change Caffe Latte quantity' });

      // Line 1 pairs the name with the total; the summary is its own line; the controls row holds the
      // stepper and Edit. None of them shares a box with another.
      const line1 = commonAncestor(name, price);
      const controls = commonAncestor(stepper, edit);
      expect(line1).not.toContainElement(summary);
      expect(controls).not.toContainElement(summary);
      expect(controls).not.toContainElement(price);

      // Top to bottom: line 1, the summary, the controls.
      const follows = (a: Node, b: Node) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(follows(price, summary)).toBe(true);
      expect(follows(summary, stepper)).toBe(true);
      expect(row.querySelector('[class*="radius-thumb"]')).toBeNull();
    });

    it('adds the item note to the summary line and keeps the stepper and Edit at 48px', () => {
      renderCart();

      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      const row = () => within(screen.getByLabelText('Order cart')).getByRole('listitem');
      expect(within(row()).queryByText(/Note/)).not.toBeInTheDocument();

      const edit = within(row()).getByRole('button', { name: 'Edit Es Kopi Susu' });
      expect(edit.className).toContain('min-h-[48px]');
      expect(edit.className).toContain('min-w-[48px]');
      expect(edit.className).toContain('bg-transparent');
      fireEvent.click(edit);
      fireEvent.change(screen.getByLabelText('Item note'), { target: { value: 'less sugar' } });
      fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));

      const text = within(row()).getByText('Note: less sugar');
      expect(text).toHaveAttribute('data-bill-summary');
      expect(text.className).toContain('text-[var(--color-text-secondary)]');
      expect(text).toHaveAttribute('title', 'Note: less sugar');
      expect(text.className).not.toContain('text-muted');
      expect(row().querySelector('dt, dd')).toBeNull();

      for (const name of ['Remove Es Kopi Susu', 'Change Es Kopi Susu quantity', 'Increase Es Kopi Susu quantity']) {
        expect(within(row()).getByRole('button', { name }).className, name).toContain('min-h-[48px]');
        expect(within(row()).getByRole('button', { name }).className, name).toContain('min-w-[48px]');
      }
      expectNoBorderedControls(document.body);
    });

    it('shows no scroll hint or scrollbar on an empty cart, and the hint once lines overflow', () => {
      // jsdom lays nothing out: make every box report more content than room, as a long cart does.
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
      renderCart();

      const cart = screen.getByLabelText('Order cart');
      const empty = within(cart).getByText('The cart is empty. Tap a menu item to add it.');
      expect(within(cart).queryByText('Scroll to see more items')).not.toBeInTheDocument();
      // The empty list does not scroll, so no scrollbar shows beside the empty state.
      expect(empty.closest('.overflow-y-auto')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      const list = within(cart).getByRole('list');
      const scroller = list.closest<HTMLElement>('.overflow-y-auto');
      expect(scroller).not.toBeNull();
      expect(within(cart).getByText('Scroll to see more items')).toBeInTheDocument();

      // The hint lies over the bottom of the list instead of taking a row of its own, lets taps
      // through to the line under it, and stays hidden from screen readers as before.
      const hint = within(cart).getByText('Scroll to see more items').closest<HTMLElement>('[aria-hidden="true"]')!;
      expect(hint).not.toBeNull();
      const hintClasses = hint.className.split(/\s+/);
      for (const cls of ['absolute', 'inset-x-0', 'bottom-0', 'pointer-events-none']) {
        expect(hintClasses, cls).toContain(cls);
      }
      expect(scroller!.parentElement!.className.split(/\s+/)).toContain('relative');
      expect(scroller!.parentElement).toContainElement(hint);

      // Scrolled to the end, it goes away so it never covers the last line's controls.
      vi.spyOn(Element.prototype, 'scrollTop', 'get').mockReturnValue(600);
      fireEvent.scroll(scroller!);
      expect(within(cart).queryByText('Scroll to see more items')).not.toBeInTheDocument();
    });

    it('rechecks the overflow when the lines grow while the list box keeps its size', () => {
      // jsdom has no ResizeObserver: record what the cart observes and resize only those boxes.
      const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = [];
      class RecordingResizeObserver {
        private entry: { callback: ResizeObserverCallback; targets: Element[] };
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback, targets: [] };
          observers.push(this.entry);
        }
        observe(target: Element) {
          this.entry.targets.push(target);
        }
        unobserve() {}
        disconnect() {
          this.entry.targets = [];
        }
      }
      vi.stubGlobal('ResizeObserver', RecordingResizeObserver);
      let contentHeight = 300;
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => contentHeight);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
      try {
        renderCart();
        fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
        const cart = screen.getByLabelText('Order cart');
        expect(within(cart).queryByText('Scroll to see more items')).not.toBeInTheDocument();

        // A note or a longer name makes the line taller: same items, same list box, more content.
        const list = within(cart).getByRole('list');
        contentHeight = 900;
        act(() => {
          for (const observer of observers) {
            if (observer.targets.includes(list)) {
              observer.callback([], observer as unknown as ResizeObserver);
            }
          }
        });
        expect(within(cart).getByText('Scroll to see more items')).toBeInTheDocument();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('folds Subtotal, Service and Tax behind a price details toggle on the Total row', () => {
      renderCart();
      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
      pickStandFromCart();
      const cart = screen.getByLabelText('Order cart');

      // Collapsed to start: only the Total row, and Pay is unchanged.
      const toggle = within(cart).getByRole('button', { name: 'Show price details and coupon' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const detailsId = toggle.getAttribute('aria-controls')!;
      expect(detailsId).toBeTruthy();
      const details = document.getElementById(detailsId)!;
      expect(cart).toContainElement(details);
      expect(toggle.className).toContain('min-h-[48px]');
      expect(toggle.className).toContain('min-w-[48px]');
      for (const label of ['Subtotal', /^Service/, /^PB1 tax/]) {
        expect(within(cart).queryByText(label)).not.toBeInTheDocument();
      }
      const totalLabel = within(cart).getByText('Total');
      const totalAmount = within(cart).getByText('Rp23.100');
      expect(commonAncestor(totalLabel, totalAmount)).toContainElement(toggle);
      expect(screen.getByRole('button', { name: /Pay • Rp23\.100/i })).toBeInTheDocument();
      const caret = toggle.querySelector('svg')!;
      expect(caret.getAttribute('class') ?? '').not.toContain('rotate-180');

      // Open: the breakdown appears inside the controlled element, the caret turns.
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(toggle).toHaveAccessibleName('Hide price details and coupon');
      expect(within(details).getByText('Subtotal')).toBeInTheDocument();
      expect(within(details).getByText('Rp20.000')).toBeInTheDocument();
      expect(within(details).getByText('Service (5%)')).toBeInTheDocument();
      expect(within(details).getByText('PB1 tax (10%)')).toBeInTheDocument();
      expect(within(details).getByText('Subtotal').className).toContain('text-[var(--color-text-secondary)]');
      expect(toggle.querySelector('svg')!.getAttribute('class') ?? '').toContain('rotate-180');

      // A cart change keeps the choice made: still open after another add.
      fireEvent.click(within(cart).getByRole('button', { name: 'Increase Es Kopi Susu quantity' }));
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(within(details).getByText('Rp40.000')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Pay • Rp46\.200/i })).toBeInTheDocument();

      // Closed, it stays closed through the next change too.
      fireEvent.click(toggle);
      expect(toggle).toHaveAccessibleName('Show price details and coupon');
      expect(within(cart).queryByText('Subtotal')).not.toBeInTheDocument();
      fireEvent.click(within(cart).getByRole('button', { name: 'Increase Es Kopi Susu quantity' }));
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(within(cart).queryByText('Subtotal')).not.toBeInTheDocument();
    });

    it('applies and removes a coupon from the coupon field', () => {
      renderCart({ initialCoupons: [makeCoupon({ id: 'cp-ok', code: 'HEMAT' })] });
      fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));

      // Folded, the empty field is out of sight; the Total row's toggle brings it in.
      expect(screen.queryByRole('button', { name: 'Coupon code' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Show price details and coupon' }));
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
      // Folded again, the applied coupon and its discount stay in view, so the coupon visibly took
      // effect and can be taken off.
      fireEvent.click(screen.getByRole('button', { name: 'Hide price details and coupon' }));
      expect(screen.getByRole('button', { name: 'Show price details and coupon' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('button', { name: 'Coupon HEMAT' })).toBeInTheDocument();
      expect(screen.getByText('Discount (HEMAT)')).toBeInTheDocument();
      expect(screen.getByText('-Rp5.000')).toBeInTheDocument();
      expect(screen.queryByText('Subtotal')).not.toBeInTheDocument();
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
      // Still folded, so the empty field goes out of sight again.
      expect(screen.queryByRole('button', { name: 'Coupon code' })).not.toBeInTheDocument();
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

  it('shows the active order type as a raised white segment and keeps the profile menu and toast borderless', () => {
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={sampleCatalog}
          activeShift={{ id: 's1' } as any}
          currentUser={makeUser('CASHIER', 'Sari Dewi')}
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

    // Undo toast (ink fill, borderless button) and the open profile menu.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Es Kopi Susu' }));
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.className).toContain('bg-[var(--color-ink-hover)]');
    expect(undo.parentElement?.className).toContain('bg-[var(--color-ink)]');
    // The base focus ring is ink, so on the ink toast the Undo ring must flip to the on-ink color.
    expect(undo.className).toContain('focus-visible:outline-[var(--color-on-ink)]');

    fireEvent.click(screen.getByRole('button', { name: 'Profile (Sari Dewi)' }));
    expect(screen.getByRole('menu', { name: 'Profile' })).toBeInTheDocument();
    expectNoBorderedControls(document.body);
  });

  it('puts the undo and notice toasts at left-4 with no rail offset', () => {
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Es Kopi Susu' }));
    const undoToast = screen.getByRole('button', { name: 'Undo' }).parentElement as HTMLElement;
    expect(undoToast).toHaveClass('fixed', 'left-4');
    expect(undoToast.className).not.toMatch(/lg:left-|76px/);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    // A scan of an unknown code puts up the plain notice toast.
    for (const ch of '55555555') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    const notice = screen.getByText('Barcode "55555555" not found.');
    expect(notice).toHaveClass('fixed', 'left-4');
    expect(notice.className).not.toMatch(/lg:left-|76px/);
  });

  it('cycles Tab and Shift+Tab inside the QR drawer and closes it via Escape with focus restore', () => {
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={sampleCatalog}
          activeShift={{ id: 's1' } as any}
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );

    const qrTrigger = screen.getByRole('button', { name: /Incoming QR/i });
    qrTrigger.focus();
    fireEvent.click(qrTrigger);
    const drawer = screen.getByRole('dialog', { name: 'Incoming QR queue' });
    expect(within(drawer).getByRole('button', { name: 'Close incoming QR panel' })).toHaveFocus();
    expect(screen.getByText('No QR orders waiting for verification.')).toBeInTheDocument();

    const focusables = Array.from(drawer.querySelectorAll<HTMLElement>('button:not([disabled])'));
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    expect(first).not.toBe(last);
    first.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();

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
    fireEvent.click(screen.getByRole('button', { name: 'Show price details and coupon' }));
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
    pickStandFromCart();
    expect(screen.getByRole('button', { name: /Pay • Rp23\.100/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
    fireEvent.change(screen.getByLabelText('Delivery channel'), { target: { value: 'GOFOOD' } });
    expect(screen.getByRole('button', { name: /Pay • Rp26\.000/i })).toBeInTheDocument();
  });
});

describe('Bill line', () => {
  const picked = (
    groupId: string,
    groupName: string,
    variantId: string,
    name: string,
    priceDeltaRp = 0,
  ): SelectedCartVariant => ({ groupId, groupName, variantId, name, priceDeltaRp });

  const makeLine = (overrides: Partial<PosCartItem> = {}): PosCartItem => ({
    lineId: 'line-1',
    productId: 'p-latte',
    isCustom: false,
    name: 'Caffe Latte',
    sku: 'LAT-01',
    station: 'BAR',
    baseUnitPriceRp: 28000,
    unitPriceRp: 28000,
    qty: 1,
    selectedVariants: [],
    comboSelections: [],
    variantsDeltaRp: 0,
    notes: '',
    ...overrides,
  });

  const handlers = () => ({
    onDecrementQty: vi.fn(),
    onIncrementQty: vi.fn(),
    onOpenQtyNumpad: vi.fn(),
    onEditItem: vi.fn(),
    onDeleteItem: vi.fn(),
  });

  /** The line inside a list, as the cart renders it. */
  const renderLine = (item: PosCartItem, callbacks = handlers()) => {
    render(
      <ul>
        <CartItemRow item={item} {...callbacks} />
      </ul>,
    );
    return screen.getByRole('listitem');
  };

  /** The short summary under the name, or null when the line has none. */
  const summaryOf = (line: HTMLElement) =>
    line.querySelector('[data-bill-summary]')?.textContent ?? null;

  it('shows a small product photo at the start of the line', () => {
    render(
      <ul>
        <CartItemRow item={makeLine()} imageUrl="/latte.webp" {...handlers()} />
      </ul>,
    );
    const line = screen.getByRole('listitem');
    const photo = line.querySelector('img')!;
    expect(photo).toHaveAttribute('src', '/latte.webp');
    expect(photo).toHaveAttribute('alt', '');
    for (const cls of ['h-12', 'w-12', 'object-cover', 'rounded-[var(--radius-sm)]']) {
      expect(photo.className).toContain(cls);
    }
    // The photo comes before the name in reading order.
    const name = within(line).getByText(makeLine().name);
    expect(photo.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the station icon in the photo spot when the menu has no photo', () => {
    const line = renderLine(makeLine());
    expect(line.querySelector('img')).toBeNull();
    const box = line.querySelector('[data-cart-photo]') as HTMLElement;
    expect(box).not.toBeNull();
    expect(box.className).toContain('h-12');
    expect(box.className).toContain('bg-[var(--color-surface-subtle)]');
    expect(box.querySelector('svg')).not.toBeNull();
  });

  it('sums up the options in one short paragraph, without group names, rows or prices', () => {
    const line = renderLine(
      makeLine({
        qty: 2,
        selectedVariants: [
          picked('vg-suhu', 'Suhu', 'v-dingin', 'Dingin'),
          picked('vg-size', 'Ukuran', 'v-large', 'Large', 6000),
          picked('vg-susu', 'Susu', 'v-oat', 'Oat Milk', 6000),
          picked('vg-top', 'Topping', 'v-shot', 'Extra Shot', 6000),
          picked('vg-top', 'Topping', 'v-caramel', 'Caramel', 4000),
        ],
        variantsDeltaRp: 22000,
      }),
    );

    const text = 'Dingin, Large, Oat Milk, Extra Shot, Caramel';
    expect(summaryOf(line)).toBe(text);
    // No label and value rows, no group names, and the deltas stay in the total.
    expect(line.querySelector('dl, dt, dd')).toBeNull();
    for (const group of ['Suhu', 'Ukuran', 'Susu', 'Topping']) {
      expect(line.textContent).not.toContain(group);
    }
    expect(line.textContent).not.toMatch(/\+\s*Rp/);

    // 13px secondary text, two lines at most, the full text in its title.
    const summary = within(line).getByText(text);
    for (const cls of ['text-meta', 'text-[var(--color-text-secondary)]', 'line-clamp-2']) {
      expect(summary.className).toContain(cls);
    }
    expect(summary).toHaveAttribute('title', text);

    // Line 1: the name (16px semibold, two lines at most, full name in the title) and the line total
    // ((28.000 + 22.000) x 2) in bold tabular figures.
    const name = within(line).getByText('Caffe Latte');
    expect(name.className).toContain('text-lead');
    expect(name.className).toContain('font-semibold');
    expect(name.className).toContain('line-clamp-2');
    expect(name).toHaveAttribute('title', 'Caffe Latte');
    const total = within(line).getByText('Rp100.000');
    expect(total.className).toContain('font-bold');
    expect(total.className).toContain('tabular-nums');
    expect(total.className).toContain('text-[var(--color-text-primary)]');
  });

  it('puts each combo component in the summary with its picks in brackets', () => {
    const line = renderLine(
      makeLine({
        productId: 'p-combo',
        name: 'Paket Pagi',
        unitPriceRp: 60000,
        comboSelections: [
          {
            componentProductId: 'p-latte',
            componentName: 'Caffe Latte',
            variantIds: ['v-shot', 'v-caramel'],
            variantLabels: ['Extra Shot', 'Caramel'],
            priceDeltaRp: 10000,
          },
          {
            componentProductId: 'p-roti',
            componentName: 'Roti Bakar',
            variantIds: [],
            variantLabels: [],
            priceDeltaRp: 0,
          },
        ],
        variantsDeltaRp: 10000,
      }),
    );

    expect(summaryOf(line)).toBe('Caffe Latte (Extra Shot, Caramel), Roti Bakar');
    expect(line.textContent).not.toContain('Includes');
    expect(within(line).getByText('Rp70.000')).toBeInTheDocument();
  });

  describe('a combo component with a quantity above one', () => {
    const comboLine = (latteQty?: number, rotiQty?: number) =>
      makeLine({
        productId: 'p-combo',
        name: 'Paket Pagi',
        unitPriceRp: 60000,
        comboSelections: [
          {
            componentProductId: 'p-latte',
            componentName: 'Caffe Latte',
            variantIds: [],
            variantLabels: [],
            priceDeltaRp: 0,
            ...(latteQty === undefined ? {} : { qty: latteQty }),
          },
          {
            componentProductId: 'p-roti',
            componentName: 'Roti Bakar',
            variantIds: [],
            variantLabels: [],
            priceDeltaRp: 0,
            ...(rotiQty === undefined ? {} : { qty: rotiQty }),
          },
        ],
      });
    const renderCombo = (
      item: PosCartItem,
      comboComponentQtys?: ReadonlyMap<string, number> | null,
    ) => {
      render(
        <ul>
          <CartItemRow item={item} comboComponentQtys={comboComponentQtys} {...handlers()} />
        </ul>,
      );
      return screen.getByRole('listitem');
    };

    it('prefixes the quantity stored on the line, and only above one', () => {
      expect(summaryOf(renderCombo(comboLine(2, 1)))).toBe('2x Caffe Latte, Roti Bakar');
    });

    it('takes the quantity from the catalog combo by component id when the line stored none', () => {
      const line = renderCombo(
        comboLine(),
        new Map([
          ['p-latte', 2],
          ['p-roti', 1],
        ]),
      );
      expect(summaryOf(line)).toBe('2x Caffe Latte, Roti Bakar');
    });

    it('prefers the quantity stored on the line over the catalog', () => {
      expect(summaryOf(renderCombo(comboLine(3), new Map([['p-latte', 2]])))).toBe(
        '3x Caffe Latte, Roti Bakar',
      );
    });

    it('shows the plain name when neither the line nor the catalog knows the quantity', () => {
      expect(summaryOf(renderCombo(comboLine()))).toBe('Caffe Latte, Roti Bakar');
    });
  });

  it('adds the note to the same summary after the options, trimmed', () => {
    const note = 'less sugar, extra ice, and pack the straw separately please';
    const line = renderLine(
      makeLine({ selectedVariants: [picked('vg-suhu', 'Suhu', 'v-dingin', 'Dingin')], notes: `  ${note} ` }),
    );
    expect(summaryOf(line)).toBe(`Dingin · Note: ${note}`);
    expect(line.querySelectorAll('[data-bill-summary]')).toHaveLength(1);
  });

  it('keeps a custom item to its name, total and controls, with no summary', () => {
    const line = renderLine(
      makeLine({ productId: null, isCustom: true, name: 'Sirup Ekstra', sku: null, unitPriceRp: 7000 }),
    );

    expect(summaryOf(line)).toBeNull();
    expect(within(line).getByText('Sirup Ekstra')).toBeInTheDocument();
    expect(within(line).getByText('Rp7.000')).toBeInTheDocument();
    expect(within(line).getByRole('button', { name: 'Edit Sirup Ekstra' })).toBeInTheDocument();
  });

  it('without a photo draws no img, pads the line 12px, and puts the 48px stepper and Edit in one row with Edit last', () => {
    const callbacks = handlers();
    const line = renderLine(
      makeLine({ qty: 2, selectedVariants: [picked('vg-suhu', 'Suhu', 'v-dingin', 'Dingin')] }),
      callbacks,
    );

    expect(line.querySelector('img')).toBeNull();
    expect(line.querySelector('[class*="radius-thumb"]')).toBeNull();
    expect(line.className.split(/\s+/)).toContain('py-3');

    const decrease = within(line).getByRole('button', { name: 'Decrease Caffe Latte quantity' });
    const readout = within(line).getByRole('button', { name: 'Change Caffe Latte quantity' });
    const increase = within(line).getByRole('button', { name: 'Increase Caffe Latte quantity' });
    const edit = within(line).getByRole('button', { name: 'Edit Caffe Latte' });
    for (const button of [decrease, readout, increase, edit]) {
      expect(button.className).toContain('min-h-[48px]');
      expect(button.className).toContain('min-w-[48px]');
    }
    expect(readout).toHaveTextContent('2');
    // The quantity reads 14px, and the minus and plus draw 32px circles inside their 48px targets.
    expect(readout.className).toContain('text-body');
    for (const button of [decrease, increase]) {
      expect(button.className).toContain('bg-transparent');
      expect(button.querySelector('span')!.className).toContain('h-8');
    }

    // One controls row below the options: the stepper on the left, Edit pushed to the right end.
    let controls: HTMLElement | null = decrease.parentElement;
    while (controls && !controls.contains(edit)) controls = controls.parentElement;
    expect(controls).not.toBeNull();
    expect(controls!.className).toContain('justify-between');
    expect(controls).not.toContainElement(within(line).getByText('Dingin'));
    expect(increase.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(decrease);
    fireEvent.click(increase);
    fireEvent.click(readout);
    fireEvent.click(edit);
    expect(callbacks.onDecrementQty).toHaveBeenCalledWith('line-1');
    expect(callbacks.onIncrementQty).toHaveBeenCalledWith('line-1');
    expect(callbacks.onOpenQtyNumpad).toHaveBeenCalledTimes(1);
    expect(callbacks.onEditItem).toHaveBeenCalledWith(expect.objectContaining({ lineId: 'line-1' }), edit);
  });

  it('turns the minus into Remove at quantity 1, as before', () => {
    const callbacks = handlers();
    const line = renderLine(makeLine({ qty: 1 }), callbacks);

    expect(within(line).queryByRole('button', { name: 'Decrease Caffe Latte quantity' })).not.toBeInTheDocument();
    const remove = within(line).getByRole('button', { name: 'Remove Caffe Latte' });
    expect(remove.className).toContain('min-h-[48px]');
    // The 48px target draws a 32px red circle (owner's call 2026-12-30: the stepper was too big).
    const circle = remove.querySelector('span')!;
    expect(circle.className).toContain('h-8');
    expect(circle.className).toContain('w-8');
    expect(circle.className).toContain('bg-[var(--color-destructive-bg)]');
    expect(remove.className).toContain('text-[var(--color-destructive-text)]');
    fireEvent.click(remove);
    expect(callbacks.onDeleteItem).toHaveBeenCalledWith('line-1');
  });
});

describe('category column (xl and wider)', () => {
  const product = (
    id: string,
    categoryId: string,
    station: 'BAR' | 'KITCHEN' | 'NONE',
    extra: Record<string, unknown> = {},
  ) => ({
    ...sampleCatalog.products[0],
    id,
    categoryId,
    name: `Menu ${id}`,
    sku: id,
    barcode: null,
    station,
    isAvailable: true,
    imageUrl: null,
    ...extra,
  });
  /** Categories in sort order: Makanan, Paket Hemat, Kopi, Pastry, Non-Kopi. */
  const groupedCatalog = {
    ...sampleCatalog,
    categories: [
      { id: 'c-food', name: 'Makanan', sortOrder: 1 },
      { id: 'c-bundle', name: 'Paket Hemat', sortOrder: 2 },
      { id: 'c-coffee', name: 'Kopi', sortOrder: 3 },
      { id: 'c-pastry', name: 'Pastry', sortOrder: 4 },
      { id: 'c-tea', name: 'Non-Kopi Dengan Nama Yang Sangat Panjang', sortOrder: 5 },
    ],
    products: [
      product('nasi', 'c-food', 'KITCHEN', { imageUrl: '/nasi.webp', name: 'Nasi Goreng' }),
      product('paket', 'c-bundle', 'NONE', { productType: 'COMBO' }),
      product('latte', 'c-coffee', 'BAR', { imageUrl: '/latte.webp', name: 'Caffe Latte', highlight: 'BEST_SELLER' }),
      product('croissant', 'c-pastry', 'NONE', { name: 'Croissant' }),
      product('teh', 'c-tea', 'BAR', { imageUrl: '/teh.webp', name: 'Teh Tarik' }),
    ],
  };
  const renderColumn = (catalog: object = groupedCatalog) =>
    render(
      <MemoryRouter>
        <PosWorkspace initialCatalog={catalog as never} activeShift={{ id: 's1' } as never} isOnlineOverride={true} />
      </MemoryRouter>,
    );
  const tile = (name: string) => within(categoryColumn()).getByRole('button', { name });

  it('sits left of the grid as a 208px white column with its own scroll, shown from xl up', () => {
    renderColumn();

    const main = screen.getByRole('main', { name: 'Menus' });
    expect(main.className).toContain('xl:flex-row');
    expect(main.className).not.toContain('lg:flex-row');
    const box = categoryColumn().parentElement as HTMLElement;
    expect(box.parentElement).toBe(main);
    expect(main.firstElementChild).toBe(box);
    for (const cls of ['hidden', 'xl:block', 'w-[208px]', 'shrink-0', 'overflow-y-auto', 'bg-[var(--color-surface)]']) {
      expect(box.className.split(' ')).toContain(cls);
    }
    expect(box.className).not.toContain('lg:block');
    // The chip row is the category control only below xl, including 1024-1279.
    expect((chipRow().parentElement as HTMLElement).className.split(' ')).toContain('xl:hidden');
    expectNoBorderedControls(categoryColumn());
  });

  it('leaves the column out while the menu loads, after a load error and with no menus, instead of an empty 208px panel', () => {
    const noMenus = { ...sampleCatalog, categories: [], products: [] };
    const cases: Array<[label: string, props: Record<string, unknown>]> = [
      ['loading', { catalogLoading: true }],
      ['error', { catalogError: 'Network down' }],
      ['no menus', {}],
    ];
    for (const [label, props] of cases) {
      const { unmount } = render(
        <MemoryRouter>
          <PosWorkspace
            initialCatalog={noMenus as never}
            activeShift={{ id: 's1' } as never}
            isOnlineOverride={true}
            {...props}
          />
        </MemoryRouter>,
      );
      const main = screen.getByRole('main', { name: 'Menus' });
      const columns = categoryControls().filter((group) => group.closest('.xl\\:hidden') === null);
      expect(columns, label).toHaveLength(0);
      expect(main.querySelector('.w-\\[208px\\]'), label).toBeNull();
      // The grid column is then the first box in the catalog.
      expect(main.firstElementChild?.className, label).toContain('flex-1');
      unmount();
    }
  });

  it('puts the label tiles first, then the categories under Drinks, Food and Bundles in category order', () => {
    renderColumn();

    const column = categoryColumn();
    expect(within(column).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'All',
      'Best Seller',
      'Kopi',
      'Non-Kopi Dengan Nama Yang Sangat Panjang',
      'Makanan',
      'Pastry',
      'Paket Hemat',
    ]);
    const groups = ['Drinks', 'Food', 'Bundles'].map((name) => within(column).getByRole('group', { name }));
    const namesIn = (group: HTMLElement) => within(group).getAllByRole('button').map((button) => button.textContent);
    expect(groups.map(namesIn)).toEqual([
      ['Kopi', 'Non-Kopi Dengan Nama Yang Sangat Panjang'],
      ['Makanan', 'Pastry'],
      ['Paket Hemat'],
    ]);
    // Best Seller leads, outside every group; the groups follow in order.
    const best = tile('Best Seller');
    for (const group of groups) {
      expect(group).not.toContainElement(best);
      expect(best.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(groups[0].compareDocumentPosition(groups[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(groups[1].compareDocumentPosition(groups[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Small sentence-case headings in the secondary text colour, not uppercase-tracked labels.
    for (const name of ['Drinks', 'Food', 'Bundles']) {
      const heading = within(column).getByText(name);
      expect(heading.textContent).toBe(name);
      for (const cls of ['text-meta', 'font-semibold', 'text-[var(--color-text-secondary)]']) {
        expect(heading.className).toContain(cls);
      }
      expect(heading.className).not.toMatch(/uppercase|tracking-/);
      expect(heading.className).not.toContain('text-muted');
    }
    expect(within(screen.getByRole('main')).queryByRole('heading')).not.toBeInTheDocument();
  });

  it('shows a group heading only when it has tiles', () => {
    renderColumn(sampleCatalog);

    expect(within(categoryColumn()).getByRole('group', { name: 'Drinks' })).toBeInTheDocument();
    expect(within(categoryColumn()).getByRole('group', { name: 'Food' })).toBeInTheDocument();
    expect(within(categoryColumn()).queryByRole('group', { name: 'Bundles' })).not.toBeInTheDocument();
    expect(within(categoryColumn()).queryByText('Bundles')).not.toBeInTheDocument();
  });

  it('draws a tile over its first menu photo with a dark overlay and a white name that truncates', () => {
    renderColumn();

    const kopi = tile('Kopi');
    expect(kopi).toHaveAttribute('aria-pressed', 'false');
    for (const cls of ['h-16', 'w-full', 'rounded-[var(--radius-lg)]', 'text-left', 'overflow-hidden', 'text-[var(--color-on-ink)]']) {
      expect(kopi.className.split(' ')).toContain(cls);
    }
    expect(kopi.className).not.toContain('bg-[var(--color-accent)]');
    const photo = kopi.querySelector('img')!;
    expect(photo).toHaveAttribute('src', '/latte.webp');
    expect(photo).toHaveAttribute('alt', '');
    expect(photo).toHaveAttribute('loading', 'lazy');
    expect(photo).toHaveAttribute('width');
    expect(photo).toHaveAttribute('height');
    expect(photo.className).toContain('object-cover');
    const overlay = kopi.querySelector('[aria-hidden="true"]')!;
    expect(overlay.className).toContain('bg-[var(--color-overlay-photo)]');
    expect(overlay.className).toContain('inset-0');

    const longName = 'Non-Kopi Dengan Nama Yang Sangat Panjang';
    const label = within(tile(longName)).getByText(longName);
    for (const cls of ['truncate', 'text-lead', 'font-semibold', 'min-w-0']) {
      expect(label.className).toContain(cls);
    }
    expect(label).toHaveAttribute('title', longName);
    // The photo has no text, so the name stays the tile's accessible name.
    expect(tile(longName).querySelector('img')).toHaveAttribute('src', '/teh.webp');
  });

  it('draws the active tile in solid accent with no photo, and tapping it again shows every menu', () => {
    renderColumn();

    fireEvent.click(tile('Kopi'));
    const kopi = tile('Kopi');
    expect(kopi).toHaveAttribute('aria-pressed', 'true');
    expect(kopi.className).toContain('bg-[var(--color-accent)]');
    expect(kopi.className).toContain('text-[var(--color-on-accent)]');
    expect(kopi.className).not.toContain('text-[var(--color-on-ink)]');
    expect(kopi.querySelector('img')).toBeNull();
    expect(kopi.querySelector('svg')).toBeNull();
    expect(screen.getByRole('button', { name: /Caffe Latte/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nasi Goreng/ })).not.toBeInTheDocument();

    fireEvent.click(kopi);
    expect(tile('Kopi')).toHaveAttribute('aria-pressed', 'false');
    expect(tile('Kopi').querySelector('img')).toHaveAttribute('src', '/latte.webp');
    expect(screen.getByRole('button', { name: /Nasi Goreng/ })).toBeInTheDocument();
  });

  it('falls back to the soft fill with the station icon when no menu in the category has a photo', () => {
    // Jus is a bar category with no photo: it sits under Drinks and draws the cup.
    renderColumn({
      ...groupedCatalog,
      categories: [...groupedCatalog.categories, { id: 'c-juice', name: 'Jus', sortOrder: 6 }],
      products: [...groupedCatalog.products, product('jus', 'c-juice', 'BAR', { name: 'Jus Jeruk' })],
    });
    expect(within(within(categoryColumn()).getByRole('group', { name: 'Drinks' })).getByRole('button', { name: 'Jus' })).toBeInTheDocument();

    const iconHtml = (props: ComponentProps<typeof StationPlaceholderIcon>) => {
      const { container, unmount } = render(<StationPlaceholderIcon {...props} />);
      const html = container.innerHTML;
      unmount();
      return html;
    };
    const cup = iconHtml({ station: 'BAR', size: 24 });
    expect(cup).not.toBe(iconHtml({ station: 'KITCHEN', size: 24 }));
    for (const [name, icon] of [
      ['Jus', cup],
      ['Pastry', iconHtml({ station: 'KITCHEN', size: 24 })],
      ['Paket Hemat', iconHtml({ station: 'NONE', isCombo: true, size: 24 })],
    ] as const) {
      const fallback = tile(name);
      expect(fallback.querySelector('img')).toBeNull();
      expect(fallback.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(fallback.className).toContain('text-[var(--color-text-primary)]');
      expect(fallback.className).not.toContain('text-[var(--color-on-ink)]');
      expect(fallback.querySelector('svg')!.outerHTML).toBe(icon);
    }
  });

  it('filters the grid by the selected tile and keeps the search inside it', () => {
    renderColumn();
    const shown = () =>
      ['Nasi Goreng', 'Caffe Latte', 'Croissant', 'Teh Tarik'].filter(
        (name) => screen.queryByRole('button', { name: new RegExp(`^(\\d+ in cart )?${name}.*Rp\\d`) }) !== null,
      );
    expect(shown()).toEqual(['Nasi Goreng', 'Caffe Latte', 'Croissant', 'Teh Tarik']);

    fireEvent.click(tile('Best Seller'));
    expect(shown()).toEqual(['Caffe Latte']);
    fireEvent.click(tile('Makanan'));
    expect(shown()).toEqual(['Nasi Goreng']);

    const search = screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' });
    fireEvent.change(search, { target: { value: 'te' } });
    // Teh Tarik matches "te" but sits in another category.
    expect(shown()).toEqual([]);
    fireEvent.click(tile('Non-Kopi Dengan Nama Yang Sangat Panjang'));
    expect(shown()).toEqual(['Teh Tarik']);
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
  /** The category column (xl+), where the label tiles lead; the chip row shares its selection. */
  const strip = () => categoryColumn();
  const chips = () => within(strip()).getAllByRole('button').map((chip) => chip.textContent);
  const rowChips = () => within(chipRow()).getAllByRole('button').map((chip) => chip.textContent);
  /** Names of the menu cards on screen, in grid order. */
  const shownMenus = () =>
    ['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis'].filter(
      (name) => screen.queryByRole('button', { name: new RegExp(`^(\\d+ in cart )?${name}.*Rp\\d`) }) !== null,
    );

  it('puts Best Seller then New Menu right after All in the column and the chip row, each only while some menu has that label', () => {
    const { rerender } = renderCashier(threeMenus);
    expect(chips()).toEqual(['All', 'Kopi', 'Makanan']);
    expect(rowChips()).toEqual(['All', 'Kopi', 'Makanan']);

    rerender(workspace(withLabels({ p1: 'BEST_SELLER', p3: 'NEW_MENU' })));
    expect(chips()).toEqual(['All', 'Best Seller', 'New Menu', 'Kopi', 'Makanan']);
    expect(rowChips()).toEqual(['All', 'Best Seller', 'New Menu', 'Kopi', 'Makanan']);

    rerender(workspace(withLabels({ p3: 'NEW_MENU' })));
    expect(chips()).toEqual(['All', 'New Menu', 'Kopi', 'Makanan']);
    expect(rowChips()).toEqual(['All', 'New Menu', 'Kopi', 'Makanan']);

    rerender(workspace(withLabels({ p1: 'BEST_SELLER', p2: 'BEST_SELLER' })));
    expect(chips()).toEqual(['All', 'Best Seller', 'Kopi', 'Makanan']);
    expect(rowChips()).toEqual(['All', 'Best Seller', 'Kopi', 'Makanan']);
  });

  it('draws the label chips like the category chips: text only, 48px, pale until pressed', () => {
    renderCashier(withLabels({ p1: 'BEST_SELLER', p3: 'NEW_MENU' }));
    const kopi = within(chipRow()).getByRole('button', { name: 'Kopi' });

    for (const name of ['Best Seller', 'New Menu']) {
      const chip = within(chipRow()).getByRole('button', { name });
      expect(chip).toHaveAttribute('aria-pressed', 'false');
      expect(chip.className).toBe(kopi.className);
      expect(chip.className).toContain('min-h-[48px]');
      expect(chip.className).toContain('bg-[var(--color-surface-subtle)]');
      expect(chip.querySelector('svg')).toBeNull();
    }
  });

  it('draws the label tiles like the category tiles, with the photo of their first labelled menu', () => {
    renderCashier(withLabels({ p1: 'BEST_SELLER', p3: 'BEST_SELLER', p2: 'NEW_MENU' }));
    const kopi = within(strip()).getByRole('button', { name: 'Kopi' });
    const best = within(strip()).getByRole('button', { name: 'Best Seller' });
    const fresh = within(strip()).getByRole('button', { name: 'New Menu' });

    expect(best.className).toBe(kopi.className);
    expect(fresh.className).toBe(kopi.className);
    // Both fixtures share sortOrder 0, so the id-ID name order decides: Es Kopi Susu before Es Teh Manis.
    expect(best.querySelector('img')).toHaveAttribute('src', '/kopi.webp');
    expect(fresh.querySelector('img')).toHaveAttribute('src', '/croissant.webp');
    // Label tiles sit above every group, outside the Drinks and Food groups.
    for (const group of ['Drinks', 'Food']) {
      const box = within(strip()).getByRole('group', { name: group });
      expect(box).not.toContainElement(best);
      expect(box).not.toContainElement(fresh);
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

  it('orders the grid under All as Best Seller, then New Menu, then the other menus', () => {
    renderCashier(withLabels({ p3: 'BEST_SELLER', p2: 'NEW_MENU' }));
    const grid = cardOf('Es Kopi Susu').parentElement!;
    const order = within(grid)
      .getAllByRole('button')
      .map((card) => ['Es Kopi Susu', 'Croissant Butter', 'Es Teh Manis'].find((name) => card.textContent?.includes(name)));
    expect(order).toEqual(['Es Teh Manis', 'Croissant Butter', 'Es Kopi Susu']);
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
      expect(chip).toHaveAttribute('aria-pressed', chip.textContent === 'All' ? 'true' : 'false');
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

    expect(chips()).toEqual(['All', 'Kopi']);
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

    expect(chips().slice(0, 2)).toEqual(['All', 'Best Seller']);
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
    expect(chips()).toEqual(['All', 'New Menu', 'Kopi']);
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
          standNumber: null,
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
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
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

describe('PosWorkspace stand number', () => {
  const cashier = (props: Partial<ComponentProps<typeof PosWorkspace>> = {}) => (
    <MemoryRouter>
      <PosWorkspace
        initialCatalog={sampleCatalog}
        activeShift={{ id: 's1' } as any}
        currentUser={makeUser('CASHIER')}
        outletName="Kopi Nusantara"
        isOnlineOverride
        {...props}
      />
    </MemoryRouter>
  );

  const addCoffee = () => fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
  const standDialog = () => screen.getByRole('dialog', { name: 'Choose stand number' });

  /** The server's answer to a paid cash order, enough for the receipt step. */
  const paidResult = (standNumber: number | null): PaidOrderResultDto => ({
    order: {
      ...makeDraft('ord-1'),
      orderNumber: '#001',
      status: 'PAID',
      orderType: standNumber === null ? 'TAKEAWAY' : 'DINE_IN',
      standNumber,
      totalRp: 23100,
      paidAt: '2026-12-31T02:10:00.000Z',
    },
    kdsTickets: [],
    printJobs: [],
    hasStockAnomaly: false,
    negativeStockIngredients: [],
  });

  const payExact = () => {
    fireEvent.click(screen.getByRole('button', { name: /^Pay •/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Exact/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Complete payment/i }));
  };

  it('opens the stand picker from the pay button, shows the choice in the field, and pays with the stand but no table', async () => {
    const checkout = vi.spyOn(ordersApi, 'checkout').mockResolvedValue(paidResult(12));
    render(cashier());

    addCoffee();
    expect(screen.queryByRole('button', { name: /^Pay •/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Choose a stand first' }));
    expect(standDialog()).toBeInTheDocument();

    fireEvent.click(
      within(standDialog()).getByRole('button', { name: 'Stand 12' }),
    );
    // Picking a stand closes the picker and the field reads it back.
    expect(screen.queryByRole('dialog', { name: 'Choose stand number' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stand 12' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stand no.' })).not.toBeInTheDocument();

    payExact();
    await waitFor(() => expect(checkout).toHaveBeenCalledTimes(1));
    const sent = checkout.mock.calls[0][0];
    expect(sent.orderType).toBe('DINE_IN');
    expect(sent.standNumber).toBe(12);
    expect(sent).not.toHaveProperty('tableId');

    // The next order starts without a stand.
    expect(await screen.findByRole('button', { name: 'Stand no.' })).toBeInTheDocument();
  });

  it('sends no stand when the cashier picks one and then switches to takeaway', async () => {
    const checkout = vi.spyOn(ordersApi, 'checkout').mockResolvedValue(paidResult(null));
    render(cashier());

    addCoffee();
    pickStandFromCart(12);
    fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
    payExact();

    await waitFor(() => expect(checkout).toHaveBeenCalledTimes(1));
    const sent = checkout.mock.calls[0][0];
    expect(sent.orderType).toBe('TAKEAWAY');
    expect(sent.standNumber).toBeNull();
    expect(sent).not.toHaveProperty('tableId');
  });

  it('pays once when Complete payment is pressed twice in a row', async () => {
    let finishCheckout: (result: PaidOrderResultDto) => void = () => undefined;
    const checkout = vi.spyOn(ordersApi, 'checkout').mockImplementation(
      () =>
        new Promise<PaidOrderResultDto>((resolve) => {
          finishCheckout = resolve;
        }),
    );
    render(cashier());

    addCoffee();
    fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
    fireEvent.click(screen.getByRole('button', { name: /^Pay •/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Exact/ }));
    const pay = within(dialog).getByRole('button', { name: /Complete payment/i });
    fireEvent.click(pay);
    fireEvent.click(pay);

    await waitFor(() => expect(checkout).toHaveBeenCalled());
    expect(checkout).toHaveBeenCalledTimes(1);
    expect(pay).toBeDisabled();
    await act(async () => {
      finishCheckout(paidResult(null));
    });
    expect(checkout).toHaveBeenCalledTimes(1);
  });

  it('carries the stand into the held draft, and none for takeaway', async () => {
    const onSaveDraft = vi.fn().mockResolvedValue(undefined);
    render(cashier({ onSaveDraft }));

    addCoffee();
    pickStandFromCart(7);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    expect(onSaveDraft.mock.calls[0][0]).toMatchObject({ orderType: 'DINE_IN', standNumber: 7 });
    expect(onSaveDraft.mock.calls[0][0]).not.toHaveProperty('tableId');
    // Holding the order starts the cart over, stand included.
    expect(await screen.findByRole('button', { name: 'Stand no.' })).toBeInTheDocument();

    addCoffee();
    pickStandFromCart(9);
    fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(2));
    expect(onSaveDraft.mock.calls[1][0]).toMatchObject({ orderType: 'TAKEAWAY', standNumber: null });
  });

  it('forgets the stand when the cart is cleared', () => {
    render(cashier());

    addCoffee();
    pickStandFromCart(12);
    fireEvent.click(screen.getByRole('button', { name: 'Order options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear cart' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear now' }));

    expect(screen.getByRole('button', { name: 'Stand no.' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stand 12' })).not.toBeInTheDocument();
  });

  describe('offline', () => {
    const printRaw = vi.fn<(macAddress: string, base64Bytes: string) => Promise<void>>();
    const bridge: AndroidHardwareBridge = {
      isNativeAndroid: () => true,
      enableKioskMode: vi.fn().mockResolvedValue(undefined),
      disableKioskMode: vi.fn().mockResolvedValue(undefined),
      listPairedBluetoothPrinters: vi.fn().mockResolvedValue([]),
      printEscPosRaw: printRaw,
    };
    const printerConfig = {
      paperWidth: 58 as const,
      receipt: { enabled: true, macAddress: 'AA:BB:CC:DD:EE:01', name: 'Cashier' },
      bar: { enabled: true, macAddress: 'AA:BB:CC:DD:EE:02', name: 'Bar', relayMode: 'POS' as const },
      kitchen: {
        enabled: true,
        macAddress: 'AA:BB:CC:DD:EE:03',
        name: 'Kitchen',
        relayMode: 'POS' as const,
      },
    };
    const printed = (mac: string): string => {
      const call = printRaw.mock.calls.find((c) => c[0] === mac);
      expect(call).toBeDefined();
      return Buffer.from(call![1], 'base64').toString('latin1');
    };

    beforeEach(() => {
      printRaw.mockReset().mockResolvedValue(undefined);
    });

    it('queues the stand number and prints it on the receipt and the bar ticket', async () => {
      render(cashier({ isOnlineOverride: false, hardwareBridge: bridge, printerConfig }));

      addCoffee();
      pickStandFromCart(12);
      payExact();

      await waitFor(() => expect(printRaw).toHaveBeenCalledTimes(2));
      const pending = await getPendingOfflineOrders();
      expect(pending).toHaveLength(1);
      expect(pending[0].standNumber).toBe(12);
      expect(pending[0]).not.toHaveProperty('tableId');
      expect(printed('AA:BB:CC:DD:EE:01')).toContain('Stand 12');
      expect(printed('AA:BB:CC:DD:EE:02')).toContain('Stand 12');
    });

    it('queues and prints no stand once the order is takeaway', async () => {
      render(cashier({ isOnlineOverride: false, hardwareBridge: bridge, printerConfig }));

      addCoffee();
      pickStandFromCart(12);
      fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
      payExact();

      await waitFor(() => expect(printRaw).toHaveBeenCalledTimes(2));
      const pending = await getPendingOfflineOrders();
      expect(pending[0].standNumber).toBeNull();
      expect(printed('AA:BB:CC:DD:EE:01')).not.toContain('Stand');
      expect(printed('AA:BB:CC:DD:EE:02')).not.toContain('Stand');
    });
  });

  it('puts a saved draft back with its stand number', async () => {
    const draft: OrderRecordDto = {
      ...makeDraft('d8'),
      orderType: 'DINE_IN',
      standNumber: 8,
    };
    vi.spyOn(ordersApi, 'listDrafts').mockResolvedValueOnce({ drafts: [draft] });
    render(cashier());

    fireEvent.click(
      within(screen.getByLabelText('Order cart')).getByRole('button', { name: /^Drafts/ }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('button', { name: 'Stand 8' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stand no.' })).not.toBeInTheDocument();
  });

  it('marks the stands still on a ready or in-kitchen order but lets the cashier pick them', () => {
    const order = (id: string, standNumber: number | null): ActiveOrderSummaryDto => ({
      id,
      orderNumber: `A${id}`,
      orderType: standNumber === null ? 'TAKEAWAY' : 'DINE_IN',
      source: 'POS',
      customerName: '',
      queueNumber: null,
      tableCode: null,
      tableLabel: standNumber === null ? null : `Stand ${standNumber}`,
      standNumber,
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: standNumber === null ? 'Takeaway' : `Stand ${standNumber}`,
      status: 'READY',
      createdAt: '2026-12-31T02:00:00.000Z',
      readyAt: null,
      stations: [],
    });
    render(
      cashier({
        activeOrders: {
          ready: [order('1', 3), order('2', null)],
          inKitchen: [order('3', 5)],
        },
      }),
    );

    addCoffee();
    fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
    const dialog = standDialog();
    expect(within(dialog).getByRole('button', { name: 'Stand 3, still on an open order' })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: 'Stand 5, still on an open order' })).toBeEnabled();
    expect(within(dialog).getAllByText('Open order')).toHaveLength(2);
    expect(within(dialog).getByRole('button', { name: 'Stand 4' })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Stand 3, still on an open order' }));
    expect(screen.getByRole('button', { name: 'Stand 3' })).toBeInTheDocument();
  });

  it('marks the stands held by drafts and asks for the latest drafts when the picker opens', () => {
    const onDraftsChanged = vi.fn();
    render(
      cashier({
        heldDraftStands: [
          { id: 'd4', standNumber: 4 },
          { id: 'd8', standNumber: 8 },
        ],
        onDraftsChanged,
      }),
    );

    addCoffee();
    expect(onDraftsChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
    expect(onDraftsChanged).toHaveBeenCalledTimes(1);
    const dialog = standDialog();
    expect(within(dialog).getByRole('button', { name: 'Stand 4, still on an open order' })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: 'Stand 8, still on an open order' })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: 'Stand 5' })).toBeInTheDocument();
  });

  it('does not mark the stand of the draft that is back in the cart', async () => {
    const draft: OrderRecordDto = { ...makeDraft('d8'), orderType: 'DINE_IN', standNumber: 8 };
    vi.spyOn(ordersApi, 'listDrafts').mockResolvedValueOnce({ drafts: [draft] });
    render(
      cashier({
        heldDraftStands: [
          { id: 'd4', standNumber: 4 },
          { id: 'd8', standNumber: 8 },
        ],
      }),
    );

    fireEvent.click(
      within(screen.getByLabelText('Order cart')).getByRole('button', { name: /^Drafts/ }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stand 8' }));

    const dialog = standDialog();
    expect(within(dialog).getByRole('button', { name: 'Stand 8' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByRole('button', { name: 'Stand 4, still on an open order' })).toBeEnabled();
  });

  it('offers as many stands as the outlet count', () => {
    render(cashier({ standCount: 8 }));

    addCoffee();
    fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
    expect(within(standDialog()).getAllByRole('button', { name: /^Stand \d+$/ })).toHaveLength(8);
    expect(screen.queryByRole('button', { name: 'Stand 9' })).not.toBeInTheDocument();
  });

  it('offers 30 stands when the settings carry no count', () => {
    render(cashier());

    addCoffee();
    fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
    expect(within(standDialog()).getAllByRole('button', { name: /^Stand \d+$/ })).toHaveLength(30);
  });
});

describe('PosPage stand count', () => {
  const STAND_COUNT_KEY = 'pos01.standCount';

  beforeEach(() => {
    window.localStorage.removeItem(STAND_COUNT_KEY);
  });

  afterEach(() => {
    window.localStorage.removeItem(STAND_COUNT_KEY);
  });

  const settingsWith = (standCount?: number): SettingsResponseDto =>
    ({
      outlet: { name: 'Kopi Nusantara', address: '', phone: '', logoUrl: null, printerConfig: {}, standCount },
      taxRules: [],
      deliveryChannels: [],
    }) as unknown as SettingsResponseDto;

  const renderPage = () => {
    vi.spyOn(catalogApi, 'getCatalog').mockResolvedValue(liveShapeCatalog);
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValue({ shift: null, summary: null, cashMovements: [] });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValue({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValue({ coupons: [] });
    vi.spyOn(ordersApi, 'listDrafts').mockResolvedValue({ drafts: [] });
    // The queue and the active orders are unreachable here.
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    return render(
      <MemoryRouter>
        <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );
  };

  const openPicker = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /^Kopi Hitam/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
    return screen.getByRole('dialog', { name: 'Choose stand number' });
  };

  it('reads the number of stands from the outlet settings', async () => {
    vi.spyOn(settingsApi, 'getSettings').mockResolvedValue(settingsWith(12));
    renderPage();

    const dialog = await openPicker();
    await waitFor(() => {
      expect(within(dialog).getAllByRole('button', { name: /^Stand \d+$/ })).toHaveLength(12);
    });
  });

  it('marks the stand of a draft held on the server, loaded again when the picker opens', async () => {
    vi.spyOn(settingsApi, 'getSettings').mockResolvedValue(settingsWith(12));
    renderPage();
    const held: OrderRecordDto = { ...makeDraft('d5'), orderType: 'DINE_IN', standNumber: 5 };
    vi.spyOn(ordersApi, 'listDrafts').mockResolvedValue({ drafts: [held] });

    const dialog = await openPicker();
    expect(
      await within(dialog).findByRole('button', { name: 'Stand 5, still on an open order' }),
    ).toBeEnabled();
  });

  it('falls back to 30 stands when the settings cannot be loaded', async () => {
    vi.spyOn(settingsApi, 'getSettings').mockRejectedValue(new TypeError('Failed to fetch'));
    renderPage();

    const dialog = await openPicker();
    expect(within(dialog).getAllByRole('button', { name: /^Stand \d+$/ })).toHaveLength(30);
  });

  it('keeps the count from the settings for the next page load', async () => {
    const getSettings = vi.spyOn(settingsApi, 'getSettings').mockResolvedValue(settingsWith(12));
    renderPage();

    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    await waitFor(() => expect(window.localStorage.getItem(STAND_COUNT_KEY)).toBe('12'));
  });

  it('offers the cached count when the page loads offline and the settings cannot be fetched', async () => {
    window.localStorage.setItem(STAND_COUNT_KEY, '5');
    vi.spyOn(settingsApi, 'getSettings').mockRejectedValue(new TypeError('Failed to fetch'));
    renderPage();

    const dialog = await openPicker();
    expect(
      within(dialog)
        .getAllByRole('button', { name: /^Stand \d+$/ })
        .map((tile) => tile.getAttribute('aria-label')),
    ).toEqual(['Stand 1', 'Stand 2', 'Stand 3', 'Stand 4', 'Stand 5']);
  });

  it.each(['0', '100', '-3', '12.5', 'abc', ''])(
    'ignores a cached count of "%s" that is not a whole number from 1 to 99',
    async (stored) => {
      window.localStorage.setItem(STAND_COUNT_KEY, stored);
      vi.spyOn(settingsApi, 'getSettings').mockRejectedValue(new TypeError('Failed to fetch'));
      renderPage();

      const dialog = await openPicker();
      expect(within(dialog).getAllByRole('button', { name: /^Stand \d+$/ })).toHaveLength(30);
    },
  );

  it('stores nothing when the settings answer carries no count', async () => {
    const getSettings = vi
      .spyOn(settingsApi, 'getSettings')
      .mockResolvedValue(settingsWith(undefined));
    renderPage();

    const dialog = await openPicker();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    expect(within(dialog).getAllByRole('button', { name: /^Stand \d+$/ })).toHaveLength(30);
    expect(window.localStorage.getItem(STAND_COUNT_KEY)).toBeNull();
  });

  it('still opens with the default count when the storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => {
      if (key === STAND_COUNT_KEY) throw new Error('Storage is blocked');
      return null;
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key) => {
      if (key === STAND_COUNT_KEY) throw new Error('Storage is blocked');
    });
    vi.spyOn(settingsApi, 'getSettings').mockResolvedValue(settingsWith(12));
    renderPage();

    const dialog = await openPicker();
    // The settings answer still sets the count for this page load.
    await waitFor(() => {
      expect(within(dialog).getAllByRole('button', { name: /^Stand \d+$/ })).toHaveLength(12);
    });
  });
});

describe('PosPage saved draft count', () => {
  it('counts the saved drafts on load and again after the cashier saves one', async () => {
    vi.spyOn(catalogApi, 'getCatalog').mockResolvedValue(liveShapeCatalog);
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValue({ shift: null, summary: null, cashMovements: [] });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValue({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValue({ coupons: [] });
    // Every other request (queue, settings) is unreachable here.
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const listDrafts = vi
      .spyOn(ordersApi, 'listDrafts')
      .mockResolvedValueOnce({ drafts: [makeDraft('d1'), makeDraft('d2')] })
      .mockResolvedValue({ drafts: [makeDraft('d1'), makeDraft('d2'), makeDraft('d3')] });
    vi.spyOn(ordersApi, 'saveDraft').mockResolvedValueOnce({ draft: makeDraft('d3') });

    render(
      <MemoryRouter>
        <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('button', { name: 'Drafts (2)' })).toBeInTheDocument();
    const callsAfterLoad = listDrafts.mock.calls.length;

    fireEvent.click(await screen.findByRole('button', { name: /^Kopi Hitam/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Drafts (3)' })).toBeInTheDocument();
    expect(listDrafts.mock.calls.length).toBeGreaterThan(callsAfterLoad);
    // The saved draft left the Bill: the cart starts over and Save waits for a new item.
    const cart = screen.getByLabelText('Order cart');
    expect(within(cart).queryAllByRole('listitem')).toHaveLength(0);
    expect(within(cart).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('keeps one count: the drafts modal updates it and a later recount replaces it', async () => {
    vi.spyOn(catalogApi, 'getCatalog').mockResolvedValue(liveShapeCatalog);
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValue({ shift: null, summary: null, cashMovements: [] });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValue({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValue({ coupons: [] });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    vi.spyOn(ordersApi, 'listDrafts')
      // Page load.
      .mockResolvedValueOnce({ drafts: [makeDraft('d1')] })
      // The drafts modal: another tablet saved one meanwhile.
      .mockResolvedValueOnce({ drafts: [makeDraft('d1'), makeDraft('d2')] })
      // A later recount: that draft was resumed elsewhere, so the count is back to the page-load number.
      .mockResolvedValue({ drafts: [makeDraft('d1')] });

    render(
      <MemoryRouter>
        <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Drafts (1)' }));
    expect(await screen.findByText('#D-d2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Drafts (2)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(await screen.findByRole('button', { name: 'Drafts (1)' })).toBeInTheDocument();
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
                offlineUser={null}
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
      expect(screen.getByRole('button', { name: 'Profile (Sari)' })).toBeInTheDocument();
    });
    r4.unmount();

    renderGuard(makeUser('OWNER', 'Raka'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Profile (Raka)' })).toBeInTheDocument();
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

describe('PosPage cold start and the offline queue', () => {
  const openShift: ShiftDto = {
    id: 'shift-1',
    outletId: 'outlet-1',
    openedByUserId: 'u-CASHIER',
    closedByUserId: null,
    openingCashRp: 100000,
    expectedCashRp: 100000,
    actualCashRp: null,
    varianceRp: null,
    notes: '',
    status: 'OPEN',
    openedAt: '2026-12-31T23:00:00.000Z',
    closedAt: null,
  };

  const queueOneOrder = () =>
    enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'p1', qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22000 }],
    });

  /** The server answers the cashier screen's main load; everything else is unreachable. */
  const serverAnswersMainLoad = () => {
    vi.spyOn(catalogApi, 'getCatalog').mockResolvedValue(liveShapeCatalog);
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValue({
      shift: openShift,
      summary: null,
      cashMovements: [],
    });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValue({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValue({ coupons: [] });
  };

  afterEach(() => {
    localStorage.clear();
  });

  it('syncs an order queued offline once when the cashier screen opens online', async () => {
    const queued = await queueOneOrder();
    serverAnswersMainLoad();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const syncOffline = vi.spyOn(ordersApi, 'syncOffline').mockResolvedValue({
      results: [
        {
          offlineClientId: queued.offlineClientId,
          localOrderNumber: queued.localOrderNumber,
          ok: true,
          duplicate: false,
          hasStockAnomaly: false,
        },
      ],
    });

    render(
      <StrictMode>
        <MemoryRouter>
          <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
        </MemoryRouter>
      </StrictMode>,
    );

    await waitFor(() => expect(syncOffline).toHaveBeenCalledTimes(1));
    expect(syncOffline.mock.calls[0][0].map((order) => order.offlineClientId)).toEqual([
      queued.offlineClientId,
    ]);
    await waitFor(async () => expect(await getPendingOfflineOrders()).toHaveLength(0));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(syncOffline).toHaveBeenCalledTimes(1);
  });

  it('keeps the queued order when the sync meets an expired session', async () => {
    const queued = await queueOneOrder();
    serverAnswersMainLoad();
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      if (String(input).startsWith('/api/orders/sync-offline')) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'Sesi berakhir.', code: 'UNAUTHORIZED' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    });

    render(
      <MemoryRouter>
        <PosPage currentUser={makeUser('CASHIER')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const pending = await getPendingOfflineOrders();
    expect(pending.map((order) => order.offlineClientId)).toEqual([queued.offlineClientId]);
  });

  it('takes a cash payment into the offline queue on the saved shift when the shift check fails', async () => {
    await cacheCatalogSnapshot({
      categories: liveShapeCatalog.categories,
      products: liveShapeCatalog.products,
      deliveryChannels: liveShapeCatalog.deliveryChannels,
      taxRules: liveShapeCatalog.taxRules,
    });
    const offline = () => new ApiError(0, 'NETWORK_ERROR', "Can't reach the server.");
    vi.spyOn(catalogApi, 'getCatalog').mockRejectedValue(offline());
    vi.spyOn(shiftsApi, 'getActive').mockRejectedValue(offline());
    vi.spyOn(catalogApi, 'listTables').mockRejectedValue(offline());
    vi.spyOn(catalogApi, 'listCoupons').mockRejectedValue(offline());
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    render(
      <MemoryRouter>
        <PosPage
          currentUser={makeUser('CASHIER')}
          outletName="Kopi Nusantara"
          offlineShift={openShift}
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('button', { name: 'Offline (0 queued). View offline queue' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Kopi Hitam/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
    fireEvent.click(screen.getByRole('button', { name: /^Pay •/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Exact/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Complete payment/i }));

    await waitFor(async () => expect(await getPendingOfflineOrders()).toHaveLength(1));
    expect(screen.queryByText(/The cashier shift isn't open/)).not.toBeInTheDocument();
  });
});
