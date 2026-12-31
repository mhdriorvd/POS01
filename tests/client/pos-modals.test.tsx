import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { openDB } from 'idb';
import { MemoryRouter } from 'react-router-dom';
import { expectNoBorderedControls } from './helpers/themeGuards';
import {
  CheckoutModal,
  type CheckoutModalProps,
  listPaymentMethods,
  OFFLINE_BLOCKED_METHODS,
  PAYMENT_METHOD_LABELS,
  resolveDefaultPaymentMethod,
} from '../../src/client/features/pos/CheckoutModal';
import type { PaymentMethod } from '../../src/shared/types';
import { CustomItemModal } from '../../src/client/features/pos/CustomItemModal';
import { DraftsModal } from '../../src/client/features/pos/DraftsModal';
import { OfflineQueueModal } from '../../src/client/features/pos/OfflineQueueModal';
import { PosInlineModals } from '../../src/client/features/pos/PosInlineModals';
import { PosWorkspace, syncOfflineOutboxBatched } from '../../src/client/features/pos/PosPage';
import { ShiftModal } from '../../src/client/features/pos/ShiftModal';
import { SwitchPinModal } from '../../src/client/features/pos/SwitchPinModal';
import { StandPickerModal } from '../../src/client/features/pos/StandPickerModal';
import { OptionsPanel } from '../../src/client/features/pos/OptionsPanel';
import { MODAL_BASE_Z_INDEX, Modal } from '../../src/client/components/ui/Modal';
import { VoidRefundModal } from '../../src/client/features/pos/VoidRefundModal';
import type { NormalizedPosProduct } from '../../src/client/features/pos/CatalogPanel';
import type { PosCartItem } from '../../src/client/features/pos/CartPanel';
import type { AndroidHardwareBridge } from '../../src/client/lib/hardware/androidBridge';
import {
  ApiError,
  authApi,
  catalogApi,
  ordersApi,
  type CouponDto,
  type OrderRecordDto,
  type ShiftDto,
  type ShiftSummaryDto,
  type TableDto,
} from '../../src/client/lib/api';
import {
  clearOfflineDb,
  enqueueOfflineOrder,
  getPendingOfflineOrders,
  OFFLINE_ALLOWED_PAYMENT_METHODS,
} from '../../src/client/lib/offlineDb';

const sampleTables: TableDto[] = [
  {
    id: 't1',
    outletId: 'outlet-1',
    area: 'Indoor',
    code: 'M01',
    label: 'Meja 01',
    qrToken: 'tok-1',
    isActive: true,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
  {
    id: 't2',
    outletId: 'outlet-1',
    area: 'Indoor',
    code: 'M02',
    label: 'Meja 02',
    qrToken: 'tok-2',
    isActive: true,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
  {
    id: 't3',
    outletId: 'outlet-1',
    area: 'Outdoor',
    code: 'T01',
    label: 'Teras 01',
    qrToken: 'tok-3',
    isActive: true,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
];

/** Dine-in checkout needs a stand number. */
function pickStandFromCart(stand: number) {
  fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
  const standDialog = screen.getByRole('dialog', { name: 'Choose stand number' });
  fireEvent.click(within(standDialog).getByRole('button', { name: `Stand ${stand}` }));
}

const sampleDrinkProduct: NormalizedPosProduct = {
  id: 'p-latte',
  categoryId: 'c1',
  sku: 'LAT-01',
  barcode: null,
  name: 'Caffe Latte',
  description: 'Espresso dan susu',
  imageUrl: null,
  productType: 'REGULAR',
  station: 'BAR',
  priceRp: 28000,
  isAvailable: true,
  manualAvailableOverride: false,
  highlight: null,
  unavailableVariantIds: ['v-oat'],
  channelPrices: { GOFOOD: 34000 },
  channelOverrides: {},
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
          id: 'v-oat',
          name: 'Oat Milk',
          priceDeltaRp: 6000,
          isDefault: false,
          sortOrder: 2,
          isActive: true,
          isAvailable: false,
          rules: [],
        },
        {
          id: 'v-soy',
          name: 'Soy Milk',
          priceDeltaRp: 4000,
          isDefault: false,
          sortOrder: 3,
          isActive: true,
          isAvailable: true,
          rules: [],
        },
      ],
    },
    {
      id: 'vg-top',
      name: 'Topping',
      isRequired: false,
      isMultiSelect: true,
      sortOrder: 2,
      variants: [
        {
          id: 'v-shot',
          name: 'Extra Shot',
          priceDeltaRp: 5000,
          isDefault: false,
          sortOrder: 1,
          isActive: true,
          isAvailable: true,
          rules: [],
        },
      ],
    },
  ],
  comboItems: [],
  sortOrder: 1,
};

const sampleSnackProduct: NormalizedPosProduct = {
  id: 'p-roti',
  categoryId: 'c2',
  sku: 'ROT-01',
  barcode: null,
  name: 'Roti Bakar',
  description: 'Roti panggang',
  imageUrl: null,
  productType: 'REGULAR',
  station: 'KITCHEN',
  priceRp: 18000,
  isAvailable: true,
  manualAvailableOverride: false,
  highlight: null,
  unavailableVariantIds: [],
  channelPrices: {},
  channelOverrides: {},
  variantGroups: [],
  comboItems: [],
  sortOrder: 2,
};

const sampleComboProduct: NormalizedPosProduct = {
  id: 'p-combo',
  categoryId: 'c1',
  sku: 'CMB-01',
  barcode: null,
  name: 'Paket Pagi',
  description: '2 Latte + 1 Roti Bakar',
  imageUrl: null,
  productType: 'COMBO',
  station: 'NONE',
  priceRp: 60000,
  isAvailable: true,
  manualAvailableOverride: false,
  highlight: null,
  unavailableVariantIds: [],
  channelPrices: {},
  channelOverrides: {},
  variantGroups: [],
  comboItems: [
    {
      productId: 'p-latte',
      componentName: 'Caffe Latte',
      componentStation: 'BAR',
      qty: 2,
      allowVariantSelection: true,
      sortOrder: 1,
    },
    {
      productId: 'p-roti',
      componentName: 'Roti Bakar',
      componentStation: 'KITCHEN',
      qty: 1,
      allowVariantSelection: false,
      sortOrder: 2,
    },
  ],
  sortOrder: 3,
};

const sampleActiveShift: ShiftDto = {
  id: 'shift-1',
  outletId: 'outlet-1',
  openedByUserId: 'u1',
  closedByUserId: null,
  openingCashRp: 300000,
  expectedCashRp: null,
  actualCashRp: null,
  varianceRp: null,
  notes: '',
  status: 'OPEN',
  openedAt: '2026-12-23T01:00:00.000Z',
  closedAt: null,
};

const sampleShiftSummary: ShiftSummaryDto = {
  ...sampleActiveShift,
  cashSalesRp: 150000,
  cashInRp: 50000,
  cashOutRp: 20000,
  cashRefundsRp: 10000,
  expectedCashRp: 470000,
  openedByName: 'Budi',
  closedByName: null,
};

const sampleDraft: OrderRecordDto = {
  id: 'draft-1',
  outletId: 'outlet-1',
  orderNumber: '#D-001',
  offlineClientId: null,
  source: 'POS',
  orderType: 'DINE_IN',
  deliveryChannel: null,
  externalOrderRef: null,
  tableId: 't1',
  standNumber: null,
  shiftId: null,
  cashierId: 'u1',
  customerName: 'Rina',
  queueNumber: null,
  status: 'DRAFT',
  subtotalRp: 28000,
  discountRp: 0,
  couponId: null,
  serviceChargePct: 5,
  serviceChargeRp: 1400,
  taxPct: 10,
  taxRp: 2940,
  totalRp: 32340,
  platformCommissionPct: 0,
  platformCommissionRp: 0,
  notes: 'Jangan lupa tisu',
  paidAt: null,
  completedAt: null,
  createdAt: '2026-12-23T02:00:00.000Z',
  updatedAt: '2026-12-23T02:05:00.000Z',
  items: [
    {
      id: 'di-1',
      orderId: 'draft-1',
      productId: 'p-latte',
      comboParentItemId: null,
      isCustom: false,
      productName: 'Caffe Latte',
      station: 'BAR',
      qty: 1,
      unitPriceRp: 28000,
      variantTotalDeltaRp: 0,
      lineTotalRp: 28000,
      notes: 'Less sugar',
      variants: [
        {
          id: 'div-1',
          variantId: 'v-fresh',
          groupName: 'Pilihan Susu',
          name: 'Fresh Milk',
          priceDeltaRp: 0,
        },
      ],
    },
  ],
  payments: [],
  refund: null,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POS CheckoutModal & VoidRefundModal', () => {
  it('computes Uang pas + quick cash tender buttons and displays exact change', () => {
    const onConfirm = vi.fn();
    render(
      <CheckoutModal
        open
        totalRp={124950}
        orderType="DINE_IN"
        isOnline
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByRole('button', { name: /Exact/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rp130.000' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rp200.000' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Rp150.000' }));
    expect(screen.getByText('Rp25.050')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Complete payment/i }));
    expect(onConfirm).toHaveBeenCalledWith([
      { method: 'CASH', amountRp: 124950, tenderRp: 150000 },
    ]);
  });

  it('marks the selected payment method with a ring in its own colour and keeps the modal borderless', () => {
    render(
      <CheckoutModal
        open
        totalRp={124950}
        orderType="DINE_IN"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    const cash = screen.getByRole('button', { name: /^Cash$/i });
    expect(cash.className).toContain('border-[var(--color-pay-cash-ring)]');
    const card = screen.getByRole('button', { name: /Debit\/credit card/i });
    expect(card.className).toContain('border-transparent');
    expect(card.className).not.toContain('border-[var(--color-pay-card-ring)]');
    expect(screen.getByRole('button', { name: /Complete payment/i }).className).toContain(
      'bg-[var(--color-pay-confirm)]',
    );
    expectNoBorderedControls(screen.getByRole('dialog'));
  });

  it('shows change due and the Rp0 notice as status green, and quick amounts as soft fills', () => {
    const { rerender } = render(
      <CheckoutModal
        open
        totalRp={124950}
        orderType="DINE_IN"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    // Cash received starts at the exact amount, so Exact starts marked; the others are soft fills.
    expect(screen.getByRole('button', { name: /Exact/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Rp130.000' }).className).toContain(
      'bg-[var(--color-surface-subtle)]',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rp150.000' }));
    const change = screen.getByText('Rp25.050');
    expect(change.className).toContain('text-[var(--color-status-online-text)]');
    expect(change.className).not.toContain('accent');
    fireEvent.click(screen.getByRole('button', { name: 'Rp130.000' }));
    expect(screen.getByText('Rp5.050').className).toContain('text-[var(--color-status-online-text)]');

    rerender(
      <CheckoutModal
        open
        totalRp={0}
        orderType="DINE_IN"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    const notice = screen.getByText(/Total is Rp0\. No payment needed/i).parentElement as HTMLElement;
    expect(notice.className).toContain('bg-[var(--color-status-online-bg)]');
    expect(notice.className).toContain('border-[var(--color-status-online-dot)]');
    expect(notice.className).toContain('text-[var(--color-status-online-text)]');
    expect(notice.className).not.toContain('accent');
  });

  it('supports split payment up to 2 tenders and rejects mismatched total', () => {
    const onConfirm = vi.fn();
    render(
      <CheckoutModal
        open
        totalRp={100000}
        orderType="DINE_IN"
        isOnline
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));

    fireEvent.change(screen.getByLabelText('Method 1 amount (Rp)'), {
      target: { value: '60000' },
    });
    fireEvent.change(screen.getByLabelText('Method 2 amount (Rp)'), {
      target: { value: '30000' },
    });

    expect(screen.getByRole('alert')).toHaveTextContent(/must add up to/i);
    expect(screen.getByRole('button', { name: /Complete payment/i })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Method 2 amount (Rp)'), {
      target: { value: '40000' },
    });
    fireEvent.change(screen.getByLabelText('Payment method 2'), {
      target: { value: 'CARD' },
    });
    fireEvent.change(screen.getByLabelText('Method 2 EDC reference no.'), {
      target: { value: 'EDC-99' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Complete payment/i }));
    expect(onConfirm).toHaveBeenCalledWith([
      { method: 'CASH', amountRp: 60000, tenderRp: 60000 },
      { method: 'CARD', amountRp: 40000, referenceNo: 'EDC-99' },
    ]);
  });

  it('offers Cash, QRIS and Card at the counter, and only the channel settlement, Cash and QRIS on a delivery order', () => {
    expect(listPaymentMethods('DINE_IN')).toEqual(['CASH', 'QRIS_POS', 'CARD']);
    expect(listPaymentMethods('TAKEAWAY', 'GOFOOD')).toEqual(['CASH', 'QRIS_POS', 'CARD']);
    // The driver pays in the app, in cash or by QRIS: no card on a delivery order.
    expect(listPaymentMethods('DELIVERY', 'GOFOOD')).toEqual(['GOFOOD_SETTLEMENT', 'CASH', 'QRIS_POS']);
    expect(listPaymentMethods('DELIVERY', 'GRABFOOD')).toEqual(['GRABFOOD_SETTLEMENT', 'CASH', 'QRIS_POS']);
    expect(listPaymentMethods('DELIVERY', 'SHOPEEFOOD')).toEqual([
      'SHOPEEFOOD_SETTLEMENT',
      'CASH',
      'QRIS_POS',
    ]);
    // The cafe's own courier has no delivery app to settle with, and until a channel is chosen
    // there is no settlement to put first either: Cash and QRIS.
    expect(listPaymentMethods('DELIVERY', 'CAFE_COURIER')).toEqual(['CASH', 'QRIS_POS']);
    expect(listPaymentMethods('DELIVERY', null)).toEqual(['CASH', 'QRIS_POS']);
    expect(resolveDefaultPaymentMethod('DELIVERY', 'CAFE_COURIER')).toBe('CASH');

    expect(resolveDefaultPaymentMethod('DINE_IN')).toBe('CASH');
    expect(resolveDefaultPaymentMethod('DELIVERY', 'GOFOOD')).toBe('GOFOOD_SETTLEMENT');
    expect(resolveDefaultPaymentMethod('DELIVERY', null)).toBe('CASH');
    for (const channel of ['GOFOOD', 'GRABFOOD', 'SHOPEEFOOD'] as const) {
      expect(listPaymentMethods('DELIVERY', channel)).not.toContain('TRANSFER');
    }
  });

  it('lists only Cash, QRIS and Card on a dine-in order and disables QRIS when offline', () => {
    const { rerender } = render(
      <CheckoutModal
        open
        totalRp={50000}
        orderType="DINE_IN"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const methodButtons = () =>
      within(screen.getByText('Payment method').parentElement as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent);
    // The tile shows the short label; its accessible name stays the full one.
    expect(methodButtons()).toEqual(['Cash', 'QRIS', 'Card']);
    expect(screen.queryByRole('button', { name: /Bank transfer/i })).not.toBeInTheDocument();

    rerender(
      <CheckoutModal
        open
        totalRp={50000}
        orderType="DINE_IN"
        isOnline={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /Static QRIS/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Cash$/i })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /Debit\/credit card/i })).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: /Bank transfer/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Offline mode is on/i)).toBeInTheDocument();
  });

  it('lists the channel settlement with Cash and QRIS on a GoFood order, and no card or other settlement', () => {
    render(
      <CheckoutModal
        open
        totalRp={65000}
        orderType="DELIVERY"
        deliveryChannel="GOFOOD"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const methodButtons = within(screen.getByText('Payment method').parentElement as HTMLElement)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(methodButtons).toEqual(['GoFood', 'Cash', 'QRIS']);
    expect(screen.getByRole('button', { name: /GoFood settlement/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /Debit\/credit card/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /GrabFood/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ShopeeFood/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bank transfer/i })).not.toBeInTheDocument();
  });

  it('lists only Cash and QRIS on a cafe courier delivery, Cash selected, and blocks QRIS offline', () => {
    const { rerender } = render(
      <CheckoutModal
        open
        totalRp={65000}
        orderType="DELIVERY"
        deliveryChannel="CAFE_COURIER"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const methodButtons = () =>
      within(screen.getByText('Payment method').parentElement as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent);
    expect(methodButtons()).toEqual(['Cash', 'QRIS']);
    expect(screen.getByRole('button', { name: /^Cash$/i })).toHaveAttribute('aria-pressed', 'true');

    rerender(
      <CheckoutModal
        open
        totalRp={65000}
        orderType="DELIVERY"
        deliveryChannel="CAFE_COURIER"
        isOnline={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /Static QRIS/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Cash$/i })).toBeEnabled();
  });

  it('offers the split legs only the methods of the order, so a delivery leg never starts on Card', () => {
    const optionValues = (select: HTMLElement) =>
      Array.from((select as HTMLSelectElement).options).map((option) => option.value);
    const { unmount } = render(
      <CheckoutModal
        open
        totalRp={60000}
        orderType="DELIVERY"
        deliveryChannel="GOFOOD"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));
    for (const label of ['Payment method 1', 'Payment method 2']) {
      expect(optionValues(screen.getByLabelText(label)), label).toEqual([
        'GOFOOD_SETTLEMENT',
        'CASH',
        'QRIS_POS',
      ]);
    }
    expect(screen.getByLabelText('Payment method 1')).toHaveValue('GOFOOD_SETTLEMENT');
    expect(screen.getByLabelText('Payment method 2')).toHaveValue('CASH');
    unmount();

    // A cafe courier order: Cash, then QRIS.
    render(
      <CheckoutModal
        open
        totalRp={60000}
        orderType="DELIVERY"
        deliveryChannel="CAFE_COURIER"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));
    expect(optionValues(screen.getByLabelText('Payment method 2'))).toEqual(['CASH', 'QRIS_POS']);
    expect(screen.getByLabelText('Payment method 1')).toHaveValue('CASH');
    expect(screen.getByLabelText('Payment method 2')).toHaveValue('QRIS_POS');
  });

  it('names in the offline notice only the methods the order still takes offline', () => {
    const notice = (orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY', deliveryChannel: 'GOFOOD' | 'CAFE_COURIER' | null) => {
      const { unmount } = render(
        <CheckoutModal
          open
          totalRp={50000}
          orderType={orderType}
          deliveryChannel={deliveryChannel}
          isOnline={false}
          onClose={vi.fn()}
          onConfirm={vi.fn()}
        />,
      );
      const text = screen.getByText(/Offline mode is on/i).textContent;
      unmount();
      return text;
    };

    expect(notice('DINE_IN', null)).toBe(
      'Offline mode is on. Only cash and card/EDC are available. The order is saved to the local queue.',
    );
    expect(notice('TAKEAWAY', null)).toBe(
      'Offline mode is on. Only cash and card/EDC are available. The order is saved to the local queue.',
    );
    // A delivery order takes no card: the app settlement and cash, or cash alone.
    expect(notice('DELIVERY', 'GOFOOD')).toBe(
      'Offline mode is on. Only GoFood settlement and cash are available. The order is saved to the local queue.',
    );
    expect(notice('DELIVERY', 'CAFE_COURIER')).toBe(
      'Offline mode is on. Only cash is available. The order is saved to the local queue.',
    );
    expect(notice('DELIVERY', null)).toBe(
      'Offline mode is on. Only cash is available. The order is saved to the local queue.',
    );
  });

  it('starts split leg 2 offline on a method that works offline, so no error shows before the cashier types', () => {
    for (const deliveryChannel of ['CAFE_COURIER', null] as const) {
      const { unmount } = render(
        <CheckoutModal
          open
          totalRp={60000}
          orderType="DELIVERY"
          deliveryChannel={deliveryChannel}
          isOnline={false}
          onClose={vi.fn()}
          onConfirm={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));
      // QRIS is the only other method and it needs a connection, so leg 2 starts on Cash too.
      expect(screen.getByLabelText('Payment method 1'), String(deliveryChannel)).toHaveValue('CASH');
      expect(screen.getByLabelText('Payment method 2'), String(deliveryChannel)).toHaveValue('CASH');
      expect(screen.queryByText("QRIS isn't available offline.")).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Complete payment/i })).toBeEnabled();
      unmount();
    }

    // GoFood offline: the settlement, then Cash.
    render(
      <CheckoutModal
        open
        totalRp={60000}
        orderType="DELIVERY"
        deliveryChannel="GOFOOD"
        isOnline={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));
    expect(screen.getByLabelText('Payment method 1')).toHaveValue('GOFOOD_SETTLEMENT');
    expect(screen.getByLabelText('Payment method 2')).toHaveValue('CASH');
  });

  it('keeps the split legs when the connection drops while the modal is open', () => {
    const props = {
      open: true,
      totalRp: 60000,
      orderType: 'DELIVERY' as const,
      deliveryChannel: 'CAFE_COURIER' as const,
      onClose: vi.fn(),
      onConfirm: vi.fn(),
    };
    const { rerender } = render(<CheckoutModal {...props} isOnline />);
    fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));
    fireEvent.change(screen.getByLabelText('Method 1 amount (Rp)'), { target: { value: '40000' } });
    expect(screen.getByLabelText('Payment method 2')).toHaveValue('QRIS_POS');

    // The connection is read when the modal opens, not tracked: what the cashier typed stays.
    rerender(<CheckoutModal {...props} isOnline={false} />);
    expect(screen.getByLabelText('Method 1 amount (Rp)')).toHaveValue('40000');
    expect(screen.getByLabelText('Payment method 2')).toHaveValue('QRIS_POS');
  });

  it('blocks offline exactly the methods the offline queue refuses, Transfer included', () => {
    for (const method of Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]) {
      expect(OFFLINE_BLOCKED_METHODS.has(method), method).toBe(
        !OFFLINE_ALLOWED_PAYMENT_METHODS.has(method),
      );
    }
    expect(OFFLINE_BLOCKED_METHODS.has('TRANSFER')).toBe(true);
    // Transfer stays out of every cashier list all the same.
    for (const [orderType, channel] of [
      ['DINE_IN', null],
      ['TAKEAWAY', null],
      ['DELIVERY', 'GOFOOD'],
      ['DELIVERY', 'CAFE_COURIER'],
    ] as const) {
      expect(listPaymentMethods(orderType, channel)).not.toContain('TRANSFER');
    }
  });

  it('opens on the order default when the initial method is no longer offered', () => {
    render(
      <CheckoutModal
        open
        totalRp={50000}
        orderType="DINE_IN"
        initialMethod="TRANSFER"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /^Cash$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /Bank transfer/i })).not.toBeInTheDocument();
  });

  it('auto-selects GOFOOD_SETTLEMENT for GoFood delivery orders', () => {
    const onConfirm = vi.fn();
    render(
      <CheckoutModal
        open
        totalRp={65000}
        orderType="DELIVERY"
        deliveryChannel="GOFOOD"
        isOnline={false}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByRole('button', { name: /GoFood settlement/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: /Complete payment/i }));
    expect(onConfirm).toHaveBeenCalledWith([
      { method: 'GOFOOD_SETTLEMENT', amountRp: 65000 },
    ]);
  });

  it('opens CheckoutModal on the initial method', () => {
    const { unmount } = render(
      <CheckoutModal
        open
        totalRp={50000}
        orderType="TAKEAWAY"
        initialMethod="CARD"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /Debit\/credit card/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: /^Cash$/i })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText(/EDC reference number/i)).toBeInTheDocument();

    // The offline fallback to Cash still applies to a blocked method.
    unmount();
    render(
      <CheckoutModal
        open
        totalRp={50000}
        orderType="TAKEAWAY"
        initialMethod="QRIS_POS"
        isOnline={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /^Cash$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Static QRIS/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('keeps what was typed when the initial method changes and the connection drops while the modal is open', () => {
    const { rerender } = render(
      <CheckoutModal
        open
        totalRp={50000}
        orderType="TAKEAWAY"
        initialMethod="CARD"
        isOnline
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText(/EDC reference number/i), { target: { value: 'EDC-7' } });
    rerender(
      <CheckoutModal
        open
        totalRp={50000}
        orderType="TAKEAWAY"
        initialMethod="CASH"
        isOnline={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(/EDC reference number/i)).toHaveValue('EDC-7');
    expect(screen.getByRole('button', { name: /Debit\/credit card/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('handles Rp0 coupon-discounted orders by submitting an empty payments array', () => {
    const onConfirm = vi.fn();
    render(
      <CheckoutModal
        open
        totalRp={0}
        orderType="TAKEAWAY"
        isOnline
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText(/Total is Rp0\. No payment needed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Complete Rp0 order/i }));
    expect(onConfirm).toHaveBeenCalledWith([]);
  });

  describe('the Order payment layout', () => {
    const renderPayment = (props: Partial<CheckoutModalProps> = {}) => {
      const onConfirm = vi.fn();
      const view = render(
        <CheckoutModal
          open
          totalRp={39270}
          orderType="DINE_IN"
          isOnline
          onClose={vi.fn()}
          onConfirm={onConfirm}
          {...props}
        />,
      );
      return { onConfirm, ...view };
    };
    const dialogParts = () => {
      const dialog = screen.getByRole('dialog');
      return {
        dialog,
        body: dialog.querySelector('.overflow-y-auto') as HTMLElement,
        footer: dialog.lastElementChild as HTMLElement,
      };
    };
    const methodTiles = () =>
      within(screen.getByText('Payment method').parentElement as HTMLElement).getAllByRole('button');
    // jsdom writes the 0 of minmax(0, 1fr) back as 0px; a browser keeps it.
    const columnsOf = (count: number) => new RegExp(`^repeat\\(${count}, minmax\\(0(px)?, 1fr\\)\\)$`);

    it("shows the cafe's QRIS with the amount to pay as soon as QRIS is chosen", () => {
      renderPayment({ qrisImageUrl: '/api/settings/qris-photos/abc.png' });
      expect(screen.queryByRole('img', { name: 'Cafe QRIS' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Static QRIS' }));
      const qris = screen.getByRole('img', { name: 'Cafe QRIS' });
      expect(qris).toHaveAttribute('src', '/api/settings/qris-photos/abc.png');
      const panel = screen.getByRole('group', { name: 'Scan to pay' });
      expect(panel).toContainElement(qris);
      expect(within(panel).getByText('Rp39.270')).toHaveClass('text-display');
      expect(screen.getByText('Press complete only after the customer has paid.')).toBeInTheDocument();

      // Like cash, QRIS takes the wide popup: methods on the left, the QRIS alone on the right,
      // so the code is seen whole without scrolling.
      expect(dialogParts().dialog.className).toContain('max-w-3xl');
      const columns = Array.from(
        (screen.getByText('Payment method').closest('.md\\:grid-cols-2') as HTMLElement).children,
      ) as HTMLElement[];
      expect(columns).toHaveLength(2);
      expect(within(columns[0]).getByText('Payment method')).toBeInTheDocument();
      expect(columns[1]).toBe(panel);
    });

    it('opens straight on the QRIS when the order opens on QRIS', () => {
      renderPayment({ qrisImageUrl: '/demo/qris-sample.png', initialMethod: 'QRIS_POS' });
      expect(screen.getByRole('img', { name: 'Cafe QRIS' })).toHaveAttribute('src', '/demo/qris-sample.png');
    });

    it('says where to add the QRIS when the cafe has none, or when the image fails to load', () => {
      const { unmount } = renderPayment({ initialMethod: 'QRIS_POS' });
      expect(screen.queryByRole('img', { name: 'Cafe QRIS' })).not.toBeInTheDocument();
      expect(
        screen.getByText("No QRIS image yet. The owner can upload the cafe's QRIS in Settings."),
      ).toBeInTheDocument();
      unmount();

      renderPayment({ initialMethod: 'QRIS_POS', qrisImageUrl: '/api/settings/qris-photos/gone.png' });
      fireEvent.error(screen.getByRole('img', { name: 'Cafe QRIS' }));
      expect(screen.queryByRole('img', { name: 'Cafe QRIS' })).not.toBeInTheDocument();
      expect(
        screen.getByText("The QRIS image couldn't be loaded. Check it in Settings."),
      ).toBeInTheDocument();
    });

    it('keeps the pay button in the footer, after Cancel and across the rest of the row, never in the scrolling body', () => {
      const payInFooter = () => {
        const { body, footer } = dialogParts();
        const pay = within(footer).getByRole('button', { name: 'Complete payment • Rp39.270' });
        expect(body).not.toContainElement(pay);
        expect(within(body).queryByRole('button', { name: /^Complete payment/ })).not.toBeInTheDocument();
        expect(within(footer).getAllByRole('button').map((button) => button.textContent)).toEqual([
          'Cancel',
          'Complete payment • Rp39.270',
        ]);
        // Cancel is neutral: it only closes the popup, and red stays QRIS's colour (owner's call
        // 2027-01-01, after Cancel was red for a while the same day).
        const cancel = within(footer).getByRole('button', { name: 'Cancel' });
        expect(cancel.className).toContain('bg-[var(--color-surface-subtle)]');
        expect(cancel.className).not.toContain('destructive');
        // As tall as Complete payment, so the two footer buttons line up.
        expect(cancel.className).toContain('min-h-[56px]');
        // Complete payment is the dark green button; the cart's Pay that opens the popup is brown
        // (owner's call 2027-01-01).
        expect(pay.className).toContain('bg-[var(--color-pay-confirm)]');
        expect(pay.className).toContain('bg-[image:var(--gradient-pay-confirm)]');
        expect(pay.className).not.toContain('bg-[var(--color-accent)]');
        expect(pay.className).toContain('min-h-[56px]');
        expect(pay.className).toContain('flex-1');
        return pay;
      };

      // Single cash: the pay button used to sit under the keypad, inside the scrolling body.
      const cash = renderPayment();
      payInFooter();
      cash.unmount();

      // Single non-cash.
      const card = renderPayment({ initialMethod: 'CARD' });
      payInFooter();
      card.unmount();

      // Split.
      renderPayment();
      fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));
      payInFooter();
    });

    it('labels the pay button with the total, the submitting state and the Rp0 case, and keeps the canSubmit rule', () => {
      const { onConfirm, rerender } = renderPayment();
      const footerPay = () => within(dialogParts().footer).getByRole('button', { name: /^Complete|^Processing/ });
      expect(footerPay()).toBeEnabled();

      // Cash received is short: same rule as before, the button is off and the label keeps the amount.
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Cash received is short by Rp39.270.');
      expect(footerPay()).toBeDisabled();
      expect(footerPay()).toHaveTextContent('Complete payment • Rp39.270');
      fireEvent.click(footerPay());
      expect(onConfirm).not.toHaveBeenCalled();

      rerender(
        <CheckoutModal
          open
          totalRp={39270}
          orderType="DINE_IN"
          isOnline
          submitting
          onClose={vi.fn()}
          onConfirm={onConfirm}
        />,
      );
      expect(footerPay()).toHaveTextContent('Processing payment...');
      expect(footerPay()).toBeDisabled();

      rerender(
        <CheckoutModal open totalRp={0} orderType="DINE_IN" isOnline onClose={vi.fn()} onConfirm={onConfirm} />,
      );
      expect(footerPay()).toHaveTextContent('Complete Rp0 order');
      expect(footerPay()).toBeEnabled();
    });

    it('labels the split pay button with the total too, and keeps it off until the legs add up', () => {
      const { onConfirm } = renderPayment();
      fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));
      const pay = within(dialogParts().footer).getByRole('button', { name: /^Complete payment/ });
      expect(pay).toHaveTextContent('Complete payment • Rp39.270');
      expect(pay).toBeEnabled();

      fireEvent.change(screen.getByLabelText('Method 1 amount (Rp)'), { target: { value: '10000' } });
      expect(pay).toBeDisabled();
      fireEvent.click(pay);
      expect(onConfirm).not.toHaveBeenCalled();

      fireEvent.click(screen.getAllByRole('button', { name: 'Fill remaining' })[0]);
      expect(pay).toBeEnabled();
      fireEvent.click(pay);
      expect(onConfirm).toHaveBeenCalledWith([
        { method: 'CASH', amountRp: 19635, tenderRp: 19635 },
        { method: 'CARD', amountRp: 19635 },
      ]);
    });

    it('gives the checkout keypad no submit key, while other keypads keep theirs', () => {
      renderPayment();
      const pad = screen.getByRole('group', { name: 'Number pad' });
      // Digits 1 to 9, Clear, 0 and Delete: nothing else.
      expect(within(pad).getAllByRole('button')).toHaveLength(12);
      expect(within(pad).queryByRole('button', { name: /Complete payment/i })).not.toBeInTheDocument();
      expect(within(pad).queryByRole('button', { name: /Apply/i })).not.toBeInTheDocument();
      // Typing still sets the cash received.
      fireEvent.click(within(pad).getByRole('button', { name: 'Clear' }));
      for (const key of ['5', '0', '0', '0', '0']) {
        fireEvent.click(within(pad).getByRole('button', { name: key }));
      }
      expect(within(screen.getByText('Cash received').parentElement as HTMLElement).getByText('Rp50.000')).toBeInTheDocument();
      cleanup();

      render(
        <CustomItemModal
          open
          initialItem={{ name: 'Sirup', unitPriceRp: 5000, station: 'BAR', notes: '' }}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />,
      );
      expect(
        within(screen.getByRole('group', { name: 'Number pad' })).getByRole('button', {
          name: 'Save custom item',
        }),
      ).toBeInTheDocument();
    });

    it('draws each method as a tile on one row: icon on top, the short label under it, the full name as its accessible name', () => {
      renderPayment();
      const tiles = methodTiles();
      expect(tiles.map((tile) => tile.textContent)).toEqual(['Cash', 'QRIS', 'Card']);
      expect(tiles.map((tile) => tile.getAttribute('aria-label'))).toEqual([
        'Cash',
        'Static QRIS',
        'Debit/credit card',
      ]);
      // The full names still resolve, and the full name contains what the tile shows.
      expect(screen.getByRole('button', { name: 'Static QRIS' })).toHaveTextContent('QRIS');
      expect(screen.getByRole('button', { name: 'Debit/credit card' })).toHaveTextContent('Card');
      for (const tile of tiles) {
        expect(tile.className).toContain('min-h-[80px]');
        expect(tile.className).toContain('flex-col');
        expect(tile.className).toContain('items-center');
        expect(tile.className).toContain('text-center');
        expect(tile.className).toContain('text-body');
        expect(tile.className).toContain('font-bold');
        const icon = tile.querySelector('svg') as SVGElement;
        expect(icon).toHaveAttribute('width', '28');
        expect(icon).toHaveAttribute('aria-hidden', 'true');
      }

      // One row, as many equal columns as methods.
      const row = tiles[0].parentElement as HTMLElement;
      expect(row.className).toContain('grid');
      expect(row.style.gridTemplateColumns).toMatch(columnsOf(3));
      expect(tiles.every((tile) => tile.parentElement === row)).toBe(true);
    });

    it('shortens the delivery-app settlement tiles, and sizes the row to the methods on offer', () => {
      for (const [channel, short, full] of [
        ['GOFOOD', 'GoFood', 'GoFood settlement'],
        ['GRABFOOD', 'GrabFood', 'GrabFood settlement'],
        ['SHOPEEFOOD', 'ShopeeFood', 'ShopeeFood settlement'],
      ] as const) {
        const { unmount } = renderPayment({ orderType: 'DELIVERY', deliveryChannel: channel });
        const tiles = methodTiles();
        expect(tiles.map((tile) => tile.textContent), channel).toEqual([short, 'Cash', 'QRIS']);
        expect(tiles[0], channel).toHaveAccessibleName(full);
        expect(tiles[0], channel).toHaveAttribute('aria-pressed', 'true');
        expect((tiles[0].parentElement as HTMLElement).style.gridTemplateColumns).toMatch(columnsOf(3));
        unmount();
      }

      renderPayment({ orderType: 'DELIVERY', deliveryChannel: 'CAFE_COURIER' });
      const tiles = methodTiles();
      expect(tiles.map((tile) => tile.textContent)).toEqual(['Cash', 'QRIS']);
      expect((tiles[0].parentElement as HTMLElement).style.gridTemplateColumns).toMatch(columnsOf(2));
    });

    it('colours each tile in its method colour and rings the selected one', () => {
      // Owner's calls 2027-01-01: Cash light green, QRIS red with a black QR, Card blue.
      renderPayment({ initialMethod: 'CARD' });
      const [cash, qris, card] = methodTiles();
      expect(card.className).toContain('bg-[var(--color-pay-card-bg-active)]');
      expect(card.className).toContain('border-[var(--color-pay-card-ring)]');
      expect(card.querySelector('svg')?.getAttribute('class')).toContain('text-[var(--color-pay-card-text)]');
      expect(cash.className).toContain('bg-[var(--color-pay-cash-bg)]');
      expect(cash.className).toContain('border-transparent');
      expect(cash.querySelector('svg')?.getAttribute('class')).toContain('text-[var(--color-pay-cash-text)]');
      expect(qris.className).toContain('bg-[var(--color-pay-qris-bg)]');
      expect(qris.className).toContain('border-transparent');
      expect(qris.querySelector('svg')?.getAttribute('class')).toContain('text-[var(--color-pay-qris-icon)]');

      fireEvent.click(cash);
      expect(cash).toHaveAttribute('aria-pressed', 'true');
      expect(cash.className).toContain('border-[var(--color-pay-cash-ring)]');
      expect(cash.className).toContain('bg-[var(--color-pay-cash-bg-active)]');
      expect(card.className).toContain('border-transparent');
      expect(card.className).toContain('bg-[var(--color-pay-card-bg)]');

      fireEvent.click(qris);
      expect(qris.className).toContain('border-[var(--color-pay-qris-ring)]');
    });

    it('keeps the delivery app settlement tile neutral with the accent ring', () => {
      renderPayment({ orderType: 'DELIVERY', deliveryChannel: 'GOFOOD' });
      const [gofood] = methodTiles();
      expect(gofood).toHaveAttribute('aria-pressed', 'true');
      expect(gofood.className).toContain('border-[var(--color-accent)]');
      expect(gofood.className).toContain('bg-[var(--color-surface-active)]');
    });

    it('keeps QRIS off offline with Needs a connection under its label', () => {
      renderPayment({ isOnline: false });
      const qris = screen.getByRole('button', { name: 'Static QRIS' });
      expect(qris).toBeDisabled();
      expect(qris).toHaveTextContent('QRIS');
      expect(within(qris).getByText('Needs a connection')).toBeInTheDocument();
      // The note is not part of the name, so it is the description a screen reader announces.
      expect(qris).toHaveAccessibleDescription('Needs a connection');
      expect(qris.className).toContain('opacity-70');
      expect(screen.getByRole('button', { name: 'Cash' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Debit/credit card' })).toBeEnabled();
    });

    it('marks the quick amount that matches the cash received', () => {
      renderPayment();
      const exact = screen.getByRole('button', { name: 'Exact amount, Rp39.270' });
      const fifty = screen.getByRole('button', { name: 'Rp50.000' });
      const hundred = screen.getByRole('button', { name: 'Rp100.000' });
      // Cash received opens at the exact amount, so Exact is the marked one at first.
      expect(exact).toHaveAttribute('aria-pressed', 'true');
      for (const button of [fifty, hundred]) {
        expect(button).toHaveAttribute('aria-pressed', 'false');
        expect(button.className).toContain('border-transparent');
      }

      fireEvent.click(fifty);
      expect(fifty).toHaveAttribute('aria-pressed', 'true');
      expect(fifty.className).toContain('border-[var(--color-accent)]');
      expect(fifty.className).toContain('bg-[var(--color-surface-active)]');
      expect(exact).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(exact);
      expect(exact).toHaveAttribute('aria-pressed', 'true');
      expect(fifty).toHaveAttribute('aria-pressed', 'false');

      // Typing on the number pad to an amount that is no quick amount marks none.
      const pad = screen.getByRole('group', { name: 'Number pad' });
      fireEvent.click(within(pad).getByRole('button', { name: 'Clear' }));
      fireEvent.click(within(pad).getByRole('button', { name: '7' }));
      for (const button of [exact, fifty, hundred]) {
        expect(button).toHaveAttribute('aria-pressed', 'false');
      }
    });

    it('shows the total due as the biggest number and Split payment as a quiet toggle that still works', () => {
      renderPayment();
      const total = screen.getByText('Total due').nextElementSibling as HTMLElement;
      expect(total).toHaveTextContent('Rp39.270');
      expect(total.className).toContain('text-display');
      expect(total.className).toContain('font-extrabold');
      expect(total.className).toContain('tabular-nums');
      // Cash received and Change stay smaller than the total.
      expect(screen.getByText('Change').nextElementSibling?.className).toContain('text-heading');

      const split = screen.getByRole('button', { name: 'Split payment' });
      expect(split).toHaveAttribute('aria-pressed', 'false');
      expect(split.className).toContain('min-h-[48px]');
      // A soft fill and an icon so it reads as a button, not a label.
      expect(split.className).toMatch(/(^|\s)bg-\[var\(--color-surface-subtle\)\]/);
      expect(split.querySelector('svg')).not.toBeNull();
      expect(split.className).not.toContain('border-[var(--color-ink)]');
      expect(screen.queryByLabelText('Payment method 1')).not.toBeInTheDocument();

      fireEvent.click(split);
      expect(split).toHaveAttribute('aria-pressed', 'true');
      // The pressed state is the one it has always had, so the cashier can tell split mode is on.
      expect(split.className).toContain('border-[var(--color-ink)]');
      expect(split.className).toContain('bg-[var(--color-surface-active)]');
      expect(screen.getByLabelText('Payment method 1')).toBeInTheDocument();

      fireEvent.click(split);
      expect(split).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByLabelText('Payment method 1')).not.toBeInTheDocument();
    });

    it('reads Exact on the quick amount, names it with the amount, and sets the cash received to the total', () => {
      const { onConfirm } = renderPayment({ totalRp: 124950 });
      const exact = screen.getByRole('button', { name: 'Exact amount, Rp124.950' });
      expect(exact).toHaveTextContent(/^Exact$/);
      const other = screen.getByRole('button', { name: 'Rp130.000' });
      for (const button of [exact, other]) {
        expect(button.className).toContain('text-lead');
        expect(button.className).toContain('font-bold');
        expect(button.className).toContain('tabular-nums');
        expect(button.className).toContain('min-h-[48px]');
      }

      const received = () => screen.getByText('Cash received').parentElement as HTMLElement;
      fireEvent.click(other);
      expect(within(received()).getByText('Rp130.000')).toBeInTheDocument();
      fireEvent.click(exact);
      expect(within(received()).getByText('Rp124.950')).toBeInTheDocument();
      expect(screen.getByText('Change').nextElementSibling).toHaveTextContent('Rp0');

      fireEvent.click(within(dialogParts().footer).getByRole('button', { name: /^Complete payment/ }));
      expect(onConfirm).toHaveBeenCalledWith([{ method: 'CASH', amountRp: 124950, tenderRp: 124950 }]);
    });

    it('keeps two columns in cash mode, with the number pad on the right', () => {
      renderPayment();
      const columns = (screen.getByText('Payment method').closest('.md\\:grid-cols-2') as HTMLElement)
        .children;
      expect(columns).toHaveLength(2);
      const [left, right] = Array.from(columns) as HTMLElement[];
      expect(within(left).getByText('Payment method')).toBeInTheDocument();
      expect(within(left).getByText('Quick amounts')).toBeInTheDocument();
      expect(within(right).getByText('Cash received')).toBeInTheDocument();
      expect(within(right).getByRole('group', { name: 'Number pad' })).toBeInTheDocument();
      expect(within(right).queryByText('Quick amounts')).not.toBeInTheDocument();
      // 52px keys and an 8px gap under the cash box keep the popup unscrolled at 125% zoom.
      expect(right.className).toContain('space-y-2');
      for (const key of within(right).getByRole('group', { name: 'Number pad' }).querySelectorAll('button')) {
        expect(key.className).toContain('min-h-[52px]');
        expect(key.className).not.toContain('min-h-[56px]');
      }
    });

    it('keeps the popup the same size whichever payment method is chosen', () => {
      // The columns hold at least the height of the cash column (amount box + number pad), so
      // switching method never grows or shrinks the popup.
      const expectSameFrame = () => {
        expect(dialogParts().dialog.className).toContain('max-w-3xl');
        const grid = screen.getByText('Payment method').closest('.md\\:grid-cols-2') as HTMLElement;
        expect(grid.className).toContain('md:min-h-[21.625rem]');
        expect(grid.children).toHaveLength(2);
        return grid.children[1] as HTMLElement;
      };

      renderPayment({ qrisImageUrl: '/demo/qris-sample.png' });
      expect(within(expectSameFrame()).getByRole('group', { name: 'Number pad' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Static QRIS' }));
      expect(expectSameFrame()).toBe(screen.getByRole('group', { name: 'Scan to pay' }));

      fireEvent.click(screen.getByRole('button', { name: 'Debit/credit card' }));
      const card = expectSameFrame();
      expect(card).toBe(screen.getByRole('group', { name: 'Card payment' }));
      expect(within(card).getByText('Rp39.270')).toHaveClass('text-display');
      expect(
        within(card).getByText('Charge this amount on the EDC machine, then press complete.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Number pad' })).not.toBeInTheDocument();
      expect(screen.queryByText('Quick amounts')).not.toBeInTheDocument();
      expect(screen.getByLabelText('EDC reference number (optional)')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Cash' }));
      expect(within(expectSameFrame()).getByRole('group', { name: 'Number pad' })).toBeInTheDocument();
    });

    it('shows the delivery app settlement in the right column too', () => {
      renderPayment({ orderType: 'DELIVERY', deliveryChannel: 'SHOPEEFOOD' });
      expect(dialogParts().dialog.className).toContain('max-w-3xl');
      const grid = screen.getByText('Payment method').closest('.md\\:grid-cols-2') as HTMLElement;
      const settlement = grid.children[1] as HTMLElement;
      expect(settlement).toBe(screen.getByRole('group', { name: 'Delivery app settlement' }));
      expect(within(settlement).getByText('Rp39.270')).toHaveClass('text-display');
      expect(
        within(settlement).getByText(
          "The payment is recorded as a receivable from the delivery app's settlement.",
        ),
      ).toBeInTheDocument();
    });
  });

  it('requires Owner PIN and explicit Restock vs Waste choice on VoidRefundModal', () => {
    const onSubmit = vi.fn();
    render(
      <VoidRefundModal
        open
        orderNumber="#001"
        totalRp={46200}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.change(screen.getByLabelText('Owner / supervisor PIN'), {
      target: { value: '1234' },
    });
    fireEvent.change(screen.getByLabelText('Void reason'), {
      target: { value: 'Salah input' },
    });
    fireEvent.click(screen.getByLabelText(/Already made \(record as waste\)/i));
    fireEvent.click(screen.getByRole('button', { name: /Confirm void & refund/i }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerPin: '1234', restockDecision: 'WASTE' }),
    );
  });

  it('keeps void and refund actions crimson with an icon and a label, without a border', () => {
    render(
      <VoidRefundModal
        open
        orderNumber="#001"
        totalRp={46200}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    const submit = screen.getByRole('button', { name: /Confirm void & refund/i });
    expect(submit.className).toContain('text-[var(--color-destructive-text)]');
    expect(submit.querySelector('svg')).not.toBeNull();
    expect(submit.textContent?.trim().length).toBeGreaterThan(0);
    expectNoBorderedControls(screen.getByRole('dialog'));
  });

  it('marks the chosen Restock or Waste option with an ink border and tint', () => {
    render(
      <VoidRefundModal
        open
        orderNumber="#001"
        totalRp={46200}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    const restock = screen.getByLabelText(/Not made yet/i);
    const waste = screen.getByLabelText(/Already made \(record as waste\)/i);
    const restockLabel = restock.closest('label') as HTMLElement;
    const wasteLabel = waste.closest('label') as HTMLElement;
    expect(restock.className).toContain('accent-[var(--color-ink)]');
    expect(waste.className).toContain('accent-[var(--color-ink)]');
    // Neither option is preselected: the cashier must choose explicitly.
    expect(restockLabel.className).toContain('border-transparent');
    expect(wasteLabel.className).toContain('border-transparent');

    fireEvent.click(restock);
    expect(restockLabel.className).toContain('border-[var(--color-ink)]');
    expect(restockLabel.className).toContain('bg-[var(--color-surface-active)]');
    expect(wasteLabel.className).toContain('border-transparent');

    fireEvent.click(waste);
    expect(wasteLabel.className).toContain('border-[var(--color-ink)]');
    expect(wasteLabel.className).toContain('bg-[var(--color-surface-active)]');
    expect(wasteLabel.className).not.toContain('destructive');
    expect(restockLabel.className).toContain('border-transparent');
  });

  it('disables VoidRefundModal offline and blocks CASH refund without an active shift', () => {
    const { rerender } = render(
      <VoidRefundModal
        open
        orderNumber="#002"
        totalRp={30000}
        isOnline={false}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/Voids and refunds need an internet connection/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirm void & refund/i })).toBeDisabled();

    rerender(
      <VoidRefundModal
        open
        orderNumber="#002"
        totalRp={30000}
        isOnline
        hasActiveShift={false}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByText(/The cashier shift isn't open/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirm void & refund/i })).toBeDisabled();
  });

  it('keeps cash Numpad digits enabled after Bersihkan while disabling submit until tender >= total', () => {
    const onConfirm = vi.fn();
    render(
      <CheckoutModal
        open
        totalRp={124950}
        orderType="DINE_IN"
        isOnline
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('button', { name: /Complete payment/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: '1' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: '5' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: '0' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));

    expect(screen.getByText('Rp25.050')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Complete payment/i })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Complete payment/i }));
    expect(onConfirm).toHaveBeenCalledWith([
      { method: 'CASH', amountRp: 124950, tenderRp: 150000 },
    ]);
  });

  it('strips stale referenceNo when switching from CARD to CASH in single and split modes', () => {
    const onConfirm = vi.fn();
    render(
      <CheckoutModal
        open
        totalRp={50000}
        orderType="DINE_IN"
        isOnline
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Debit\/credit card/i }));
    fireEvent.change(screen.getByLabelText('EDC reference number (optional)'), {
      target: { value: 'EDC-STALE' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Complete payment/i }));
    expect(onConfirm).toHaveBeenCalledWith([
      { method: 'CASH', amountRp: 50000, tenderRp: 50000 },
    ]);

    onConfirm.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Split payment/i }));
    fireEvent.change(screen.getByLabelText('Payment method 2'), {
      target: { value: 'CARD' },
    });
    fireEvent.change(screen.getByLabelText('Method 2 EDC reference no.'), {
      target: { value: 'EDC-SPLIT-STALE' },
    });
    fireEvent.change(screen.getByLabelText('Payment method 2'), {
      target: { value: 'GOFOOD_SETTLEMENT' },
    });
    // Switch to CASH to confirm non-reference method omits referenceNo
    fireEvent.change(screen.getByLabelText('Payment method 2'), {
      target: { value: 'CASH' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Complete payment/i }));
    expect(onConfirm).toHaveBeenCalledWith([
      { method: 'CASH', amountRp: 25000, tenderRp: 25000 },
      { method: 'CASH', amountRp: 25000, tenderRp: 25000 },
    ]);
  });

  it('supports QRIS_TABLE as defaultRefundMethod in VoidRefundModal', () => {
    const onSubmit = vi.fn();
    render(
      <VoidRefundModal
        open
        orderNumber="#010"
        totalRp={40000}
        defaultRefundMethod="QRIS_TABLE"
        hasActiveShift={false}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByLabelText('Refund method')).toHaveValue('QRIS_TABLE');
    fireEvent.change(screen.getByLabelText('Owner / supervisor PIN'), {
      target: { value: '1234' },
    });
    fireEvent.change(screen.getByLabelText('Void reason'), {
      target: { value: 'Pesanan dobel' },
    });
    fireEvent.click(screen.getByLabelText(/Not made yet \(return to stock\)/i));
    fireEvent.click(screen.getByRole('button', { name: /Confirm void & refund/i }));
    expect(onSubmit).toHaveBeenCalledWith({
      ownerPin: '1234',
      reason: 'Pesanan dobel',
      restockDecision: 'RESTOCK',
      refundMethod: 'QRIS_TABLE',
    });
  });
});

describe('POS ShiftModal', () => {
  it('disables Buka/Tutup shift and Kas Masuk/Keluar when offline with clear Indonesian reason', () => {
    render(
      <ShiftModal
        open
        isOnline={false}
        activeShift={sampleActiveShift}
        shiftSummary={sampleShiftSummary}
        cashMovements={[]}
        onClose={vi.fn()}
        onOpenShift={vi.fn()}
        onRecordCashMovement={vi.fn()}
        onCloseShift={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/Opening or closing a shift and cash in\/out need an internet connection/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Cash in \/ out/i }));
    expect(screen.getByRole('button', { name: /Record cash/i })).toBeDisabled();

    const cashIn = screen.getByRole('button', { name: /^Cash in$/ });
    expect(cashIn.className).toContain('border-[var(--color-ink)]');
    expect(cashIn.className).toContain('bg-[var(--color-surface-active)]');
    expect(screen.getByRole('button', { name: /^Cash out$/ }).className).toContain(
      'border-transparent',
    );
    expectNoBorderedControls(screen.getByRole('dialog'));

    fireEvent.click(screen.getByRole('tab', { name: /Close shift/i }));
    expect(screen.getByRole('button', { name: /Close shift and print/i })).toBeDisabled();
    expectNoBorderedControls(screen.getByRole('dialog'));
  });

  it('displays cash summary, records CASH_IN, and previews live variance on close shift', async () => {
    const onRecordCashMovement = vi.fn().mockResolvedValue(undefined);
    const onCloseShift = vi.fn().mockResolvedValue({
      ...sampleActiveShift,
      status: 'CLOSED',
      expectedCashRp: 470000,
      actualCashRp: 465000,
      varianceRp: -5000,
    });

    render(
      <ShiftModal
        open
        isOnline
        activeShift={sampleActiveShift}
        shiftSummary={sampleShiftSummary}
        cashMovements={[]}
        onClose={vi.fn()}
        onOpenShift={vi.fn()}
        onRecordCashMovement={onRecordCashMovement}
        onCloseShift={onCloseShift}
      />,
    );

    expect(screen.getByText('Rp300.000')).toBeInTheDocument();
    expect(screen.getByText('Rp470.000')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Cash in \/ out/i }));
    fireEvent.change(screen.getByLabelText('Amount (Rp)'), { target: { value: '25000' } });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Tukar receh' } });
    fireEvent.click(screen.getByRole('button', { name: /Record cash in/i }));
    await waitFor(() => {
      expect(onRecordCashMovement).toHaveBeenCalledWith({
        type: 'CASH_IN',
        amountRp: 25000,
        note: 'Tukar receh',
      });
    });

    fireEvent.click(screen.getByRole('tab', { name: /Close shift/i }));
    fireEvent.change(screen.getByLabelText('Counted cash in drawer (Rp)'), {
      target: { value: '465000' },
    });
    expect(screen.getByText(/Short Rp5\.000/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close shift and print/i }));
    await waitFor(() => {
      expect(onCloseShift).toHaveBeenCalledWith(465000, '');
    });
  });

  it('supports Buka shift online and disables opening cash controls offline', async () => {
    const onOpenShift = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <ShiftModal
        open
        isOnline={false}
        activeShift={null}
        shiftSummary={null}
        cashMovements={[]}
        onClose={vi.fn()}
        onOpenShift={onOpenShift}
        onRecordCashMovement={vi.fn()}
        onCloseShift={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Rp200.000' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Open shift' })).toBeDisabled();

    rerender(
      <ShiftModal
        open
        isOnline
        activeShift={null}
        shiftSummary={null}
        cashMovements={[]}
        onClose={vi.fn()}
        onOpenShift={onOpenShift}
        onRecordCashMovement={vi.fn()}
        onCloseShift={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Rp200.000' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open shift' }));
    await waitFor(() => {
      expect(onOpenShift).toHaveBeenCalledWith(200000);
    });
  });
});

describe('OptionsPanel', () => {
  const drinkMap = () =>
    new Map<string, NormalizedPosProduct>([
      [sampleDrinkProduct.id, sampleDrinkProduct],
      [sampleSnackProduct.id, sampleSnackProduct],
      [sampleComboProduct.id, sampleComboProduct],
    ]);

  function renderPanel(
    props: Partial<Parameters<typeof OptionsPanel>[0]> = {},
  ) {
    const onClose = vi.fn();
    const onSave = vi.fn();
    const utils = render(
      <OptionsPanel
        product={sampleDrinkProduct}
        productsById={drinkMap()}
        orderType="DINE_IN"
        deliveryChannel={null}
        channelMarkupPct={0}
        onClose={onClose}
        onSave={onSave}
        {...props}
      />,
    );
    const panel = screen.getByRole('dialog', {
      name: `Options for ${(props.product ?? sampleDrinkProduct).name}`,
    });
    return { ...utils, panel, onClose, onSave };
  }

  it('sits on the modal base layer alone, and one layer above a dialog that is already open', () => {
    const { panel, unmount } = renderPanel();
    expect((panel.parentElement as HTMLElement).style.zIndex).toBe(String(MODAL_BASE_Z_INDEX));
    unmount();

    render(
      <Modal open title="Another dialog" onClose={vi.fn()}>
        <p>Open underneath</p>
      </Modal>,
    );
    const other = screen.getByRole('dialog', { name: 'Another dialog' });
    render(
      <OptionsPanel
        product={sampleDrinkProduct}
        productsById={drinkMap()}
        orderType="DINE_IN"
        deliveryChannel={null}
        channelMarkupPct={0}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    const stacked = screen.getByRole('dialog', { name: `Options for ${sampleDrinkProduct.name}` });
    expect(Number((stacked.parentElement as HTMLElement).style.zIndex)).toBeGreaterThan(
      Number((other.parentElement as HTMLElement).style.zIndex),
    );
  });

  it('disables unavailable variants, keeps the typed note and counts combo component deltas', () => {
    const { panel, onSave, rerender, onClose } = renderPanel();

    const oat = within(panel).getByRole('radio', { name: /Oat Milk/i, hidden: true });
    expect(oat).toBeDisabled();
    // Operational text stays at 13px or more (the 12px exceptions do not include this badge).
    const soldOut = within(oat).getByText('Sold out');
    expect(soldOut.className).toContain('text-meta');
    expect(soldOut.className).not.toContain('text-caption');

    // A base swap is a dropdown in the cashier: the box names the pick, the list opens on tap and
    // closes on a pick.
    const milkBox = within(panel).getByRole('button', { name: /^Pilihan Susu/, expanded: false });
    expect(milkBox).toHaveTextContent('Fresh Milk');
    fireEvent.click(milkBox);
    expect(milkBox).toHaveAttribute('aria-expanded', 'true');
    const soy = () => within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true });
    expect(soy()).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(soy());
    expect(soy()).toHaveAttribute('aria-checked', 'true');
    expect(within(soy()).getByText('Soy Milk').className).toContain('font-bold');
    expect(milkBox).toHaveAttribute('aria-expanded', 'false');
    expect(milkBox).toHaveTextContent('Soy Milk');

    // The note is typed: there are no quick-note pills.
    expectNoBorderedControls(panel);
    fireEvent.change(within(panel).getByLabelText('Extra note (optional)'), {
      target: { value: 'Less sugar, Sauce on the side' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Add to cart/i }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        variantsDeltaRp: 4000,
        notes: 'Less sugar, Sauce on the side',
        qty: 1,
      }),
    );

    onSave.mockClear();
    rerender(
      <OptionsPanel
        product={sampleComboProduct}
        productsById={drinkMap()}
        orderType="DINE_IN"
        deliveryChannel={null}
        channelMarkupPct={0}
        onClose={onClose}
        onSave={onSave}
      />,
    );

    const combo = screen.getByRole('dialog', { name: 'Options for Paket Pagi' });
    expect(within(combo).getByText('Bar')).toBeInTheDocument();
    expect(within(combo).getByText('Kitchen')).toBeInTheDocument();
    expect(within(combo).getByRole('radio', { name: /Oat Milk/i, hidden: true })).toBeDisabled();
    fireEvent.click(within(combo).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(within(combo).getByRole('button', { name: /Add to cart/i }));

    // Combo qty of Caffe Latte is 2, so +Rp4.000 * 2 = +Rp8.000
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        variantsDeltaRp: 8000,
        comboSelections: expect.arrayContaining([
          expect.objectContaining({
            componentProductId: 'p-latte',
            variantIds: ['v-soy'],
          }),
        ]),
      }),
    );
  });

  it('pre-populates and updates an existing cart item in edit mode', () => {
    const { panel, onSave } = renderPanel({
      productsById: new Map([[sampleDrinkProduct.id, sampleDrinkProduct]]),
      existingItem: {
        lineId: 'line-1',
        productId: 'p-latte',
        isCustom: false,
        name: 'Caffe Latte',
        sku: 'LAT-01',
        station: 'BAR',
        baseUnitPriceRp: 28000,
        unitPriceRp: 28000,
        qty: 2,
        selectedVariants: [
          {
            groupId: 'vg-milk',
            groupName: 'Pilihan Susu',
            variantId: 'v-soy',
            name: 'Soy Milk',
            priceDeltaRp: 4000,
          },
        ],
        comboSelections: [],
        variantsDeltaRp: 4000,
        notes: 'Less ice',
      },
    });

    expect(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(within(panel).getByRole('radio', { name: /Fresh Milk/i, hidden: true })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(within(panel).getByLabelText('Extra note (optional)')).toHaveValue('Less ice');
    expect(within(panel).queryByRole('button', { name: /Add to cart/i })).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: /^Topping/, expanded: false }));
    fireEvent.click(within(panel).getByRole('checkbox', { name: /Extra Shot/i }));
    fireEvent.click(within(panel).getByRole('button', { name: /Increase quantity/i }));
    fireEvent.click(within(panel).getByRole('button', { name: /Save changes/i }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        variantsDeltaRp: 9000,
        notes: 'Less ice',
        qty: 3,
      }),
    );
  });

  it('draws a white card with the photo, name, base price and close button, then tiles, a checklist and the quantity beside Add to cart', () => {
    const { panel } = renderPanel({
      product: { ...sampleDrinkProduct, imageUrl: '/latte.webp' },
    });

    // A modal popup in the middle of the screen over a dimmed page: up to 42rem wide, so the groups
    // sit side by side, and never taller than the viewport (the form scrolls inside it).
    expect(panel).toHaveAttribute('aria-modal', 'true');
    const classes = panel.className.split(/\s+/);
    for (const cls of [
      'w-full',
      'max-w-2xl',
      'max-h-[calc(100vh-2rem)]',
      'bg-[var(--color-surface)]',
      'rounded-[var(--radius-lg)]',
      'shadow-[var(--shadow-modal)]',
    ]) {
      expect(classes).toContain(cls);
    }
    const overlay = panel.parentElement!;
    for (const cls of ['fixed', 'inset-0', 'items-center', 'justify-center']) {
      expect(overlay.className.split(/\s+/)).toContain(cls);
    }
    const scrim = panel.previousElementSibling!;
    expect(scrim).toHaveAttribute('aria-hidden', 'true');
    expect(scrim.className).toContain('bg-[var(--color-overlay)]');

    const photo = panel.querySelector('img')!;
    expect(photo).toHaveAttribute('src', '/latte.webp');
    expect(photo).toHaveAttribute('alt', '');
    for (const cls of ['h-20', 'w-20', 'object-cover', 'rounded-[var(--radius-md)]']) {
      expect(photo.className).toContain(cls);
    }

    const heading = within(panel).getByRole('heading', { name: 'Caffe Latte' });
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(heading.className).toContain('text-title');
    expect(heading.className).toContain('font-bold');
    expect(within(panel).getByText('Rp28.000')).toBeInTheDocument();

    const close = within(panel).getByRole('button', { name: 'Close options' });
    expect(close.className).toContain('min-h-[48px]');
    expect(close.className).toContain('min-w-[48px]');
    expect(close.querySelector('svg')).not.toBeNull();

    const quantity = within(panel).getByRole('group', { name: 'Quantity' });
    for (const name of ['Decrease quantity', 'Increase quantity']) {
      const button = within(quantity).getByRole('button', { name });
      expect(button.className).toContain('min-h-[48px]');
      expect(button.className).toContain('min-w-[48px]');
    }

    // A required choose-one group has no hint (the box shows the pick); the old badges are gone.
    expect(within(panel).getByRole('button', { name: /^Pilihan Susu/ })).not.toHaveAttribute(
      'aria-describedby',
    );
    expect(within(panel).queryByText('Select 1')).not.toBeInTheDocument();
    // The optional choose-many group starts folded: a header button opens its checklist.
    const toppingHeader = within(panel).getByRole('button', { name: /^Topping/, expanded: false });
    expect(within(panel).queryByRole('checkbox', { name: /Extra Shot/i })).not.toBeInTheDocument();
    fireEvent.click(toppingHeader);
    expect(toppingHeader).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel).getByRole('group', { name: 'Topping' })).toHaveAccessibleDescription(
      'Optional · Choose any',
    );
    for (const gone of ['Required', 'Optional', 'Choose one', 'Multiple choice']) {
      expect(within(panel).queryByText(gone)).not.toBeInTheDocument();
    }

    // In the cashier, a base swap (milk) is a dropdown list like the choose-many add-ons: full-width
    // rows with the extra price, cheapest first.
    fireEvent.click(within(panel).getByRole('button', { name: /^Pilihan Susu/, expanded: false }));
    const tiles = within(panel).getAllByRole('radio');
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      'Fresh Milk',
      'Soy Milk+Rp4.000',
      'Oat MilkSold out',
    ]);
    for (const tile of tiles) {
      expect(tile.className).toContain('min-h-[52px]');
      expect(tile.className).toContain('w-full');
    }
    const shot = within(panel).getByRole('checkbox', { name: /Extra Shot/i });
    expect(shot.className).toContain('min-h-[52px]');
    expect(shot).toHaveTextContent('+Rp5.000');
    const fresh = within(panel).getByRole('radio', { name: /Fresh Milk/i });
    expect(fresh).toHaveAttribute('aria-checked', 'true');
    expect(within(fresh).getByText('Fresh Milk').className).toContain('font-bold');

    // The options scroll inside the panel; the header and the footer stay put.
    const body = within(panel).getByRole('radiogroup', { name: 'Pilihan Susu' }).closest('.overflow-y-auto')!;
    expect(body).not.toBeNull();
    expect(panel.contains(body)).toBe(true);
    expect(body.contains(heading)).toBe(false);

    const add = within(panel).getByRole('button', { name: 'Add to cart • Rp28.000' });
    expect(body.contains(add)).toBe(false);
    expect(body.contains(quantity)).toBe(false);
    expect(add.parentElement).toBe(quantity.parentElement);
    expect(add.className).toContain('bg-[var(--color-ink)]');
    expect(add.className).toContain('flex-1');
    expectNoBorderedControls(panel);
  });

  it('falls back to the station icon when the menu has no photo', () => {
    const { panel } = renderPanel();
    expect(panel.querySelector('img')).toBeNull();
    const header = within(panel).getByRole('heading', { name: 'Caffe Latte' }).closest('div')!.parentElement!;
    const photoBox = header.firstElementChild as HTMLElement;
    expect(photoBox.className).toContain('h-20');
    expect(photoBox.className).toContain('w-20');
    expect(photoBox.className).toContain('bg-[var(--color-surface-subtle)]');
    expect(photoBox.querySelector('svg')).not.toBeNull();
    expect(photoBox).not.toContainElement(within(panel).getByRole('button', { name: 'Close options' }));
  });

  it('shows the menu description under the name, two lines at most, outside the scroll', () => {
    const { panel } = renderPanel();
    const description = within(panel).getByText('Espresso dan susu');
    expect(description.className).toContain('line-clamp-2');
    expect(description.className).toContain('text-[var(--color-text-secondary)]');
    expect(description.closest('.overflow-y-auto')).toBeNull();
  });

  it('leaves the description out when the menu has none', () => {
    const { panel } = renderPanel({
      product: { ...sampleDrinkProduct, description: '  ' },
      productsById: new Map([[sampleDrinkProduct.id, { ...sampleDrinkProduct, description: '  ' }]]),
    });
    const heading = within(panel).getByRole('heading', { name: 'Caffe Latte' });
    expect(heading.parentElement!.querySelectorAll('p')).toHaveLength(1);
  });

  it('shows a base swap price in its dropdown and counts it in the total', () => {
    const { panel } = renderPanel();
    const soy = within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true });
    expect(soy).toHaveTextContent('+Rp4.000');
    fireEvent.click(soy);
    expect(within(panel).getByRole('button', { name: 'Add to cart • Rp32.000' })).toBeInTheDocument();
  });

  it('draws combo component groups as plain segments, not dropdowns', () => {
    const { panel } = renderPanel({ product: sampleComboProduct, productsById: drinkMap() });
    const milk = within(panel).getAllByRole('radiogroup', { name: 'Pilihan Susu' })[0];
    expect(milk).toBeVisible();
    for (const tile of within(milk).getAllByRole('radio')) {
      expect(tile.className).toContain('min-h-[56px]');
    }
  });

  it('has only the typed note, no quick-note pills', () => {
    const { panel } = renderPanel();
    expect(within(panel).getByLabelText('Extra note (optional)')).toBeInTheDocument();
    for (const gone of ['Notes', 'Quick notes']) {
      expect(within(panel).queryByText(gone)).not.toBeInTheDocument();
    }
    for (const pill of ['Less sugar', 'Less ice', 'Extra hot', 'Sauce on the side']) {
      expect(within(panel).queryByRole('button', { name: pill })).not.toBeInTheDocument();
    }
  });

  const layoutGroup = (
    id: string,
    name: string,
    sortOrder: number,
    kind: 'TEMPERATURE' | 'SIZE' | 'ICE_LEVEL' | 'SUGAR_LEVEL' | 'base' | 'addon',
    prices: number[] = [0, 5000],
  ) => {
    const base = sampleDrinkProduct.variantGroups[0];
    const variant = base.variants[0];
    const isAddon = kind === 'addon';
    return {
      ...base,
      id,
      name,
      ...(kind === 'base' || isAddon ? {} : { preset: kind }),
      isRequired: !isAddon,
      isMultiSelect: isAddon,
      sortOrder,
      variants: prices.map((priceDeltaRp, index) => ({
        ...variant,
        id: `${id}-${index}`,
        name: `${name} ${String.fromCharCode(65 + index)}`,
        priceDeltaRp,
        isDefault: !isAddon && index === 0,
        sortOrder: index + 1,
        isAvailable: true,
      })),
    };
  };

  it('pairs the standard groups, then base swaps as dropdowns two per row, then syrup and topping two per row', () => {
    const product = {
      ...sampleDrinkProduct,
      unavailableVariantIds: [],
      variantGroups: [
        layoutGroup('g1', 'Temperature', 1, 'TEMPERATURE'),
        layoutGroup('g2', 'Size', 2, 'SIZE'),
        layoutGroup('g3', 'Ice level', 3, 'ICE_LEVEL'),
        layoutGroup('g4', 'Sugar level', 4, 'SUGAR_LEVEL'),
        layoutGroup('g5', 'Milk type', 905, 'base'),
        layoutGroup('g6', 'Beans', 906, 'base'),
        layoutGroup('g7', 'Syrup', 1003, 'addon'),
        layoutGroup('g8', 'Topping', 1004, 'addon'),
      ],
    };
    const { panel } = renderPanel({ product, productsById: new Map([[product.id, product]]) });
    const temperature = within(panel).getByRole('radiogroup', { name: 'Temperature' });
    const pairs = Array.from(panel.querySelectorAll('div')).find(
      (el) => el.className.includes('@xl:grid-cols-2') && el.contains(temperature),
    ) as HTMLElement;
    const baseGrid = panel.querySelector('[data-option-base]') as HTMLElement;
    const addons = panel.querySelector('[data-option-addons]') as HTMLElement;
    expect(pairs.nextElementSibling).toBe(baseGrid);
    expect(baseGrid.nextElementSibling).toBe(addons);
    for (const grid of [pairs, baseGrid, addons]) {
      expect(grid.className).toContain('@xl:grid-cols-2');
    }

    for (const name of ['Size', 'Ice level', 'Sugar level']) {
      expect(within(pairs).getByRole('radiogroup', { name })).toBeVisible();
    }
    expect(within(pairs).queryByRole('button', { expanded: false })).toBeNull();

    // Milk and beans: closed boxes side by side, their lists hidden until a tap.
    const milk = within(baseGrid).getByRole('button', { name: /^Milk type/, expanded: false });
    const beans = within(baseGrid).getByRole('button', { name: /^Beans/, expanded: false });
    expect(milk.compareDocumentPosition(beans) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(milk).toHaveTextContent('Milk type A');
    expect(within(baseGrid).queryByRole('radiogroup')).toBeNull();

    // Syrup then topping, side by side below.
    const syrup = within(addons).getByRole('button', { name: /^Syrup/, expanded: false });
    const topping = within(addons).getByRole('button', { name: /^Topping/, expanded: false });
    expect(syrup.compareDocumentPosition(topping) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(addons).getAllByRole('button')).toHaveLength(2);
  });

  it('keeps syrup and topping in their own row, even when a single base swap leaves a gap beside it', () => {
    const product = {
      ...sampleDrinkProduct,
      unavailableVariantIds: [],
      variantGroups: [
        layoutGroup('g5', 'Milk', 905, 'base'),
        layoutGroup('g7', 'Syrup', 1003, 'addon'),
        layoutGroup('g8', 'Topping', 1004, 'addon'),
      ],
    };
    const { panel } = renderPanel({ product, productsById: new Map([[product.id, product]]) });
    const baseGrid = panel.querySelector('[data-option-base]') as HTMLElement;
    const addons = panel.querySelector('[data-option-addons]') as HTMLElement;
    expect(within(baseGrid).getAllByRole('button')).toHaveLength(1);
    expect(within(baseGrid).getByRole('button', { name: /^Milk/ })).toBeInTheDocument();
    expect(baseGrid.nextElementSibling).toBe(addons);
    expect(within(addons).getByRole('button', { name: /^Syrup/ })).toBeInTheDocument();
    expect(within(addons).getByRole('button', { name: /^Topping/ })).toBeInTheDocument();
  });

  it('lists dropdown options cheapest first with their extra price, and closes a base list on a pick', () => {
    const product = {
      ...sampleDrinkProduct,
      priceRp: 28000,
      unavailableVariantIds: [],
      variantGroups: [
        layoutGroup('milk', 'Milk', 905, 'base', [0, 5000, 3000]),
        layoutGroup('syrup', 'Syrup', 1003, 'addon', [5000, 4000]),
      ],
    };
    const { panel } = renderPanel({ product, productsById: new Map([[product.id, product]]) });

    const milkBox = within(panel).getByRole('button', { name: /^Milk/, expanded: false });
    fireEvent.click(milkBox);
    const milk = within(panel).getByRole('radiogroup', { name: 'Milk' });
    expect(within(milk).getAllByRole('radio').map((row) => row.textContent)).toEqual([
      'Milk A',
      'Milk C+Rp3.000',
      'Milk B+Rp5.000',
    ]);
    fireEvent.click(within(milk).getByRole('radio', { name: /Milk B/ }));
    expect(milkBox).toHaveAttribute('aria-expanded', 'false');
    expect(milkBox).toHaveTextContent('Milk B');
    expect(within(panel).getByRole('button', { name: 'Add to cart • Rp33.000' })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: /^Syrup/, expanded: false }));
    const syrup = within(panel).getByRole('group', { name: 'Syrup' });
    expect(within(syrup).getAllByRole('checkbox').map((row) => row.textContent)).toEqual([
      'Syrup B+Rp4.000',
      'Syrup A+Rp5.000',
    ]);
  });

  it('keeps the four standard groups in a 2x2 grid, with no add-on rows', () => {
    const base = sampleDrinkProduct.variantGroups[0];
    const variant = base.variants[0];
    const group = (
      id: string,
      name: string,
      sortOrder: number,
      preset: 'TEMPERATURE' | 'SIZE' | 'ICE_LEVEL' | 'SUGAR_LEVEL',
    ) => ({
      ...base,
      id,
      name,
      preset,
      isRequired: true,
      isMultiSelect: false,
      sortOrder,
      variants: [
        { ...variant, id: `${id}-a`, name: `${name} A`, priceDeltaRp: 0, isDefault: true, sortOrder: 1, isAvailable: true },
        { ...variant, id: `${id}-b`, name: `${name} B`, priceDeltaRp: 0, isDefault: false, sortOrder: 2, isAvailable: true },
      ],
    });
    const four = {
      ...sampleDrinkProduct,
      variantGroups: [
        group('t', 'Temperature', 1, 'TEMPERATURE'),
        group('s', 'Size', 2, 'SIZE'),
        group('i', 'Ice level', 3, 'ICE_LEVEL'),
        group('g', 'Sugar level', 4, 'SUGAR_LEVEL'),
      ],
    };
    const { panel } = renderPanel({ product: four });
    expect(panel.querySelector('[data-option-addons]')).toBeNull();
    const temperature = within(panel).getByRole('radiogroup', { name: 'Temperature' });
    const pairs = Array.from(panel.querySelectorAll('div')).find(
      (el) => el.className.includes('@xl:grid-cols-2') && el.contains(temperature),
    ) as HTMLElement;
    expect(pairs).toBeDefined();
    for (const name of ['Size', 'Ice level', 'Sugar level']) {
      expect(within(pairs).getByRole('radiogroup', { name })).toBeInTheDocument();
    }
  });

  it('locks Ice level to No ice while Hot is picked, and goes back to Normal ice on Iced', () => {
    const base = sampleDrinkProduct.variantGroups[0];
    const variant = base.variants[0];
    const option = (id: string, name: string, presetKey: string, sortOrder: number) => ({
      ...variant,
      id,
      name,
      presetKey: presetKey as 'ICED',
      priceDeltaRp: 0,
      isDefault: sortOrder === 0,
      sortOrder,
      isAvailable: true,
      rules: [],
    });
    const drink = {
      ...sampleDrinkProduct,
      variantGroups: [
        {
          ...base,
          id: 'temp',
          name: 'Temperature',
          preset: 'TEMPERATURE' as const,
          isRequired: true,
          isMultiSelect: false,
          sortOrder: 0,
          variants: [option('iced', 'Iced', 'ICED', 0), option('hot', 'Hot', 'HOT', 1)],
        },
        {
          ...base,
          id: 'ice',
          name: 'Ice level',
          preset: 'ICE_LEVEL' as const,
          isRequired: true,
          isMultiSelect: false,
          sortOrder: 1,
          variants: [
            option('normal', 'Ice 100%', 'NORMAL', 0),
            option('less', 'Ice 50%', 'LESS', 1),
            option('none', 'Ice 0%', 'NONE', 2),
          ],
        },
      ],
    };
    const { panel } = renderPanel({ product: drink });
    const ice = within(panel).getByRole('radiogroup', { name: 'Ice level' });
    fireEvent.click(within(ice).getByRole('radio', { name: '50% Less' }));

    fireEvent.click(within(panel).getByRole('radio', { name: 'Hot' }));
    expect(within(ice).getByRole('radio', { name: '0% None' })).toHaveAttribute('aria-checked', 'true');
    expect(within(ice).getByRole('radio', { name: '100% Normal' })).toBeDisabled();
    expect(within(ice).getByRole('radio', { name: '50% Less' })).toBeDisabled();
    expect(ice).toHaveAccessibleDescription('No ice with Hot');

    fireEvent.click(within(panel).getByRole('radio', { name: 'Iced' }));
    expect(within(ice).getByRole('radio', { name: '100% Normal' })).toHaveAttribute('aria-checked', 'true');
    expect(within(ice).getByRole('radio', { name: '50% Less' })).toBeEnabled();
    expect(ice).not.toHaveAttribute('aria-describedby');
  });

  it('uses radio semantics with arrow keys for choose-one groups and toggle buttons for multiple choice', () => {
    const { panel } = renderPanel();

    fireEvent.click(within(panel).getByRole('button', { name: /^Pilihan Susu/, expanded: false }));
    const milk = within(panel).getByRole('radiogroup', { name: 'Pilihan Susu' });
    const fresh = within(milk).getByRole('radio', { name: /Fresh Milk/i });
    const oat = within(milk).getByRole('radio', { name: /Oat Milk/i });
    const soy = within(milk).getByRole('radio', { name: /Soy Milk/i });
    // Roving tab stop: only the checked radio is in the tab order.
    expect(fresh).toHaveAttribute('aria-checked', 'true');
    expect(fresh).toHaveAttribute('tabindex', '0');
    expect(soy).toHaveAttribute('tabindex', '-1');

    // ArrowRight picks Soy Milk; the sold-out Oat Milk is never picked.
    fresh.focus();
    fireEvent.keyDown(fresh, { key: 'ArrowRight' });
    expect(soy).toHaveAttribute('aria-checked', 'true');
    expect(fresh).toHaveAttribute('aria-checked', 'false');
    expect(oat).toHaveAttribute('aria-checked', 'false');
    expect(document.activeElement).toBe(soy);
    expect(soy).toHaveAttribute('tabindex', '0');
    expect(fresh).toHaveAttribute('tabindex', '-1');

    // It wraps at the end, and ArrowLeft / ArrowUp go back.
    fireEvent.keyDown(soy, { key: 'ArrowDown' });
    expect(fresh).toHaveAttribute('aria-checked', 'true');
    expect(document.activeElement).toBe(fresh);
    fireEvent.keyDown(fresh, { key: 'ArrowLeft' });
    expect(soy).toHaveAttribute('aria-checked', 'true');
    expect(document.activeElement).toBe(soy);
    fireEvent.keyDown(soy, { key: 'ArrowUp' });
    expect(fresh).toHaveAttribute('aria-checked', 'true');

    // Multiple choice: checkbox rows in a group named after it, not radios.
    fireEvent.click(within(panel).getByRole('button', { name: /^Topping/, expanded: false }));
    const topping = within(panel).getByRole('group', { name: 'Topping' });
    expect(within(topping).queryAllByRole('radio')).toHaveLength(0);
    const shot = within(topping).getByRole('checkbox', { name: /Extra Shot/i });
    expect(shot).toHaveAttribute('aria-checked', 'false');
    expect(shot.querySelector('svg')).toBeNull();
    fireEvent.click(shot);
    expect(shot).toHaveAttribute('aria-checked', 'true');
    expect(within(shot).getByText('Extra Shot').className).toContain('font-bold');
    expect(shot.querySelector('svg')).not.toBeNull();
    fireEvent.click(shot);
    expect(shot).toHaveAttribute('aria-checked', 'false');
  });

  it('renders an optional choose-one group as exclusive toggle buttons that clear on a second tap, not radios', () => {
    const iced: NormalizedPosProduct = {
      ...sampleDrinkProduct,
      unavailableVariantIds: [],
      variantGroups: [
        ...sampleDrinkProduct.variantGroups,
        {
          id: 'vg-ice',
          name: 'Ice Level',
          isRequired: false,
          isMultiSelect: false,
          sortOrder: 3,
          variants: [
            {
              id: 'v-less-ice',
              name: 'Less Ice',
              priceDeltaRp: 0,
              isDefault: false,
              sortOrder: 1,
              isActive: true,
              isAvailable: true,
              rules: [],
            },
            {
              id: 'v-no-ice',
              name: 'No Ice',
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
    };
    const { panel, onSave } = renderPanel({
      product: iced,
      productsById: new Map([[iced.id, iced]]),
    });

    // Optional choose one: a dropdown list of toggles, no radiogroup and no radios. A pick closes
    // the list; the toggles keep working the same way.
    const iceBox = within(panel).getByRole('button', { name: /^Ice Level/, expanded: false });
    expect(iceBox).toHaveTextContent('None');
    fireEvent.click(iceBox);
    expect(within(panel).queryByRole('radiogroup', { name: 'Ice Level' })).not.toBeInTheDocument();
    const ice = within(panel).getByRole('group', { name: 'Ice Level' });
    expect(within(ice).queryAllByRole('radio')).toHaveLength(0);
    const less = within(ice).getByRole('button', { name: /Less Ice/i });
    const none = within(ice).getByRole('button', { name: /No Ice/i });
    expect(less).toHaveAttribute('aria-pressed', 'false');
    expect(none).toHaveAttribute('aria-pressed', 'false');
    expect(less).not.toHaveAttribute('aria-checked');
    expect(less).not.toHaveAttribute('tabindex');

    // Exclusive: picking another option moves the pick.
    fireEvent.click(less);
    expect(less).toHaveAttribute('aria-pressed', 'true');
    expect(iceBox).toHaveAttribute('aria-expanded', 'false');
    expect(iceBox).toHaveTextContent('Less Ice');
    fireEvent.click(none);
    expect(none).toHaveAttribute('aria-pressed', 'true');
    expect(less).toHaveAttribute('aria-pressed', 'false');

    // Tapping the picked option clears the group.
    fireEvent.click(none);
    expect(none).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(less);
    fireEvent.click(less);
    expect(less).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(none);
    fireEvent.click(within(panel).getByRole('button', { name: /Add to cart/i }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedVariants: expect.arrayContaining([expect.objectContaining({ variantId: 'v-no-ice' })]),
      }),
    );

    // The required choose-one group of the same menu stays a radiogroup.
    fireEvent.click(within(panel).getByRole('button', { name: /^Pilihan Susu/, expanded: false }));
    expect(within(panel).getByRole('radiogroup', { name: 'Pilihan Susu' })).toBeInTheDocument();
  });

  it('shows the required-group message and blocks Add to cart until the group has a pick', () => {
    const cheese: NormalizedPosProduct = {
      ...sampleSnackProduct,
      id: 'p-roti-keju',
      name: 'Roti Keju',
      variantGroups: [
        {
          id: 'vg-extra',
          name: 'Extra',
          isRequired: true,
          isMultiSelect: true,
          sortOrder: 1,
          variants: [
            {
              id: 'v-keju',
              name: 'Keju',
              priceDeltaRp: 3000,
              isDefault: true,
              sortOrder: 1,
              isActive: true,
              isAvailable: true,
              rules: [],
            },
          ],
        },
      ],
    };
    const { panel } = renderPanel({ product: cheese });

    fireEvent.click(within(panel).getByRole('button', { name: 'Extra Keju' }));
    const keju = within(panel).getByRole('checkbox', { name: /Keju/ });
    expect(keju).toHaveAttribute('aria-checked', 'true');
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(keju);
    expect(within(panel).getByRole('alert')).toHaveTextContent('Choose at least one option for "Extra".');
    expect(within(panel).getByRole('button', { name: /Add to cart/i })).toBeDisabled();

    fireEvent.click(keju);
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: /Add to cart/i })).toBeEnabled();
  });

  it('says so when every option of a required group is sold out', () => {
    const { panel } = renderPanel({
      product: { ...sampleDrinkProduct, unavailableVariantIds: ['v-fresh', 'v-oat', 'v-soy'] },
    });
    expect(within(panel).getByRole('alert')).toHaveTextContent(
      'Every option in "Pilihan Susu" is sold out.',
    );
    expect(within(panel).getByRole('button', { name: /Add to cart/i })).toBeDisabled();
  });

  it('moves focus to its heading on open, keeps Tab inside, and closes with Escape, X or a tap on the dimmed page', () => {
    const { panel, onClose, onSave } = renderPanel();

    expect(document.activeElement).toBe(within(panel).getByRole('heading', { name: 'Caffe Latte' }));

    // Tab from the last control wraps to the first, and Shift+Tab back again.
    const close = within(panel).getByRole('button', { name: 'Close options' });
    const add = within(panel).getByRole('button', { name: /Add to cart/i });
    add.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(add);

    fireEvent.keyDown(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(panel.previousElementSibling!);
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('follows a new quantity of the line it edits and keeps the picks made in it', () => {
    const line: PosCartItem = {
      lineId: 'line-1',
      productId: 'p-latte',
      isCustom: false,
      name: 'Caffe Latte',
      sku: 'LAT-01',
      station: 'BAR',
      baseUnitPriceRp: 28000,
      unitPriceRp: 28000,
      qty: 1,
      selectedVariants: [
        {
          groupId: 'vg-milk',
          groupName: 'Pilihan Susu',
          variantId: 'v-fresh',
          name: 'Fresh Milk',
          priceDeltaRp: 0,
        },
      ],
      comboSelections: [],
      variantsDeltaRp: 0,
      notes: '',
    };
    const { panel, rerender, onClose, onSave } = renderPanel({ existingItem: line });
    const amount = () => within(panel).getByRole('group', { name: 'Quantity' });

    fireEvent.click(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.change(within(panel).getByLabelText('Extra note (optional)'), {
      target: { value: 'Tanpa sedotan' },
    });

    rerender(
      <OptionsPanel
        product={sampleDrinkProduct}
        productsById={drinkMap()}
        orderType="DINE_IN"
        deliveryChannel={null}
        channelMarkupPct={0}
        existingItem={{ ...line, qty: 4 }}
        onClose={onClose}
        onSave={onSave}
      />,
    );

    expect(within(amount()).getByText('4')).toBeInTheDocument();
    expect(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true })).toHaveAttribute('aria-checked', 'true');
    expect(within(panel).getByLabelText('Extra note (optional)')).toHaveValue('Tanpa sedotan');
    fireEvent.click(within(panel).getByRole('button', { name: /Save changes/i }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ qty: 4, variantsDeltaRp: 4000, notes: 'Tanpa sedotan' }),
    );
  });

  it('totals the button as the base price plus the option deltas, times the amount', () => {
    const { panel, onSave } = renderPanel();
    const confirm = () => within(panel).getByRole('button', { name: /^Add to cart • / });

    expect(confirm()).toHaveTextContent('Add to cart • Rp28.000');
    fireEvent.click(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    expect(confirm()).toHaveTextContent('Add to cart • Rp32.000');
    fireEvent.click(within(panel).getByRole('button', { name: 'Increase quantity' }));
    // (28.000 + 4.000) x 2.
    expect(confirm()).toHaveTextContent('Add to cart • Rp64.000');

    fireEvent.click(confirm());
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ qty: 2, variantsDeltaRp: 4000 }));
  });

  it('keeps the choices when productsById refreshes while the panel is open', () => {
    const { panel, rerender, onClose, onSave } = renderPanel({
      productsById: new Map([[sampleDrinkProduct.id, sampleDrinkProduct]]),
    });

    fireEvent.click(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Increase quantity' }));
    fireEvent.change(within(panel).getByLabelText('Extra note (optional)'), {
      target: { value: 'Tanpa sedotan' },
    });

    rerender(
      <OptionsPanel
        product={{ ...sampleDrinkProduct }}
        productsById={new Map([[sampleDrinkProduct.id, { ...sampleDrinkProduct }]])}
        orderType="DINE_IN"
        deliveryChannel={null}
        channelMarkupPct={0}
        onClose={onClose}
        onSave={onSave}
      />,
    );

    const refreshed = screen.getByRole('dialog', { name: 'Options for Caffe Latte' });
    expect(within(refreshed).getByRole('radio', { name: /Soy Milk/i, hidden: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(within(within(refreshed).getByRole('group', { name: 'Quantity' })).getByText('2')).toBeInTheDocument();
    expect(within(refreshed).getByLabelText('Extra note (optional)')).toHaveValue('Tanpa sedotan');
  });
});

describe('StandPickerModal, CustomItemModal, SwitchPinModal, DraftsModal', () => {
  const standTiles = () =>
    within(screen.getByRole('dialog', { name: 'Choose stand number' })).getAllByRole('button', {
      name: /^Stand \d+/,
    });

  it('draws one tile per stand number from 1 to the outlet count', () => {
    render(
      <StandPickerModal
        open
        standCount={5}
        selectedStand={null}
        busyStands={new Set()}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(standTiles().map((tile) => tile.getAttribute('aria-label'))).toEqual([
      'Stand 1',
      'Stand 2',
      'Stand 3',
      'Stand 4',
      'Stand 5',
    ]);
    expect(screen.queryByRole('button', { name: 'Stand 6' })).not.toBeInTheDocument();
    for (const tile of standTiles()) {
      expect(tile.className).toContain('min-h-[56px]');
      expect(tile).toHaveAttribute('aria-pressed', 'false');
    }
    // Nothing chosen yet, so there is nothing to clear.
    expect(screen.queryByRole('button', { name: 'Clear stand' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expectNoBorderedControls(screen.getByRole('dialog'));
  });

  it('fills the chosen stand with the accent and hands a tapped stand to onSelect', () => {
    const onSelect = vi.fn();
    render(
      <StandPickerModal
        open
        standCount={5}
        selectedStand={2}
        busyStands={new Set()}
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );

    const chosen = screen.getByRole('button', { name: 'Stand 2' });
    expect(chosen).toHaveAttribute('aria-pressed', 'true');
    expect(chosen.className).toContain('bg-[var(--color-accent)]');
    expect(chosen.className).toContain('text-[var(--color-on-accent)]');
    expect(screen.getByRole('button', { name: 'Stand 4' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Stand 4' }).className).not.toContain(
      'bg-[var(--color-accent)]',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stand 4' }));
    expect(onSelect).toHaveBeenCalledWith(4);
  });

  it('marks a stand that is still on an open order but lets the cashier pick it', () => {
    const onSelect = vi.fn();
    render(
      <StandPickerModal
        open
        standCount={5}
        selectedStand={null}
        busyStands={new Set([3])}
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );

    const busy = screen.getByRole('button', { name: 'Stand 3, still on an open order' });
    expect(busy).toBeEnabled();
    expect(within(busy).getByText('Open order')).toBeInTheDocument();
    expect(screen.getAllByText('Open order')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Stand 2' })).toBeInTheDocument();

    fireEvent.click(busy);
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it('clears the chosen stand with Clear stand, and closes with Close', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <StandPickerModal
        open
        standCount={5}
        selectedStand={2}
        busyStands={new Set()}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Clear stand' }));
    expect(onSelect).toHaveBeenCalledWith(null);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('edits a custom line in CustomItemModal: name, station, note and price', () => {
    const onSave = vi.fn();
    render(
      <CustomItemModal
        open
        initialItem={{ name: 'Sirup', unitPriceRp: 5000, station: 'BAR', notes: '' }}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );

    // Edit only: the catalog no longer creates custom items, so there is no add mode.
    expect(screen.getByRole('dialog', { name: 'Edit custom item' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add to cart/i })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Custom item name')).toHaveValue('Sirup');
    fireEvent.change(screen.getByLabelText('Custom item name'), {
      target: { value: 'Sirup Ekstra' },
    });
    fireEvent.change(screen.getByLabelText('Unit price (Rp)'), {
      target: { value: '7000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Kitchen' }));
    expect(screen.getByRole('button', { name: 'Kitchen' }).className).toContain(
      'border-[var(--color-ink)]',
    );
    expectNoBorderedControls(screen.getByRole('dialog'));
    fireEvent.change(screen.getByLabelText('Item note (optional)'), {
      target: { value: 'Tanpa botol' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save custom item/i }));

    expect(onSave).toHaveBeenCalledWith({
      name: 'Sirup Ekstra',
      unitPriceRp: 7000,
      station: 'KITCHEN',
      notes: 'Tanpa botol',
    });
  });

  it('switches cashier via SwitchPinModal and handles error + offline state', async () => {
    const onSwitched = vi.fn();
    const switchSpy = vi.spyOn(authApi, 'switchPin');
    switchSpy.mockRejectedValueOnce(new ApiError(401, 'INVALID_PIN', 'PIN kasir tidak sesuai.'));
    switchSpy.mockResolvedValueOnce({
      token: 'tok-2',
      expiresAt: '2026-12-24T00:00:00.000Z',
      user: {
        id: 'u2',
        outlet_id: 'outlet-1',
        name: 'Sari',
        email: null,
        role: 'CASHIER',
        is_active: true,
        has_pin: true,
        created_at: '2026-12-23T00:00:00.000Z',
        updated_at: '2026-12-23T00:00:00.000Z',
      },
    });

    const { rerender } = render(
      <SwitchPinModal
        open
        activeCashierName="Budi"
        isOnline={false}
        onClose={vi.fn()}
        onSwitched={onSwitched}
      />,
    );
    expect(screen.getByText(/needs? an internet connection/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch cashier' })).toBeDisabled();
    expectNoBorderedControls(screen.getByRole('dialog'));

    rerender(
      <SwitchPinModal
        open
        activeCashierName="Budi"
        isOnline
        onClose={vi.fn()}
        onSwitched={onSwitched}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch cashier' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('PIN kasir tidak sesuai.');
    });

    fireEvent.click(screen.getByRole('button', { name: '5' }));
    fireEvent.click(screen.getByRole('button', { name: '6' }));
    fireEvent.click(screen.getByRole('button', { name: '7' }));
    fireEvent.click(screen.getByRole('button', { name: '8' }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch cashier' }));

    await waitFor(() => {
      expect(onSwitched).toHaveBeenCalledWith(expect.objectContaining({ name: 'Sari' }));
    });
  });

  it('resumes and deletes drafts with inline confirmation and offline guard in DraftsModal', async () => {
    const fetchDrafts = vi.fn().mockResolvedValue({ drafts: [sampleDraft] });
    const deleteDraft = vi.fn().mockResolvedValue({ ok: true, id: 'draft-1' });
    const onResumeDraft = vi.fn();

    const { rerender } = render(
      <DraftsModal
        open
        isOnline={false}
        onClose={vi.fn()}
        onResumeDraft={onResumeDraft}
        fetchDrafts={fetchDrafts}
        deleteDraft={deleteDraft}
      />,
    );
    expect(screen.getByText(/needs? an internet connection/i)).toBeInTheDocument();
    expect(fetchDrafts).not.toHaveBeenCalled();

    rerender(
      <DraftsModal
        open
        isOnline
        onClose={vi.fn()}
        onResumeDraft={onResumeDraft}
        fetchDrafts={fetchDrafts}
        deleteDraft={deleteDraft}
      />,
    );

    expect(await screen.findByText('#D-001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onResumeDraft).toHaveBeenCalledWith(sampleDraft);

    const deleteBtn = screen.getByRole('button', { name: 'Delete draft' });
    expect(deleteBtn.querySelector('svg')).not.toBeNull();
    fireEvent.click(deleteBtn);
    const confirmDelete = screen.getByRole('button', { name: 'Yes, delete' });
    expect(confirmDelete.querySelector('svg')).not.toBeNull();
    expectNoBorderedControls(screen.getByRole('dialog'));
    fireEvent.click(confirmDelete);
    await waitFor(() => {
      expect(deleteDraft).toHaveBeenCalledWith('draft-1');
    });
    expectNoBorderedControls(screen.getByRole('dialog'));
  });
});

describe('PosWorkspace modal wiring & offline checkout / batch sync', () => {
  beforeEach(async () => {
    await clearOfflineDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('requires a stand number before dine-in payment, and takeaway never needs one', () => {
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{
            categories: [{ id: 'c2', name: 'Makanan', sortOrder: 1 }],
            products: [sampleSnackProduct],
            deliveryChannels: [],
            taxRules: {
              DINE_IN: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          }}
          activeShift={sampleActiveShift}
          shiftSummary={sampleShiftSummary}
          isOnlineOverride={false}
          outletName="Kopi Nusantara"
        />
      </MemoryRouter>,
    );

    // Empty cart: no stand warning yet.
    expect(screen.queryByText(/Dine-in orders need a stand number/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Roti Bakar/i }));
    expect(screen.getByText(/Dine-in orders need a stand number/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pay •/i })).not.toBeInTheDocument();

    // The pay button routes to the stand picker instead of checkout.
    fireEvent.click(screen.getByRole('button', { name: 'Choose a stand first' }));
    const standDialog = screen.getByRole('dialog', { name: 'Choose stand number' });
    // Picking a stand closes the picker.
    fireEvent.click(within(standDialog).getByRole('button', { name: 'Stand 12' }));
    expect(screen.queryByRole('dialog', { name: 'Choose stand number' })).not.toBeInTheDocument();

    expect(screen.queryByText(/Dine-in orders need a stand number/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay • Rp18\.000/i })).toBeEnabled();

    // Clearing the stand brings the warning back; Takeaway then needs none.
    fireEvent.click(screen.getByRole('button', { name: 'Stand 12' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Choose stand number' })).getByRole('button', {
        name: 'Clear stand',
      }),
    );
    expect(screen.getByRole('button', { name: 'Choose a stand first' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
    expect(screen.getByRole('button', { name: /Pay • Rp18\.000/i })).toBeInTheDocument();
  });

  function renderCashier(
    products: NormalizedPosProduct[],
    props: Partial<Parameters<typeof PosWorkspace>[0]> = {},
  ) {
    return render(cashier(products, props));
  }

  /** The cashier on a catalog of these menus; rerender it to hand over a refreshed catalog. */
  function cashier(
    products: NormalizedPosProduct[],
    props: Partial<Parameters<typeof PosWorkspace>[0]> = {},
  ) {
    return (
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{
            categories: [
              { id: 'c1', name: 'Kopi', sortOrder: 1 },
              { id: 'c2', name: 'Makanan', sortOrder: 2 },
            ],
            products,
            deliveryChannels: [],
            taxRules: {
              DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          }}
          activeShift={sampleActiveShift}
          shiftSummary={sampleShiftSummary}
          isOnlineOverride={false}
          outletName="Kopi Nusantara"
          {...props}
        />
      </MemoryRouter>
    );
  }

  /**
   * Menu card, not the cart's Edit/Increase buttons that repeat the name. A card's accessible name
   * is its photo alt, an optional "N in cart" badge, the name and the price, so it starts with the
   * name and has a price after it.
   */
  const menuCard = (name: string) =>
    screen.getByRole('button', {
      name: new RegExp(`^(\\d+ in cart )?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*Rp\\d`),
    });
  const cartRows = () => within(screen.getByLabelText('Order cart')).queryAllByRole('listitem');
  /** A Bill line's short summary under its name (options, combo contents, note), or null. */
  const lineSummary = (row: HTMLElement) =>
    row.querySelector('[data-bill-summary]')?.textContent ?? null;

  const EMPTY_CART_COPY = 'The cart is empty. Tap a menu item to add it.';

  /** The options popup (a modal dialog over the screen). */
  const optionsPanel = () => screen.getByRole('dialog', { name: /^Options for / });
  const queryOptionsPanel = () => screen.queryByRole('dialog', { name: /^Options for / });

  /**
   * Tap a menu with options and confirm. The panel opens with the default options picked, so the
   * common order is the tap and Add to cart.
   */
  const addWithDefaults = (name: string) => {
    fireEvent.click(menuCard(name));
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: /Add to cart/i }));
  };

  it('opens the options panel on tap and adds nothing until Add to cart', () => {
    renderCashier([sampleDrinkProduct]);

    fireEvent.click(menuCard('Caffe Latte'));

    const panel = screen.getByRole('dialog', { name: 'Options for Caffe Latte' });
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(cartRows()).toHaveLength(0);
    expect(screen.getByText(EMPTY_CART_COPY)).toBeInTheDocument();
    const add = within(panel).getByRole('button', { name: /Add to cart/i });
    expect(add.className).toContain('bg-[var(--color-ink)]');

    fireEvent.click(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(add);

    expect(queryOptionsPanel()).not.toBeInTheDocument();
    const rows = cartRows();
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText('Soy Milk')).toBeInTheDocument();
  });

  it('opens as a popup over the screen: the menu and the Bill stay in place under the dimmed page', () => {
    renderCashier([sampleDrinkProduct, sampleSnackProduct]);
    const card = menuCard('Caffe Latte');
    fireEvent.click(card);

    const panel = optionsPanel();
    expect(panel).toHaveAttribute('aria-modal', 'true');
    // Not in the menu area: the grid and the categories keep their place, nothing moves under it.
    const main = screen.getByRole('main', { name: 'Menus' });
    expect(main).not.toContainElement(panel);
    expect(within(main).getByRole('button', { name: /^Roti Bakar/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Order cart')).toBeInTheDocument();

    // A tap on the dimmed page closes it without adding, and focus goes back to the card.
    fireEvent.click(panel.previousElementSibling!);
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(cartRows()).toHaveLength(0);
    expect(document.activeElement).toBe(card);
  });

  it('moves focus into the panel and back to the card on Add to cart, X and Escape', () => {
    renderCashier([sampleDrinkProduct]);
    const card = menuCard('Caffe Latte');

    fireEvent.click(card);
    expect(document.activeElement).toBe(
      within(optionsPanel()).getByRole('heading', { name: 'Caffe Latte' }),
    );
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: /Add to cart/i }));
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(card);
    expect(cartRows()).toHaveLength(1);

    // X closes without adding.
    fireEvent.click(card);
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: 'Close options' }));
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(card);

    // Escape with focus inside the panel closes it without adding.
    fireEvent.click(card);
    fireEvent.click(within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(card);
    expect(cartRows()).toHaveLength(1);
    expect(
      within(cartRows()[0]).getByRole('button', { name: 'Change Caffe Latte quantity' }),
    ).toHaveTextContent('1');
  });

  it('drops unsaved choices when the panel closes: the next opening starts from the defaults', () => {
    renderCashier([sampleDrinkProduct, sampleSnackProduct, sampleComboProduct]);

    fireEvent.click(menuCard('Caffe Latte'));
    fireEvent.click(within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: 'Close options' }));

    fireEvent.click(menuCard('Paket Pagi'));
    expect(screen.getAllByRole('dialog', { name: /^Options for / })).toHaveLength(1);
    expect(optionsPanel()).toHaveAccessibleName('Options for Paket Pagi');
    expect(document.activeElement).toBe(
      within(optionsPanel()).getByRole('heading', { name: 'Paket Pagi' }),
    );
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: 'Close options' }));

    // Back on Caffe Latte the defaults are picked again: the Soy Milk choice was dropped.
    fireEvent.click(menuCard('Caffe Latte'));
    expect(within(optionsPanel()).getByRole('button', { name: /^Pilihan Susu/ })).toHaveTextContent('Fresh Milk');
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: /^Pilihan Susu/, expanded: false }));
    const milk = within(optionsPanel()).getByRole('radiogroup', { name: 'Pilihan Susu' });
    expect(within(milk).getByRole('radio', { name: /Fresh Milk/i, hidden: true })).toHaveAttribute('aria-checked', 'true');
    expect(within(milk).getByRole('radio', { name: /Soy Milk/i, hidden: true })).toHaveAttribute('aria-checked', 'false');
    expect(cartRows()).toHaveLength(0);
  });

  it('adds the default options with Add to cart and merges the same options into one line', () => {
    renderCashier([sampleDrinkProduct]);

    addWithDefaults('Caffe Latte');
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(cartRows()).toHaveLength(1);
    // Fresh Milk is the default pick, so the line has no summary.
    expect(cartRows()[0].querySelector('[data-bill-summary]')).toBeNull();

    addWithDefaults('Caffe Latte');
    expect(cartRows()).toHaveLength(1);
    expect(
      within(cartRows()[0]).getByRole('button', { name: 'Change Caffe Latte quantity' }),
    ).toHaveTextContent('2');
  });

  it('merges the chosen quantity into the line, and keeps other options and notes on their own lines', () => {
    renderCashier([sampleDrinkProduct]);
    const qty = (row: HTMLElement) =>
      within(row).getByRole('button', { name: 'Change Caffe Latte quantity' });

    addWithDefaults('Caffe Latte');
    fireEvent.click(menuCard('Caffe Latte'));
    let panel = optionsPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Increase quantity' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Increase quantity' }));
    fireEvent.click(within(panel).getByRole('button', { name: /Add to cart/i }));
    expect(cartRows()).toHaveLength(1);
    expect(qty(cartRows()[0])).toHaveTextContent('4');

    // Another milk is another line.
    fireEvent.click(menuCard('Caffe Latte'));
    panel = optionsPanel();
    fireEvent.click(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(within(panel).getByRole('button', { name: /Add to cart/i }));
    expect(cartRows()).toHaveLength(2);
    expect(within(cartRows()[1]).getByText('Soy Milk')).toBeInTheDocument();

    // A note makes the line its own, even with the default milk.
    fireEvent.click(menuCard('Caffe Latte'));
    panel = optionsPanel();
    fireEvent.change(within(panel).getByLabelText('Extra note (optional)'), {
      target: { value: 'no sugar' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: /Add to cart/i }));
    const rows = cartRows();
    expect(rows).toHaveLength(3);
    expect(qty(rows[0])).toHaveTextContent('4');
    expect(qty(rows[1])).toHaveTextContent('1');
    expect(qty(rows[2])).toHaveTextContent('1');
    expect(lineSummary(rows[2])).toBe('Note: no sugar');
  });

  it('keeps an edited line separate from the next add', () => {
    renderCashier([sampleDrinkProduct]);

    addWithDefaults('Caffe Latte');
    addWithDefaults('Caffe Latte');
    expect(
      within(cartRows()[0]).getByRole('button', { name: 'Change Caffe Latte quantity' }),
    ).toHaveTextContent('2');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Caffe Latte' }));
    const editPanel = optionsPanel();
    fireEvent.click(within(editPanel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(within(editPanel).getByRole('button', { name: /Save changes/i }));
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(cartRows()).toHaveLength(1);
    expect(within(cartRows()[0]).getByText('Soy Milk')).toBeInTheDocument();

    addWithDefaults('Caffe Latte');
    const rows = cartRows();
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Soy Milk')).toBeInTheDocument();
    expect(rows[1].querySelector('[data-bill-summary]')).toBeNull();
    expect(
      within(rows[1]).getByRole('button', { name: 'Change Caffe Latte quantity' }),
    ).toHaveTextContent('1');
  });

  it('opens the same panel pre-filled from Edit, saves in place without merging, and returns focus to Edit', () => {
    renderCashier([sampleDrinkProduct]);

    addWithDefaults('Caffe Latte');
    fireEvent.click(menuCard('Caffe Latte'));
    fireEvent.click(within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(within(optionsPanel()).getByRole('button', { name: /Add to cart/i }));
    expect(cartRows()).toHaveLength(2);

    // Edit the Soy Milk line back to the default milk: it now equals line 1, and still stays apart.
    const edit = within(cartRows()[1]).getByRole('button', { name: 'Edit Caffe Latte' });
    fireEvent.click(edit);
    const panel = screen.getByRole('dialog', { name: 'Options for Caffe Latte' });
    expect(document.activeElement).toBe(within(panel).getByRole('heading', { name: 'Caffe Latte' }));
    expect(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true })).toHaveAttribute('aria-checked', 'true');
    expect(within(panel).queryByRole('button', { name: /Add to cart/i })).not.toBeInTheDocument();
    const save = within(panel).getByRole('button', { name: /Save changes/i });
    expect(save.className).toContain('bg-[var(--color-ink)]');
    expect(save.className).toContain('flex-1');

    fireEvent.click(within(panel).getByRole('radio', { name: /Fresh Milk/i, hidden: true }));
    fireEvent.click(save);

    expect(queryOptionsPanel()).not.toBeInTheDocument();
    const rows = cartRows();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.querySelector('[data-bill-summary]')).toBeNull();
      expect(within(row).getByRole('button', { name: 'Change Caffe Latte quantity' })).toHaveTextContent('1');
    }
    expect(document.activeElement).toBe(edit);
  });

  describe('a quantity changed in the cart while the edit panel is open', () => {
    const lineQty = () =>
      within(cartRows()[0]).getByRole('button', { name: 'Change Caffe Latte quantity' });
    const panelQuantity = () => within(optionsPanel()).getByRole('group', { name: 'Quantity' });
    const save = () => within(optionsPanel()).getByRole('button', { name: /Save changes/i });

    it('keeps the cart stepper quantity on Save changes, with the quantity and the picks following', () => {
      renderCashier([sampleDrinkProduct]);
      addWithDefaults('Caffe Latte');

      fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));
      fireEvent.click(within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
      fireEvent.click(
        within(cartRows()[0]).getByRole('button', { name: 'Increase Caffe Latte quantity' }),
      );

      // The panel shows the cart line's quantity, and the Soy Milk pick made in it stays.
      expect(within(panelQuantity()).getByText('2')).toBeInTheDocument();
      expect(within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(save()).toHaveTextContent('Save changes • Rp64.000');

      fireEvent.click(save());
      expect(queryOptionsPanel()).not.toBeInTheDocument();
      expect(cartRows()).toHaveLength(1);
      expect(lineQty()).toHaveTextContent('2');
      expect(within(cartRows()[0]).getByText('Soy Milk')).toBeInTheDocument();
    });

    it('keeps a quantity set with the cart numpad on Save changes', () => {
      renderCashier([sampleDrinkProduct]);
      addWithDefaults('Caffe Latte');

      fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));
      fireEvent.click(lineQty());
      const numpad = screen.getByRole('dialog', { name: 'Change quantity: Caffe Latte' });
      fireEvent.click(within(numpad).getByRole('button', { name: 'Clear' }));
      fireEvent.click(within(numpad).getByRole('button', { name: '5' }));
      fireEvent.click(within(numpad).getByRole('button', { name: 'Save quantity' }));

      expect(within(panelQuantity()).getByText('5')).toBeInTheDocument();
      fireEvent.click(save());
      expect(lineQty()).toHaveTextContent('5');
    });

    it('lets the quantity changed in the panel win, also after a cart change', () => {
      renderCashier([sampleDrinkProduct]);
      addWithDefaults('Caffe Latte');

      // Only the panel changes: its quantity is saved.
      fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));
      fireEvent.click(within(panelQuantity()).getByRole('button', { name: 'Increase quantity' }));
      fireEvent.click(within(panelQuantity()).getByRole('button', { name: 'Increase quantity' }));
      expect(lineQty()).toHaveTextContent('1');
      fireEvent.click(save());
      expect(lineQty()).toHaveTextContent('3');

      // The cart changes first, then the panel: the panel's later value is saved.
      fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));
      fireEvent.click(
        within(cartRows()[0]).getByRole('button', { name: 'Increase Caffe Latte quantity' }),
      );
      expect(within(panelQuantity()).getByText('4')).toBeInTheDocument();
      fireEvent.click(within(panelQuantity()).getByRole('button', { name: 'Decrease quantity' }));
      fireEvent.click(within(panelQuantity()).getByRole('button', { name: 'Decrease quantity' }));
      expect(within(panelQuantity()).getByText('2')).toBeInTheDocument();
      fireEvent.click(save());
      expect(cartRows()).toHaveLength(1);
      expect(lineQty()).toHaveTextContent('2');
    });
  });

  it('closes the edit panel when its line leaves the cart', () => {
    renderCashier([sampleDrinkProduct]);

    addWithDefaults('Caffe Latte');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Caffe Latte' }));
    expect(optionsPanel()).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Caffe Latte' }));
    expect(cartRows()).toHaveLength(0);
    expect(queryOptionsPanel()).not.toBeInTheDocument();
  });

  describe('Pay and Save draft while an options panel is open', () => {
    const payButton = () => screen.getByRole('button', { name: /Pay •/i });
    const saveButton = () =>
      within(screen.getByLabelText('Order cart')).getByRole('button', { name: 'Save' });
    const paymentDialog = () => screen.queryByRole('dialog', { name: 'Order payment' });
    const ADD_NOTICE = '"Caffe Latte" is not in the order yet. Add it or close its options.';
    const EDIT_NOTICE = 'Changes to "Caffe Latte" are not saved yet. Save or close its options.';
    const soy = () => within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true });

    it('keeps Pay from proceeding in add mode: notice, panel and picks stay, and Pay works once it is closed', () => {
      renderCashier([sampleDrinkProduct, sampleSnackProduct]);
      fireEvent.click(menuCard('Roti Bakar'));
      pickStandFromCart(12);
      fireEvent.click(menuCard('Caffe Latte'));
      fireEvent.click(soy());

      // Not disabled: the tap answers instead.
      expect(payButton()).toBeEnabled();
      fireEvent.click(payButton());

      expect(paymentDialog()).not.toBeInTheDocument();
      expect(screen.getByText(ADD_NOTICE)).toBeInTheDocument();
      expect(optionsPanel()).toHaveAccessibleName('Options for Caffe Latte');
      expect(soy()).toHaveAttribute('aria-checked', 'true');
      expect(cartRows()).toHaveLength(1);

      fireEvent.click(within(optionsPanel()).getByRole('button', { name: 'Close options' }));
      fireEvent.click(payButton());
      expect(paymentDialog()).toBeInTheDocument();
    });

    it('keeps Pay from proceeding in edit mode with its own notice, and Pay works after Save changes', () => {
      renderCashier([sampleDrinkProduct]);
      addWithDefaults('Caffe Latte');
      pickStandFromCart(12);
      fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));
      fireEvent.click(soy());

      fireEvent.click(payButton());

      expect(paymentDialog()).not.toBeInTheDocument();
      expect(screen.getByText(EDIT_NOTICE)).toBeInTheDocument();
      expect(screen.queryByText(ADD_NOTICE)).not.toBeInTheDocument();
      expect(optionsPanel()).toHaveAccessibleName('Options for Caffe Latte');
      expect(soy()).toHaveAttribute('aria-checked', 'true');

      fireEvent.click(within(optionsPanel()).getByRole('button', { name: /Save changes/i }));
      expect(within(cartRows()[0]).getByText('Soy Milk')).toBeInTheDocument();
      fireEvent.click(payButton());
      expect(paymentDialog()).toBeInTheDocument();
    });

    it('keeps Save draft from saving in add mode, and saves once the panel is closed', async () => {
      const onSaveDraft = vi.fn();
      renderCashier([sampleDrinkProduct, sampleSnackProduct], {
        isOnlineOverride: true,
        onSaveDraft,
      });
      fireEvent.click(menuCard('Roti Bakar'));
      fireEvent.click(menuCard('Caffe Latte'));
      fireEvent.click(soy());

      expect(saveButton()).toBeEnabled();
      fireEvent.click(saveButton());

      expect(onSaveDraft).not.toHaveBeenCalled();
      expect(screen.getByText(ADD_NOTICE)).toBeInTheDocument();
      expect(optionsPanel()).toHaveAccessibleName('Options for Caffe Latte');
      expect(soy()).toHaveAttribute('aria-checked', 'true');

      fireEvent.click(within(optionsPanel()).getByRole('button', { name: 'Close options' }));
      fireEvent.click(saveButton());
      await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
      // The saved draft leaves the Bill: the cart starts over, so Save waits for a new item.
      await waitFor(() => expect(cartRows()).toHaveLength(0));
      expect(saveButton()).toBeDisabled();
    });

    it('keeps Save draft from saving in edit mode with the edit notice', async () => {
      const onSaveDraft = vi.fn();
      renderCashier([sampleDrinkProduct], { isOnlineOverride: true, onSaveDraft });
      addWithDefaults('Caffe Latte');
      fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));
      fireEvent.click(soy());

      fireEvent.click(saveButton());

      expect(onSaveDraft).not.toHaveBeenCalled();
      expect(screen.getByText(EDIT_NOTICE)).toBeInTheDocument();
      expect(optionsPanel()).toHaveAccessibleName('Options for Caffe Latte');

      fireEvent.click(within(optionsPanel()).getByRole('button', { name: /Save changes/i }));
      fireEvent.click(saveButton());
      await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
      // The saved draft leaves the Bill: the cart starts over, so Save waits for a new item.
      await waitFor(() => expect(cartRows()).toHaveLength(0));
      expect(saveButton()).toBeDisabled();
    });
  });

  it('opens the note editor for an option line whose menu sold out, says why, and keeps its options and quantity', () => {
    const { rerender } = renderCashier([sampleDrinkProduct, sampleSnackProduct]);
    addWithDefaults('Caffe Latte');
    fireEvent.click(
      within(cartRows()[0]).getByRole('button', { name: 'Increase Caffe Latte quantity' }),
    );
    rerender(cashier([{ ...sampleDrinkProduct, isAvailable: false }, sampleSnackProduct]));

    fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));

    // No options panel for a sold-out menu: the plain note editor, with the reason.
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(
      screen.getByText('"Caffe Latte" is sold out, so only its note can be changed.'),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Item note'), { target: { value: 'less sugar' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));

    const rows = cartRows();
    expect(rows).toHaveLength(1);
    expect(lineSummary(rows[0])).toBe('Note: less sugar');
    expect(
      within(rows[0]).getByRole('button', { name: 'Change Caffe Latte quantity' }),
    ).toHaveTextContent('2');
  });

  it('adds a plain menu on tap without opening options and merges the next tap into the line', () => {
    renderCashier([sampleDrinkProduct, sampleSnackProduct]);

    fireEvent.click(menuCard('Roti Bakar'));
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(cartRows()).toHaveLength(1);

    fireEvent.click(menuCard('Roti Bakar'));
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(cartRows()).toHaveLength(1);
    expect(
      within(cartRows()[0]).getByRole('button', { name: 'Change Roti Bakar quantity' }),
    ).toHaveTextContent('2');
  });

  it('opens the options panel when a combo is tapped and adds nothing', () => {
    renderCashier([sampleDrinkProduct, sampleSnackProduct, sampleComboProduct]);

    fireEvent.click(menuCard('Paket Pagi'));

    expect(screen.getByRole('dialog', { name: 'Options for Paket Pagi' })).toBeInTheDocument();
    expect(cartRows()).toHaveLength(0);
    expect(screen.getByText(EMPTY_CART_COPY)).toBeInTheDocument();
  });

  it('does not open the options for a sold-out menu', () => {
    renderCashier([{ ...sampleDrinkProduct, isAvailable: false }]);

    // The "Sold out" overlay comes first in the card's name, so menuCard() does not match it.
    const card = screen.getByRole('button', { name: /Caffe Latte/ });
    expect(card).toBeDisabled();
    fireEvent.click(card);

    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(cartRows()).toHaveLength(0);
  });

  describe('the menu changes in the catalog while its panel is open', () => {
    it('shows the live menu: a new price reaches the header, the button and the added line, and the picks stay', () => {
      const { rerender } = renderCashier([sampleDrinkProduct, sampleSnackProduct]);
      fireEvent.click(menuCard('Caffe Latte'));
      fireEvent.click(within(optionsPanel()).getByRole('radio', { name: /Soy Milk/i, hidden: true }));

      rerender(cashier([{ ...sampleDrinkProduct, priceRp: 30000 }, sampleSnackProduct]));

      const panel = optionsPanel();
      expect(within(panel).getByText('Rp30.000')).toBeInTheDocument();
      expect(within(panel).getByRole('radio', { name: /Soy Milk/i, hidden: true })).toHaveAttribute('aria-checked', 'true');
      const add = within(panel).getByRole('button', { name: /^Add to cart • / });
      expect(add).toHaveTextContent('Add to cart • Rp34.000');
      fireEvent.click(add);
      expect(cartRows()).toHaveLength(1);
      expect(within(cartRows()[0]).getByText('Rp34.000')).toBeInTheDocument();
    });

    it('closes the panel with a notice when the menu sells out, adds nothing, and puts focus on the menu area', () => {
      const { rerender } = renderCashier([sampleDrinkProduct, sampleSnackProduct]);
      fireEvent.click(menuCard('Caffe Latte'));
      expect(document.activeElement).toBe(within(optionsPanel()).getByRole('heading', { name: 'Caffe Latte' }));

      rerender(cashier([{ ...sampleDrinkProduct, isAvailable: false }, sampleSnackProduct]));

      expect(queryOptionsPanel()).not.toBeInTheDocument();
      expect(screen.getByText('"Caffe Latte" just sold out, so its options were closed.')).toBeInTheDocument();
      expect(cartRows()).toHaveLength(0);
      // The card is still there but disabled, so focus cannot go back to it.
      expect(document.activeElement).toBe(screen.getByRole('main', { name: 'Menus' }));
    });

    it('closes the panel with a notice when the menu leaves the catalog, leaving focus where the cashier put it', () => {
      const { rerender } = renderCashier([sampleDrinkProduct, sampleSnackProduct]);
      fireEvent.click(menuCard('Caffe Latte'));
      const search = screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' });
      search.focus();

      rerender(cashier([sampleSnackProduct]));

      expect(queryOptionsPanel()).not.toBeInTheDocument();
      expect(
        screen.getByText('"Caffe Latte" was taken off the menu, so its options were closed.'),
      ).toBeInTheDocument();
      expect(search).toHaveFocus();
    });

    it('closes an edit panel the same way and keeps the line in the cart', () => {
      const { rerender } = renderCashier([sampleDrinkProduct, sampleSnackProduct]);
      addWithDefaults('Caffe Latte');
      fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));
      expect(optionsPanel()).toBeInTheDocument();

      rerender(cashier([{ ...sampleDrinkProduct, isAvailable: false }, sampleSnackProduct]));

      expect(queryOptionsPanel()).not.toBeInTheDocument();
      expect(screen.getByText('"Caffe Latte" just sold out, so its options were closed.')).toBeInTheDocument();
      expect(cartRows()).toHaveLength(1);
      // Edit on a sold-out menu opens the note editor with the reason, not the panel.
      fireEvent.click(within(cartRows()[0]).getByRole('button', { name: 'Edit Caffe Latte' }));
      expect(queryOptionsPanel()).not.toBeInTheDocument();
      expect(
        screen.getByText('"Caffe Latte" is sold out, so only its note can be changed.'),
      ).toBeInTheDocument();
      expect(screen.getByLabelText('Item note')).toBeInTheDocument();
    });
  });

  it('puts focus on the menu area when the panel closes and the card that opened it is gone', () => {
    renderCashier([sampleDrinkProduct, sampleSnackProduct]);
    fireEvent.click(menuCard('Caffe Latte'));
    // The search filters the card away while the panel stays open.
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search menu or scan a barcode' }), {
      target: { value: 'roti' },
    });
    expect(screen.queryByRole('button', { name: /^Caffe Latte.*Rp\d/ })).not.toBeInTheDocument();

    fireEvent.click(within(optionsPanel()).getByRole('button', { name: 'Close options' }));
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('main', { name: 'Menus' }));
  });

  describe('a combo whose component takes options', () => {
    /** Caffe Latte with only its optional Topping group, so the combo's default add picks nothing. */
    const toppingOnlyLatte: NormalizedPosProduct = {
      ...sampleDrinkProduct,
      variantGroups: sampleDrinkProduct.variantGroups.filter((group) => group.id === 'vg-top'),
    };
    const addComboWithShot = () => {
      fireEvent.click(menuCard('Paket Pagi'));
      const panel = optionsPanel();
      fireEvent.click(within(panel).getByRole('button', { name: /^Topping/, expanded: false }));
      fireEvent.click(within(panel).getByRole('checkbox', { name: /Extra Shot/i }));
      fireEvent.click(within(panel).getByRole('button', { name: /Add to cart/i }));
    };
    const qtyOf = (row: HTMLElement) =>
      within(row).getByRole('button', { name: 'Change Paket Pagi quantity' });

    it('keeps a pick in a component on its own line after a no-picks line of the same combo', () => {
      renderCashier([toppingOnlyLatte, sampleSnackProduct, sampleComboProduct]);

      addWithDefaults('Paket Pagi');
      expect(cartRows()).toHaveLength(1);
      expect(lineSummary(cartRows()[0])).toBe('2x Caffe Latte, Roti Bakar');

      addComboWithShot();
      const rows = cartRows();
      expect(rows).toHaveLength(2);
      expect(qtyOf(rows[0])).toHaveTextContent('1');
      expect(lineSummary(rows[0])).toBe('2x Caffe Latte, Roti Bakar');
      expect(qtyOf(rows[1])).toHaveTextContent('1');
      expect(lineSummary(rows[1])).toBe('2x Caffe Latte (Extra Shot), Roti Bakar');
    });

    it('does not merge the same pick added twice either: a combo with component picks is always a new line', () => {
      renderCashier([toppingOnlyLatte, sampleSnackProduct, sampleComboProduct]);

      addComboWithShot();
      addComboWithShot();
      const rows = cartRows();
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(qtyOf(row)).toHaveTextContent('1');
        expect(lineSummary(row)).toBe('2x Caffe Latte (Extra Shot), Roti Bakar');
      }
    });
  });

  it('opens the panel for a combo without variant-selectable components, and merges the same combo added twice', () => {
    const plainCombo: NormalizedPosProduct = {
      ...sampleComboProduct,
      comboItems: sampleComboProduct.comboItems.map((item) => ({
        ...item,
        allowVariantSelection: false,
      })),
    };
    renderCashier([sampleDrinkProduct, sampleSnackProduct, plainCombo]);

    addWithDefaults('Paket Pagi');
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    expect(cartRows()).toHaveLength(1);
    expect(lineSummary(cartRows()[0])).toBe('2x Caffe Latte, Roti Bakar');

    addWithDefaults('Paket Pagi');
    expect(cartRows()).toHaveLength(1);
    expect(
      within(cartRows()[0]).getByRole('button', { name: 'Change Paket Pagi quantity' }),
    ).toHaveTextContent('2');
  });

  describe('payment method in the payment popup', () => {
    const popupCatalog = {
      categories: [{ id: 'c2', name: 'Makanan', sortOrder: 1 }],
      products: [sampleSnackProduct],
      deliveryChannels: [
        { code: 'GOFOOD' as const, name: 'GoFood', defaultMarkupPct: 25, commissionPct: 20 },
      ],
      taxRules: {
        DINE_IN: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
        TAKEAWAY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
        DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
      },
    };

    function popupCashier(
      isOnline: boolean,
      onOpenCheckout?: (context: { orderType: string }) => void,
    ) {
      return (
        <MemoryRouter>
          <PosWorkspace
            initialCatalog={popupCatalog}
            activeShift={sampleActiveShift}
            shiftSummary={sampleShiftSummary}
            isOnlineOverride={isOnline}
            onOpenCheckout={onOpenCheckout}
            outletName="Kopi Nusantara"
          />
        </MemoryRouter>
      );
    }

    /** Takeaway needs no stand, so one tap on a menu card makes the cart payable. */
    function startTakeaway(isOnline = true, onOpenCheckout?: (context: { orderType: string }) => void) {
      const view = render(popupCashier(isOnline, onOpenCheckout));
      fireEvent.click(screen.getByRole('tab', { name: 'Takeaway' }));
      fireEvent.click(menuCard('Roti Bakar'));
      return view;
    }

    const cart = () => screen.getByLabelText('Order cart');
    const openPayment = () => fireEvent.click(screen.getByRole('button', { name: /^Pay •/ }));
    const dialog = () => screen.getByRole('dialog', { name: 'Order payment' });
    const method = (name: RegExp) => within(dialog()).getByRole('button', { name });
    /** The method buttons the popup lists, in its order, by their full names (the tiles show shorter ones). */
    const methodLabels = () =>
      within(within(dialog()).getByText('Payment method').parentElement as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'));
    const pressed = (el: HTMLElement) => el.getAttribute('aria-pressed') === 'true';

    it('has no payment method buttons in the cart: the footer holds the Total row and Pay', () => {
      startTakeaway();

      expect(within(cart()).queryByRole('group', { name: 'Payment method' })).not.toBeInTheDocument();
      for (const name of [/^Cash$/, /^QRIS$/, /^Card$/]) {
        expect(within(cart()).queryByRole('button', { name })).not.toBeInTheDocument();
      }
      expect(within(cart()).getByRole('button', { name: /^Pay • Rp18\.000$/ })).toBeEnabled();
      // Pay is what opens the choice; nothing has opened it yet.
      expect(screen.queryByRole('dialog', { name: 'Order payment' })).not.toBeInTheDocument();

      // A delivery order has no payment buttons in the cart either.
      fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
      expect(within(cart()).queryByRole('group', { name: 'Payment method' })).not.toBeInTheDocument();
      expect(
        within(cart()).queryByRole('button', { name: /^(Cash|QRIS|Card|Paid in GoFood app)$/ }),
      ).not.toBeInTheDocument();
    });

    it('keeps the folded coupon field and the price breakdown above Pay', () => {
      startTakeaway();
      fireEvent.click(within(cart()).getByRole('button', { name: 'Show price details and coupon' }));
      const coupon = within(cart()).getByRole('button', { name: 'Coupon code' });
      const subtotal = within(cart()).getByText('Subtotal');
      const pay = within(cart()).getByRole('button', { name: /Pay •/i });
      const follows = (a: Node, b: Node) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(follows(coupon, subtotal)).toBe(true);
      expect(follows(subtotal, pay)).toBe(true);
    });

    it.each([
      ['Dine in', true],
      ['Takeaway', false],
    ])('opens Order payment on Cash for a %s order, with Cash, QRIS and Card on offer', (tab, needsStand) => {
      render(popupCashier(true));
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      fireEvent.click(menuCard('Roti Bakar'));
      if (needsStand) pickStandFromCart(12);
      openPayment();

      expect(methodLabels()).toEqual(['Cash', 'Static QRIS', 'Debit/credit card']);
      expect(pressed(method(/^Cash$/))).toBe(true);
      expect(pressed(method(/Static QRIS/))).toBe(false);
      expect(pressed(method(/Debit\/credit card/))).toBe(false);
    });

    it('opens Order payment on the settlement method for a GoFood order, with no card on offer', () => {
      render(popupCashier(true));
      fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
      fireEvent.click(menuCard('Roti Bakar'));
      openPayment();

      expect(pressed(method(/GoFood settlement/))).toBe(true);
      expect(methodLabels()).toEqual(['GoFood settlement', 'Cash', 'Static QRIS']);
      expect(
        within(dialog()).queryByRole('button', { name: /Debit\/credit card/ }),
      ).not.toBeInTheDocument();
    });

    it('opens Order payment on Cash for a cafe courier delivery, with only Cash and QRIS on offer', () => {
      render(
        <MemoryRouter>
          <PosWorkspace
            initialCatalog={{
              ...popupCatalog,
              deliveryChannels: [
                ...popupCatalog.deliveryChannels,
                { code: 'CAFE_COURIER' as const, name: 'Cafe courier', defaultMarkupPct: 0, commissionPct: 0 },
              ],
            }}
            activeShift={sampleActiveShift}
            shiftSummary={sampleShiftSummary}
            isOnlineOverride
            outletName="Kopi Nusantara"
          />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
      fireEvent.change(screen.getByLabelText('Delivery channel'), { target: { value: 'CAFE_COURIER' } });
      fireEvent.click(menuCard('Roti Bakar'));
      openPayment();

      expect(methodLabels()).toEqual(['Cash', 'Static QRIS']);
      expect(pressed(method(/^Cash$/))).toBe(true);
    });

    it('opens Order payment on Cash for a delivery order with no channel chosen yet', () => {
      render(
        <MemoryRouter>
          <PosWorkspace
            initialCatalog={{ ...popupCatalog, deliveryChannels: [] }}
            activeShift={sampleActiveShift}
            shiftSummary={sampleShiftSummary}
            isOnlineOverride
            outletName="Kopi Nusantara"
          />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
      fireEvent.click(menuCard('Roti Bakar'));
      openPayment();

      expect(methodLabels()).toEqual(['Cash', 'Static QRIS']);
      expect(pressed(method(/^Cash$/))).toBe(true);
    });

    it('sends CARD when the cashier picks Card in the popup and confirms', async () => {
      const checkout = vi.spyOn(ordersApi, 'checkout').mockResolvedValueOnce({
        order: {
          ...sampleDraft,
          id: 'ord-card',
          orderNumber: '#042',
          status: 'PAID',
          subtotalRp: 18000,
          totalRp: 18000,
          payments: [],
        },
        kdsTickets: [],
        printJobs: [],
        hasStockAnomaly: false,
        negativeStockIngredients: [],
      });
      startTakeaway(true);
      openPayment();

      fireEvent.click(method(/Debit\/credit card/));
      fireEvent.click(within(dialog()).getByRole('button', { name: /Complete payment/i }));

      await waitFor(() => expect(checkout).toHaveBeenCalledTimes(1));
      expect(checkout.mock.calls[0][0].payments).toEqual([{ method: 'CARD', amountRp: 18000 }]);
      expect(await screen.findByText('#042')).toBeInTheDocument();
    });

    it('opens on the default method every time, not on the last pick', () => {
      startTakeaway();
      openPayment();
      fireEvent.click(method(/Debit\/credit card/));
      expect(pressed(method(/Debit\/credit card/))).toBe(true);
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog', { name: 'Order payment' })).not.toBeInTheDocument();

      openPayment();
      expect(pressed(method(/^Cash$/))).toBe(true);
      expect(pressed(method(/Debit\/credit card/))).toBe(false);
    });

    it('disables QRIS in the popup offline with Needs a connection, and opens on Cash', () => {
      startTakeaway(false);
      openPayment();

      const qris = method(/Static QRIS/);
      expect(qris).toBeDisabled();
      expect(qris).toHaveTextContent('Needs a connection');
      expect(within(dialog()).getAllByText('Needs a connection')).toHaveLength(1);
      expect(method(/^Cash$/)).toBeEnabled();
      expect(pressed(method(/^Cash$/))).toBe(true);
      expect(method(/Debit\/credit card/)).toBeEnabled();
      expect(within(dialog()).getByRole('status')).toHaveTextContent(
        'Offline mode is on. Only cash and card/EDC are available.',
      );
    });

    it('keeps the delivery settlement enabled offline while QRIS is blocked', () => {
      render(popupCashier(false));
      fireEvent.click(screen.getByRole('tab', { name: 'Delivery' }));
      fireEvent.click(menuCard('Roti Bakar'));
      openPayment();

      expect(method(/GoFood settlement/)).toBeEnabled();
      expect(pressed(method(/GoFood settlement/))).toBe(true);
      expect(method(/Static QRIS/)).toBeDisabled();
      expect(method(/Static QRIS/)).toHaveTextContent('Needs a connection');
    });

    it('falls back to Cash when the connection drops with QRIS picked, and keeps Cash when it returns', () => {
      const { rerender } = startTakeaway(true);
      openPayment();
      fireEvent.click(method(/Static QRIS/));
      expect(pressed(method(/Static QRIS/))).toBe(true);
      expect(method(/Static QRIS/)).not.toHaveTextContent('Needs a connection');

      rerender(popupCashier(false));
      expect(method(/Static QRIS/)).toBeDisabled();
      expect(method(/Static QRIS/)).toHaveTextContent('Needs a connection');
      expect(pressed(method(/^Cash$/))).toBe(true);
      expect(pressed(method(/Static QRIS/))).toBe(false);

      // Back online the cashier gets QRIS back, but the fallback was a real change, so Cash stays.
      rerender(popupCashier(true));
      expect(method(/Static QRIS/)).toBeEnabled();
      expect(pressed(method(/^Cash$/))).toBe(true);
    });

    it('queues the Card payment picked in the popup offline, and the next order opens on Cash', async () => {
      startTakeaway(false);
      openPayment();
      fireEvent.click(method(/Debit\/credit card/));
      fireEvent.click(within(dialog()).getByRole('button', { name: /Complete payment/i }));
      expect(await screen.findByText('#OFF-001')).toBeInTheDocument();

      const pending = await getPendingOfflineOrders();
      expect(pending[0].payments).toEqual([{ method: 'CARD', amountRp: 18000 }]);

      fireEvent.click(screen.getByRole('button', { name: 'New order' }));
      fireEvent.click(menuCard('Roti Bakar'));
      openPayment();
      expect(pressed(method(/^Cash$/))).toBe(true);
      expect(pressed(method(/Debit\/credit card/))).toBe(false);
    });

    it('hands the order to a route override with no payment method, since none is chosen before Pay', () => {
      const onOpenCheckout = vi.fn();
      startTakeaway(true, onOpenCheckout);
      openPayment();

      expect(onOpenCheckout).toHaveBeenCalledTimes(1);
      expect(onOpenCheckout.mock.calls[0][0]).toMatchObject({ orderType: 'TAKEAWAY' });
      expect(onOpenCheckout.mock.calls[0][0]).not.toHaveProperty('paymentMethod');
      expect(screen.queryByRole('dialog', { name: 'Order payment' })).not.toBeInTheDocument();
    });
  });

  it('uses the ink primary button for the confirm action in the cashier options panel', () => {
    renderCashier([sampleDrinkProduct]);

    addWithDefaults('Caffe Latte');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Caffe Latte' }));

    const save = within(optionsPanel()).getByRole('button', { name: /Save changes/i });
    expect(save.className).toContain('bg-[var(--color-ink)]');
    expect(save.className).not.toContain('bg-[var(--color-accent)]');
  });

  it('adds variant menus on tap, edits through the options panel, opens CheckoutModal on Bayar, and enqueues #OFF-001 offline', async () => {
    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{
            categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
            products: [sampleDrinkProduct, sampleSnackProduct, sampleComboProduct],
            deliveryChannels: [
              { code: 'GOFOOD', name: 'GoFood', defaultMarkupPct: 25, commissionPct: 20 },
            ],
            taxRules: {
              DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          }}
          activeShift={sampleActiveShift}
          shiftSummary={sampleShiftSummary}
          isOnlineOverride={false}
          outletName="Kopi Nusantara"
        />
      </MemoryRouter>,
    );

    // A tap opens the options with Fresh Milk picked; Add to cart puts it in, and the edit button
    // reopens the panel for that line.
    addWithDefaults('Caffe Latte');
    expect(queryOptionsPanel()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Caffe Latte' }));
    const variantPanel = optionsPanel();
    expect(within(variantPanel).getByRole('radio', { name: /Oat Milk/i, hidden: true })).toBeDisabled();
    fireEvent.click(within(variantPanel).getByRole('button', { name: /Save changes/i }));

    pickStandFromCart(12);
    fireEvent.click(screen.getByRole('button', { name: /Pay • Rp32\.340/i }));
    const checkoutDialog = screen.getByRole('dialog');
    expect(within(checkoutDialog).getByRole('button', { name: /Static QRIS/i })).toBeDisabled();

    fireEvent.click(within(checkoutDialog).getByRole('button', { name: 'Rp50.000' }));
    expect(within(checkoutDialog).getByText('Rp17.660')).toBeInTheDocument();
    fireEvent.click(within(checkoutDialog).getByRole('button', { name: /Complete payment/i }));

    expect(await screen.findByText('#OFF-001')).toBeInTheDocument();
    expect(screen.getByText('Rp17.660')).toBeInTheDocument();

    const pending = await getPendingOfflineOrders();
    expect(pending).toHaveLength(1);
    expect(pending[0].localOrderNumber).toBe('#OFF-001');
    expect(pending[0].items[0].unitPriceRp).toBe(28000);
    expect(pending[0].standNumber).toBe(12);
    expect(pending[0]).not.toHaveProperty('tableId');
    expect(pending[0].payments).toEqual([
      { method: 'CASH', amountRp: 32340, tenderRp: 50000, cashReceivedRp: 50000 },
    ]);
  });

  it('prints offline combo components on separate Bar and Dapur backup tickets, each tagged with the combo', async () => {
    const printRaw = vi.fn<(macAddress: string, base64Bytes: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    const nativeBridge: AndroidHardwareBridge = {
      isNativeAndroid: () => true,
      enableKioskMode: vi.fn().mockResolvedValue(undefined),
      disableKioskMode: vi.fn().mockResolvedValue(undefined),
      listPairedBluetoothPrinters: vi.fn().mockResolvedValue([]),
      printEscPosRaw: printRaw,
    };

    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{
            categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
            products: [sampleDrinkProduct, sampleSnackProduct, sampleComboProduct],
            deliveryChannels: [],
            taxRules: {
              DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          }}
          activeShift={sampleActiveShift}
          shiftSummary={sampleShiftSummary}
          isOnlineOverride={false}
          outletName="Kopi Nusantara"
          hardwareBridge={nativeBridge}
          printerConfig={{
            paperWidth: 58,
            receipt: { enabled: true, macAddress: 'AA:BB:CC:DD:EE:01', name: 'Cashier' },
            bar: { enabled: true, macAddress: 'AA:BB:CC:DD:EE:02', name: 'Bar', relayMode: 'POS' },
            kitchen: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:03',
              name: 'Kitchen',
              relayMode: 'POS',
            },
          }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Paket Pagi/i }));
    const comboPanel = screen.getByRole('dialog', { name: 'Options for Paket Pagi' });
    fireEvent.click(within(comboPanel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(within(comboPanel).getByRole('button', { name: /Add to cart/i }));

    pickStandFromCart(12);
    fireEvent.click(screen.getByRole('button', { name: /Pay • Rp78\.540/i }));
    const checkoutDialog = screen.getByRole('dialog');
    fireEvent.click(within(checkoutDialog).getByRole('button', { name: 'Rp100.000' }));
    fireEvent.click(within(checkoutDialog).getByRole('button', { name: /Complete payment/i }));

    expect(await screen.findByText('#OFF-001')).toBeInTheDocument();
    await waitFor(() => {
      expect(printRaw).toHaveBeenCalledTimes(3);
    });

    const decodeCall = (mac: string): string => {
      const call = printRaw.mock.calls.find((c) => c[0] === mac);
      expect(call).toBeDefined();
      return Buffer.from(call![1], 'base64').toString('latin1');
    };
    const barText = decodeCall('AA:BB:CC:DD:EE:02');
    const kitchenText = decodeCall('AA:BB:CC:DD:EE:03');

    expect(barText).toContain('BAR (DRINKS)');
    expect(barText).toContain('#OFF-001');
    expect(barText).toContain('[Paket Pagi]');
    expect(barText).toContain('2x Caffe Latte');
    expect(barText).toContain('Soy Milk');
    expect(barText).not.toContain('Roti Bakar');

    expect(kitchenText).toContain('KITCHEN (FOOD)');
    expect(kitchenText).toContain('#OFF-001');
    expect(kitchenText).toContain('[Paket Pagi]');
    expect(kitchenText).toContain('1x Roti Bakar');
    expect(kitchenText).not.toContain('Caffe Latte');
  });

  it('closes Riwayat transaksi before opening VoidRefundModal and restores it on Escape', async () => {
    const paidOrder: OrderRecordDto = {
      ...sampleDraft,
      id: 'ord-hist-1',
      orderNumber: '#007',
      status: 'PAID',
      totalRp: 32340,
      payments: [
        {
          id: 'pay-hist-1',
          orderId: 'ord-hist-1',
          method: 'QRIS_TABLE',
          amountRp: 32340,
          cashReceivedRp: null,
          cashChangeRp: null,
          referenceNo: null,
          provider: 'MANUAL',
          providerRef: null,
          status: 'PAID',
          confirmedByUserId: 'u1',
          paidAt: '2026-12-23T02:10:00.000Z',
        },
      ],
    };
    vi.spyOn(ordersApi, 'listOrders').mockResolvedValue({ orders: [paidOrder] });

    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{
            categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
            products: [sampleDrinkProduct],
            deliveryChannels: [],
          }}
          activeShift={sampleActiveShift}
          shiftSummary={sampleShiftSummary}
          initialTables={sampleTables}
          isOnlineOverride
          outletName="Kopi Nusantara"
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'History' }));

    expect(await screen.findByText('#007')).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const voidBtn = screen.getByRole('button', { name: /Void & refund/i });
    expect(voidBtn.className).toContain('text-[var(--color-destructive-text)]');
    expect(voidBtn.querySelector('svg')).not.toBeNull();
    expectNoBorderedControls(screen.getByRole('dialog'));

    fireEvent.click(screen.getByRole('button', { name: /Void & refund/i }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByText('Void & refund #007')).toBeInTheDocument();
    expect(screen.getByLabelText('Refund method')).toHaveValue('QRIS_TABLE');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(await screen.findByText('Transaction history')).toBeInTheDocument();
  });

  it('renders QR Meja SVG safely via Blob URL img without injecting raw SVG', async () => {
    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:qr-preview-test');
    const revokeObjectUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined);
    vi.spyOn(catalogApi, 'fetchTableQrSvg').mockResolvedValueOnce(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" /></svg>',
    );

    render(
      <PosInlineModals
        orderType="DINE_IN"
        isOnline
        qtyEditItem={null}
        qtyInputValue=""
        onQtyInputChange={vi.fn()}
        onQtySubmit={vi.fn()}
        onCloseQtyModal={vi.fn()}
        customerModalOpen={false}
        customerDraft=""
        onCustomerDraftChange={vi.fn()}
        onSaveCustomer={vi.fn()}
        onCloseCustomerModal={vi.fn()}
        orderNotesModalOpen={false}
        orderNotesDraft=""
        onOrderNotesDraftChange={vi.fn()}
        onSaveOrderNotes={vi.fn()}
        onCloseOrderNotesModal={vi.fn()}
        editItemTarget={null}
        editItemNoteDraft=""
        onEditItemNoteDraftChange={vi.fn()}
        onSaveItemNote={vi.fn()}
        onCloseEditItemModal={vi.fn()}
        clearConfirmOpen={false}
        onConfirmClearCart={vi.fn()}
        onCloseClearConfirm={vi.fn()}
        couponModalOpen={false}
        coupons={[]}
        appliedCoupon={null}
        couponCodeDraft=""
        couponError=""
        onCouponCodeDraftChange={vi.fn()}
        onApplyCoupon={vi.fn()}
        onRemoveCoupon={vi.fn()}
        onCloseCouponModal={vi.fn()}
        qrTableModalOpen
        tables={sampleTables}
        onCloseQrTableModal={vi.fn()}
        historyModalOpen={false}
        historyRefreshToken={0}
        onCloseHistoryModal={vi.fn()}
        onRequestVoidRefund={vi.fn()}
        receiptModal={null}
        onCloseReceiptModal={vi.fn()}
        onReprintReceipt={vi.fn()}
      />,
    );

    const qrImg = await screen.findByAltText('QR code for Meja 01');
    expect(qrImg).toHaveAttribute('src', 'blob:qr-preview-test');
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog').querySelector('svg rect')).toBeNull();
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled();
  });

  it('preserves chunk 1 deletions and chunk 2 error message on partial sync failure', async () => {
    for (let i = 0; i < 105; i += 1) {
      await enqueueOfflineOrder({
        orderType: 'TAKEAWAY',
        items: [{ productId: 'p-roti', qty: 1, unitPriceRp: 18000 }],
        payments: [{ method: 'CASH', amountRp: 19800, tenderRp: 20000, cashReceivedRp: 20000 }],
      });
    }

    let callIndex = 0;
    vi.spyOn(ordersApi, 'syncOffline').mockImplementation(async (batch) => {
      callIndex += 1;
      if (callIndex === 1) {
        return {
          results: batch.map((order) => ({
            offlineClientId: order.offlineClientId,
            localOrderNumber: order.localOrderNumber,
            ok: true,
            duplicate: false,
            hasStockAnomaly: false,
          })),
        };
      }
      throw new Error('Koneksi terputus di batch kedua');
    });

    const result = await syncOfflineOutboxBatched();
    expect(result).toEqual({
      syncedCount: 100,
      failedCount: 5,
      error: 'Koneksi terputus di batch kedua',
    });

    const remaining = await getPendingOfflineOrders();
    expect(remaining).toHaveLength(5);
    expect(remaining.every((item) => item.lastError === 'Koneksi terputus di batch kedua')).toBe(
      true,
    );
  });

  it('still sends the table of an order queued before stand numbers, with no stand', async () => {
    const { offlineClientId } = await enqueueOfflineOrder({
      orderType: 'DINE_IN',
      items: [{ productId: 'p-roti', qty: 1, unitPriceRp: 18000 }],
      payments: [{ method: 'CASH', amountRp: 19800, tenderRp: 20000, cashReceivedRp: 20000 }],
    });
    // Rewrite the queued entry as the app stored it before stand numbers: a table and no stand key.
    const db = await openDB('pos01-offline');
    const stored = await db.get('outbox', offlineClientId);
    const legacy: Record<string, unknown> = { ...stored, tableId: 'tbl-1' };
    delete legacy.standNumber;
    await db.put('outbox', legacy);
    db.close();

    const syncSpy = vi.spyOn(ordersApi, 'syncOffline').mockImplementation(async (batch) => ({
      results: batch.map((order) => ({
        offlineClientId: order.offlineClientId,
        localOrderNumber: order.localOrderNumber,
        ok: true,
        duplicate: false,
        hasStockAnomaly: false,
      })),
    }));

    const result = await syncOfflineOutboxBatched();

    expect(result).toEqual({ syncedCount: 1, failedCount: 0 });
    expect(syncSpy).toHaveBeenCalledTimes(1);
    const [sent] = syncSpy.mock.calls[0][0];
    expect(sent.offlineClientId).toBe(offlineClientId);
    expect(sent.tableId).toBe('tbl-1');
    expect(sent.standNumber).toBeNull();
    expect(await getPendingOfflineOrders()).toHaveLength(0);
  });

  it('opens the options panel for a combo product and completes online checkout with receipt modal', async () => {
    const checkoutSpy = vi.spyOn(ordersApi, 'checkout').mockResolvedValueOnce({
      order: {
        ...sampleDraft,
        id: 'ord-1',
        orderNumber: '#001',
        status: 'PAID',
        subtotalRp: 68000,
        serviceChargeRp: 3400,
        taxRp: 7140,
        totalRp: 78540,
        payments: [
          {
            id: 'pay-1',
            orderId: 'ord-1',
            method: 'CASH',
            amountRp: 78540,
            cashReceivedRp: 100000,
            cashChangeRp: 21460,
            referenceNo: null,
            provider: 'MANUAL',
            providerRef: null,
            status: 'PAID',
            confirmedByUserId: 'u1',
            paidAt: '2026-12-23T02:10:00.000Z',
          },
        ],
      },
      kdsTickets: [],
      printJobs: [],
      hasStockAnomaly: false,
      negativeStockIngredients: [],
    });

    render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{
            categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
            products: [sampleDrinkProduct, sampleSnackProduct, sampleComboProduct],
            deliveryChannels: [],
            taxRules: {
              DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          }}
          activeShift={sampleActiveShift}
          shiftSummary={sampleShiftSummary}
          isOnlineOverride
          outletName="Kopi Nusantara"
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Paket Pagi/i }));
    const comboPanel = screen.getByRole('dialog', { name: 'Options for Paket Pagi' });
    fireEvent.click(within(comboPanel).getByRole('radio', { name: /Soy Milk/i, hidden: true }));
    fireEvent.click(within(comboPanel).getByRole('button', { name: /Add to cart/i }));

    pickStandFromCart(12);
    fireEvent.click(screen.getByRole('button', { name: /Pay • Rp78\.540/i }));
    const checkoutDialog = screen.getByRole('dialog');
    fireEvent.click(within(checkoutDialog).getByRole('button', { name: 'Rp100.000' }));
    fireEvent.click(within(checkoutDialog).getByRole('button', { name: /Complete payment/i }));

    expect(await screen.findByText('#001')).toBeInTheDocument();
    expect(screen.getByText('Rp21.460')).toBeInTheDocument();
    expect(checkoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        orderType: 'DINE_IN',
        standNumber: 12,
        payments: [
          { method: 'CASH', amountRp: 78540, tenderRp: 100000, cashReceivedRp: 100000 },
        ],
      }),
    );
    // A cashier order names a stand, never a table.
    expect(checkoutSpy.mock.calls[0][0]).not.toHaveProperty('tableId');
    expect(screen.getByRole('button', { name: 'Add a menu item first' })).toBeDisabled();
  });

  it('chunks offline outbox sync requests to at most 100 orders per call', async () => {
    for (let i = 0; i < 105; i += 1) {
      await enqueueOfflineOrder({
        orderType: 'TAKEAWAY',
        items: [{ productId: 'p-roti', qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 19800, tenderRp: 20000, cashReceivedRp: 20000 }],
      });
    }

    const batchSizes: number[] = [];
    const syncSpy = vi.spyOn(ordersApi, 'syncOffline').mockImplementation(async (batch) => {
      batchSizes.push(batch.length);
      return {
        results: batch.map((order) => ({
          offlineClientId: order.offlineClientId,
          localOrderNumber: order.localOrderNumber,
          ok: true,
          duplicate: false,
          hasStockAnomaly: false,
        })),
      };
    });

    const result = await syncOfflineOutboxBatched();
    expect(syncSpy).toHaveBeenCalledTimes(2);
    expect(batchSizes).toEqual([100, 5]);
    expect(result).toEqual({ syncedCount: 105, failedCount: 0 });
    expect(await getPendingOfflineOrders()).toHaveLength(0);
  });

  it('shows below-minimum coupon warning in CartPanel and omits couponCode on online and offline checkout', async () => {
    const minCoupon: CouponDto = {
      id: 'cp-min',
      outletId: 'outlet-1',
      code: 'MIN50',
      name: 'Diskon Min 50rb',
      discountType: 'FIXED',
      discountValue: 10000,
      maxDiscountAmount: null,
      minOrderAmount: 50000,
      channelScope: 'POS',
      quota: null,
      usedCount: 0,
      validFrom: null,
      validUntil: null,
      isActive: true,
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    };
    const checkoutSpy = vi.spyOn(ordersApi, 'checkout').mockResolvedValueOnce({
      order: {
        ...sampleDraft,
        id: 'ord-min-1',
        orderNumber: '#099',
        status: 'PAID',
        subtotalRp: 28000,
        discountRp: 0,
        serviceChargeRp: 1400,
        taxRp: 2940,
        totalRp: 32340,
        payments: [],
      },
      kdsTickets: [],
      printJobs: [],
      hasStockAnomaly: false,
      negativeStockIngredients: [],
    });

    const { rerender } = render(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{
            categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
            products: [sampleDrinkProduct],
            deliveryChannels: [],
            taxRules: {
              DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          }}
          activeShift={sampleActiveShift}
          shiftSummary={sampleShiftSummary}
          initialCoupons={[minCoupon]}
          isOnlineOverride
          outletName="Kopi Nusantara"
        />
      </MemoryRouter>,
    );

    // Add 2 Caffe Latte (56.000) so MIN50 applies cleanly: the second add merges into the line.
    addWithDefaults('Caffe Latte');
    addWithDefaults('Caffe Latte');

    fireEvent.click(screen.getByRole('button', { name: 'Show price details and coupon' }));
    fireEvent.click(screen.getByRole('button', { name: 'Coupon code' }));
    fireEvent.change(screen.getByLabelText('Coupon code'), { target: { value: 'MIN50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use coupon' }));

    // Decrement qty 2 -> 1 (subtotal drops to 28.000 < 50.000)
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Caffe Latte quantity' }));

    expect(
      screen.getByText(/Coupon MIN50 isn't active yet \(min\. spend Rp50\.000\)/i),
    ).toBeInTheDocument();
    // The coupon field itself turns to the warning state, still drawn as a text field.
    const couponField = screen.getByRole('button', { name: 'Coupon MIN50' });
    expect(couponField.className).toContain('bg-[var(--color-warning-bg)]');
    expect(couponField.className).toContain('border-[var(--color-warning-border)]');
    expect(couponField.className).not.toContain('border-[var(--color-border-input)]');
    expectNoBorderedControls(screen.getByLabelText('Order cart'));

    // Online checkout omits couponCode
    pickStandFromCart(12);
    fireEvent.click(screen.getByRole('button', { name: /Pay • Rp32\.340/i }));
    const onlineDialog = screen.getByRole('dialog');
    fireEvent.click(within(onlineDialog).getByRole('button', { name: /Complete payment/i }));

    await waitFor(() => {
      expect(checkoutSpy).toHaveBeenCalledTimes(1);
    });
    expect(checkoutSpy.mock.calls[0][0].couponCode).toBeNull();

    // Also test honest Cetak ulang struk copy while receipt modal is open!
    expect(await screen.findByText('#099')).toBeInTheDocument();
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      fireEvent.click(screen.getByRole('button', { name: /Reprint receipt/i }));
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(
        screen.getByText(/needs the Android app for Bluetooth printing/i),
      ).toBeInTheDocument();
      expect(screen.queryByText(/sent to the printer queue/i)).not.toBeInTheDocument();
    } finally {
      openSpy.mockRestore();
    }
    fireEvent.click(screen.getByRole('button', { name: 'New order' }));

    // Offline checkout with dropped-below-min coupon also omits couponCode
    rerender(
      <MemoryRouter>
        <PosWorkspace
          initialCatalog={{
            categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
            products: [sampleDrinkProduct],
            deliveryChannels: [],
            taxRules: {
              DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          }}
          activeShift={sampleActiveShift}
          shiftSummary={sampleShiftSummary}
          initialCoupons={[minCoupon]}
          isOnlineOverride={false}
          outletName="Kopi Nusantara"
        />
      </MemoryRouter>,
    );

    addWithDefaults('Caffe Latte');
    addWithDefaults('Caffe Latte');
    // The price details are still open from the online run (a rerender keeps the cart panel's state).
    fireEvent.click(screen.getByRole('button', { name: 'Coupon code' }));
    fireEvent.change(screen.getByLabelText('Coupon code'), { target: { value: 'MIN50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use coupon' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Caffe Latte quantity' }));

    pickStandFromCart(12);
    fireEvent.click(screen.getByRole('button', { name: /Pay • Rp32\.340/i }));
    const offDialog = screen.getByRole('dialog');
    fireEvent.click(within(offDialog).getByRole('button', { name: /Complete payment/i }));

    await waitFor(async () => {
      const pending = await getPendingOfflineOrders();
      expect(pending).toHaveLength(1);
      expect(pending[0].couponCode).toBeNull();
    });
  });

  it('displays failed #OFF-xxx orders in OfflineQueueModal with retry and inline-confirmed remove', async () => {
    const enqueued = await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'p-roti', qty: 2, unitPriceRp: 18000 }],
      payments: [{ method: 'CASH', amountRp: 39600 }],
    });
    vi.spyOn(ordersApi, 'syncOffline').mockResolvedValueOnce({
      results: [
        {
          offlineClientId: enqueued.offlineClientId,
          localOrderNumber: enqueued.localOrderNumber,
          ok: false,
          duplicate: false,
          hasStockAnomaly: false,
          error: 'Produk tidak ditemukan di server',
        },
      ],
    });
    await syncOfflineOutboxBatched();

    const onSyncNow = vi.fn();
    const onQueueChanged = vi.fn();
    render(
      <OfflineQueueModal
        open
        isOnline
        onClose={vi.fn()}
        onSyncNow={onSyncNow}
        onQueueChanged={onQueueChanged}
      />,
    );

    expect(await screen.findByText('#OFF-001')).toBeInTheDocument();
    expect(screen.getByText('Produk tidak ditemukan di server')).toBeInTheDocument();
    expect(screen.getByText('Failed (1x)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Try syncing/i }));
    expect(onSyncNow).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('button', { name: /Remove failed order/i }).querySelector('svg')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Remove failed order/i }));
    expect(screen.getByText(/Delete #OFF-001\?/i)).toBeInTheDocument();
    const confirmRemove = screen.getByRole('button', { name: /Yes, remove from queue/i });
    expect(confirmRemove.querySelector('svg')).not.toBeNull();
    expectNoBorderedControls(screen.getByRole('dialog'));
    fireEvent.click(confirmRemove);

    await waitFor(() => {
      expect(onQueueChanged).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('The offline queue is empty.')).toBeInTheDocument();
    expect(await getPendingOfflineOrders()).toHaveLength(0);
  });

  it('enables Batal & Refund for totalRp === 0 orders in Riwayat transaksi and allows VoidRefundModal without active shift', async () => {
    const zeroOrder: OrderRecordDto = {
      ...sampleDraft,
      id: 'ord-zero-1',
      orderNumber: '#015',
      status: 'PAID',
      subtotalRp: 20000,
      discountRp: 20000,
      totalRp: 0,
      payments: [],
    };
    vi.spyOn(ordersApi, 'listOrders').mockResolvedValueOnce({ orders: [zeroOrder] });

    const { unmount } = render(
      <PosInlineModals
        orderType="TAKEAWAY"
        isOnline
        qtyEditItem={null}
        qtyInputValue=""
        onQtyInputChange={vi.fn()}
        onQtySubmit={vi.fn()}
        onCloseQtyModal={vi.fn()}
        customerModalOpen={false}
        customerDraft=""
        onCustomerDraftChange={vi.fn()}
        onSaveCustomer={vi.fn()}
        onCloseCustomerModal={vi.fn()}
        orderNotesModalOpen={false}
        orderNotesDraft=""
        onOrderNotesDraftChange={vi.fn()}
        onSaveOrderNotes={vi.fn()}
        onCloseOrderNotesModal={vi.fn()}
        editItemTarget={null}
        editItemNoteDraft=""
        onEditItemNoteDraftChange={vi.fn()}
        onSaveItemNote={vi.fn()}
        onCloseEditItemModal={vi.fn()}
        clearConfirmOpen={false}
        onConfirmClearCart={vi.fn()}
        onCloseClearConfirm={vi.fn()}
        couponModalOpen={false}
        coupons={[]}
        appliedCoupon={null}
        couponCodeDraft=""
        couponError=""
        onCouponCodeDraftChange={vi.fn()}
        onApplyCoupon={vi.fn()}
        onRemoveCoupon={vi.fn()}
        onCloseCouponModal={vi.fn()}
        qrTableModalOpen={false}
        tables={sampleTables}
        onCloseQrTableModal={vi.fn()}
        historyModalOpen
        historyRefreshToken={0}
        onCloseHistoryModal={vi.fn()}
        onRequestVoidRefund={vi.fn()}
        receiptModal={null}
        onCloseReceiptModal={vi.fn()}
        onReprintReceipt={vi.fn()}
      />,
    );

    expect(await screen.findByText('#015')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Void & refund/i })).not.toBeDisabled();
    unmount();

    const onSubmit = vi.fn();
    render(
      <VoidRefundModal
        open
        orderNumber="#015"
        totalRp={0}
        hasActiveShift={false}
        isOnline
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByText(/nothing to refund/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirm void & refund/i })).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText('Owner / supervisor PIN'), {
      target: { value: '1234' },
    });
    fireEvent.change(screen.getByLabelText('Void reason'), {
      target: { value: 'Salah input kupon' },
    });
    fireEvent.click(screen.getByLabelText(/Not made yet \(return to stock\)/i));
    fireEvent.click(screen.getByRole('button', { name: /Confirm void & refund/i }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerPin: '1234', restockDecision: 'RESTOCK' }),
    );
  });
});
