import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  DeliveryChannelCode,
  OrderType,
  PaymentMethod,
  Station,
} from '../../shared/types';
import type {
  CatalogProductDto,
  CategoryDto,
  CouponDto,
  DeliveryChannelDto,
  TableDto,
  TaxRuleDto,
} from './api';

const DB_NAME = 'pos01-offline';
const DB_VERSION = 1;
const CATALOG_SNAPSHOT_KEY = 'current';
const META_SEQ_KEY = 'offlineSeq';

/**
 * Payment methods permitted in offline mode per Global Constraints & server sync boundary.
 * QRIS_POS, QRIS_TABLE, and TRANSFER require online verification.
 */
export const OFFLINE_ALLOWED_PAYMENT_METHODS: ReadonlySet<PaymentMethod> =
  new Set<PaymentMethod>([
    'CASH',
    'CARD',
    'GOFOOD_SETTLEMENT',
    'GRABFOOD_SETTLEMENT',
    'SHOPEEFOOD_SETTLEMENT',
  ]);

const PAYMENT_METHOD_LABELS_ID: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  QRIS_POS: 'QRIS POS',
  QRIS_TABLE: 'Table QRIS',
  CARD: 'Card / EDC',
  TRANSFER: 'Bank transfer',
  GOFOOD_SETTLEMENT: 'GoFood settlement',
  GRABFOOD_SETTLEMENT: 'GrabFood settlement',
  SHOPEEFOOD_SETTLEMENT: 'ShopeeFood settlement',
};

export interface CatalogSnapshot {
  categories: CategoryDto[];
  products: CatalogProductDto[];
  deliveryChannels: DeliveryChannelDto[];
  taxRules?: TaxRuleDto[];
  tables?: TableDto[];
  coupons?: CouponDto[];
  cachedAt: string;
}

export type CatalogSnapshotInput = Omit<CatalogSnapshot, 'cachedAt'> & {
  cachedAt?: string;
};

export interface OfflineOrderComboSelection {
  componentProductId: string;
  variantIds?: string[];
}

export interface OfflineOrderItemInput {
  productId?: string | null;
  isCustom?: boolean;
  name?: string;
  unitPriceRp?: number;
  station?: Station;
  qty: number;
  variantIds?: string[];
  comboSelections?: OfflineOrderComboSelection[];
  notes?: string;
}

export interface OfflineOrderPaymentInput {
  method: PaymentMethod;
  amountRp: number;
  tenderRp?: number;
  cashReceivedRp?: number;
  referenceNo?: string | null;
}

export interface OfflineOrderEnqueueInput {
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  externalOrderRef?: string | null;
  tableId?: string | null;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: OfflineOrderItemInput[];
  payments: OfflineOrderPaymentInput[];
  createdAt?: string;
}

export interface OfflineOrderQueueItem {
  offlineClientId: string;
  localOrderNumber: string;
  seq: number;
  createdAt: string;
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  externalOrderRef?: string | null;
  tableId?: string | null;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: OfflineOrderItemInput[];
  payments: OfflineOrderPaymentInput[];
  retryCount: number;
  lastError: string | null;
}

export interface SyncAck {
  offlineClientId: string;
  ok: boolean;
  duplicate?: boolean;
  orderId?: string;
  orderNumber?: string;
  hasStockAnomaly?: boolean;
  hasPricingDrift?: boolean;
  pricingDriftRp?: number;
  error?: string;
  code?: string;
}

export type SyncOfflineFn = (
  orders: OfflineOrderQueueItem[],
) => Promise<SyncAck[] | { results: SyncAck[] }>;

export interface FlushOfflineOutboxResult {
  syncedCount: number;
  failedCount: number;
  error?: string;
}

interface CatalogStoreRecord {
  key: string;
  savedAt: string;
  snapshot: CatalogSnapshot;
}

interface MetaStoreRecord {
  key: string;
  value: number;
}

interface PosOfflineDbSchema extends DBSchema {
  catalog: {
    key: string;
    value: CatalogStoreRecord;
  };
  outbox: {
    key: string;
    value: OfflineOrderQueueItem;
    indexes: {
      'by-seq': number;
    };
  };
  meta: {
    key: string;
    value: MetaStoreRecord;
  };
}

let dbPromise: Promise<IDBPDatabase<PosOfflineDbSchema>> | null = null;
let flushQueueTail: Promise<void> = Promise.resolve();

function getDb(): Promise<IDBPDatabase<PosOfflineDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<PosOfflineDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('catalog')) {
          db.createObjectStore('catalog', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('outbox')) {
          const outboxStore = db.createObjectStore('outbox', {
            keyPath: 'offlineClientId',
          });
          outboxStore.createIndex('by-seq', 'seq', { unique: true });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

function generateUuid(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function formatLocalOrderNumber(seq: number): string {
  return `#OFF-${String(seq).padStart(3, '0')}`;
}

function validateOfflinePayments(payments: OfflineOrderPaymentInput[]): void {
  for (const payment of payments) {
    if (!OFFLINE_ALLOWED_PAYMENT_METHODS.has(payment.method)) {
      const label = PAYMENT_METHOD_LABELS_ID[payment.method] ?? payment.method;
      throw new Error(
        `${label} (${payment.method}) can't be used offline. Use cash, card/EDC, or a delivery app settlement.`,
      );
    }
  }
}

/** Saves the latest POS catalog/settings snapshot to IndexedDB for offline fallback. */
export async function cacheCatalogSnapshot(
  snapshot: CatalogSnapshotInput,
): Promise<void> {
  const db = await getDb();
  const cachedAt = snapshot.cachedAt ?? new Date().toISOString();
  const record: CatalogStoreRecord = {
    key: CATALOG_SNAPSHOT_KEY,
    savedAt: cachedAt,
    snapshot: {
      ...snapshot,
      cachedAt,
    },
  };
  await db.put('catalog', record);
}

/**
 * Records a favorite change in the cached catalog, so an offline start shows the stars the server
 * holds. The snapshot keeps its `cachedAt`: a star tap is not a refresh of the catalog.
 */
export async function setCachedProductFavorite(
  productId: string,
  isFavorite: boolean,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('catalog', 'readwrite');
  const record = await tx.store.get(CATALOG_SNAPSHOT_KEY);
  if (record) {
    await tx.store.put({
      ...record,
      snapshot: {
        ...record.snapshot,
        products: record.snapshot.products.map((product) =>
          product.id === productId ? { ...product, isFavorite } : product,
        ),
      },
    });
  }
  await tx.done;
}

/** Retrieves the cached POS catalog snapshot, or null if not yet cached. */
export async function getCachedCatalogSnapshot(): Promise<CatalogSnapshot | null> {
  const db = await getDb();
  const record = await db.get('catalog', CATALOG_SNAPSHOT_KEY);
  return record ? record.snapshot : null;
}

/**
 * Atomically increments the persistent #OFF-xxx sequence counter and enqueues
 * an offline order into the IndexedDB outbox.
 */
export async function enqueueOfflineOrder(
  payload: OfflineOrderEnqueueInput,
): Promise<{ localOrderNumber: string; offlineClientId: string }> {
  validateOfflinePayments(payload.payments);

  const db = await getDb();
  const tx = db.transaction(['meta', 'outbox'], 'readwrite');
  const metaStore = tx.objectStore('meta');
  const outboxStore = tx.objectStore('outbox');

  const seqRecord = await metaStore.get(META_SEQ_KEY);
  const nextSeq = (seqRecord?.value ?? 0) + 1;
  await metaStore.put({ key: META_SEQ_KEY, value: nextSeq });

  const offlineClientId = generateUuid();
  const localOrderNumber = formatLocalOrderNumber(nextSeq);
  const item: OfflineOrderQueueItem = {
    offlineClientId,
    localOrderNumber,
    seq: nextSeq,
    createdAt: payload.createdAt ?? new Date().toISOString(),
    orderType: payload.orderType,
    deliveryChannel: payload.deliveryChannel ?? null,
    externalOrderRef: payload.externalOrderRef ?? null,
    tableId: payload.tableId ?? null,
    customerName: payload.customerName,
    couponCode: payload.couponCode ?? null,
    notes: payload.notes,
    items: payload.items,
    payments: payload.payments,
    retryCount: 0,
    lastError: null,
  };

  await outboxStore.put(item);
  await tx.done;

  return { localOrderNumber, offlineClientId };
}

/** Returns all pending offline orders strictly ordered FIFO by sequence number. */
export async function getPendingOfflineOrders(): Promise<
  OfflineOrderQueueItem[]
> {
  const db = await getDb();
  const tx = db.transaction('outbox', 'readonly');
  const items = await tx.store.index('by-seq').getAll();
  await tx.done;
  return items;
}

function normalizeSyncAcks(raw: SyncAck[] | { results: SyncAck[] }): SyncAck[] {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (raw && Array.isArray(raw.results)) {
    return raw.results;
  }
  return [];
}

async function runFlushOfflineOutbox(
  syncFn: SyncOfflineFn,
): Promise<FlushOfflineOutboxResult> {
  const pending = await getPendingOfflineOrders();
  if (pending.length === 0) {
    return { syncedCount: 0, failedCount: 0 };
  }

  let rawAcks: SyncAck[] | { results: SyncAck[] };
  try {
    rawAcks = await syncFn(pending);
  } catch (err) {
    const errorMessage =
      err instanceof Error && err.message.trim().length > 0
        ? err.message
        : "Couldn't sync offline orders to the server.";

    const db = await getDb();
    const tx = db.transaction('outbox', 'readwrite');
    for (const item of pending) {
      const existing = await tx.store.get(item.offlineClientId);
      if (existing) {
        await tx.store.put({
          ...existing,
          retryCount: existing.retryCount + 1,
          lastError: errorMessage,
        });
      }
    }
    await tx.done;

    return {
      syncedCount: 0,
      failedCount: pending.length,
      error: errorMessage,
    };
  }

  const acks = normalizeSyncAcks(rawAcks);
  const ackMap = new Map<string, SyncAck>();
  for (const ack of acks) {
    ackMap.set(ack.offlineClientId, ack);
  }

  const db = await getDb();
  const tx = db.transaction('outbox', 'readwrite');
  let syncedCount = 0;
  let failedCount = 0;

  for (const item of pending) {
    const ack = ackMap.get(item.offlineClientId);
    if (ack && ack.ok) {
      await tx.store.delete(item.offlineClientId);
      syncedCount += 1;
    } else {
      const existing = await tx.store.get(item.offlineClientId);
      if (existing) {
        await tx.store.put({
          ...existing,
          retryCount: existing.retryCount + 1,
          lastError:
            ack?.error ??
            "The server hasn't confirmed this order during sync.",
        });
      }
      failedCount += 1;
    }
  }

  await tx.done;
  return { syncedCount, failedCount };
}

/**
 * Flushes pending offline orders in strict FIFO order.
 * Only removes items explicitly acknowledged with `ok: true`;
 * unacknowledged/failed items or thrown network errors keep remaining items safely in outbox.
 */
export function flushOfflineOutbox(
  syncFn: SyncOfflineFn,
): Promise<FlushOfflineOutboxResult> {
  // Serialize concurrent flush calls so two triggers never submit the same batch simultaneously.
  const run = flushQueueTail.then(() => runFlushOfflineOutbox(syncFn));
  flushQueueTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Removes a single offline order from the IndexedDB outbox by offlineClientId. */
export async function removeOfflineOrder(
  offlineClientId: string,
): Promise<boolean> {
  await flushQueueTail;
  const db = await getDb();
  const tx = db.transaction('outbox', 'readwrite');
  const existing = await tx.store.get(offlineClientId);
  if (!existing) {
    await tx.done;
    return false;
  }
  await tx.store.delete(offlineClientId);
  await tx.done;
  return true;
}

/** Clears all IndexedDB stores (`catalog`, `outbox`, `meta`) and resets sequence counters. */
export async function clearOfflineDb(): Promise<void> {
  await flushQueueTail;
  const db = await getDb();
  const tx = db.transaction(['catalog', 'outbox', 'meta'], 'readwrite');
  await Promise.all([
    tx.objectStore('catalog').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('meta').clear(),
  ]);
  await tx.done;
}

/** Test helper alias to reset IndexedDB state deterministically between test cases. */
export const resetOfflineDbForTests = clearOfflineDb;
