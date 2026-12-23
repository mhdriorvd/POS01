import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { KdsGuard } from '../../src/client/App';
import { KdsPage } from '../../src/client/features/kds/KdsPage';
import { KdsTicketCard } from '../../src/client/features/kds/KdsTicketCard';
import { PosPage } from '../../src/client/features/pos/PosPage';
import { QrQueueDrawer } from '../../src/client/features/pos/QrQueueDrawer';
import {
  ApiError,
  catalogApi,
  kdsApi,
  posQrApi,
  shiftsApi,
  type KdsTicketViewDto,
  type OccupiedTableSummaryDto,
  type PublicUserDto,
  type QrQueuePendingOrderDto,
} from '../../src/client/lib/api';
import { clearOfflineDb } from '../../src/client/lib/offlineDb';

class FakeEventSource {
  static instances: FakeEventSource[] = [];

  readonly url: string;
  readyState = 0;
  onopen: ((evt: Event) => void) | null = null;
  onerror: ((evt: Event) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Set<(evt: MessageEvent) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (evt: MessageEvent) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (evt: MessageEvent) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  emitError(): void {
    this.readyState = 0;
    this.onerror?.(new Event('error'));
  }

  emitMessage(type: string, data: unknown): void {
    const evt = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) {
      listener(evt);
    }
  }
}

const makeUser = (role: PublicUserDto['role'], name = 'Bima'): PublicUserDto => ({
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

const makePendingOrder = (
  overrides: Partial<QrQueuePendingOrderDto> = {},
): QrQueuePendingOrderDto => ({
  id: 'ord-qr-42',
  outletId: 'outlet-1',
  orderNumber: '#QR-042',
  offlineClientId: null,
  source: 'QR',
  orderType: 'DINE_IN',
  deliveryChannel: null,
  externalOrderRef: null,
  tableId: 'tbl-4',
  shiftId: null,
  cashierId: null,
  customerName: 'Rina',
  queueNumber: null,
  status: 'AWAITING_VERIFICATION',
  subtotalRp: 45000,
  discountRp: 0,
  couponId: null,
  serviceChargePct: 5,
  serviceChargeRp: 2250,
  taxPct: 10,
  taxRp: 4725,
  totalRp: 51975,
  platformCommissionPct: 0,
  platformCommissionRp: 0,
  notes: 'Tolong pisah sedotan',
  paidAt: null,
  completedAt: null,
  createdAt: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
  updatedAt: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
  tableLabel: 'Meja 04',
  tableCode: 'm04',
  tableArea: 'Indoor',
  paymentProofUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  rejectionReason: null,
  expiresAt: new Date(Date.now() + 12 * 60 * 1000).toISOString(),
  items: [
    {
      id: 'oi-1',
      orderId: 'ord-qr-42',
      productId: 'prod-1',
      comboParentItemId: null,
      isCustom: false,
      productName: 'Paket Sarapan',
      station: 'BAR',
      qty: 1,
      unitPriceRp: 45000,
      variantTotalDeltaRp: 0,
      lineTotalRp: 45000,
      notes: 'Less Ice',
      variants: [
        {
          id: 'v-1',
          variantId: 'var-oat',
          groupName: 'Susu',
          name: 'Oat Milk',
          priceDeltaRp: 0,
        },
      ],
    },
    {
      id: 'oi-2',
      orderId: 'ord-qr-42',
      productId: 'prod-2',
      comboParentItemId: 'oi-1',
      isCustom: false,
      productName: 'Croissant Butter',
      station: 'KITCHEN',
      qty: 1,
      unitPriceRp: 0,
      variantTotalDeltaRp: 0,
      lineTotalRp: 0,
      notes: 'Hangatkan',
      variants: [],
    },
  ],
  payments: [],
  refund: null,
  ...overrides,
});

const sampleOccupiedTable: OccupiedTableSummaryDto = {
  id: 'tbl-4',
  area: 'Indoor',
  code: 'm04',
  label: 'Meja 04',
  capacity: 4,
  status: 'OCCUPIED',
  orders: [
    {
      id: 'ord-qr-42',
      orderNumber: '#QR-042',
      source: 'QR',
      status: 'IN_PROGRESS',
      customerName: 'Rina',
      totalRp: 51975,
      createdAt: new Date(Date.now() - 8 * 60 * 1000).toISOString(),
      paidAt: new Date(Date.now() - 7 * 60 * 1000).toISOString(),
      stations: [
        { station: 'BAR', status: 'READY', startedAt: null, readyAt: null },
        { station: 'KITCHEN', status: 'PREPARING', startedAt: null, readyAt: null },
      ],
    },
  ],
};

beforeEach(async () => {
  await clearOfflineDb();
  FakeEventSource.instances = [];
  window.localStorage.clear();
  vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('KdsTicketCard SLA and Combo tag', () => {
  it('renders [Paket Hemat] tag, red SLA alert past 15 minutes with text+icon, and triggers Mulai buat', () => {
    const onAdvance = vi.fn();
    const sixteenMinsAgo = new Date(Date.now() - 16 * 60 * 1000).toISOString();
    render(
      <KdsTicketCard
        ticket={{
          id: 't1',
          orderNumber: '#QR-042',
          source: 'QR',
          locationLabel: 'Meja 04',
          station: 'BAR',
          status: 'QUEUED',
          createdAt: sixteenMinsAgo,
          items: [
            {
              name: 'Es Kopi Susu',
              qty: 1,
              comboTag: 'Paket Hemat',
              variantsText: 'Oat Milk',
              note: 'Less Ice',
            },
          ],
        }}
        slaWarnMinutes={10}
        slaCriticalMinutes={15}
        onAdvance={onAdvance}
      />,
    );
    expect(screen.getByText('[Paket Hemat]')).toBeInTheDocument();
    expect(screen.getByText('[Paket Hemat]').className).toContain('text-[0.8125rem]');
    expect(screen.getByText(/Lewat batas/i)).toBeInTheDocument();
    expect(screen.getByText('Bar Minuman').className).toContain('text-[0.8125rem]');
    expect(screen.getByText('Less Ice')).toBeInTheDocument();
    const startBtn = screen.getByRole('button', { name: 'Mulai buat' });
    expect(startBtn.className).toContain('min-h-[56px]');
    expect(startBtn.className).toContain('bg-[var(--color-nav-active)]');
    expect(startBtn.className).toContain('text-[var(--color-on-nav-active)]');
    expect(startBtn.className).not.toContain('bg-[var(--color-surface)]');
    expect(startBtn.className).not.toContain('text-[var(--color-text-primary)]');
    fireEvent.click(startBtn);
    expect(onAdvance).toHaveBeenCalledWith('t1', 'PREPARING');
  });

  it('shows amber warning at 10-14 minutes, triggers Siap antar, and supports Kembalikan ke antrean Undo on READY', () => {
    const onAdvance = vi.fn();
    const onUndo = vi.fn();
    const nowMs = Date.parse('2026-12-23T10:30:00.000Z');
    const twelveMinsAgo = new Date(nowMs - 12 * 60 * 1000).toISOString();

    const { rerender } = render(
      <KdsTicketCard
        ticket={{
          id: 't2',
          orderNumber: '#055',
          source: 'POS',
          locationLabel: 'Bungkus - Andi',
          station: 'KITCHEN',
          status: 'PREPARING',
          createdAt: twelveMinsAgo,
          items: [
            {
              name: 'Croissant Butter',
              qty: 2,
              comboTag: null,
              variantsText: 'Hangat',
              note: '',
            },
          ],
        }}
        slaWarnMinutes={10}
        slaCriticalMinutes={15}
        nowMs={nowMs}
        onAdvance={onAdvance}
        onUndo={onUndo}
      />,
    );

    expect(screen.getByText(/Perlu perhatian/i)).toBeInTheDocument();
    expect(screen.getByText(/12 mnt/i)).toBeInTheDocument();
    const readyBtn = screen.getByRole('button', { name: 'Siap antar' });
    expect(readyBtn.className).toContain('min-h-[56px]');
    fireEvent.click(readyBtn);
    expect(onAdvance).toHaveBeenCalledWith('t2', 'READY');

    rerender(
      <KdsTicketCard
        ticket={{
          id: 't2',
          orderNumber: '#055',
          source: 'POS',
          locationLabel: 'Bungkus - Andi',
          station: 'KITCHEN',
          status: 'READY',
          createdAt: twelveMinsAgo,
          items: [
            {
              name: 'Croissant Butter',
              qty: 2,
              comboTag: null,
              variantsText: 'Hangat',
              note: '',
            },
          ],
        }}
        slaWarnMinutes={10}
        slaCriticalMinutes={15}
        nowMs={nowMs}
        onAdvance={onAdvance}
        onUndo={onUndo}
      />,
    );

    const undoBtn = screen.getByRole('button', { name: 'Kembalikan ke antrean' });
    expect(undoBtn.className).toContain('min-h-[56px]');
    fireEvent.click(undoBtn);
    expect(onUndo).toHaveBeenCalledWith('t2');
  });

  it('keeps normal neutral SLA badge under warning threshold', () => {
    const nowMs = Date.parse('2026-12-23T10:30:00.000Z');
    const fourMinsAgo = new Date(nowMs - 4 * 60 * 1000).toISOString();
    render(
      <KdsTicketCard
        ticket={{
          id: 't3',
          orderNumber: '#056',
          source: 'POS',
          locationLabel: 'Meja 01',
          station: 'BAR',
          status: 'QUEUED',
          createdAt: fourMinsAgo,
          items: [{ name: 'Americano', qty: 1, comboTag: null, variantsText: '', note: '' }],
        }}
        slaWarnMinutes={10}
        slaCriticalMinutes={15}
        nowMs={nowMs}
        onAdvance={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Perlu perhatian/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Lewat batas/i)).not.toBeInTheDocument();
    expect(screen.getByText(/4 mnt/i)).toBeInTheDocument();
  });
});

describe('QrQueueDrawer verification, STOCK_DEPLETED override, reject, active tables & offline guard', () => {
  it('handles 409 STOCK_DEPLETED with explicit override choice and safe proof preview Escape handling', async () => {
    const onClose = vi.fn();
    const onConfirmOrder = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(409, 'STOCK_DEPLETED', 'Stok bahan tidak mencukupi.', {
          shortages: [
            {
              ingredientId: 'ing-oat',
              name: 'Susu Oat',
              neededQty: 360,
              availableQty: 200,
              baseUnit: 'ml',
            },
          ],
        }),
      )
      .mockRejectedValueOnce(
        new ApiError(409, 'STOCK_DEPLETED', 'Stok bahan tidak mencukupi.', {
          shortages: [
            {
              ingredientId: 'ing-oat',
              name: 'Susu Oat',
              neededQty: 360,
              availableQty: 200,
              baseUnit: 'ml',
            },
          ],
        }),
      )
      .mockResolvedValueOnce(undefined);

    render(
      <QrQueueDrawer
        open
        onClose={onClose}
        pendingOrders={[makePendingOrder()]}
        occupiedTables={[sampleOccupiedTable]}
        isOnline
        chimeMuted={false}
        onToggleChime={vi.fn()}
        onRefresh={vi.fn()}
        onConfirmOrder={onConfirmOrder}
        onRejectOrder={vi.fn()}
        onReleaseTable={vi.fn()}
      />,
    );

    expect(screen.getByText('#QR-042')).toBeInTheDocument();
    expect(screen.getByText('Meja 04')).toBeInTheDocument();
    expect(screen.getByText('Rp51.975')).toBeInTheDocument();

    // Open proof photo preview and dismiss with Escape without closing drawer
    fireEvent.click(screen.getByRole('button', { name: 'Lihat bukti bayar' }));
    expect(screen.getByRole('dialog', { name: 'Bukti pembayaran' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Bukti pembayaran' })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Trigger confirm -> server returns 409 STOCK_DEPLETED
    fireEvent.click(screen.getByRole('button', { name: 'Konfirmasi lunas' }));
    const shortageDialog = await screen.findByRole('dialog', {
      name: 'Stok bahan tidak mencukupi',
    });
    expect(within(shortageDialog).getByText('Susu Oat')).toBeInTheDocument();
    expect(within(shortageDialog).getByText(/360 ml/i)).toBeInTheDocument();
    expect(within(shortageDialog).getByText(/200 ml/i)).toBeInTheDocument();

    // Escape closes shortage dialog without closing the drawer
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      screen.queryByRole('dialog', { name: 'Stok bahan tidak mencukupi' }),
    ).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Re-open shortage dialog via second mock rejection
    fireEvent.click(screen.getByRole('button', { name: 'Konfirmasi lunas' }));
    const overrideDialog = await screen.findByRole('dialog', {
      name: 'Stok bahan tidak mencukupi',
    });
    fireEvent.click(
      within(overrideDialog).getByRole('button', {
        name: 'Tetap konfirmasi (izinkan stok minus)',
      }),
    );

    await waitFor(() => {
      expect(onConfirmOrder).toHaveBeenLastCalledWith('ord-qr-42', {
        allowNegativeStock: true,
      });
    });
  });

  it('switches from STOCK_DEPLETED to reject flow preselected with Stok mendadak habis, supports release table, and disables actions when offline', async () => {
    const onConfirmOrder = vi.fn().mockRejectedValueOnce(
      new ApiError(409, 'STOCK_DEPLETED', 'Stok bahan tidak mencukupi.', {
        shortages: [
          {
            ingredientId: 'ing-oat',
            name: 'Susu Oat',
            neededQty: 200,
            availableQty: 0,
            baseUnit: 'ml',
          },
        ],
      }),
    );
    const onRejectOrder = vi.fn().mockResolvedValue(undefined);
    const onReleaseTable = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <QrQueueDrawer
        open
        onClose={vi.fn()}
        pendingOrders={[makePendingOrder()]}
        occupiedTables={[sampleOccupiedTable]}
        isOnline
        chimeMuted
        onToggleChime={vi.fn()}
        onRefresh={vi.fn()}
        onConfirmOrder={onConfirmOrder}
        onRejectOrder={onRejectOrder}
        onReleaseTable={onReleaseTable}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Konfirmasi lunas' }));
    const shortageDialog = await screen.findByRole('dialog', {
      name: 'Stok bahan tidak mencukupi',
    });
    fireEvent.click(
      within(shortageDialog).getByRole('button', { name: 'Tolak dan refund manual' }),
    );

    const rejectDialog = await screen.findByRole('dialog', { name: 'Tolak pesanan QR' });
    const stockRadio = within(rejectDialog).getByRole('radio', {
      name: 'Stok mendadak habis',
    });
    expect(stockRadio).toBeChecked();

    fireEvent.click(
      within(rejectDialog).getByRole('button', { name: 'Konfirmasi tolak pesanan' }),
    );
    await waitFor(() => {
      expect(onRejectOrder).toHaveBeenCalledWith('ord-qr-42', 'Stok mendadak habis');
    });

    // Switch to Meja aktif tab and release table
    fireEvent.click(screen.getByRole('tab', { name: 'Meja aktif (1)' }));
    expect(screen.getByText('Bar Minuman')).toBeInTheDocument();
    expect(screen.getByText('Dapur Makanan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kosongkan meja' }));
    await waitFor(() => {
      expect(onReleaseTable).toHaveBeenCalledWith('tbl-4');
    });

    // Verify offline warning banner and disabled actions
    rerender(
      <QrQueueDrawer
        open
        onClose={vi.fn()}
        pendingOrders={[makePendingOrder()]}
        occupiedTables={[sampleOccupiedTable]}
        isOnline={false}
        chimeMuted
        onToggleChime={vi.fn()}
        onRefresh={vi.fn()}
        onConfirmOrder={onConfirmOrder}
        onRejectOrder={onRejectOrder}
        onReleaseTable={onReleaseTable}
      />,
    );
    expect(screen.getByText(/memerlukan koneksi online/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kosongkan meja' })).toBeDisabled();
    fireEvent.click(screen.getByRole('tab', { name: 'Menunggu verifikasi (1)' }));
    expect(screen.getByRole('button', { name: 'Konfirmasi lunas' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Tolak pesanan' })).toBeDisabled();
  });

  it('validates empty Alasan lainnya inline and surfaces reject API errors inside the open Tolak pesanan QR modal', async () => {
    const onRejectOrder = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(409, 'ORDER_EXPIRED', 'Waktu pembayaran pesanan telah habis (15 menit).'),
      );

    render(
      <QrQueueDrawer
        open
        onClose={vi.fn()}
        pendingOrders={[makePendingOrder()]}
        occupiedTables={[]}
        isOnline
        chimeMuted
        onToggleChime={vi.fn()}
        onRefresh={vi.fn()}
        onConfirmOrder={vi.fn()}
        onRejectOrder={onRejectOrder}
        onReleaseTable={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Tolak pesanan' }));
    const rejectDialog = await screen.findByRole('dialog', { name: 'Tolak pesanan QR' });

    fireEvent.click(within(rejectDialog).getByRole('radio', { name: 'Alasan lainnya' }));
    fireEvent.click(
      within(rejectDialog).getByRole('button', { name: 'Konfirmasi tolak pesanan' }),
    );

    expect(within(rejectDialog).getByRole('alert')).toHaveTextContent(
      /Pilih alasan penolakan atau isi alasan khusus/i,
    );
    expect(onRejectOrder).not.toHaveBeenCalled();

    fireEvent.change(within(rejectDialog).getByLabelText(/Catatan alasan khusus/i), {
      target: { value: 'Bukti transfer buram' },
    });
    expect(within(rejectDialog).queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(
      within(rejectDialog).getByRole('button', { name: 'Konfirmasi tolak pesanan' }),
    );

    const apiAlert = await within(rejectDialog).findByRole('alert');
    expect(apiAlert).toHaveTextContent(/Waktu pembayaran pesanan telah habis/i);
    expect(onRejectOrder).toHaveBeenCalledWith('ord-qr-42', 'Bukti transfer buram');
    expect(screen.getByRole('dialog', { name: 'Tolak pesanan QR' })).toBeInTheDocument();
  });

  it('loads proof photo on demand when hasPaymentProof is true and handles errors and unsafe URLs safely', async () => {
    const safeDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const onLoadProof = vi
      .fn()
      .mockResolvedValueOnce(safeDataUrl)
      .mockResolvedValueOnce('javascript:alert(1)')
      .mockRejectedValueOnce(new Error('Koneksi terputus saat memuat bukti.'));

    render(
      <QrQueueDrawer
        open
        onClose={vi.fn()}
        pendingOrders={[
          makePendingOrder({
            paymentProofUrl: null,
            hasPaymentProof: true,
          }),
        ]}
        occupiedTables={[]}
        isOnline
        chimeMuted
        onToggleChime={vi.fn()}
        onRefresh={vi.fn()}
        onLoadProof={onLoadProof}
        onConfirmOrder={vi.fn()}
        onRejectOrder={vi.fn()}
        onReleaseTable={vi.fn()}
      />,
    );

    // 1. Valid on-demand fetch
    fireEvent.click(screen.getByRole('button', { name: 'Lihat bukti bayar' }));
    const proofDialog = await screen.findByRole('dialog', { name: 'Bukti pembayaran' });
    await waitFor(() => {
      expect(within(proofDialog).getByRole('img', { name: /Bukti pembayaran #QR-042/i })).toHaveAttribute(
        'src',
        safeDataUrl,
      );
    });
    expect(onLoadProof).toHaveBeenCalledWith('ord-qr-42');
    fireEvent.keyDown(document, { key: 'Escape' });

    // 2. Unsafe URL rejected
    fireEvent.click(screen.getByRole('button', { name: 'Lihat bukti bayar' }));
    const unsafeDialog = await screen.findByRole('dialog', { name: 'Bukti pembayaran' });
    expect(await within(unsafeDialog).findByRole('alert')).toHaveTextContent(
      /format gambar tidak valid/i,
    );
    fireEvent.keyDown(document, { key: 'Escape' });

    // 3. Network error displayed honestly
    fireEvent.click(screen.getByRole('button', { name: 'Lihat bukti bayar' }));
    const errorDialog = await screen.findByRole('dialog', { name: 'Bukti pembayaran' });
    expect(await within(errorDialog).findByRole('alert')).toHaveTextContent(
      /Koneksi terputus saat memuat bukti/i,
    );
  });
});

describe('KdsPage station filtering, SSE reload, chime mute, and KdsGuard RBAC', () => {
  it('defaults BARISTA to Bar Minuman, reloads on filter change and SSE kds.ticket.created, and persists chime mute', async () => {
    const listSpy = vi.spyOn(kdsApi, 'listTickets').mockResolvedValue({
      tickets: [
        {
          id: 'kt-bar-1',
          outletId: 'outlet-1',
          orderId: 'o1',
          orderNumber: '#QR-042',
          source: 'QR',
          orderType: 'DINE_IN',
          deliveryChannel: null,
          externalOrderRef: null,
          locationLabel: 'Meja 04',
          station: 'BAR',
          status: 'QUEUED',
          orderStatus: 'PAID',
          createdAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
          startedAt: null,
          readyAt: null,
          updatedAt: new Date().toISOString(),
          items: [
            {
              orderItemId: 'oi-1',
              name: 'Es Kopi Susu',
              qty: 1,
              comboTag: 'Paket Hemat',
              variants: ['Oat Milk'],
              variantsText: 'Oat Milk',
              note: 'Less Ice',
            },
          ],
        },
      ],
      slaWarnMinutes: 10,
      slaCriticalMinutes: 15,
    });

    render(
      <MemoryRouter initialEntries={['/kds']}>
        <KdsPage currentUser={makeUser('BARISTA', 'Bima')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('#QR-042')).toBeInTheDocument();
    });
    expect(listSpy).toHaveBeenCalledWith({ station: 'BAR', status: 'ACTIVE' });
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe('/api/events?channel=kds');

    act(() => FakeEventSource.instances[0].emitOpen());
    expect(screen.getByText('Tersambung')).toBeInTheDocument();

    // SSE ticket created triggers silent refetch
    const callsBefore = listSpy.mock.calls.length;
    act(() => {
      FakeEventSource.instances[0].emitMessage('kds.ticket.created', { ticketId: 'kt-bar-2' });
    });
    await waitFor(() => {
      expect(listSpy.mock.calls.length).toBeGreaterThan(callsBefore);
    });

    // Switch station filters
    fireEvent.click(screen.getByRole('tab', { name: 'Dapur Makanan' }));
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledWith({ station: 'KITCHEN', status: 'ACTIVE' });
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Selesai' }));
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledWith({ station: 'ALL', status: 'READY' });
    });

    // Mute chime toggle persists to localStorage
    const muteBtn = screen.getByRole('button', { name: 'Bisukan bunyi notifikasi' });
    expect(muteBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(muteBtn);
    expect(window.localStorage.getItem('pos01_chime_muted')).toBe('1');
    expect(
      screen.getByRole('button', { name: 'Aktifkan bunyi notifikasi' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows honest Indonesian error state with Muat ulang action when KDS API fails', async () => {
    vi.spyOn(kdsApi, 'listTickets').mockRejectedValueOnce(
      new ApiError(500, 'SERVER_ERROR', 'Gagal memuat.'),
    );

    render(
      <MemoryRouter initialEntries={['/kds']}>
        <KdsPage currentUser={makeUser('KITCHEN', 'Dini')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/Sambungan real-time terputus/i)).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: 'Muat ulang' })).toBeInTheDocument();
  });

  it('allows OWNER, CASHIER, BARISTA, KITCHEN in KdsGuard and redirects unauthenticated users to /login', async () => {
    vi.spyOn(kdsApi, 'listTickets').mockResolvedValue({
      tickets: [],
      slaWarnMinutes: 10,
      slaCriticalMinutes: 15,
    });

    const renderGuard = (user: PublicUserDto | null) =>
      render(
        <MemoryRouter initialEntries={['/kds']}>
          <Routes>
            <Route path="/login" element={<div>Halaman Login</div>} />
            <Route
              path="/kds"
              element={
                <KdsGuard
                  user={user}
                  checking={false}
                  authError=""
                  outletName="Kopi Uji"
                  onRetry={vi.fn()}
                  onLogout={vi.fn()}
                />
              }
            />
          </Routes>
        </MemoryRouter>,
      );

    const r1 = renderGuard(null);
    expect(screen.getByText('Halaman Login')).toBeInTheDocument();
    r1.unmount();

    for (const role of ['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN'] as const) {
      const view = renderGuard(makeUser(role));
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Layar Dapur dan Bar' })).toBeInTheDocument();
      });
      view.unmount();
    }
  });

  it('parses ApiError details in posQrApi.confirmOrder for 409 STOCK_DEPLETED', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 'STOCK_DEPLETED',
          error: 'Stok bahan habis.',
          details: {
            shortages: [
              {
                ingredientId: 'i1',
                name: 'Susu Oat',
                neededQty: 200,
                availableQty: 100,
                baseUnit: 'ml',
              },
            ],
          },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      posQrApi.confirmOrder('ord-1', { allowNegativeStock: false }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'STOCK_DEPLETED',
      details: {
        shortages: [
          {
            ingredientId: 'i1',
            name: 'Susu Oat',
            neededQty: 200,
            availableQty: 100,
            baseUnit: 'ml',
          },
        ],
      },
    });
  });

  it('does not overwrite newly selected station tab when an in-flight Mulai buat mutation resolves', async () => {
    const barTicket: KdsTicketViewDto = {
      id: 'kt-bar-1',
      outletId: 'outlet-1',
      orderId: 'o1',
      orderNumber: '#QR-101',
      source: 'QR',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: 'Meja 01',
      station: 'BAR',
      status: 'QUEUED',
      orderStatus: 'PAID',
      createdAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
      startedAt: null,
      readyAt: null,
      updatedAt: new Date().toISOString(),
      items: [
        {
          orderItemId: 'oi-1',
          name: 'Americano',
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    };
    const kitchenTicket: KdsTicketViewDto = {
      ...barTicket,
      id: 'kt-kit-1',
      orderNumber: '#QR-202',
      locationLabel: 'Meja 02',
      station: 'KITCHEN',
      items: [
        {
          orderItemId: 'oi-2',
          name: 'Croissant Butter',
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    };

    let resolveMutation!: (value: { ticket: KdsTicketViewDto }) => void;
    vi.spyOn(kdsApi, 'updateTicketStatus').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMutation = resolve;
        }),
    );

    const listSpy = vi.spyOn(kdsApi, 'listTickets').mockImplementation(async (params) => ({
      tickets: params?.station === 'KITCHEN' ? [kitchenTicket] : [barTicket],
      slaWarnMinutes: 10,
      slaCriticalMinutes: 15,
    }));

    render(
      <MemoryRouter initialEntries={['/kds']}>
        <KdsPage currentUser={makeUser('BARISTA', 'Bima')} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

    expect(await screen.findByText('#QR-101')).toBeInTheDocument();

    // Trigger mutation on BAR, then switch immediately to KITCHEN before it resolves
    fireEvent.click(screen.getByRole('button', { name: 'Mulai buat' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Dapur Makanan' }));
    expect(await screen.findByText('#QR-202')).toBeInTheDocument();

    const callsBeforeResolve = listSpy.mock.calls.length;
    await act(async () => {
      resolveMutation({ ticket: { ...barTicket, status: 'PREPARING' } });
    });

    await waitFor(() => {
      expect(listSpy.mock.calls.length).toBeGreaterThan(callsBeforeResolve);
    });
    expect(listSpy).toHaveBeenLastCalledWith({ station: 'KITCHEN', status: 'ACTIVE' });
    expect(screen.getByText('#QR-202')).toBeInTheDocument();
    expect(screen.queryByText('#QR-101')).not.toBeInTheDocument();
  });
});

describe('PosPage SSE wiring for QR queue badge, notice, and catalog refresh', () => {
  it('updates QR Masuk badge and shows notice on qr.order.pending, and refreshes catalog on catalog.availability.updated', async () => {
    const getCatalogSpy = vi.spyOn(catalogApi, 'getCatalog').mockResolvedValue({
      categories: [],
      products: [],
      deliveryChannels: [],
      taxRules: [],
    });
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValue({
      shift: null,
      summary: null,
      cashMovements: [],
    });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValue({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValue({ coupons: [] });

    const pendingOrder = makePendingOrder();
    const getQueueSpy = vi
      .spyOn(posQrApi, 'getQueue')
      .mockResolvedValueOnce({ pendingOrders: [], occupiedTables: [] })
      .mockResolvedValue({ pendingOrders: [pendingOrder], occupiedTables: [] });

    render(
      <MemoryRouter initialEntries={['/pos']}>
        <PosPage
          currentUser={makeUser('CASHIER', 'Sari')}
          outletName="Kopi Nusantara"
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(FakeEventSource.instances).toHaveLength(1);
    });
    const es = FakeEventSource.instances[0];
    expect(es.url).toBe('/api/events?channels=pos,catalog');
    expect(screen.getByRole('button', { name: 'QR Masuk' })).toBeInTheDocument();

    const queueCallsBefore = getQueueSpy.mock.calls.length;
    act(() => {
      es.emitMessage('qr.order.pending', { tableLabel: 'Meja 04' });
    });

    await waitFor(() => {
      expect(getQueueSpy.mock.calls.length).toBeGreaterThan(queueCallsBefore);
      expect(screen.getByRole('button', { name: 'QR Masuk (1)' })).toBeInTheDocument();
    });
    expect(screen.getByText('Pesanan QR baru masuk dari Meja 04!')).toBeInTheDocument();

    const catalogCallsBefore = getCatalogSpy.mock.calls.length;
    act(() => {
      es.emitMessage('catalog.availability.updated', { reason: 'STOCK_IN' });
    });
    await waitFor(() => {
      expect(getCatalogSpy.mock.calls.length).toBeGreaterThan(catalogCallsBefore);
    });
  });
});
