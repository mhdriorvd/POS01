import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  PRINTER_PAPER_OUT_CODE,
  createAndroidBridge,
  openBrowserReceiptPrint,
  type AndroidHardwareBridge,
  type PosHardwarePlugin,
} from '../../src/client/lib/hardware/androidBridge';
import {
  PRINTER_CONFIG_STORAGE_KEY,
  createPrintQueue,
  enqueueKdsRelayTicketPrint,
  enqueuePosPaidOrderPrint,
  loadDevicePrinterConfig,
  normalizePrinterConfig,
  saveDevicePrinterConfig,
  type PrinterConfig,
  type PrintJobFailure,
} from '../../src/client/lib/hardware/printQueue';
import { PrintErrorToast } from '../../src/client/lib/hardware/PrintErrorToast';
import {
  buildStationTicketsFromOffline,
  buildStationTicketsFromOrder,
  resolveOfflineComboComponentStations,
} from '../../src/client/lib/hardware/receiptFormat';
import {
  buildStationTicketEscPos,
  type StationTicketPrintData,
} from '../../src/shared/escpos';
import { PosWorkspace } from '../../src/client/features/pos/PosPage';
import { KdsPage } from '../../src/client/features/kds/KdsPage';
import {
  kdsApi,
  ordersApi,
  settingsApi,
  type KdsTicketViewDto,
  type OrderRecordDto,
  type PaidOrderResultDto,
  type PublicUserDto,
  type ShiftDto,
  type ShiftSummaryDto,
} from '../../src/client/lib/api';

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

  emitMessage(type: string, data: unknown): void {
    const evt = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) {
      listener(evt);
    }
  }
}

function makeDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSamplePrinterConfig(overrides: Partial<PrinterConfig> = {}): PrinterConfig {
  return {
    paperWidth: 58,
    receipt: { enabled: true, macAddress: 'AA:BB:CC:DD:EE:01', name: 'Kasir 58' },
    bar: {
      enabled: true,
      macAddress: 'AA:BB:CC:DD:EE:02',
      name: 'Bar 58',
      relayMode: 'POS',
    },
    kitchen: {
      enabled: true,
      macAddress: 'AA:BB:CC:DD:EE:03',
      name: 'Dapur 58',
      relayMode: 'KDS',
    },
    ...overrides,
  };
}

function makeFakeNativeBridge(
  printImpl: AndroidHardwareBridge['printEscPosRaw'],
): AndroidHardwareBridge {
  return {
    isNativeAndroid: () => true,
    enableKioskMode: vi.fn().mockResolvedValue(undefined),
    disableKioskMode: vi.fn().mockResolvedValue(undefined),
    listPairedBluetoothPrinters: vi.fn().mockResolvedValue([
      { name: 'Kasir 58', macAddress: 'AA:BB:CC:DD:EE:01' },
      { name: 'Bar 58', macAddress: 'AA:BB:CC:DD:EE:02' },
    ]),
    printEscPosRaw: printImpl,
  };
}

describe('Non-blocking Bluetooth print queue (RF-4.3)', () => {
  it('never throws to caller on Bluetooth failure, notifies toast, and succeeds on manual retry', async () => {
    const printRaw = vi
      .fn()
      .mockRejectedValueOnce(new Error('BLUETOOTH_DISCONNECTED'))
      .mockResolvedValueOnce(undefined);
    const onError = vi.fn();
    const queue = createPrintQueue({ printEscPosRaw: printRaw }, onError);

    const jobId = await queue.enqueue({
      label: 'Receipt #001',
      macAddress: 'AA:BB:CC:DD:EE:01',
      base64Bytes: 'G0A=',
    });
    await queue.drain();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ jobId, label: 'Receipt #001' }),
    );
    expect(queue.getFailedJobs()).toHaveLength(1);

    const ok = await queue.retryJob(jobId);
    expect(ok).toBe(true);
    expect(queue.getFailedJobs()).toHaveLength(0);
    expect(printRaw).toHaveBeenCalledTimes(2);
  });

  it('serializes writes strictly per MAC address while allowing independent MACs concurrently', async () => {
    const events: string[] = [];
    const job1 = makeDeferred<void>();
    const job2 = makeDeferred<void>();
    const jobOtherMac = makeDeferred<void>();

    const printRaw = vi.fn((mac: string, data: string) => {
      events.push(`start:${mac}:${data}`);
      if (data === 'ONE') {
        return job1.promise.then(() => {
          events.push(`end:${mac}:${data}`);
        });
      }
      if (data === 'TWO') {
        return job2.promise.then(() => {
          events.push(`end:${mac}:${data}`);
        });
      }
      return jobOtherMac.promise.then(() => {
        events.push(`end:${mac}:${data}`);
      });
    });

    const queue = createPrintQueue({ printEscPosRaw: printRaw });

    await queue.enqueue({
      label: 'Job 1',
      macAddress: 'AA:BB:CC:DD:EE:01',
      base64Bytes: 'ONE',
    });
    await queue.enqueue({
      label: 'Job 2',
      macAddress: 'aa:bb:cc:dd:ee:01',
      base64Bytes: 'TWO',
    });
    await queue.enqueue({
      label: 'Job Lain',
      macAddress: 'FF:EE:DD:CC:BB:99',
      base64Bytes: 'OTHER',
    });

    // Wait a microtask so initial promises start executing
    await Promise.resolve();
    await Promise.resolve();

    expect(events).toContain('start:AA:BB:CC:DD:EE:01:ONE');
    expect(events).toContain('start:FF:EE:DD:CC:BB:99:OTHER');
    // Job 2 on the same MAC must NOT start before Job 1 settles
    expect(events.some((e) => e.endsWith(':TWO'))).toBe(false);

    job1.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));

    expect(events.indexOf('end:AA:BB:CC:DD:EE:01:ONE')).toBeGreaterThan(-1);
    expect(events.indexOf('start:aa:bb:cc:dd:ee:01:TWO')).toBeGreaterThan(
      events.indexOf('end:AA:BB:CC:DD:EE:01:ONE'),
    );

    job2.resolve();
    jobOtherMac.resolve();
    await queue.drain();
    expect(printRaw).toHaveBeenCalledTimes(3);
  });

  it('keeps updated failure if retry fails again and allows dismissing failed jobs', async () => {
    const printRaw = vi
      .fn()
      .mockRejectedValueOnce(new Error('BLUETOOTH_DISCONNECTED'))
      .mockRejectedValueOnce(new Error('PAPER_OUT'));
    const onError = vi.fn();
    const listener = vi.fn();
    const queue = createPrintQueue({ printEscPosRaw: printRaw }, onError);
    const unsub = queue.subscribe(listener);

    const jobId = await queue.enqueue({
      label: 'Receipt #002',
      macAddress: 'AA:BB:CC:DD:EE:01',
      base64Bytes: 'G0A=',
    });
    await queue.drain();
    expect(queue.getFailedJobs()[0]?.attempts).toBe(1);

    const retried = await queue.retryJob(jobId);
    expect(retried).toBe(false);
    expect(queue.getFailedJobs()).toHaveLength(1);
    expect(queue.getFailedJobs()[0]?.attempts).toBe(2);
    expect(queue.getFailedJobs()[0]?.error).toContain('PAPER_OUT');
    expect(onError).toHaveBeenCalledTimes(2);

    queue.dismissFailedJob(jobId);
    expect(queue.getFailedJobs()).toHaveLength(0);
    expect(listener).toHaveBeenCalled();
    unsub();
  });

  it('dismisses every failed job at once with dismissAllFailedJobs and notifies subscribers once', async () => {
    const printRaw = vi.fn().mockRejectedValue(new Error('BLUETOOTH_DISCONNECTED'));
    const queue = createPrintQueue({ printEscPosRaw: printRaw });
    await queue.enqueue({ label: 'Bar ticket #1', macAddress: 'AA:BB:CC:DD:EE:02', base64Bytes: 'G0A=' });
    await queue.enqueue({ label: 'Bar ticket #2', macAddress: 'AA:BB:CC:DD:EE:02', base64Bytes: 'G0A=' });
    await queue.enqueue({ label: 'Receipt #3', macAddress: 'AA:BB:CC:DD:EE:01', base64Bytes: 'G0A=' });
    await queue.drain();
    expect(queue.getFailedJobs()).toHaveLength(3);

    const listener = vi.fn();
    const unsub = queue.subscribe(listener);
    queue.dismissAllFailedJobs();
    expect(queue.getFailedJobs()).toHaveLength(0);
    expect(listener).toHaveBeenCalledTimes(1);

    // Nothing left: a second call does not notify again
    queue.dismissAllFailedJobs();
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('keeps a PRINTER_PAPER_OUT rejection from the native plugin retryable, never throws, and does not block other printers', async () => {
    expect(PRINTER_PAPER_OUT_CODE).toBe('PRINTER_PAPER_OUT');
    const paperOutMessage = 'Printer is out of paper. Load more paper, then tap Retry print.';
    let receiptAttempts = 0;
    const printEscPosRaw = vi.fn(async (options: { macAddress: string; base64Bytes: string }) => {
      if (options.macAddress === 'AA:BB:CC:DD:EE:01') {
        receiptAttempts += 1;
        if (receiptAttempts === 1) {
          throw Object.assign(new Error(paperOutMessage), { code: PRINTER_PAPER_OUT_CODE });
        }
      }
    });
    const plugin: PosHardwarePlugin = {
      enableKioskMode: vi.fn().mockResolvedValue(undefined),
      disableKioskMode: vi.fn().mockResolvedValue(undefined),
      listPairedBluetoothPrinters: vi.fn().mockResolvedValue({ printers: [] }),
      printEscPosRaw,
    };
    const bridge = createAndroidBridge({
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      plugin,
    });
    const onError = vi.fn();
    const queue = createPrintQueue(bridge, onError);

    const receiptJobId = await queue.enqueue({
      label: 'Receipt #003',
      macAddress: 'AA:BB:CC:DD:EE:01',
      base64Bytes: 'G0A=',
    });
    const barJobId = await queue.enqueue({
      label: 'Bar ticket #003',
      macAddress: 'AA:BB:CC:DD:EE:02',
      base64Bytes: 'G0E=',
    });
    await queue.drain();

    expect(barJobId).not.toBe(receiptJobId);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(queue.getFailedJobs()).toEqual([
      expect.objectContaining({
        jobId: receiptJobId,
        error: paperOutMessage,
        base64Bytes: 'G0A=',
      }),
    ]);
    expect(printEscPosRaw).toHaveBeenCalledWith({
      macAddress: 'AA:BB:CC:DD:EE:02',
      base64Bytes: 'G0E=',
    });

    // Paper refilled: retry resends the same bytes exactly once more.
    expect(await queue.retryJob(receiptJobId)).toBe(true);
    expect(queue.getFailedJobs()).toHaveLength(0);
    expect(printEscPosRaw).toHaveBeenCalledTimes(3);
    expect(printEscPosRaw).toHaveBeenLastCalledWith({
      macAddress: 'AA:BB:CC:DD:EE:01',
      base64Bytes: 'G0A=',
    });
  });
});

describe('PrintErrorToast placement and Tutup semua', () => {
  function makeFailure(index: number): PrintJobFailure {
    return {
      jobId: `print-${index}`,
      label: `Bar ticket POS-00${index}`,
      macAddress: 'AA:BB:CC:DD:EE:02',
      base64Bytes: 'G0A=',
      target: 'BAR',
      error: 'BLUETOOTH_DISCONNECTED',
      failedAt: '2026-12-23T03:00:00.000Z',
      attempts: 1,
    };
  }

  it('sits at the top-left of the viewport, away from the cart footer (Bayar) and KDS ticket actions, and stays non-blocking', () => {
    render(
      createElement(PrintErrorToast, {
        failedJobs: [makeFailure(1)],
        onRetry: vi.fn(),
        onDismiss: vi.fn(),
        onDismissAll: vi.fn(),
      }),
    );

    const alert = screen.getByRole('alert');
    const classes = alert.className.split(/\s+/);
    expect(classes).toContain('fixed');
    expect(classes).toContain('left-4');
    expect(classes).toContain('top-[calc(12px+env(safe-area-inset-top))]');
    // Never anchored to the bottom or the right edge, where the POS cart footer and the
    // bottom-right KDS ticket card's action buttons live at 1280x800 landscape
    expect(classes.some((c) => /^(bottom|right|inset|inset-x|inset-y)-/.test(c))).toBe(false);
    // Non-blocking: no overlay or modal semantics, no focus trap
    expect(alert).not.toHaveAttribute('aria-modal');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);

    // A single failure has no Tutup semua; retry and dismiss stay >= 48px
    expect(screen.queryByRole('button', { name: 'Dismiss all' })).not.toBeInTheDocument();
    for (const button of within(alert).getAllByRole('button')) {
      expect(button.className).toContain('min-h-[48px]');
    }
  });

  it('shows Tutup semua when more than one failed job is queued and calls onDismissAll', () => {
    const onDismiss = vi.fn();
    const onDismissAll = vi.fn();
    const onRetry = vi.fn();
    render(
      createElement(PrintErrorToast, {
        failedJobs: [makeFailure(1), makeFailure(2), makeFailure(3)],
        onRetry,
        onDismiss,
        onDismissAll,
      }),
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't print: Bar ticket POS-003 (+2 more in queue)");
    const dismissAll = within(alert).getByRole('button', { name: 'Dismiss all' });
    expect(dismissAll.className).toContain('min-h-[48px]');
    expect(within(alert).getByRole('button', { name: 'Retry print' })).toBeInTheDocument();

    fireEvent.click(dismissAll);
    expect(onDismissAll).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onRetry).not.toHaveBeenCalled();
  });
});

describe('Printer config & station routing', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('normalizes legacy flat flags and persists local tablet overrides', () => {
    const legacy = normalizePrinterConfig({
      receiptEnabled: true,
      barEnabled: false,
      kitchenEnabled: true,
      paperWidth: 80,
    });
    expect(legacy.paperWidth).toBe(80);
    expect(legacy.receipt.enabled).toBe(true);
    expect(legacy.bar.enabled).toBe(false);
    expect(legacy.kitchen.enabled).toBe(true);

    const custom = makeSamplePrinterConfig({ paperWidth: 80 });
    saveDevicePrinterConfig(custom);
    expect(window.localStorage.getItem(PRINTER_CONFIG_STORAGE_KEY)).toBeTruthy();
    expect(loadDevicePrinterConfig(legacy)).toEqual(custom);
  });

  it('enqueuePosPaidOrderPrint skips stations set to relayMode KDS and disabled stations', async () => {
    const printRaw = vi.fn().mockResolvedValue(undefined);
    const queue = createPrintQueue({ printEscPosRaw: printRaw });
    const config = makeSamplePrinterConfig({
      bar: {
        enabled: true,
        macAddress: 'AA:BB:CC:DD:EE:02',
        name: 'Bar 58',
        relayMode: 'POS',
      },
      kitchen: {
        enabled: true,
        macAddress: 'AA:BB:CC:DD:EE:03',
        name: 'Dapur 58',
        relayMode: 'KDS',
      },
    });

    const ids = await enqueuePosPaidOrderPrint(
      queue,
      config,
      {
        outletName: 'Kopi Nusantara',
        orderNumber: 'POS-001',
        timestampLabel: '23 Des 2026 10:00 WIB',
        items: [{ name: 'Es Kopi Susu', qty: 1, lineTotalRp: 20000 }],
        subtotalRp: 20000,
        totalRp: 20000,
        payments: [{ label: 'Cash', amountRp: 20000 }],
      },
      [
        {
          station: 'BAR',
          orderNumber: 'POS-001',
          locationLabel: 'Meja 01',
          timestampLabel: '10:00',
          items: [{ name: 'Es Kopi Susu', qty: 1 }],
        },
        {
          station: 'KITCHEN',
          orderNumber: 'POS-001',
          locationLabel: 'Meja 01',
          timestampLabel: '10:00',
          items: [{ name: 'Nasi Goreng', qty: 1 }],
        },
      ],
    );

    await queue.drain();
    expect(ids).toHaveLength(2);
    expect(printRaw.mock.calls.map((c) => c[0])).toEqual([
      'AA:BB:CC:DD:EE:01',
      'AA:BB:CC:DD:EE:02',
    ]);
  });

  it('enqueueKdsRelayTicketPrint prints only KDS relay stations and deduplicates ticket IDs', async () => {
    const printRaw = vi.fn().mockResolvedValue(undefined);
    const queue = createPrintQueue({ printEscPosRaw: printRaw });
    const seen = new Set<string>();
    const config = makeSamplePrinterConfig({
      bar: {
        enabled: true,
        macAddress: 'AA:BB:CC:DD:EE:02',
        name: 'Bar 58',
        relayMode: 'POS',
      },
      kitchen: {
        enabled: true,
        macAddress: 'AA:BB:CC:DD:EE:03',
        name: 'Dapur 58',
        relayMode: 'KDS',
      },
    });

    const barResult = await enqueueKdsRelayTicketPrint(
      queue,
      config,
      {
        id: 't-bar-1',
        station: 'BAR',
        orderNumber: 'POS-010',
        locationLabel: 'Meja 02',
        timestampLabel: '10:15',
        items: [{ name: 'Latte', qty: 1 }],
      },
      seen,
    );
    expect(barResult).toBeNull();

    const firstKitchen = await enqueueKdsRelayTicketPrint(
      queue,
      config,
      {
        id: 't-kit-1',
        station: 'KITCHEN',
        orderNumber: 'POS-010',
        locationLabel: 'Meja 02',
        timestampLabel: '10:15',
        items: [{ name: 'Croissant', qty: 2 }],
      },
      seen,
    );
    const duplicateKitchen = await enqueueKdsRelayTicketPrint(
      queue,
      config,
      {
        id: 't-kit-1',
        station: 'KITCHEN',
        orderNumber: 'POS-010',
        locationLabel: 'Meja 02',
        timestampLabel: '10:15',
        items: [{ name: 'Croissant', qty: 2 }],
      },
      seen,
    );

    await queue.drain();
    expect(firstKitchen).toBeTruthy();
    expect(duplicateKitchen).toBeNull();
    expect(printRaw).toHaveBeenCalledTimes(1);
    expect(printRaw.mock.calls[0][0]).toBe('AA:BB:CC:DD:EE:03');
  });
});

describe('Station ticket builders: combo tag and offline combo routing', () => {
  function decodeTicket(ticket: StationTicketPrintData): string {
    return new TextDecoder('latin1').decode(buildStationTicketEscPos(ticket, 58));
  }

  function makeOrderRecord(overrides: Partial<OrderRecordDto> = {}): OrderRecordDto {
    return {
      id: 'ord-combo',
      outletId: 'outlet-1',
      orderNumber: 'POS-200',
      offlineClientId: null,
      source: 'POS',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      tableId: null,
      standNumber: null,
      shiftId: 'shift-1',
      cashierId: 'u-1',
      customerName: '',
      queueNumber: null,
      status: 'PAID',
      subtotalRp: 60000,
      discountRp: 0,
      couponId: null,
      serviceChargePct: 0,
      serviceChargeRp: 0,
      taxPct: 0,
      taxRp: 0,
      totalRp: 60000,
      platformCommissionPct: 0,
      platformCommissionRp: 0,
      notes: '',
      paidAt: '2026-12-23T03:00:00.000Z',
      completedAt: null,
      createdAt: '2026-12-23T03:00:00.000Z',
      updatedAt: '2026-12-23T03:00:00.000Z',
      items: [],
      payments: [],
      refund: null,
      ...overrides,
    };
  }

  it('prints the combo tag once on POS-printed online station tickets, same shape as the KDS relay', () => {
    const tickets = buildStationTicketsFromOrder(
      makeOrderRecord(),
      [
        {
          id: 'kds-bar-200',
          outletId: 'outlet-1',
          orderId: 'ord-combo',
          station: 'BAR',
          kdsStatus: 'QUEUED',
          items: [
            {
              orderItemId: 'oi-2',
              productName: 'Caffe Latte',
              displayName: 'Caffe Latte [Combo Paket Pagi]',
              comboParentName: 'Paket Pagi',
              qty: 2,
              variants: ['Soy Milk'],
              notes: '',
            },
            {
              orderItemId: 'oi-4',
              productName: 'Es Teh',
              displayName: 'Es Teh [Combo Hemat]',
              comboParentName: 'Hemat',
              qty: 1,
              variants: [],
              notes: '',
            },
            {
              orderItemId: 'oi-5',
              productName: 'Americano',
              displayName: 'Americano',
              comboParentName: null,
              qty: 1,
              variants: [],
              notes: '',
            },
          ],
          startedAt: null,
          readyAt: null,
          createdAt: '2026-12-23T03:00:00.000Z',
          updatedAt: '2026-12-23T03:00:00.000Z',
        },
      ],
      'Meja 01',
    );

    expect(tickets).toHaveLength(1);
    expect(tickets[0].items).toEqual([
      { name: 'Caffe Latte', qty: 2, comboTag: 'Paket Pagi', details: ['Soy Milk'], note: undefined },
      { name: 'Es Teh', qty: 1, comboTag: 'Combo Hemat', details: undefined, note: undefined },
      { name: 'Americano', qty: 1, comboTag: null, details: undefined, note: undefined },
    ]);

    const text = decodeTicket(tickets[0]);
    expect(text.match(/Paket Pagi/g)).toHaveLength(1);
    expect(text.match(/Combo Hemat/g)).toHaveLength(1);
    expect(text).toContain('[Paket Pagi]');
    expect(text).toContain('[Combo Hemat]');
    expect(text).not.toContain('Combo:');
    expect(text).toContain('2x Caffe Latte');
  });

  it('splits an offline combo into one BAR and one KITCHEN ticket using catalog stations, each tagged with the combo', () => {
    const productsById = new Map([
      [
        'p-combo',
        {
          station: 'BAR' as const,
          comboItems: [
            { productId: 'p-latte', componentStation: 'BAR' as const, qty: 2 },
            { productId: 'p-roti', componentStation: 'KITCHEN' as const, qty: 1 },
            { productId: 'p-sedotan', componentStation: 'NONE' as const, qty: 1 },
          ],
        },
      ],
      ['p-latte', { station: 'BAR' as const, comboItems: [] }],
      ['p-roti', { station: 'KITCHEN' as const, comboItems: [] }],
      ['p-sedotan', { station: 'NONE' as const, comboItems: [] }],
    ]);

    const items = resolveOfflineComboComponentStations(
      [
        {
          productId: 'p-combo',
          name: 'Paket Pagi',
          // The combo's own station must not decide routing of its components
          station: 'BAR',
          qty: 1,
          unitPriceRp: 60000,
          variantsDeltaRp: 4000,
          selectedVariants: [],
          comboSelections: [
            {
              componentProductId: 'p-latte',
              componentName: 'Caffe Latte',
              variantLabels: ['Soy Milk'],
            },
            { componentProductId: 'p-roti', componentName: 'Roti Bakar', variantLabels: [] },
            { componentProductId: 'p-sedotan', componentName: 'Sedotan', variantLabels: [] },
          ],
          notes: '',
        },
        {
          productId: 'p-latte',
          name: 'Caffe Latte',
          station: 'BAR',
          qty: 1,
          unitPriceRp: 28000,
          variantsDeltaRp: 0,
          selectedVariants: [{ name: 'Fresh Milk' }],
          comboSelections: [],
          notes: 'Less sugar',
        },
      ],
      productsById,
    );

    const tickets = buildStationTicketsFromOffline({
      orderNumber: '#OFF-007',
      createdAt: '2026-12-23T03:00:00.000Z',
      orderType: 'DINE_IN',
      tableLabel: 'Meja 03',
      items,
    });

    expect(tickets.map((t) => t.station)).toEqual(['BAR', 'KITCHEN']);
    const bar = tickets[0];
    const kitchen = tickets[1];
    expect(bar.items).toEqual([
      { name: 'Caffe Latte', qty: 2, comboTag: 'Paket Pagi', details: ['Soy Milk'], note: undefined },
      { name: 'Caffe Latte', qty: 1, details: ['Fresh Milk'], note: 'Less sugar' },
    ]);
    expect(kitchen.items).toEqual([
      { name: 'Roti Bakar', qty: 1, comboTag: 'Paket Pagi', details: undefined, note: undefined },
    ]);

    const barText = decodeTicket(bar);
    const kitchenText = decodeTicket(kitchen);
    expect(barText).toContain('[Paket Pagi]');
    expect(barText.match(/Paket Pagi/g)).toHaveLength(1);
    expect(barText).toContain('2x Caffe Latte');
    expect(barText).not.toContain('Roti Bakar');
    expect(barText).not.toContain('Sedotan');
    expect(kitchenText).toContain('[Paket Pagi]');
    expect(kitchenText).toContain('1x Roti Bakar');
    expect(kitchenText).not.toContain('Caffe Latte');
    expect(kitchenText).not.toContain('Sedotan');
  });
});

describe('androidBridge native vs web contract', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects direct Bluetooth print with BLUETOOTH_UNAVAILABLE on desktop web', async () => {
    const plugin: PosHardwarePlugin = {
      enableKioskMode: vi.fn(),
      disableKioskMode: vi.fn(),
      listPairedBluetoothPrinters: vi.fn(),
      printEscPosRaw: vi.fn(),
    };
    const bridge = createAndroidBridge({
      isNativePlatform: () => false,
      getPlatform: () => 'web',
      plugin,
    });

    expect(bridge.isNativeAndroid()).toBe(false);
    await expect(bridge.listPairedBluetoothPrinters()).resolves.toEqual([]);
    await expect(
      bridge.printEscPosRaw('AA:BB:CC:DD:EE:01', 'G0A='),
    ).rejects.toMatchObject({ code: 'BLUETOOTH_UNAVAILABLE' });
    await expect(bridge.enableKioskMode()).rejects.toMatchObject({
      code: 'KIOSK_UNAVAILABLE',
    });
    expect(plugin.printEscPosRaw).not.toHaveBeenCalled();
  });

  it('forwards calls to Capacitor PosHardware plugin on native Android', async () => {
    const plugin: PosHardwarePlugin = {
      enableKioskMode: vi.fn().mockResolvedValue(undefined),
      disableKioskMode: vi.fn().mockResolvedValue(undefined),
      listPairedBluetoothPrinters: vi.fn().mockResolvedValue({
        printers: [
          { name: 'RP58 Kasir', macAddress: '11:22:33:44:55:66' },
          { name: '', macAddress: '   ' },
        ],
      }),
      printEscPosRaw: vi.fn().mockResolvedValue(undefined),
    };
    const bridge = createAndroidBridge({
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      plugin,
    });

    expect(bridge.isNativeAndroid()).toBe(true);
    await bridge.enableKioskMode();
    await bridge.disableKioskMode();
    const printers = await bridge.listPairedBluetoothPrinters();
    expect(printers).toEqual([
      { name: 'RP58 Kasir', macAddress: '11:22:33:44:55:66' },
    ]);

    await bridge.printEscPosRaw('11:22:33:44:55:66', 'G0A=');
    expect(plugin.printEscPosRaw).toHaveBeenCalledWith({
      macAddress: '11:22:33:44:55:66',
      base64Bytes: 'G0A=',
    });
  });

  it('openBrowserReceiptPrint escapes HTML and returns false when popup is blocked', () => {
    const blockedOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    const resultBlocked = openBrowserReceiptPrint({
      outletName: 'Kopi <script>alert(1)</script>',
      orderNumber: 'POS-001',
      timestampLabel: '23 Des 2026',
      items: [{ name: 'Teh', qty: 1, lineTotalRp: 10000 }],
      subtotalRp: 10000,
      totalRp: 10000,
      payments: [{ label: 'Cash', amountRp: 10000 }],
    });
    expect(resultBlocked).toBe(false);
    expect(blockedOpen).toHaveBeenCalledTimes(1);

    const written: string[] = [];
    const fakePopup = {
      opener: window,
      document: {
        open: vi.fn(),
        write: vi.fn((html: string) => written.push(html)),
        close: vi.fn(),
      },
      focus: vi.fn(),
      print: vi.fn(),
    } as unknown as Window;
    blockedOpen.mockReturnValue(fakePopup);

    const ok = openBrowserReceiptPrint(
      {
        outletName: 'Kopi <script>alert(1)</script>',
        orderNumber: 'POS-001',
        timestampLabel: '23 Des 2026',
        items: [{ name: 'Teh <b>Manis</b>', qty: 1, lineTotalRp: 10000 }],
        subtotalRp: 10000,
        totalRp: 10000,
        payments: [{ label: 'Cash', amountRp: 10000 }],
      },
      58,
    );
    expect(ok).toBe(true);
    expect(fakePopup.opener).toBeNull();
    expect(written.join('')).not.toContain('<script>');
    expect(written.join('')).toContain('&lt;script&gt;');
    expect(fakePopup.print).toHaveBeenCalledTimes(1);
  });
});

describe('POS and KDS non-blocking Bluetooth print toast integration', () => {
  const originalEventSource = globalThis.EventSource;

  beforeEach(() => {
    window.localStorage.clear();
    FakeEventSource.instances = [];
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    vi.spyOn(settingsApi, 'getSettings').mockRejectedValue(new Error('no mock settings'));
  });

  afterEach(() => {
    globalThis.EventSource = originalEventSource;
    vi.restoreAllMocks();
  });

  it('completes POS checkout on BLUETOOTH_DISCONNECTED and retries from non-blocking toast', async () => {
    const paidResult: PaidOrderResultDto = {
      order: {
        id: 'ord-1',
        outletId: 'outlet-1',
        orderNumber: 'POS-099',
        offlineClientId: null,
        source: 'POS',
        orderType: 'DINE_IN',
        deliveryChannel: null,
        externalOrderRef: null,
        tableId: null,
        standNumber: null,
        shiftId: 'shift-1',
        cashierId: 'u-1',
        customerName: 'Dina',
        queueNumber: null,
        status: 'PAID',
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
        paidAt: '2026-12-23T03:00:00.000Z',
        completedAt: null,
        createdAt: '2026-12-23T03:00:00.000Z',
        updatedAt: '2026-12-23T03:00:00.000Z',
        items: [
          {
            id: 'oi-1',
            orderId: 'ord-1',
            productId: 'p1',
            comboParentItemId: null,
            isCustom: false,
            productName: 'Es Kopi Susu',
            station: 'BAR',
            qty: 1,
            unitPriceRp: 20000,
            variantTotalDeltaRp: 0,
            lineTotalRp: 20000,
            notes: '',
            variants: [],
          },
        ],
        payments: [
          {
            id: 'pay-1',
            orderId: 'ord-1',
            method: 'CASH',
            amountRp: 20000,
            cashReceivedRp: 20000,
            cashChangeRp: 0,
            referenceNo: null,
            provider: 'CASH',
            providerRef: null,
            status: 'PAID',
            confirmedByUserId: 'u-1',
            paidAt: '2026-12-23T03:00:00.000Z',
          },
        ],
        refund: null,
      },
      kdsTickets: [],
      printJobs: [],
      hasStockAnomaly: false,
      negativeStockIngredients: [],
    };
    vi.spyOn(ordersApi, 'checkout').mockResolvedValue(paidResult);

    const printRaw = vi
      .fn()
      .mockRejectedValueOnce(new Error('BLUETOOTH_DISCONNECTED'))
      .mockResolvedValueOnce(undefined);
    const bridge = makeFakeNativeBridge(printRaw);
    const activeShift: ShiftDto = {
      id: 'shift-1',
      outletId: 'outlet-1',
      openedByUserId: 'u-1',
      closedByUserId: null,
      openingCashRp: 200000,
      expectedCashRp: null,
      actualCashRp: null,
      varianceRp: null,
      notes: '',
      status: 'OPEN',
      openedAt: '2026-12-23T01:00:00.000Z',
      closedAt: null,
    };
    const shiftSummary: ShiftSummaryDto = {
      ...activeShift,
      cashSalesRp: 0,
      cashInRp: 0,
      cashOutRp: 0,
      cashRefundsRp: 0,
      expectedCashRp: 200000,
      openedByName: 'Bima',
      closedByName: null,
    };

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(PosWorkspace, {
          initialCatalog: {
            categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
            products: [
              {
                id: 'p1',
                categoryId: 'c1',
                name: 'Es Kopi Susu',
                sku: 'KOPI-01',
                productType: 'REGULAR',
                station: 'BAR',
                priceRp: 20000,
                isAvailable: true,
                variantGroups: [],
                comboItems: [],
              },
            ],
            deliveryChannels: [],
            taxRules: {
              DINE_IN: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          },
          activeShift,
          shiftSummary,
          outletName: 'Kopi Nusantara',
          hardwareBridge: bridge,
          printerConfig: makeSamplePrinterConfig(),
        }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: /^(?!(?:Add|Remove) ).*Es Kopi Susu/i }));
    // Dine-in needs a stand number before Pay shows.
    fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Choose stand number' })).getByRole('button', {
        name: 'Stand 12',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Pay • Rp20\.000/i }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Complete payment/i }));

    expect(await screen.findByText('POS-099')).toBeInTheDocument();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Receipt POS-099/i);
    expect(alert).toHaveTextContent(/BLUETOOTH_DISCONNECTED/i);
    // Top-left placement keeps the cart footer (Bayar) uncovered
    expect(alert).toHaveClass('fixed', 'left-4', 'top-[calc(12px+env(safe-area-inset-top))]');
    expect(alert.className).not.toMatch(/(^|\s)(bottom|right)-/);

    fireEvent.click(within(alert).getByRole('button', { name: 'Retry print' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    // Receipt fails (MAC ...01), Bar succeeds independently (MAC ...02), then manual retry of Receipt succeeds (MAC ...01)
    expect(printRaw.mock.calls.map((c) => c[0])).toEqual([
      'AA:BB:CC:DD:EE:01',
      'AA:BB:CC:DD:EE:02',
      'AA:BB:CC:DD:EE:01',
    ]);

    // Printer settings in the profile menu opens the Bluetooth printer modal cleanly
    fireEvent.click(screen.getByRole('button', { name: 'New order' }));
    fireEvent.click(screen.getByRole('button', { name: /^Profile/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Printer settings' }));
    expect(
      await screen.findByRole('heading', { name: /Bluetooth printer settings/i }),
    ).toBeInTheDocument();
  });

  it('never calls window.print automatically on desktop web checkout', async () => {
    const windowPrintSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    vi.spyOn(ordersApi, 'checkout').mockResolvedValue({
      order: {
        id: 'ord-web',
        outletId: 'outlet-1',
        orderNumber: 'POS-100',
        offlineClientId: null,
        source: 'POS',
        orderType: 'DINE_IN',
        deliveryChannel: null,
        externalOrderRef: null,
        tableId: null,
        standNumber: null,
        shiftId: 'shift-1',
        cashierId: 'u-1',
        customerName: '',
        queueNumber: null,
        status: 'PAID',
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
        paidAt: '2026-12-23T03:00:00.000Z',
        completedAt: null,
        createdAt: '2026-12-23T03:00:00.000Z',
        updatedAt: '2026-12-23T03:00:00.000Z',
        items: [],
        payments: [],
        refund: null,
      },
      kdsTickets: [],
      printJobs: [],
      hasStockAnomaly: false,
      negativeStockIngredients: [],
    });

    const webBridge = createAndroidBridge({
      isNativePlatform: () => false,
      getPlatform: () => 'web',
    });

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(PosWorkspace, {
          initialCatalog: {
            categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
            products: [
              {
                id: 'p1',
                categoryId: 'c1',
                name: 'Es Kopi Susu',
                sku: 'KOPI-01',
                productType: 'REGULAR',
                station: 'BAR',
                priceRp: 20000,
                isAvailable: true,
                variantGroups: [],
                comboItems: [],
              },
            ],
            deliveryChannels: [],
            taxRules: {
              DINE_IN: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
              TAKEAWAY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
              DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
            },
          },
          activeShift: {
            id: 'shift-1',
            outletId: 'outlet-1',
            openedByUserId: 'u-1',
            closedByUserId: null,
            openingCashRp: 200000,
            expectedCashRp: null,
            actualCashRp: null,
            varianceRp: null,
            notes: '',
            status: 'OPEN',
            openedAt: '2026-12-23T01:00:00.000Z',
            closedAt: null,
          },
          outletName: 'Kopi Nusantara',
          hardwareBridge: webBridge,
          printerConfig: makeSamplePrinterConfig(),
        }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: /^(?!(?:Add|Remove) ).*Es Kopi Susu/i }));
    // Dine-in needs a stand number before Pay shows.
    fireEvent.click(screen.getByRole('button', { name: 'Stand no.' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Choose stand number' })).getByRole('button', {
        name: 'Stand 12',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Pay • Rp20\.000/i }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: /Complete payment/i,
      }),
    );

    expect(await screen.findByText('POS-100')).toBeInTheDocument();
    expect(windowPrintSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('KDS relay prints new tickets once on kds.ticket.created and shows non-blocking retry toast on disconnect', async () => {
    const newTicket: KdsTicketViewDto = {
      id: 'kds-bar-99',
      outletId: 'outlet-1',
      orderId: 'ord-99',
      orderNumber: 'POS-099',
      source: 'POS',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: 'Meja 05',
      station: 'BAR',
      status: 'QUEUED',
      orderStatus: 'PAID',
      createdAt: '2026-12-23T03:00:00.000Z',
      startedAt: null,
      readyAt: null,
      updatedAt: '2026-12-23T03:00:00.000Z',
      items: [
        {
          orderItemId: 'oi-99',
          name: 'Matcha Latte',
          qty: 2,
          comboTag: null,
          variants: ['Ice'],
          variantsText: 'Ice',
          note: '',
        },
      ],
    };

    const listSpy = vi
      .spyOn(kdsApi, 'listTickets')
      .mockResolvedValueOnce({ tickets: [], slaWarnMinutes: 10, slaCriticalMinutes: 15 })
      .mockResolvedValue({
        tickets: [newTicket],
        slaWarnMinutes: 10,
        slaCriticalMinutes: 15,
      });

    const printRaw = vi
      .fn()
      .mockRejectedValueOnce(new Error('BLUETOOTH_DISCONNECTED'))
      .mockResolvedValueOnce(undefined);
    const bridge = makeFakeNativeBridge(printRaw);
    const barista: PublicUserDto = {
      id: 'u-bar',
      outlet_id: 'outlet-1',
      name: 'Raka',
      email: null,
      role: 'BARISTA',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(KdsPage, {
          currentUser: barista,
          outletName: 'Kopi Nusantara',
          onLogout: () => undefined,
          hardwareBridge: bridge,
          printerConfig: makeSamplePrinterConfig({
            bar: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:02',
              name: 'Bar 58',
              relayMode: 'KDS',
            },
          }),
        }),
      ),
    );

    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledTimes(1);
    });

    const es = FakeEventSource.instances[0];
    act(() => {
      es.emitOpen();
      es.emitMessage('kds.ticket.created', { ticketId: 'kds-bar-99' });
    });

    expect(await screen.findByText('Matcha Latte')).toBeInTheDocument();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Bar ticket POS-099/i);

    // Emit duplicate kds.ticket.created for the same ticket: must NOT double-print
    act(() => {
      es.emitMessage('kds.ticket.created', { ticketId: 'kds-bar-99' });
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(printRaw).toHaveBeenCalledTimes(1);

    // Retry clears error toast
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry print' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    expect(printRaw.mock.calls.map((c) => c[0])).toEqual([
      'AA:BB:CC:DD:EE:02',
      'AA:BB:CC:DD:EE:02',
    ]);
  });

  it('lets a KITCHEN user configure relay printing from /kds in a station-only Printer Bluetooth modal, picked up without reload', async () => {
    const kitchenTicket: KdsTicketViewDto = {
      id: 'kds-kit-relay',
      outletId: 'outlet-1',
      orderId: 'ord-500',
      orderNumber: 'POS-500',
      source: 'POS',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: 'Meja 09',
      station: 'KITCHEN',
      status: 'QUEUED',
      orderStatus: 'PAID',
      createdAt: '2026-12-23T03:00:00.000Z',
      startedAt: null,
      readyAt: null,
      updatedAt: '2026-12-23T03:00:00.000Z',
      items: [
        {
          orderItemId: 'oi-500',
          name: 'Ayam Geprek',
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    };
    let visible: KdsTicketViewDto[] = [];
    vi.spyOn(kdsApi, 'listTickets').mockImplementation(() =>
      Promise.resolve({ tickets: visible, slaWarnMinutes: 10, slaCriticalMinutes: 15 }),
    );
    const printRaw = vi.fn().mockResolvedValue(undefined);
    const bridge = makeFakeNativeBridge(printRaw);
    const kitchenUser: PublicUserDto = {
      id: 'u-kit',
      outlet_id: 'outlet-1',
      name: 'Sari',
      email: null,
      role: 'KITCHEN',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };

    // No printerConfig prop: the page uses the device config like on a real relay tablet
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(KdsPage, {
          currentUser: kitchenUser,
          outletName: 'Kopi Nusantara',
          onLogout: () => undefined,
          hardwareBridge: bridge,
        }),
      ),
    );

    expect(
      await screen.findByText('Every order at the Kitchen (food) station is done.'),
    ).toBeInTheDocument();

    const openButton = screen.getByRole('button', { name: 'Bluetooth printer' });
    expect(openButton.className).toContain('min-h-[48px]');
    fireEvent.click(openButton);

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { name: /Bluetooth printer settings/i }),
    ).toBeInTheDocument();
    // Station-only: no customer receipt section and no receipt test print
    expect(within(dialog).queryByRole('heading', { name: 'Cashier receipt printer' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Cashier test print/i })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Bar (drinks) printer' })).toBeInTheDocument();
    const kitchenSection = within(dialog)
      .getByRole('heading', { name: 'Kitchen (food) printer' })
      .closest('section') as HTMLElement;

    fireEvent.click(within(dialog).getByRole('button', { name: /Find paired printers/i }));
    const pairedSelect = await within(kitchenSection).findByLabelText('Choose a paired printer');
    fireEvent.change(pairedSelect, { target: { value: 'AA:BB:CC:DD:EE:02' } });
    fireEvent.click(within(kitchenSection).getByRole('button', { name: 'KDS tablet relay' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save settings' }));

    const saved = loadDevicePrinterConfig();
    expect(saved.kitchen).toEqual({
      enabled: true,
      macAddress: 'AA:BB:CC:DD:EE:02',
      name: 'Bar 58',
      relayMode: 'KDS',
    });
    expect(saved.receipt).toEqual({ enabled: true, macAddress: '', name: '' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // The new relay config applies immediately: the next KITCHEN ticket prints to the chosen printer
    visible = [kitchenTicket];
    const es = FakeEventSource.instances[0];
    act(() => {
      es.emitOpen();
      es.emitMessage('kds.ticket.created', { ticketId: 'kds-kit-relay', station: 'KITCHEN' });
    });
    await waitFor(() => {
      expect(printRaw).toHaveBeenCalledTimes(1);
    });
    expect(printRaw.mock.calls[0][0]).toBe('AA:BB:CC:DD:EE:02');
    expect(Buffer.from(String(printRaw.mock.calls[0][1]), 'base64').toString('latin1')).toContain(
      'POS-500',
    );
  });

  it('KDS print failure toast stays top-left and Tutup semua clears every queued failure at once', async () => {
    const makeBarTicket = (id: string, orderNumber: string): KdsTicketViewDto => ({
      id,
      outletId: 'outlet-1',
      orderId: `ord-${id}`,
      orderNumber,
      source: 'POS',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: 'Meja 05',
      station: 'BAR',
      status: 'QUEUED',
      orderStatus: 'PAID',
      createdAt: '2026-12-23T03:00:00.000Z',
      startedAt: null,
      readyAt: null,
      updatedAt: '2026-12-23T03:00:00.000Z',
      items: [
        {
          orderItemId: `oi-${id}`,
          name: `Kopi ${orderNumber}`,
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    });
    const ticketA = makeBarTicket('kds-bar-a', 'POS-401');
    const ticketB = makeBarTicket('kds-bar-b', 'POS-402');
    let visible: KdsTicketViewDto[] = [];
    vi.spyOn(kdsApi, 'listTickets').mockImplementation(() =>
      Promise.resolve({ tickets: visible, slaWarnMinutes: 10, slaCriticalMinutes: 15 }),
    );

    const printRaw = vi.fn().mockRejectedValue(new Error('BLUETOOTH_DISCONNECTED'));
    const bridge = makeFakeNativeBridge(printRaw);
    const barista: PublicUserDto = {
      id: 'u-bar',
      outlet_id: 'outlet-1',
      name: 'Raka',
      email: null,
      role: 'BARISTA',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(KdsPage, {
          currentUser: barista,
          outletName: 'Kopi Nusantara',
          onLogout: () => undefined,
          hardwareBridge: bridge,
          printerConfig: makeSamplePrinterConfig({
            bar: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:02',
              name: 'Bar 58',
              relayMode: 'KDS',
            },
          }),
        }),
      ),
    );

    expect(
      await screen.findByText('Every order at the Bar (drinks) station is done.'),
    ).toBeInTheDocument();
    const es = FakeEventSource.instances[0];
    visible = [ticketA];
    act(() => {
      es.emitOpen();
      es.emitMessage('kds.ticket.created', { ticketId: 'kds-bar-a', station: 'BAR' });
    });
    await waitFor(() => {
      expect(printRaw).toHaveBeenCalledTimes(1);
    });
    visible = [ticketA, ticketB];
    act(() => {
      es.emitMessage('kds.ticket.created', { ticketId: 'kds-bar-b', station: 'BAR' });
    });

    const alert = await screen.findByText(/\(\+1 more in queue\)/);
    const toast = alert.closest('[role="alert"]') as HTMLElement;
    expect(toast).toHaveClass('fixed', 'left-4', 'top-[calc(12px+env(safe-area-inset-top))]');
    expect(toast.className).not.toMatch(/(^|\s)(bottom|right)-/);
    // Ticket action buttons stay reachable while the toast is shown
    expect(screen.getAllByRole('button', { name: /Start making/i })).toHaveLength(2);

    fireEvent.click(within(toast).getByRole('button', { name: 'Dismiss all' }));
    await waitFor(() => {
      expect(screen.queryByText(/Couldn't print/)).not.toBeInTheDocument();
    });
    expect(printRaw).toHaveBeenCalledTimes(2);
  });

  it('prints only the ticketId from kds.ticket.created without reprinting boot or tab-switch backlog', async () => {
    const bootBarTicket: KdsTicketViewDto = {
      id: 'kds-bar-backlog',
      outletId: 'outlet-1',
      orderId: 'ord-1',
      orderNumber: 'POS-001',
      source: 'POS',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: 'Meja 01',
      station: 'BAR',
      status: 'QUEUED',
      orderStatus: 'PAID',
      createdAt: '2026-12-23T02:00:00.000Z',
      startedAt: null,
      readyAt: null,
      updatedAt: '2026-12-23T02:00:00.000Z',
      items: [
        {
          orderItemId: 'oi-1',
          name: 'Americano Lama',
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    };
    const kitchenBacklogTicket: KdsTicketViewDto = {
      ...bootBarTicket,
      id: 'kds-kit-backlog',
      orderId: 'ord-2',
      orderNumber: 'POS-002',
      station: 'KITCHEN',
      items: [
        {
          orderItemId: 'oi-2',
          name: 'Roti Bakar Lama',
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    };
    const kitchenNewTicket: KdsTicketViewDto = {
      ...kitchenBacklogTicket,
      id: 'kds-kit-new',
      orderId: 'ord-3',
      orderNumber: 'POS-003',
      items: [
        {
          orderItemId: 'oi-3',
          name: 'Nasi Goreng Baru',
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    };

    const initialListDeferred = makeDeferred<{
      tickets: KdsTicketViewDto[];
      slaWarnMinutes: number;
      slaCriticalMinutes: number;
    }>();

    vi.spyOn(kdsApi, 'listTickets').mockImplementation((params) => {
      if (params?.station === 'BAR') {
        return initialListDeferred.promise;
      }
      // The announced ticket already exists server-side, so the very first KITCHEN fetch
      // (the cross-station relay fetch) returns it together with the unseen backlog ticket.
      return Promise.resolve({
        tickets: [kitchenBacklogTicket, kitchenNewTicket],
        slaWarnMinutes: 10,
        slaCriticalMinutes: 15,
      });
    });

    const printRaw = vi.fn().mockResolvedValue(undefined);
    const bridge = makeFakeNativeBridge(printRaw);
    const barista: PublicUserDto = {
      id: 'u-bar',
      outlet_id: 'outlet-1',
      name: 'Raka',
      email: null,
      role: 'BARISTA',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(KdsPage, {
          currentUser: barista,
          outletName: 'Kopi Nusantara',
          onLogout: () => undefined,
          hardwareBridge: bridge,
          printerConfig: makeSamplePrinterConfig({
            bar: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:02',
              name: 'Bar 58',
              relayMode: 'KDS',
            },
            kitchen: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:03',
              name: 'Dapur 58',
              relayMode: 'KDS',
            },
          }),
        }),
      ),
    );

    const printedText = (callIndex: number): string =>
      Buffer.from(String(printRaw.mock.calls[callIndex][1]), 'base64').toString('latin1');

    const es = FakeEventSource.instances[0];
    // New kitchen ticket arrives before initial BAR list finishes
    act(() => {
      es.emitOpen();
      es.emitMessage('kds.ticket.created', {
        ticketId: 'kds-kit-new',
        station: 'KITCHEN',
      });
    });

    // The announced ticket is found and printed on the first (cross-station) fetch
    await waitFor(() => {
      expect(printRaw).toHaveBeenCalledTimes(1);
    });
    expect(printRaw.mock.calls[0][0]).toBe('AA:BB:CC:DD:EE:03');
    expect(printedText(0)).toContain('POS-003');
    expect(printedText(0)).toContain('Nasi Goreng Baru');
    expect(printedText(0)).not.toContain('Roti Bakar Lama');

    // Resolve boot BAR list with backlog ticket: backlog MUST NOT be printed
    await act(async () => {
      initialListDeferred.resolve({
        tickets: [bootBarTicket],
        slaWarnMinutes: 10,
        slaCriticalMinutes: 15,
      });
    });
    expect(await screen.findByText('Americano Lama')).toBeInTheDocument();

    // Switch tab BAR -> KITCHEN (kitchenBacklogTicket is unseen on tab switch)
    fireEvent.click(screen.getByRole('tab', { name: 'Kitchen (food)' }));
    expect(await screen.findByText('Roti Bakar Lama')).toBeInTheDocument();
    expect(screen.getByText('Nasi Goreng Baru')).toBeInTheDocument();

    // A duplicate kds.ticket.created for the same ticket must not reprint it
    act(() => {
      es.emitMessage('kds.ticket.created', {
        ticketId: 'kds-kit-new',
        station: 'KITCHEN',
      });
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(printRaw).toHaveBeenCalledTimes(1);
  });

  it('keeps a same-station ticket announced while a relay fetch is in flight and prints both exactly once', async () => {
    const makeKitchenTicket = (id: string, orderNumber: string, name: string): KdsTicketViewDto => ({
      id,
      outletId: 'outlet-1',
      orderId: `ord-${id}`,
      orderNumber,
      source: 'POS',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: 'Meja 02',
      station: 'KITCHEN',
      status: 'QUEUED',
      orderStatus: 'PAID',
      createdAt: '2026-12-23T03:00:00.000Z',
      startedAt: null,
      readyAt: null,
      updatedAt: '2026-12-23T03:00:00.000Z',
      items: [
        {
          orderItemId: `oi-${id}`,
          name,
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    });
    const firstTicket = makeKitchenTicket('kds-kit-a', 'POS-301', 'Mie Goreng Pertama');
    const secondTicket = makeKitchenTicket('kds-kit-b', 'POS-302', 'Nasi Uduk Kedua');

    // First KITCHEN relay fetch is held in flight; it was answered before ticket B existed
    const firstKitchenFetch = makeDeferred<{
      tickets: KdsTicketViewDto[];
      slaWarnMinutes: number;
      slaCriticalMinutes: number;
    }>();
    let kitchenCalls = 0;
    vi.spyOn(kdsApi, 'listTickets').mockImplementation((params) => {
      if (params?.station === 'BAR') {
        return Promise.resolve({ tickets: [], slaWarnMinutes: 10, slaCriticalMinutes: 15 });
      }
      kitchenCalls += 1;
      if (kitchenCalls === 1) {
        return firstKitchenFetch.promise;
      }
      return Promise.resolve({
        tickets: [firstTicket, secondTicket],
        slaWarnMinutes: 10,
        slaCriticalMinutes: 15,
      });
    });

    const printRaw = vi.fn().mockResolvedValue(undefined);
    const bridge = makeFakeNativeBridge(printRaw);
    const barista: PublicUserDto = {
      id: 'u-bar',
      outlet_id: 'outlet-1',
      name: 'Raka',
      email: null,
      role: 'BARISTA',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(KdsPage, {
          currentUser: barista,
          outletName: 'Kopi Nusantara',
          onLogout: () => undefined,
          hardwareBridge: bridge,
          printerConfig: makeSamplePrinterConfig({
            kitchen: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:03',
              name: 'Dapur 58',
              relayMode: 'KDS',
            },
          }),
        }),
      ),
    );

    expect(
      await screen.findByText('Every order at the Bar (drinks) station is done.'),
    ).toBeInTheDocument();

    const es = FakeEventSource.instances[0];
    act(() => {
      es.emitOpen();
      es.emitMessage('kds.ticket.created', { ticketId: 'kds-kit-a', station: 'KITCHEN' });
    });
    await waitFor(() => {
      expect(kitchenCalls).toBe(1);
    });

    // Second same-station ticket is announced while the first relay fetch is still in flight
    act(() => {
      es.emitMessage('kds.ticket.created', { ticketId: 'kds-kit-b', station: 'KITCHEN' });
    });

    await act(async () => {
      firstKitchenFetch.resolve({
        tickets: [firstTicket],
        slaWarnMinutes: 10,
        slaCriticalMinutes: 15,
      });
    });

    await waitFor(() => {
      expect(printRaw).toHaveBeenCalledTimes(2);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(printRaw).toHaveBeenCalledTimes(2);

    const printedTexts = printRaw.mock.calls.map((call) =>
      Buffer.from(String(call[1]), 'base64').toString('latin1'),
    );
    expect(printRaw.mock.calls.every((call) => call[0] === 'AA:BB:CC:DD:EE:03')).toBe(true);
    expect(printedTexts.filter((t) => t.includes('POS-301'))).toHaveLength(1);
    expect(printedTexts.filter((t) => t.includes('POS-302'))).toHaveLength(1);
    // The visible BAR tab is not clobbered by the relay fetches
    expect(screen.queryByText('Nasi Uduk Kedua')).not.toBeInTheDocument();
  });

  it('prints cross-station KDS relay tickets without clobbering the active BAR tab view', async () => {
    const barTicket: KdsTicketViewDto = {
      id: 'kds-bar-1',
      outletId: 'outlet-1',
      orderId: 'ord-1',
      orderNumber: 'POS-010',
      source: 'POS',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: 'Meja 01',
      station: 'BAR',
      status: 'QUEUED',
      orderStatus: 'PAID',
      createdAt: '2026-12-23T03:00:00.000Z',
      startedAt: null,
      readyAt: null,
      updatedAt: '2026-12-23T03:00:00.000Z',
      items: [
        {
          orderItemId: 'oi-1',
          name: 'Cappuccino Bar',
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
      id: 'kds-kit-cross',
      orderId: 'ord-2',
      orderNumber: 'POS-011',
      station: 'KITCHEN',
      items: [
        {
          orderItemId: 'oi-2',
          name: 'Croissant Dapur',
          qty: 2,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    };

    vi.spyOn(kdsApi, 'listTickets').mockImplementation((params) => {
      if (params?.station === 'BAR') {
        return Promise.resolve({
          tickets: [barTicket],
          slaWarnMinutes: 10,
          slaCriticalMinutes: 15,
        });
      }
      return Promise.resolve({
        tickets: [kitchenTicket],
        slaWarnMinutes: 10,
        slaCriticalMinutes: 15,
      });
    });

    const printRaw = vi.fn().mockResolvedValue(undefined);
    const bridge = makeFakeNativeBridge(printRaw);
    const barista: PublicUserDto = {
      id: 'u-bar',
      outlet_id: 'outlet-1',
      name: 'Raka',
      email: null,
      role: 'BARISTA',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(KdsPage, {
          currentUser: barista,
          outletName: 'Kopi Nusantara',
          onLogout: () => undefined,
          hardwareBridge: bridge,
          printerConfig: makeSamplePrinterConfig({
            bar: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:02',
              name: 'Bar 58',
              relayMode: 'KDS',
            },
            kitchen: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:03',
              name: 'Dapur 58',
              relayMode: 'KDS',
            },
          }),
        }),
      ),
    );

    expect(await screen.findByText('Cappuccino Bar')).toBeInTheDocument();

    const es = FakeEventSource.instances[0];
    act(() => {
      es.emitOpen();
      es.emitMessage('kds.ticket.created', {
        ticketId: 'kds-kit-cross',
        station: 'KITCHEN',
      });
    });

    await waitFor(() => {
      expect(printRaw).toHaveBeenCalledTimes(1);
    });
    expect(printRaw.mock.calls[0][0]).toBe('AA:BB:CC:DD:EE:03');
    // Visible BAR tab must remain intact without rendering KITCHEN ticket
    expect(screen.getByText('Cappuccino Bar')).toBeInTheDocument();
    expect(screen.queryByText('Croissant Dapur')).not.toBeInTheDocument();
  });

  it('prints kds.ticket.created arriving before settingsApi.getSettings resolves', async () => {
    const settingsDeferred = makeDeferred<Awaited<ReturnType<typeof settingsApi.getSettings>>>();
    vi.spyOn(settingsApi, 'getSettings').mockReturnValue(settingsDeferred.promise);

    const lateTicket: KdsTicketViewDto = {
      id: 'kds-bar-late',
      outletId: 'outlet-1',
      orderId: 'ord-55',
      orderNumber: 'POS-055',
      source: 'POS',
      orderType: 'DINE_IN',
      deliveryChannel: null,
      externalOrderRef: null,
      locationLabel: 'Meja 07',
      station: 'BAR',
      status: 'QUEUED',
      orderStatus: 'PAID',
      createdAt: '2026-12-23T03:00:00.000Z',
      startedAt: null,
      readyAt: null,
      updatedAt: '2026-12-23T03:00:00.000Z',
      items: [
        {
          orderItemId: 'oi-55',
          name: 'Espresso Tonic',
          qty: 1,
          comboTag: null,
          variants: [],
          variantsText: '',
          note: '',
        },
      ],
    };

    vi.spyOn(kdsApi, 'listTickets').mockResolvedValue({
      tickets: [lateTicket],
      slaWarnMinutes: 10,
      slaCriticalMinutes: 15,
    });

    const printRaw = vi.fn().mockResolvedValue(undefined);
    const bridge = makeFakeNativeBridge(printRaw);
    const barista: PublicUserDto = {
      id: 'u-bar',
      outlet_id: 'outlet-1',
      name: 'Raka',
      email: null,
      role: 'BARISTA',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };

    render(
      createElement(
        MemoryRouter,
        null,
        createElement(KdsPage, {
          currentUser: barista,
          outletName: 'Kopi Nusantara',
          onLogout: () => undefined,
          hardwareBridge: bridge,
        }),
      ),
    );

    expect(await screen.findByText('Espresso Tonic')).toBeInTheDocument();

    const es = FakeEventSource.instances[0];
    act(() => {
      es.emitOpen();
      es.emitMessage('kds.ticket.created', {
        ticketId: 'kds-bar-late',
        station: 'BAR',
      });
    });

    // Settings still pending: print must wait
    await new Promise((r) => setTimeout(r, 20));
    expect(printRaw).not.toHaveBeenCalled();

    // Now settings resolves with BAR relayMode KDS
    await act(async () => {
      settingsDeferred.resolve({
        outlet: {
          id: 'outlet-1',
          name: 'Kopi Nusantara',
          address: '',
          phone: '',
          logoUrl: null,
          staticQrisUrl: null,
          demoPaymentEnabled: false,
          kdsSlaWarnMin: 10,
          kdsSlaCriticalMin: 15,
          standCount: 30,
          printerConfig: {
            paperWidth: 58,
            receipt: { enabled: true, macAddress: '', name: '' },
            bar: {
              enabled: true,
              macAddress: 'AA:BB:CC:DD:EE:02',
              name: 'Bar 58',
              relayMode: 'KDS',
            },
            kitchen: { enabled: true, macAddress: '', name: '', relayMode: 'POS' },
          },
          language: 'id',
          createdAt: '2026-12-23T00:00:00.000Z',
          updatedAt: '2026-12-23T00:00:00.000Z',
        },
        taxRules: [],
        deliveryChannels: [],
      });
    });

    await waitFor(() => {
      expect(printRaw).toHaveBeenCalledTimes(1);
    });
    expect(printRaw.mock.calls[0][0]).toBe('AA:BB:CC:DD:EE:02');
  });
});
