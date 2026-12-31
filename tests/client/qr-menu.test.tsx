import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QrOrderTracker } from '../../src/client/features/qr-menu/QrOrderTracker';
import { QrPaymentView } from '../../src/client/features/qr-menu/QrPaymentView';
import { QrMenuPage } from '../../src/client/features/qr-menu/QrMenuPage';
import type { PublicQrMenuDto, PublicQrOrderTrackingDto } from '../../src/client/lib/api';
import { expectNoBorderedControls } from './helpers/themeGuards';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  listeners = new Map<string, Set<(evt: MessageEvent) => void>>();
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
    queueMicrotask(() => {
      if (!this.closed) {
        this.onopen?.();
      }
    });
  }

  addEventListener(type: string, listener: EventListener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener as (evt: MessageEvent) => void);
  }

  removeEventListener(type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener as (evt: MessageEvent) => void);
  }

  emit(type: string, data: unknown) {
    const evt = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) {
      listener(evt);
    }
  }

  close() {
    this.closed = true;
  }
}

function makeSampleMenu(overrides: Partial<PublicQrMenuDto> = {}): PublicQrMenuDto {
  return {
    outlet: {
      name: 'Kopi Senja Kemang',
      address: 'Jl. Kemang Raya No. 12',
      phone: '08123456789',
      logoUrl: null,
      staticQrisUrl: 'https://example.test/qris.png',
      demoPaymentEnabled: false,
    },
    table: {
      id: 'tbl-4',
      code: 'IND-01',
      label: 'Meja 04',
      area: 'Indoor',
    },
    isOpen: true,
    taxRule: {
      orderType: 'DINE_IN',
      serviceChargePct: 5,
      taxPct: 10,
      taxIncludesService: true,
    },
    categories: [
      { id: 'cat-coffee', name: 'Kopi', sortOrder: 1 },
      { id: 'cat-food', name: 'Makanan', sortOrder: 2 },
    ],
    products: [
      {
        id: 'prod-oat',
        categoryId: 'cat-coffee',
        sku: 'KPI-01',
        name: 'Oat Latte',
        description: 'Espresso dengan susu oat creamy.',
        imageUrl: 'https://example.test/oat-latte.jpg',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 32000,
        sortOrder: 1,
        isAvailable: true,
        unavailableVariantIds: [],
        variantGroups: [
          {
            id: 'vg-temp',
            name: 'Suhu',
            isRequired: true,
            isMultiSelect: false,
            sortOrder: 1,
            variants: [
              { id: 'v-ice', name: 'Dingin', priceDeltaRp: 0, isDefault: true, sortOrder: 1, isAvailable: true },
              { id: 'v-hot', name: 'Panas', priceDeltaRp: 0, isDefault: false, sortOrder: 2, isAvailable: true },
            ],
          },
          {
            id: 'vg-milk',
            name: 'Add-on',
            isRequired: false,
            isMultiSelect: false,
            sortOrder: 2,
            variants: [
              { id: 'v-shot', name: 'Extra Shot', priceDeltaRp: 6000, isDefault: false, sortOrder: 1, isAvailable: true },
              { id: 'v-almond', name: 'Susu Almond', priceDeltaRp: 8000, isDefault: false, sortOrder: 2, isAvailable: false },
            ],
          },
        ],
        comboItems: [],
      },
      {
        id: 'prod-soldout',
        categoryId: 'cat-food',
        sku: 'MKN-01',
        name: 'Croissant Butter',
        description: 'Croissant mentega panggang.',
        imageUrl: 'https://example.test/croissant.jpg',
        productType: 'REGULAR',
        station: 'KITCHEN',
        priceRp: 25000,
        sortOrder: 2,
        isAvailable: false,
        unavailableVariantIds: [],
        variantGroups: [],
        comboItems: [],
      },
    ],
    ...overrides,
  };
}

function makeTrackingResult(
  overrides: Partial<PublicQrOrderTrackingDto> = {},
): PublicQrOrderTrackingDto {
  return {
    order: {
      id: 'order-42',
      orderNumber: '#QR-042',
      source: 'QR',
      orderType: 'DINE_IN',
      status: 'AWAITING_VERIFICATION',
      tableId: 'tbl-4',
      tableLabel: 'Meja 04',
      customerName: 'Raka',
      queueNumber: null,
      subtotalRp: 32000,
      discountRp: 0,
      serviceChargePct: 5,
      serviceChargeRp: 1600,
      taxPct: 10,
      taxRp: 3360,
      totalRp: 36960,
      paymentProofUrl: null,
      rejectionReason: null,
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      notes: '',
      paidAt: null,
      completedAt: null,
      createdAt: '2026-12-23T12:00:00.000Z',
      updatedAt: '2026-12-23T12:01:00.000Z',
      paymentMethod: 'QRIS_TABLE',
      paymentStatus: 'PENDING',
      paymentProvider: 'MANUAL_QRIS',
      paymentReferenceNo: null,
      staticQrisUrl: 'https://example.test/qris.png',
      demoPaymentEnabled: false,
      items: [
        {
          id: 'oi-1',
          productId: 'prod-oat',
          comboParentItemId: null,
          productName: 'Oat Latte',
          station: 'BAR',
          qty: 1,
          unitPriceRp: 32000,
          variantTotalDeltaRp: 0,
          lineTotalRp: 32000,
          notes: 'Less sugar',
          variants: [
            {
              id: 'oiv-1',
              variantId: 'v-ice',
              groupName: 'Suhu',
              name: 'Dingin',
              priceDeltaRp: 0,
            },
          ],
        },
      ],
    },
    stations: [],
    receipt: {
      outletName: 'Kopi Senja Kemang',
      outletAddress: 'Jl. Kemang Raya No. 12',
      outletPhone: '08123456789',
      orderNumber: '#QR-042',
      tableLabel: 'Meja 04',
      subtotalRp: 32000,
      discountRp: 0,
      serviceChargePct: 5,
      serviceChargeRp: 1600,
      taxPct: 10,
      taxRp: 3360,
      totalRp: 36960,
      paidAt: null,
      paymentMethod: 'QRIS_TABLE',
    },
    ...overrides,
  };
}

/** The `min-h-[Npx]` a Tailwind class sets, so a test can pin the 44px touch-target floor. */
function minTouchTargetPx(el: HTMLElement): number {
  const match = /min-h-\[(\d+)px\]/.exec(el.className);
  return match ? Number(match[1]) : 0;
}

function renderQrRoute(initialEntry = '/m/IND-01?t=tok-abc') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/m/:tableCode" element={<QrMenuPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('QrOrderTracker multi-station display', () => {
  it('shows separate Bar and Dapur station statuses, rejection recovery, and Pesan tambahan CTA', () => {
    render(
      <QrOrderTracker
        order={{
          id: 'o1',
          orderNumber: '#QR-042',
          tableLabel: 'Meja 04',
          status: 'IN_PROGRESS',
          totalRp: 46200,
          rejectionReason: null,
          stations: [
            { station: 'BAR', status: 'READY' },
            { station: 'KITCHEN', status: 'PREPARING' },
          ],
        }}
        onOrderMore={vi.fn()}
        onOpenReceipt={vi.fn()}
      />,
    );
    expect(screen.getByText('#QR-042')).toBeInTheDocument();
    expect(screen.getByText(/Bar \(drinks\): Ready/i)).toBeInTheDocument();
    expect(screen.getByText(/Kitchen \(food\): Being made/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Order more/i })).toBeInTheDocument();
  });

  it('keeps ready markers green, never the brown accent', () => {
    const { container } = render(
      <QrOrderTracker
        order={{
          id: 'o1',
          orderNumber: '#QR-042',
          tableLabel: 'Meja 04',
          status: 'IN_PROGRESS',
          totalRp: 46200,
          rejectionReason: null,
          stations: [
            { station: 'BAR', status: 'READY' },
            { station: 'KITCHEN', status: 'PREPARING' },
          ],
        }}
        onOrderMore={vi.fn()}
        onOpenReceipt={vi.fn()}
      />,
    );

    const ready = screen.getByText(/Bar \(drinks\): Ready/i).closest('[class*="status-online-bg"]')!;
    expect(ready).not.toBeNull();
    expect(ready.className).toContain('border-[var(--color-status-online-dot)]');
    expect(ready.className).not.toContain('var(--color-accent)');

    // The paid and received steps are green too: no brown accent anywhere in the tracker.
    expect(container.innerHTML).not.toContain('var(--color-accent');
    expectNoBorderedControls(container);
  });

  it('displays rejection reason banner with Pesan ulang recovery action and E-Struk button', async () => {
    const user = userEvent.setup();
    const onReorder = vi.fn();
    const onOpenReceipt = vi.fn();

    render(
      <QrOrderTracker
        order={{
          id: 'o2',
          orderNumber: '#QR-043',
          tableLabel: 'Meja 04',
          status: 'CANCELLED',
          totalRp: 36960,
          rejectionReason: 'Bukti transfer belum masuk mutasi.',
          stations: [],
        }}
        onOrderMore={vi.fn()}
        onReorder={onReorder}
        onOpenReceipt={onOpenReceipt}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Bukti transfer belum masuk mutasi.');
    expect(screen.queryByRole('button', { name: /Order more/i })).not.toBeInTheDocument();
    const reorderButtons = screen.getAllByRole('button', { name: /Order again/i });
    expect(reorderButtons).toHaveLength(1);
    // Reordering starts a new order, so it is the ink primary; the accent stays for paying.
    expect(reorderButtons[0].className).toContain('bg-[var(--color-ink)]');
    await user.click(reorderButtons[0]);
    expect(onReorder).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /View order details/i }));
    expect(onOpenReceipt).toHaveBeenCalledTimes(1);
  });
});

describe('QrPaymentView', () => {
  it('copies exact nominal, triggers mark-paid, and toggles demo pay button by flag', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const onMarkPaid = vi.fn();
    const onSimulateDemoPay = vi.fn();

    const { rerender } = render(
      <QrPaymentView
        orderNumber="#QR-042"
        tableLabel="Meja 04"
        totalRp={46200}
        expiresAt={new Date(Date.now() + 14 * 60_000).toISOString()}
        staticQrisUrl="https://example.test/qris.png"
        demoPaymentEnabled={false}
        submitting={false}
        errorMessage=""
        onMarkPaid={onMarkPaid}
        onSimulateDemoPay={onSimulateDemoPay}
        onBackToMenu={vi.fn()}
      />,
    );

    expect(screen.getByText('#QR-042')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Save QR image/i })).toHaveAttribute(
      'href',
      'https://example.test/qris.png',
    );
    expect(screen.queryByRole('button', { name: /Simulate payment/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Copy amount/i }));
    expect(writeText).toHaveBeenCalledWith('46200');
    expect(await screen.findByText(/Amount copied/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /I've paid/i }));
    expect(onMarkPaid).toHaveBeenCalledWith(null);

    rerender(
      <QrPaymentView
        orderNumber="#QR-042"
        tableLabel="Meja 04"
        totalRp={46200}
        expiresAt={new Date(Date.now() + 14 * 60_000).toISOString()}
        staticQrisUrl="https://example.test/qris.png"
        demoPaymentEnabled
        submitting={false}
        errorMessage=""
        onMarkPaid={onMarkPaid}
        onSimulateDemoPay={onSimulateDemoPay}
        onBackToMenu={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Simulate payment \(demo\)/i }));
    expect(onSimulateDemoPay).toHaveBeenCalledTimes(1);
  });

  it('rejects oversized proof files before invoking FileReader', async () => {
    const user = userEvent.setup();
    const readAsDataURLSpy = vi.spyOn(FileReader.prototype, 'readAsDataURL');

    render(
      <QrPaymentView
        orderNumber="#QR-042"
        tableLabel="Meja 04"
        totalRp={46200}
        expiresAt={new Date(Date.now() + 14 * 60_000).toISOString()}
        staticQrisUrl="https://example.test/qris.png"
        demoPaymentEnabled={false}
        submitting={false}
        errorMessage=""
        onMarkPaid={vi.fn()}
        onSimulateDemoPay={vi.fn()}
        onBackToMenu={vi.fn()}
      />,
    );

    const fileInput = screen.getByLabelText(/Payment proof \(optional\)/i);
    const oversized = new File(['x'], 'bukti.png', { type: 'image/png' });
    Object.defineProperty(oversized, 'size', { value: 1_500_001 });

    await user.upload(fileInput, oversized);

    expect(await screen.findByRole('alert')).toHaveTextContent(/The photo is too large/i);
    expect(readAsDataURLSpy).not.toHaveBeenCalled();
  });
});

describe('QrMenuPage closed-cafe read-only mode, stock validation, and tracker persistence', () => {
  it('themes the guest menu: accent chip and money buttons, ink selections, no bordered controls', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(makeSampleMenu()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    renderQrRoute();

    const oatCard = await screen.findByRole('button', { name: /Oat Latte/i });

    // The selected category chip is the accent pill; the others are soft fills.
    const allChip = screen.getByRole('tab', { name: 'All' });
    expect(allChip).toHaveAttribute('aria-selected', 'true');
    expect(allChip.className).toContain('bg-[var(--color-accent)]');
    expect(allChip.className).toContain('text-[var(--color-on-accent)]');
    expect(screen.getByRole('tab', { name: 'Kopi' }).className).toContain(
      'bg-[var(--color-surface-subtle)]',
    );
    expectNoBorderedControls(document.body);

    await user.click(oatCard);
    const dialog = await screen.findByRole('dialog');

    // Selected option: filled ink segment with white text; unselected: transparent on the soft track.
    const hot = within(dialog).getByRole('radio', { name: /Panas/i });
    await user.click(hot);
    expect(hot).toHaveAttribute('aria-checked', 'true');
    expect(hot.className).toContain('bg-[var(--color-ink)]');
    expect(hot.className).toContain('text-[var(--color-on-ink)]');
    const cold = within(dialog).getByRole('radio', { name: /Dingin/i });
    expect(cold.className).toContain('bg-transparent');
    expect((cold.parentElement as HTMLElement).className).toContain('bg-[var(--color-surface-subtle)]');

    const addToCart = within(dialog).getByRole('button', { name: /Add to cart/i });
    expect(addToCart.className).toContain('bg-[var(--color-accent)]');
    expect(minTouchTargetPx(addToCart)).toBeGreaterThanOrEqual(44);
    expectNoBorderedControls(document.body);
    await user.click(addToCart);

    // The card that is in the cart carries the 2px accent ring and the qty badge.
    const cardInCart = screen.getByRole('button', { name: /Oat Latte/i });
    expect(cardInCart.className).toContain('ring-2');
    expect(cardInCart.className).toContain('ring-[var(--color-accent)]');
    expect(within(cardInCart).getByLabelText('1 in cart').className).toContain(
      'bg-[var(--color-accent)]',
    );
    expectNoBorderedControls(document.body);

    await user.click(screen.getByRole('button', { name: /View cart/i }));
    const cartDialog = await screen.findByRole('dialog');
    const checkout = within(cartDialog).getByRole('button', { name: /Checkout/i });
    expect(checkout.className).toContain('bg-[var(--color-accent)]');
    expect(minTouchTargetPx(checkout)).toBeGreaterThanOrEqual(44);

    // Quantity controls: white raised buttons on a soft pill track.
    const plus = within(cartDialog).getByRole('button', { name: /Increase Oat Latte quantity/i });
    expect(plus.className).toContain('shadow-[var(--shadow-raised)]');
    expect(minTouchTargetPx(plus)).toBeGreaterThanOrEqual(44);
    expect(plus.parentElement?.className).toContain('bg-[var(--color-surface-subtle)]');
    expectNoBorderedControls(document.body);
  });

  it('shows the outlet wordmark in the heading, uncropped, and the name when it fails', async () => {
    const menu = makeSampleMenu();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ ...menu, outlet: { ...menu.outlet, logoUrl: '/brand/azhariv-logo-kata-espresso.svg' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    renderQrRoute();

    const heading = await screen.findByRole('heading', { level: 1, name: 'Kopi Senja Kemang' });
    const logo = within(heading).getByRole('img', { name: 'Kopi Senja Kemang' });
    expect(logo).toHaveAttribute('src', '/brand/azhariv-logo-kata-espresso.svg');
    expect(logo.className).toContain('object-contain');
    expect(logo.className).not.toContain('object-cover');

    fireEvent.error(logo);
    expect(within(heading).queryByRole('img')).not.toBeInTheDocument();
    expect(heading).toHaveTextContent('Kopi Senja Kemang');
  });

  it('shows read-only banner when cafe is closed and disables ordering', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(makeSampleMenu({ isOpen: false })), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    renderQrRoute();

    expect(
      await screen.findByText(/The cafe isn't open yet\. You can still browse the menu below\./i),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe('Meja 04 | Azhariv Coffee');
    });
    expect(screen.getByRole('heading', { level: 1, name: /Kopi Senja Kemang/i })).toBeInTheDocument();
    expect(screen.getByText('Meja 04')).toBeInTheDocument();

    const oatCard = screen.getByRole('button', { name: /Oat Latte/i });
    expect(oatCard).toBeDisabled();

    const soldOutCard = screen.getByRole('button', { name: /Croissant Butter/i });
    expect(soldOutCard).toBeDisabled();
    expect(within(soldOutCard).getByText('Sold out')).toBeInTheDocument();
  });

  it('locks a menu still at Rp0: no price shown, the card says Not available yet and opens nothing', async () => {
    const base = makeSampleMenu();
    const noPrice = { ...base.products[0], id: 'prod-fried-rice', name: 'Fried Rice', priceRp: 0, imageUrl: null };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ...base, products: [...base.products, noPrice] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    renderQrRoute();

    const card = await screen.findByRole('button', { name: /Fried Rice/i });
    expect(card).toBeDisabled();
    expect(within(card).getByText('Not available yet')).toBeInTheDocument();
    expect(within(card).queryByText('Rp0')).not.toBeInTheDocument();
    fireEvent.click(card);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('preserves cart and names short ingredient when checkout returns 409 INSUFFICIENT_STOCK', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/qr/IND-01?')) {
        return new Response(JSON.stringify(makeSampleMenu()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/qr/IND-01/orders') {
        return new Response(
          JSON.stringify({
            error: 'Not enough ingredient stock: Susu Oat (needs 360 ml, 250 ml left).',
            code: 'INSUFFICIENT_STOCK',
            details: {
              shortages: [
                {
                  ingredientId: 'ing-oat',
                  name: 'Susu Oat',
                  neededQty: 360,
                  availableQty: 250,
                  baseUnit: 'ml',
                },
              ],
            },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderQrRoute();

    const oatCard = await screen.findByRole('button', { name: /Oat Latte/i });
    await user.click(oatCard);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /Susu Almond/i })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Extra note (optional)'), 'Less sugar');
    await user.click(within(dialog).getByRole('button', { name: /Add to cart/i }));

    await user.click(screen.getByRole('button', { name: /View cart/i }));
    const cartDialog = await screen.findByRole('dialog');
    await user.click(within(cartDialog).getByRole('button', { name: /Checkout/i }));

    const alert = await within(cartDialog).findByRole('alert');
    expect(alert).toHaveTextContent(/Susu Oat/i);
    expect(alert).toHaveTextContent(/360 ml/i);
    expect(alert).toHaveTextContent(/250 ml/i);
    // Cart must never be wiped on pre-pay validation failure
    expect(within(cartDialog).getByText('Oat Latte')).toBeInTheDocument();
  });

  it('persists active order in localStorage, restores tracker on reload, and refreshes on SSE order.updated', async () => {
    const user = userEvent.setup();
    let submitted = false;
    let orderProgressed = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/qr/IND-01?')) {
        return new Response(JSON.stringify(makeSampleMenu()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/qr/IND-01/orders') {
        const tracking = makeTrackingResult();
        return new Response(
          JSON.stringify({
            order: { ...tracking.order, status: 'AWAITING_PAYMENT' },
            trackingToken: 'trk-secret-1',
            paymentInstruction: {
              providerCode: 'MANUAL_QRIS',
              paymentId: 'pay-1',
              orderId: 'order-42',
              orderNumber: '#QR-042',
              totalRp: 36960,
              staticQrisUrl: 'https://example.test/qris.png',
              expiresAtMs: Date.now() + 900_000,
              expiresAtIso: new Date(Date.now() + 900_000).toISOString(),
              isDemo: false,
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/qr/orders/order-42/mark-paid') {
        submitted = true;
        const tracking = makeTrackingResult();
        return new Response(JSON.stringify({ order: tracking.order }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/qr/orders/order-42/track?')) {
        if (orderProgressed) {
          return new Response(
            JSON.stringify(
              makeTrackingResult({
                order: {
                  ...makeTrackingResult().order,
                  status: 'IN_PROGRESS',
                },
                stations: [
                  { station: 'BAR', status: 'READY', startedAt: null, readyAt: null },
                ],
              }),
            ),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify(
            makeTrackingResult({
              order: {
                ...makeTrackingResult().order,
                status: submitted ? 'AWAITING_VERIFICATION' : 'AWAITING_PAYMENT',
              },
            }),
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const firstRender = renderQrRoute();
    await user.click(await screen.findByRole('button', { name: /Oat Latte/i }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: /Add to cart/i,
      }),
    );
    await user.click(screen.getByRole('button', { name: /View cart/i }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: /Checkout/i,
      }),
    );

    expect(await screen.findByRole('heading', { level: 1, name: /Order payment/i })).toBeInTheDocument();
    expect(localStorage.getItem('pos01_qr_active_order_ind-01')).toContain('order-42');

    await user.click(screen.getByRole('button', { name: /I've paid/i }));
    expect(await screen.findByText('#QR-042')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: /Order status/i })).toBeInTheDocument();

    firstRender.unmount();
    submitted = true;
    orderProgressed = false;
    FakeEventSource.instances = [];

    // Simulate reload on same table URL
    renderQrRoute();
    expect(await screen.findByText('#QR-042')).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent(/Waiting for payment verification/i);

    await waitFor(() => {
      expect(FakeEventSource.instances.length).toBeGreaterThan(0);
    });
    expect(FakeEventSource.instances[0].url).toContain('channel=order:order-42');
    expect(FakeEventSource.instances[0].url).toContain('token=trk-secret-1');

    // Server sends order.updated over SSE
    orderProgressed = true;
    FakeEventSource.instances[0].emit('order.updated', {
      orderId: 'order-42',
      status: 'IN_PROGRESS',
    });

    expect(await screen.findByText(/Bar \(drinks\): Ready/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /View e-receipt/i }));
    const receiptDialog = await screen.findByRole('dialog');
    expect(within(receiptDialog).getByText('E-receipt #QR-042')).toBeInTheDocument();
    expect(within(receiptDialog).getByText('Paid')).toBeInTheDocument();
    expect(within(receiptDialog).getByText('Table QRIS')).toBeInTheDocument();
    expect(within(receiptDialog).getByText('Service (5%)')).toBeInTheDocument();
    expect(within(receiptDialog).getByText('PB1 tax (10%)')).toBeInTheDocument();
  });

  it('auto-switches from payment view to tracker on order.updated and visibilitychange, and labels unpaid/cancelled detail modal clearly', async () => {
    const user = userEvent.setup();
    let currentStatus: 'AWAITING_PAYMENT' | 'CANCELLED' = 'AWAITING_PAYMENT';
    let trackCalls = 0;

    localStorage.setItem(
      'pos01_qr_active_order_ind-01',
      JSON.stringify({
        orderId: 'order-42',
        trackingToken: 'trk-secret-1',
        tableCode: 'ind-01',
      }),
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/api/qr/IND-01?')) {
          return new Response(JSON.stringify(makeSampleMenu()), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.startsWith('/api/qr/orders/order-42/track?')) {
          trackCalls += 1;
          return new Response(
            JSON.stringify(
              makeTrackingResult({
                order: {
                  ...makeTrackingResult().order,
                  status: currentStatus,
                  rejectionReason:
                    currentStatus === 'CANCELLED'
                      ? 'Payment time ran out (15 minutes).'
                      : null,
                },
              }),
            ),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }),
    );

    renderQrRoute();
    expect(
      await screen.findByRole('heading', { level: 1, name: /Order payment/i }),
    ).toBeInTheDocument();

    // First verify visibilitychange triggers a catch-up refetch
    const callsBeforeVisible = trackCalls;
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => {
      expect(trackCalls).toBeGreaterThan(callsBeforeVisible);
    });

    // Simulate server expiring the order while guest is on QrPaymentView
    currentStatus = 'CANCELLED';
    await waitFor(() => {
      expect(FakeEventSource.instances.length).toBeGreaterThan(0);
    });
    FakeEventSource.instances[0].emit('order.updated', {
      orderId: 'order-42',
      status: 'CANCELLED',
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: /Order status/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Payment time ran out/i);

    await user.click(screen.getByRole('button', { name: /View order details/i }));
    const detailDialog = await screen.findByRole('dialog');
    expect(within(detailDialog).getByText('Order details #QR-042')).toBeInTheDocument();
    expect(within(detailDialog).getByText('Payment status')).toBeInTheDocument();
    expect(within(detailDialog).getByText('Cancelled')).toBeInTheDocument();
  });

  it('opens the menu from an upper case code, orders under it, and finds the order again from a lower case address', async () => {
    const user = userEvent.setup();
    const requested: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.startsWith('/api/qr/IND-01?') || url.startsWith('/api/qr/ind-01?')) {
        return new Response(JSON.stringify(makeSampleMenu()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/qr/IND-01/orders') {
        const tracking = makeTrackingResult();
        return new Response(
          JSON.stringify({
            order: { ...tracking.order, status: 'AWAITING_PAYMENT' },
            trackingToken: 'trk-secret-1',
            paymentInstruction: {
              providerCode: 'MANUAL_QRIS',
              paymentId: 'pay-1',
              orderId: 'order-42',
              orderNumber: '#QR-042',
              totalRp: 36960,
              staticQrisUrl: 'https://example.test/qris.png',
              expiresAtMs: Date.now() + 900_000,
              expiresAtIso: new Date(Date.now() + 900_000).toISOString(),
              isDemo: false,
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/api/qr/orders/order-42/track?')) {
        return new Response(
          JSON.stringify(
            makeTrackingResult({ order: { ...makeTrackingResult().order, status: 'AWAITING_PAYMENT' } }),
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // The sticker's address, as printed: the menu is asked for under that same code.
    const first = renderQrRoute('/m/IND-01?t=tok-abc');
    await user.click(await screen.findByRole('button', { name: /Oat Latte/i }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /Add to cart/i }),
    );
    await user.click(screen.getByRole('button', { name: /View cart/i }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /Checkout/i }),
    );
    expect(await screen.findByRole('heading', { level: 1, name: /Order payment/i })).toBeInTheDocument();
    expect(requested).toContain('/api/qr/IND-01?t=tok-abc');
    expect(requested).toContain('/api/qr/IND-01/orders');
    // The saved order is kept under the code in lower case, so any spelling of the address finds it.
    expect(localStorage.getItem('pos01_qr_active_order_ind-01')).toContain('order-42');

    first.unmount();
    renderQrRoute('/m/ind-01?t=tok-abc');
    expect(await screen.findByRole('heading', { level: 1, name: /Order payment/i })).toBeInTheDocument();
    expect(requested).toContain('/api/qr/ind-01?t=tok-abc');
  });

  it('refetches tracking on SSE reconnect (false -> true) and transitions from payment to tracker', async () => {
    vi.useFakeTimers();
    try {
      let currentStatus: 'AWAITING_PAYMENT' | 'PAID' = 'AWAITING_PAYMENT';
      let trackCalls = 0;

      localStorage.setItem(
        'pos01_qr_active_order_ind-01',
        JSON.stringify({
          orderId: 'order-42',
          trackingToken: 'trk-secret-1',
          tableCode: 'ind-01',
        }),
      );

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.startsWith('/api/qr/IND-01?')) {
            return new Response(JSON.stringify(makeSampleMenu()), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (url.startsWith('/api/qr/orders/order-42/track?')) {
            trackCalls += 1;
            return new Response(
              JSON.stringify(
                makeTrackingResult({
                  order: {
                    ...makeTrackingResult().order,
                    status: currentStatus,
                  },
                }),
              ),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        }),
      );

      renderQrRoute();
      await vi.waitFor(() => {
        expect(
          screen.getByRole('heading', { level: 1, name: /Order payment/i }),
        ).toBeInTheDocument();
      });
      await vi.waitFor(() => {
        expect(FakeEventSource.instances.length).toBeGreaterThan(0);
      });

      // Drop SSE connection, server transitions order to PAID while disconnected
      const firstEs = FakeEventSource.instances[0];
      currentStatus = 'PAID';
      const callsBeforeReconnect = trackCalls;
      firstEs.onerror?.();

      await vi.advanceTimersByTimeAsync(1_100);
      await vi.waitFor(() => {
        expect(FakeEventSource.instances.length).toBeGreaterThan(1);
      });
      await vi.waitFor(() => {
        expect(trackCalls).toBeGreaterThan(callsBeforeReconnect);
      });
      await vi.waitFor(() => {
        expect(
          screen.getByRole('heading', { level: 1, name: /Order status/i }),
        ).toBeInTheDocument();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores stale /track responses after demo pay/reorder and renders zoom-safe header, 13px badge, and category fade cue', async () => {
    const user = userEvent.setup();
    let resolveStaleTrack: ((res: Response) => void) | null = null;
    let delayNextTrack = false;
    let serverPaid = false;

    localStorage.setItem(
      'pos01_qr_active_order_ind-01',
      JSON.stringify({
        orderId: 'order-42',
        trackingToken: 'trk-secret-1',
        tableCode: 'ind-01',
      }),
    );

    const demoPaidOrder = {
      ...makeTrackingResult().order,
      status: 'PAID' as const,
      paidAt: '2026-12-23T12:05:00.000Z',
      paymentMethod: 'QRIS_TABLE' as const,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/api/qr/IND-01?')) {
          return Promise.resolve(
            new Response(
              JSON.stringify(
                makeSampleMenu({
                  outlet: {
                    ...makeSampleMenu().outlet,
                    demoPaymentEnabled: true,
                  },
                  products: [
                    ...makeSampleMenu().products,
                    {
                      ...makeSampleMenu().products[0],
                      id: 'prod-combo',
                      name: 'Paket Pagi',
                      productType: 'COMBO',
                    },
                  ],
                }),
              ),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        if (url.startsWith('/api/qr/orders/order-42/track?')) {
          if (delayNextTrack) {
            delayNextTrack = false;
            return new Promise<Response>((resolve) => {
              resolveStaleTrack = resolve;
            });
          }
          if (serverPaid) {
            return Promise.resolve(
              new Response(
                JSON.stringify(
                  makeTrackingResult({
                    order: demoPaidOrder,
                    receipt: {
                      ...makeTrackingResult().receipt,
                      paidAt: demoPaidOrder.paidAt,
                      paymentMethod: demoPaidOrder.paymentMethod,
                    },
                  }),
                ),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify(
                makeTrackingResult({
                  order: {
                    ...makeTrackingResult().order,
                    status: 'AWAITING_PAYMENT',
                    demoPaymentEnabled: true,
                  },
                }),
              ),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        if (url === '/api/qr/orders/order-42/mark-paid') {
          serverPaid = true;
          return Promise.resolve(
            new Response(JSON.stringify({ order: demoPaidOrder, demoSettled: true }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }),
        );
      }),
    );

    renderQrRoute();
    expect(
      await screen.findByRole('heading', { level: 1, name: /Order payment/i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(FakeEventSource.instances.length).toBeGreaterThan(0);
    });

    // Kick off a delayed in-flight /track via visibilitychange
    delayNextTrack = true;
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => {
      expect(resolveStaleTrack).not.toBeNull();
    });

    // Complete demo payment while the delayed /track is still in flight
    await user.click(screen.getByRole('button', { name: /Simulate payment \(demo\)/i }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Order status/i }),
    ).toBeInTheDocument();

    // Resolve stale /track with AWAITING_PAYMENT -> must be ignored
    resolveStaleTrack!(
      new Response(
        JSON.stringify(
          makeTrackingResult({
            order: { ...makeTrackingResult().order, status: 'AWAITING_PAYMENT' },
          }),
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Order received/i);
    });
    expect(
      screen.getByRole('heading', { level: 1, name: /Order status/i }),
    ).toBeInTheDocument();

    // Receipt metadata updates synchronously on demo pay
    await user.click(screen.getByRole('button', { name: /View e-receipt/i }));
    const receiptDialog = await screen.findByRole('dialog');
    expect(within(receiptDialog).getByText('Table QRIS')).toBeInTheDocument();
    expect(within(receiptDialog).getByText('Paid at')).toBeInTheDocument();
    await user.keyboard('{Escape}');

    // Navigate to menu and verify zoom-safe header, 13px badge, and right-edge fade cue
    await user.click(screen.getByRole('button', { name: /Order more/i }));
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: /Kopi Senja Kemang/i,
    });
    expect(heading.className).not.toContain('truncate');
    expect(screen.getByText('Combo').className).toContain('text-meta');
    const tablistParent = screen.getByRole('tablist', { name: 'Menu categories' }).parentElement;
    expect(tablistParent?.innerHTML).toContain('bg-gradient-to-l');
    expect(tablistParent?.innerHTML).toContain('w-6');
  });
});

describe('QrMenuPage product popup options', () => {
  function stubMenu(menu: PublicQrMenuDto) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        async () =>
          new Response(JSON.stringify(menu), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
  }

  async function openProduct(menu: PublicQrMenuDto, name: RegExp) {
    const user = userEvent.setup();
    stubMenu(menu);
    renderQrRoute();
    await user.click(await screen.findByRole('button', { name }));
    const dialog = await screen.findByRole('dialog');
    return { user, dialog };
  }

  it('puts the quantity in the footer row beside the add button, with no upper limit', async () => {
    const { user, dialog } = await openProduct(makeSampleMenu(), /Oat Latte/i);
    const quantity = within(dialog).getByRole('group', { name: 'Quantity' });
    const add = within(dialog).getByRole('button', { name: /Add to cart/i });
    expect(add.parentElement).toBe(quantity.parentElement);
    expect(within(dialog).queryByText('Quantity')).not.toBeInTheDocument();

    const plus = within(quantity).getByRole('button', { name: 'Increase quantity' });
    await user.click(plus);
    await user.click(plus);
    expect(within(dialog).getByRole('button', { name: 'Add to cart • Rp96.000' })).toBeInTheDocument();
    for (let i = 0; i < 10; i += 1) fireEvent.click(plus);
    expect(plus).toBeEnabled();
  });

  it('hides a choose-one price on the tile but still counts it in the total', async () => {
    const { user, dialog } = await openProduct(makeSampleMenu(), /Oat Latte/i);
    expect(within(dialog).queryByText(/\+Rp/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /Extra Shot/i }));
    expect(within(dialog).getByRole('button', { name: 'Add to cart • Rp38.000' })).toBeInTheDocument();
  });

  it('draws a choose-many group as checklist rows with their price, counted in the total', async () => {
    const base = makeSampleMenu();
    const [oat, ...rest] = base.products;
    const withAddOns = {
      ...oat,
      variantGroups: [
        ...oat.variantGroups,
        {
          id: 'vg-addons',
          name: 'Add-ons',
          isRequired: false,
          isMultiSelect: true,
          sortOrder: 3,
          variants: [
            { id: 'v-syrup', name: 'Vanilla syrup', priceDeltaRp: 5000, isDefault: false, sortOrder: 1, isAvailable: true },
            { id: 'v-cream', name: 'Whipped cream', priceDeltaRp: 4000, isDefault: false, sortOrder: 2, isAvailable: true },
          ],
        },
      ],
    };
    const { user, dialog } = await openProduct({ ...base, products: [withAddOns, ...rest] }, /Oat Latte/i);
    const header = within(dialog).getByRole('button', { name: /^Add-ons/, expanded: false });
    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(header);
    const syrup = within(dialog).getByRole('checkbox', { name: /Vanilla syrup/i });
    expect(syrup).toHaveAttribute('aria-checked', 'false');
    expect(within(syrup).getByText('+Rp5.000')).toBeInTheDocument();
    expect(within(dialog).getByText('Optional · Choose any')).toBeInTheDocument();
    for (const tile of within(dialog).getAllByRole('radio')) {
      expect(tile.textContent).not.toMatch(/Rp/);
    }

    await user.click(syrup);
    await user.click(within(dialog).getByRole('checkbox', { name: /Whipped cream/i }));
    expect(syrup).toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByRole('button', { name: 'Add to cart • Rp41.000' })).toBeInTheDocument();
  });

  it('puts choose-many add-ons after every choose-one group, whatever their sort order', async () => {
    const base = makeSampleMenu();
    const [oat, ...rest] = base.products;
    const addonsFirst = {
      ...oat,
      variantGroups: [
        {
          id: 'vg-addons',
          name: 'Add-ons',
          isRequired: false,
          isMultiSelect: true,
          sortOrder: 0,
          variants: [
            { id: 'v-syrup', name: 'Vanilla syrup', priceDeltaRp: 5000, isDefault: false, sortOrder: 1, isAvailable: true },
          ],
        },
        ...oat.variantGroups,
      ],
    };
    const { dialog } = await openProduct({ ...base, products: [addonsFirst, ...rest] }, /Oat Latte/i);
    const addons = within(dialog).getByRole('button', { name: /^Add-ons/ });
    const tiles = [...within(dialog).getAllByRole('radio'), within(dialog).getByRole('button', { name: /Extra Shot/i })];
    for (const tile of tiles) {
      expect(tile.compareDocumentPosition(addons) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('blocks adding while a required group is all sold out', async () => {
    const base = makeSampleMenu();
    const [oat, ...rest] = base.products;
    const soldOutTemp = {
      ...oat,
      variantGroups: oat.variantGroups.map((group) =>
        group.id === 'vg-temp'
          ? { ...group, variants: group.variants.map((v) => ({ ...v, isAvailable: false })) }
          : group,
      ),
    };
    const { dialog } = await openProduct({ ...base, products: [soldOutTemp, ...rest] }, /Oat Latte/i);
    for (const tile of within(dialog).getAllByRole('radio')) {
      expect(tile).toBeDisabled();
      expect(tile).not.toHaveAttribute('tabindex', '0');
    }
    expect(within(dialog).getByRole('button', { name: 'Choose Suhu first' })).toBeDisabled();
  });

  it('locks Ice level to No ice while Hot is picked', async () => {
    const base = makeSampleMenu();
    const [oat, ...rest] = base.products;
    const opt = (id: string, name: string, presetKey: string, sortOrder: number) => ({
      id,
      name,
      presetKey: presetKey as 'ICED',
      priceDeltaRp: 0,
      isDefault: sortOrder === 1,
      sortOrder,
      isAvailable: true,
    });
    const drink = {
      ...oat,
      variantGroups: [
        {
          id: 'vg-temp',
          name: 'Temperature',
          preset: 'TEMPERATURE' as const,
          isRequired: true,
          isMultiSelect: false,
          sortOrder: 1,
          variants: [opt('v-iced', 'Iced', 'ICED', 1), opt('v-hot', 'Hot', 'HOT', 2)],
        },
        {
          id: 'vg-ice',
          name: 'Ice level',
          preset: 'ICE_LEVEL' as const,
          isRequired: true,
          isMultiSelect: false,
          sortOrder: 2,
          variants: [
            opt('v-normal', 'Ice 100%', 'NORMAL', 1),
            opt('v-less', 'Ice 50%', 'LESS', 2),
            opt('v-none', 'Ice 0%', 'NONE', 3),
          ],
        },
      ],
    };
    const { user, dialog } = await openProduct({ ...base, products: [drink, ...rest] }, /Oat Latte/i);
    const ice = within(dialog).getByRole('radiogroup', { name: 'Ice level' });

    await user.click(within(dialog).getByRole('radio', { name: 'Hot' }));
    expect(within(ice).getByRole('radio', { name: '0% None' })).toHaveAttribute('aria-checked', 'true');
    expect(within(ice).getByRole('radio', { name: '100% Normal' })).toBeDisabled();
    expect(ice).toHaveAccessibleDescription('No ice with Hot');

    await user.click(within(dialog).getByRole('radio', { name: 'Iced' }));
    expect(within(ice).getByRole('radio', { name: '100% Normal' })).toHaveAttribute('aria-checked', 'true');
  });

  it('has only the typed note, no quick-note pills', async () => {
    const { dialog } = await openProduct(makeSampleMenu(), /Oat Latte/i);
    expect(within(dialog).getByLabelText('Extra note (optional)')).toBeInTheDocument();
    expect(within(dialog).queryByText('Notes')).not.toBeInTheDocument();
    for (const pill of ['Less sugar', 'Less ice', 'Extra hot']) {
      expect(within(dialog).queryByRole('button', { name: pill })).not.toBeInTheDocument();
    }
  });

  it('draws combo component groups with the same tiles', async () => {
    const base = makeSampleMenu();
    const combo = {
      ...base.products[1],
      id: 'prod-combo',
      sku: 'PKT-01',
      name: 'Paket Pagi',
      productType: 'COMBO' as const,
      isAvailable: true,
      priceRp: 50000,
      comboItems: [
        {
          productId: 'prod-oat',
          componentName: 'Oat Latte',
          componentStation: 'BAR' as const,
          qty: 1,
          allowVariantSelection: true,
          sortOrder: 1,
        },
      ],
    };
    const { dialog } = await openProduct({ ...base, products: [...base.products, combo] }, /Paket Pagi/i);
    const temp = within(dialog).getByRole('radiogroup', { name: 'Suhu' });
    for (const tile of within(temp).getAllByRole('radio')) {
      expect(tile.className).toContain('min-h-[48px]');
    }
  });
});
