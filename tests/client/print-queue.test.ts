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
} from '../../src/client/lib/hardware/printQueue';
import { PosWorkspace } from '../../src/client/features/pos/PosPage';
import { KdsPage } from '../../src/client/features/kds/KdsPage';
import {
  kdsApi,
  ordersApi,
  settingsApi,
  type KdsTicketViewDto,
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
      label: 'Struk #001',
      macAddress: 'AA:BB:CC:DD:EE:01',
      base64Bytes: 'G0A=',
    });
    await queue.drain();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ jobId, label: 'Struk #001' }),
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
      label: 'Struk #002',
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

  it('keeps a PRINTER_PAPER_OUT rejection from the native plugin retryable, never throws, and does not block other printers', async () => {
    expect(PRINTER_PAPER_OUT_CODE).toBe('PRINTER_PAPER_OUT');
    const paperOutMessage = 'Kertas printer habis. Isi ulang kertas lalu tekan Coba cetak ulang.';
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
      label: 'Struk #003',
      macAddress: 'AA:BB:CC:DD:EE:01',
      base64Bytes: 'G0A=',
    });
    const barJobId = await queue.enqueue({
      label: 'Tiket Bar #003',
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
        payments: [{ label: 'Tunai', amountRp: 20000 }],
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
      payments: [{ label: 'Tunai', amountRp: 10000 }],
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
        payments: [{ label: 'Tunai', amountRp: 10000 }],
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

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    fireEvent.click(screen.getByRole('button', { name: /Bayar • Rp20\.000/i }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Selesaikan pembayaran/i }));

    expect(await screen.findByText('POS-099')).toBeInTheDocument();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Struk POS-099/i);
    expect(alert).toHaveTextContent(/BLUETOOTH_DISCONNECTED/i);

    fireEvent.click(within(alert).getByRole('button', { name: 'Coba cetak ulang' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    // Receipt fails (MAC ...01), Bar succeeds independently (MAC ...02), then manual retry of Receipt succeeds (MAC ...01)
    expect(printRaw.mock.calls.map((c) => c[0])).toEqual([
      'AA:BB:CC:DD:EE:01',
      'AA:BB:CC:DD:EE:02',
      'AA:BB:CC:DD:EE:01',
    ]);

    // Drawer opens Printer Bluetooth modal cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Pesanan baru' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buka menu navigasi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Printer Bluetooth' }));
    expect(
      await screen.findByRole('heading', { name: /Pengaturan printer Bluetooth/i }),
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

    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    fireEvent.click(screen.getByRole('button', { name: /Bayar • Rp20\.000/i }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: /Selesaikan pembayaran/i,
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
    expect(alert).toHaveTextContent(/Tiket Bar POS-099/i);

    // Emit duplicate kds.ticket.created for the same ticket: must NOT double-print
    act(() => {
      es.emitMessage('kds.ticket.created', { ticketId: 'kds-bar-99' });
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(printRaw).toHaveBeenCalledTimes(1);

    // Retry clears error toast
    fireEvent.click(within(alert).getByRole('button', { name: 'Coba cetak ulang' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    expect(printRaw.mock.calls.map((c) => c[0])).toEqual([
      'AA:BB:CC:DD:EE:02',
      'AA:BB:CC:DD:EE:02',
    ]);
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
    let kitchenCalls = 0;

    vi.spyOn(kdsApi, 'listTickets').mockImplementation((params) => {
      if (params?.station === 'BAR') {
        return initialListDeferred.promise;
      }
      kitchenCalls += 1;
      return Promise.resolve({
        tickets:
          kitchenCalls === 1
            ? [kitchenBacklogTicket]
            : [kitchenBacklogTicket, kitchenNewTicket],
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

    const es = FakeEventSource.instances[0];
    // New kitchen ticket arrives before initial BAR list finishes
    act(() => {
      es.emitOpen();
      es.emitMessage('kds.ticket.created', {
        ticketId: 'kds-kit-new',
        station: 'KITCHEN',
      });
    });

    // Resolve boot BAR list with backlog ticket: backlog MUST NOT be printed
    await act(async () => {
      initialListDeferred.resolve({
        tickets: [bootBarTicket],
        slaWarnMinutes: 10,
        slaCriticalMinutes: 15,
      });
    });

    // Switch tab BAR -> KITCHEN (kitchenBacklogTicket is unseen on tab switch)
    fireEvent.click(screen.getByRole('tab', { name: 'Dapur Makanan' }));
    expect(await screen.findByText('Roti Bakar Lama')).toBeInTheDocument();

    // Emit kds.ticket.created for ONLY kds-kit-new
    kitchenCalls = 2;
    act(() => {
      es.emitMessage('kds.ticket.created', {
        ticketId: 'kds-kit-new',
        station: 'KITCHEN',
      });
    });

    expect(await screen.findByText('Nasi Goreng Baru')).toBeInTheDocument();
    await waitFor(() => {
      expect(printRaw).toHaveBeenCalledTimes(1);
    });
    expect(printRaw.mock.calls[0][0]).toBe('AA:BB:CC:DD:EE:03');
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
