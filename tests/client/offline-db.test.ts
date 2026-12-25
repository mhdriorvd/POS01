import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OFFLINE_ALLOWED_PAYMENT_METHODS,
  cacheCatalogSnapshot,
  clearOfflineDb,
  enqueueOfflineOrder,
  flushOfflineOutbox,
  getCachedCatalogSnapshot,
  getPendingOfflineOrders,
  removeOfflineOrder,
  setCachedProductFavorite,
  type CatalogSnapshot,
  type SyncOfflineFn,
} from '../../src/client/lib/offlineDb';

describe('Offline IndexedDB cache & outbox', () => {
  beforeEach(async () => {
    await clearOfflineDb();
  });

  it('assigns sequential #OFF-001/#OFF-002 numbers and flushes FIFO only removing acknowledged items', async () => {
    const a = await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [],
      payments: [{ method: 'CASH', amountRp: 20000 }],
    });
    const b = await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [],
      payments: [{ method: 'CASH', amountRp: 30000 }],
    });

    expect(a.localOrderNumber).toBe('#OFF-001');
    expect(b.localOrderNumber).toBe('#OFF-002');
    expect(a.offlineClientId).not.toBe(b.offlineClientId);

    const pending = await getPendingOfflineOrders();
    expect(pending).toHaveLength(2);
    expect(pending.map((item) => item.localOrderNumber)).toEqual([
      '#OFF-001',
      '#OFF-002',
    ]);

    const syncFn = vi.fn<SyncOfflineFn>().mockResolvedValue([
      { offlineClientId: a.offlineClientId, ok: true },
      { offlineClientId: b.offlineClientId, ok: true },
    ]);

    const res = await flushOfflineOutbox(syncFn);
    expect(syncFn).toHaveBeenCalledTimes(1);
    expect(syncFn.mock.calls[0][0].map((o) => o.localOrderNumber)).toEqual([
      '#OFF-001',
      '#OFF-002',
    ]);
    expect(res).toEqual({ syncedCount: 2, failedCount: 0 });
    expect(await getPendingOfflineOrders()).toHaveLength(0);

    // Persistent offlineSeq counter continues to #OFF-003 after flush
    const c = await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [],
      payments: [{ method: 'CASH', amountRp: 10000 }],
    });
    expect(c.localOrderNumber).toBe('#OFF-003');
  });

  it('retains unacknowledged or failed items on partial flush failure and supports { results } response shape', async () => {
    const a = await enqueueOfflineOrder({
      orderType: 'DINE_IN',
      tableId: 'tbl-1',
      items: [{ productId: 'prod-1', qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 25000, tenderRp: 30000 }],
    });
    const b = await enqueueOfflineOrder({
      orderType: 'DELIVERY',
      deliveryChannel: 'GOFOOD',
      externalOrderRef: 'GF-101',
      items: [{ productId: 'prod-2', qty: 2 }],
      payments: [{ method: 'GOFOOD_SETTLEMENT', amountRp: 55000 }],
    });
    const c = await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'prod-3', qty: 1 }],
      payments: [{ method: 'CARD', amountRp: 18000, referenceNo: 'EDC-99' }],
    });

    const syncFn = vi.fn().mockResolvedValue({
      results: [
        { offlineClientId: a.offlineClientId, ok: true },
        {
          offlineClientId: b.offlineClientId,
          ok: false,
          error: 'Stok tidak mencukupi sementara',
        },
        // c intentionally omitted (unacknowledged)
      ],
    });

    const res = await flushOfflineOutbox(syncFn);
    expect(res).toEqual({ syncedCount: 1, failedCount: 2 });

    const remaining = await getPendingOfflineOrders();
    expect(remaining).toHaveLength(2);
    expect(remaining.map((item) => item.localOrderNumber)).toEqual([
      '#OFF-002',
      '#OFF-003',
    ]);
    expect(remaining[0].retryCount).toBe(1);
    expect(remaining[0].lastError).toBe('Stok tidak mencukupi sementara');
    expect(remaining[1].offlineClientId).toBe(c.offlineClientId);
    expect(remaining[1].retryCount).toBe(1);
    expect(remaining[1].lastError).toBeTruthy();
  });

  it('retains all items safely when syncFn throws a network error', async () => {
    await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'prod-1', qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 15000 }],
    });
    await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'prod-2', qty: 1 }],
      payments: [{ method: 'CARD', amountRp: 22000 }],
    });

    const syncFn = vi.fn().mockRejectedValue(new Error('Koneksi terputus'));
    const res = await flushOfflineOutbox(syncFn);

    expect(res.syncedCount).toBe(0);
    expect(res.failedCount).toBe(2);
    expect(res.error).toContain('Koneksi terputus');

    const remaining = await getPendingOfflineOrders();
    expect(remaining).toHaveLength(2);
    expect(remaining.map((item) => item.localOrderNumber)).toEqual([
      '#OFF-001',
      '#OFF-002',
    ]);
    expect(remaining[0].retryCount).toBe(1);
    expect(remaining[1].retryCount).toBe(1);
  });

  it('returns { syncedCount: 0, failedCount: 0 } without calling syncFn when outbox is empty', async () => {
    const syncFn = vi.fn();
    const res = await flushOfflineOutbox(syncFn);
    expect(res).toEqual({ syncedCount: 0, failedCount: 0 });
    expect(syncFn).not.toHaveBeenCalled();
  });

  it('caches and retrieves full catalog snapshot roundtrip', async () => {
    expect(await getCachedCatalogSnapshot()).toBeNull();

    const snapshot: CatalogSnapshot = {
      categories: [
        {
          id: 'cat-1',
          outletId: 'out-1',
          name: 'Kopi',
          sortOrder: 1,
          isActive: true,
          createdAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      products: [
        {
          id: 'prod-1',
          outletId: 'out-1',
          categoryId: 'cat-1',
          sku: 'ESP-01',
          barcode: '8990001',
          name: 'Kopi Susu Gula Aren',
          description: '',
          imageUrl: null,
          productType: 'REGULAR',
          station: 'BAR',
          priceRp: 24000,
          isActive: true,
          manualAvailableOverride: false,
          sortOrder: 1,
          isAvailable: true,
          unavailableVariantIds: [],
          channelPrices: { GOFOOD: 29000 },
          channelPriceOverrides: [{ channelCode: 'GOFOOD', overridePriceRp: 29000 }],
          estimatedCogsRp: 8000,
          normalMarginPct: 66.7,
          ojolNetMarginPct: { GOFOOD: 50 },
          baseRecipe: [],
          variantGroups: [],
          comboItems: [],
          createdAt: '2026-12-23T00:00:00.000Z',
          updatedAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      deliveryChannels: [
        {
          id: 'dc-1',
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
      taxRules: [
        {
          id: 'tax-1',
          outletId: 'out-1',
          orderType: 'DINE_IN',
          serviceChargePct: 5,
          taxPct: 10,
          taxIncludesService: true,
          updatedAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      tables: [
        {
          id: 'tbl-1',
          outletId: 'out-1',
          area: 'Indoor',
          code: 'M1',
          label: 'Meja 1',
          qrToken: 'qr-1',
          capacity: 4,
          status: 'AVAILABLE',
          isActive: true,
          createdAt: '2026-12-23T00:00:00.000Z',
          updatedAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      coupons: [
        {
          id: 'cpn-1',
          outletId: 'out-1',
          code: 'HEMAT10',
          name: 'Diskon 10%',
          discountType: 'PERCENT',
          discountValue: 10,
          maxDiscountAmount: 15000,
          minOrderAmount: 20000,
          channelScope: 'POS',
          quota: 100,
          usedCount: 2,
          validFrom: null,
          validUntil: null,
          isActive: true,
          createdAt: '2026-12-23T00:00:00.000Z',
          updatedAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      cachedAt: '2026-12-23T01:00:00.000Z',
    };

    await cacheCatalogSnapshot(snapshot);
    const loaded = await getCachedCatalogSnapshot();
    expect(loaded).toEqual(snapshot);
  });

  it('keeps the cached catalog in step with a favorite change without touching anything else', async () => {
    const product = (id: string, isFavorite?: boolean) =>
      ({ id, name: id, ...(isFavorite === undefined ? {} : { isFavorite }) }) as never;
    await cacheCatalogSnapshot({
      categories: [],
      products: [product('p1', true), product('p2', false), product('p3')],
      deliveryChannels: [],
      cachedAt: '2026-12-23T01:00:00.000Z',
    });

    await setCachedProductFavorite('p1', false);
    await setCachedProductFavorite('p3', true);
    await setCachedProductFavorite('missing', true);

    const loaded = await getCachedCatalogSnapshot();
    expect(loaded?.products.map((p) => [p.id, p.isFavorite])).toEqual([
      ['p1', false],
      ['p2', false],
      ['p3', true],
    ]);
    // The snapshot keeps its sync time: a star tap is not a catalog refresh.
    expect(loaded?.cachedAt).toBe('2026-12-23T01:00:00.000Z');
  });

  it('ignores a favorite change when nothing is cached yet', async () => {
    await expect(setCachedProductFavorite('p1', true)).resolves.toBeUndefined();
    expect(await getCachedCatalogSnapshot()).toBeNull();
  });

  it('rejects QRIS_POS, QRIS_TABLE, and TRANSFER offline while allowing offline settlement methods', async () => {
    expect(Array.from(OFFLINE_ALLOWED_PAYMENT_METHODS).sort()).toEqual([
      'CARD',
      'CASH',
      'GOFOOD_SETTLEMENT',
      'GRABFOOD_SETTLEMENT',
      'SHOPEEFOOD_SETTLEMENT',
    ]);

    await expect(
      enqueueOfflineOrder({
        orderType: 'TAKEAWAY',
        items: [],
        payments: [{ method: 'QRIS_POS', amountRp: 20000 }],
      }),
    ).rejects.toThrow(/offline/i);

    await expect(
      enqueueOfflineOrder({
        orderType: 'DINE_IN',
        items: [],
        payments: [{ method: 'QRIS_TABLE', amountRp: 20000 }],
      }),
    ).rejects.toThrow(/offline/i);

    await expect(
      enqueueOfflineOrder({
        orderType: 'TAKEAWAY',
        items: [],
        payments: [
          { method: 'CASH', amountRp: 10000 },
          { method: 'TRANSFER', amountRp: 20000 },
        ],
      }),
    ).rejects.toThrow(/offline/i);

    // Sequence must remain untouched after rejected calls
    const ok = await enqueueOfflineOrder({
      orderType: 'DELIVERY',
      deliveryChannel: 'GRABFOOD',
      items: [],
      payments: [{ method: 'GRABFOOD_SETTLEMENT', amountRp: 35000 }],
    });
    expect(ok.localOrderNumber).toBe('#OFF-001');
  });

  it('removes a single failed outbox entry via removeOfflineOrder without touching others', async () => {
    const first = await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'p1', qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 15000 }],
    });
    const second = await enqueueOfflineOrder({
      orderType: 'TAKEAWAY',
      items: [{ productId: 'p2', qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 25000 }],
    });

    expect(await removeOfflineOrder('missing-id')).toBe(false);
    expect(await removeOfflineOrder(first.offlineClientId)).toBe(true);

    const remaining = await getPendingOfflineOrders();
    expect(remaining.map((item) => item.offlineClientId)).toEqual([second.offlineClientId]);
  });

  it('clears cached dbPromise after an openDB failure so subsequent calls retry cleanly', async () => {
    vi.resetModules();
    let callCount = 0;
    const mockDb = {
      get: vi.fn().mockResolvedValue(undefined),
    };
    vi.doMock('idb', () => ({
      openDB: vi.fn(async () => {
        callCount += 1;
        if (callCount === 1) {
          throw new Error('IndexedDB sementara terkunci');
        }
        return mockDb;
      }),
    }));

    const isolatedOfflineDb = await import('../../src/client/lib/offlineDb');
    await expect(isolatedOfflineDb.getCachedCatalogSnapshot()).rejects.toThrow(
      'IndexedDB sementara terkunci',
    );
    await expect(isolatedOfflineDb.getCachedCatalogSnapshot()).resolves.toBeNull();
    expect(callCount).toBe(2);

    vi.doUnmock('idb');
    vi.resetModules();
  });
});
