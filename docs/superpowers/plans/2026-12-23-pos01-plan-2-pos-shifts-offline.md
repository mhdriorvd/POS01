# POS01 Plan 2: POS Cashier Tablet (`/pos`), Shifts, Checkout, Void/Refund & Offline Outbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the complete Pay-First POS Cashier workflow (`/pos`), including per-order-type tax/service & ojol pricing, Shift Buka/Tutup cash reconciliation, atomic BOM/Sub-Recipe deduction & Combo KDS ticket splitting on payment, PIN-gated Full-Order Void/Refund (`RESTOCK` vs `WASTE`), IndexedDB offline outbox (`#OFF-xxx`), and the 64/36 Warm Paper tablet UI complying with `design.md` `AUD-01` to `AUD-12`.

**Architecture:** Pure pricing rules live in `src/shared/pricing.ts` so both `/pos` (including offline mode) and the server calculate identical Rupiah totals. Server checkout runs inside a single `BEGIN IMMEDIATE` transaction that validates/deducts BOM & sub-recipe stock, records `unit_cogs_snapshot`, splits Combo items into `BAR`/`KITCHEN` KDS tickets, and queues print jobs. Offline transactions queue in IndexedDB (`idb`) with UUID `offline_client_id` for idempotent FIFO sync.

**Tech Stack:** Plan 1 stack + `idb` (IndexedDB) + `@testing-library/user-event` + `fake-indexeddb` (for deterministic offline outbox tests).

**Spec:** `PRD.md` (§§4.1, 5.1-5.3, 6, 8.2) and `design.md` (`AUD-01` to `AUD-12`, §§3-7).

## Global Constraints

- Strictly **Pay-First**: `Simpan` creates a local/DB `DRAFT` hold cart only (never deducts stock, never creates KDS tickets). Stock deduction and KDS ticket creation happen atomically ONLY when status transitions to `PAID`.
- 1 active drawer shift per outlet (`1` Android cashier tablet). Quick cashier PIN switch records `cashier_id` per order inside the open shift.
- Offline boundary: only new `CASH`, `CARD_EDC`, and `OJOL_SETTLEMENT` orders within an already-open shift are allowed offline using local receipt numbers `#OFF-001`. `Buka/Tutup shift`, `Kas masuk/keluar`, `Void/Refund`, and `Verifikasi QR` require online connectivity.
- `design.md` POS layout mandates: Catalog left `64%` + Cart & Pay unified right `36%`, zero product thumbnails inside cart list, `>= 48dp` touch targets, `padding-bottom >= 20px` above `safe-area-inset-bottom`, 100% Indonesian copy, verified Warm Paper/Espresso/Emerald tokens.

## Review Focus

- **RF-2.1:** Re-syncing the same offline order twice (e.g., network drop right after server commit) must return the existing order idempotently via `offline_client_id` without deducting stock or creating KDS tickets twice (tested in Task 3).
- **RF-2.2:** Switching an active cart from `Makan di Tempat` to `Antar -> GoFood` must immediately switch every item's unit price to its `GOFOOD` channel price and set Service Charge to `0` (tested in Task 1 & Task 5).
- **RF-2.3:** Refunding a paid `QRIS_STATIC` order from a previously closed shift using `CASH` from the active drawer must keep the closed shift's historical summary immutable while subtracting the cash refund from the current open shift's `expected_cash` (tested in Task 2 & Task 3).
- **RF-2.4:** Applying a fixed-amount coupon larger than cart subtotal must clamp `Dasar Pengenaan` to `0`, yielding `Service = 0`, `PB1 = 0`, `Total = 0` without negative numbers (tested in Task 1).
- **RF-2.5:** Rapid USB/Bluetooth barcode scanner input ending in `Enter` while focus is outside the search box must resolve the SKU/product cleanly without submitting unrelated open dialogs (tested in Task 5).

---

### Task 1: Pure Pricing, Per-Order-Type Tax/Service, Coupon & Ojol Commission Engine

**Files:**
- Create: `src/shared/pricing.ts`
- Test: `tests/shared/pricing.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`.
- Produces:
  - `resolveUnitPriceRp(product: ChannelPriceable, orderType: OrderType, deliveryChannel?: DeliveryChannelCode, defaultMarkupPct?: number): number`
  - `calculateOrderTotals(input: OrderPricingInput): OrderPricingResult` (returns integer `{ subtotalRp, discountRp, taxableBaseRp, serviceChargeRp, taxRp, totalRp, platformCommissionRp }`).

- [ ] **Step 1: Write the failing tests covering DINE_IN/TAKEAWAY/GOFOOD pricing, RF-2.2, and RF-2.4**

```ts
// tests/shared/pricing.test.ts
import { describe, it, expect } from 'vitest';
import { resolveUnitPriceRp, calculateOrderTotals } from '../../src/shared/pricing';

describe('Pricing, Service Charge per order_type, Ojol markup & Commission', () => {
  it('applies 5% Service + 10% PB1 on DINE_IN, drops Service on TAKEAWAY, and applies GoFood price + 20% commission on DELIVERY (RF-2.2)', () => {
    const prod = { priceRp: 20000, channelOverrides: { GOFOOD: 26000 } };
    expect(resolveUnitPriceRp(prod, 'DINE_IN')).toBe(20000);
    expect(resolveUnitPriceRp(prod, 'DELIVERY', 'GOFOOD', 25)).toBe(26000);
    // Fallback to default markup when no explicit override
    expect(resolveUnitPriceRp({ priceRp: 20000, channelOverrides: {} }, 'DELIVERY', 'GRABFOOD', 25)).toBe(25000);

    const dineIn = calculateOrderTotals({
      items: [{ unitPriceRp: 20000, variantsDeltaRp: 5000, qty: 2 }], // subtotal 50_000
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
      coupon: null,
      platformCommissionPct: 0
    });
    expect(dineIn).toEqual({
      subtotalRp: 50000, discountRp: 0, taxableBaseRp: 50000,
      serviceChargeRp: 2500, taxRp: 5250, totalRp: 57750, platformCommissionRp: 0
    });

    const gofood = calculateOrderTotals({
      items: [{ unitPriceRp: 26000, variantsDeltaRp: 0, qty: 2 }], // subtotal 52_000
      taxRule: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
      coupon: null,
      platformCommissionPct: 20
    });
    expect(gofood.serviceChargeRp).toBe(0);
    expect(gofood.totalRp).toBe(52000);
    expect(gofood.platformCommissionRp).toBe(10400);
  });

  it('clamps taxableBaseRp to 0 when fixed coupon exceeds subtotal (RF-2.4)', () => {
    const res = calculateOrderTotals({
      items: [{ unitPriceRp: 15000, variantsDeltaRp: 0, qty: 1 }],
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
      coupon: { discountType: 'FIXED', value: 50000, minSubtotalRp: 0 },
      platformCommissionPct: 0
    });
    expect(res.discountRp).toBe(15000);
    expect(res.taxableBaseRp).toBe(0);
    expect(res.totalRp).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/shared/pricing.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/shared/pricing.ts`**

Follow the exact 7-step integer Rupiah formula in `PRD.md` §5.3 (`Math.round` on percentage products, clamp `discountRp <= subtotalRp`, support `PERCENT` with `maxDiscountRp` cap and `FIXED`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/shared/pricing.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/shared/pricing.ts tests/shared/pricing.test.ts
git commit -m "feat(pricing): add pure Rupiah pricing, per-order-type tax/service, coupon, and ojol commission engine"
```

---

### Task 2: Shift Management & Cash Movements API

**Files:**
- Create: `src/server/services/shiftService.ts`, `src/server/routes/shifts.ts`
- Modify: `src/server/app.ts` (mount `/api/shifts`)
- Test: `tests/server/shifts.test.ts`

**Interfaces:**
- Consumes: `withTransaction`, `requireAuth`, `shifts`/`cash_movements`/`payments`/`refunds` tables.
- Produces:
  - `getActiveShift(db, outletId): Shift | null`
  - `openShift(db, outletId, userId, openingCashRp: number): Shift` (throws `409 SHIFT_ALREADY_OPEN` if one is open)
  - `recordCashMovement(db, outletId, userId, input: { type: 'CASH_IN'|'CASH_OUT'; amountRp: number; note: string }): CashMovement`
  - `calculateShiftExpectedCash(db, shiftId): { openingCashRp, cashSalesRp, cashInRp, cashOutRp, cashRefundsRp, expectedCashRp }`
  - `closeShift(db, outletId, userId, actualCashRp: number): ShiftSummary`
  - Routes: `GET /api/shifts/active`, `POST /api/shifts/open`, `POST /api/shifts/cash-movement`, `POST /api/shifts/close`, `GET /api/shifts/history`.

- [ ] **Step 1: Write the failing test for single active shift rule, cash movements, and expected cash calculation**

```ts
// tests/server/shifts.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { openShift, recordCashMovement, closeShift } from '../../src/server/services/shiftService';

describe('Shift lifecycle and cash reconciliation', () => {
  it('allows only 1 open shift per outlet and computes variance accurately on close', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db);

    const s1 = openShift(db, outletId, ownerId, 200_000);
    expect(() => openShift(db, outletId, ownerId, 100_000)).toThrow('SHIFT_ALREADY_OPEN');

    recordCashMovement(db, outletId, ownerId, { type: 'CASH_OUT', amountRp: 25_000, note: 'Beli es batu' });
    recordCashMovement(db, outletId, ownerId, { type: 'CASH_IN', amountRp: 50_000, note: 'Tambah uang receh' });

    const closed = closeShift(db, outletId, ownerId, 220_000);
    expect(closed.id).toBe(s1.id);
    expect(closed.expectedCashRp).toBe(225_000);
    expect(closed.varianceRp).toBe(-5_000);
    expect(closed.status).toBe('CLOSED');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/shifts.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `shiftService.ts` and `routes/shifts.ts`**

Sum `payments` where `shift_id = shiftId AND method = 'CASH'` for `cashSalesRp`, and sum `refunds` where `refund_shift_id = shiftId AND refund_method = 'CASH'` for `cashRefundsRp` (enabling immutable closed shifts for RF-2.3!).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/shifts.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/shiftService.ts src/server/routes/shifts.ts src/server/app.ts tests/server/shifts.test.ts
git commit -m "feat(shifts): implement single-drawer shift open/close and cash movement reconciliation"
```

---

### Task 3: Atomic Pay-First Checkout, Hold Draft, Idempotent Offline Sync & Full-Order Void/Refund API

**Files:**
- Create: `src/server/services/orderService.ts`, `src/server/routes/orders.ts`
- Modify: `src/server/app.ts` (mount `/api/orders`)
- Test: `tests/server/orders.test.ts`

**Interfaces:**
- Consumes: `withTransaction`, `calculateOrderTotals`, `resolveUnitPriceRp`, `resolveItemIngredientUsage`, `computeItemCogsRp`, `recomputeProductAvailabilityForOutlet`, `getActiveShift`, `verifyOwnerPin`.
- Produces:
  - `saveHoldDraft(db, outletId, userId, input): Order` (status `DRAFT`, zero stock movement, zero KDS tickets).
  - `checkoutPosOrder(db, outletId, userId, input): PaidOrderResult` (requires active shift; supports 1 or 2 split `payments`; atomic `PAID` -> BOM/Sub-Recipe deduction -> COGS snapshot -> Combo split into `BAR`/`KITCHEN` `kds_tickets` -> `print_jobs` insert -> table marked `OCCUPIED` if `DINE_IN`).
  - `syncOfflineOrders(db, outletId, userId, batch: OfflineOrderPayload[]): SyncResult[]` (idempotent on `offline_client_id`, preserves `#OFF-xxx` reference, allows negative stock with `hasStockAnomaly: true`).
  - `voidAndRefundOrder(db, outletId, userId, orderId, input: { ownerPin: string; reason: string; restockDecision: 'RESTOCK'|'WASTE'; refundMethod: PaymentMethod }): RefundRecord` (Full-Order, cross-shift safe!).
  - Routes: `GET/POST/DELETE /api/orders/drafts`, `POST /api/orders/checkout`, `POST /api/orders/sync-offline`, `GET /api/orders`, `POST /api/orders/:id/void-refund`.

- [ ] **Step 1: Write the failing tests covering Pay-First atomic Combo split, Hold Draft, Idempotent Offline Sync (RF-2.1), and Cross-Shift Cash Refund + Restock/Waste (RF-2.3)**

```ts
// tests/server/orders.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createIngredient, recordStockIn } from '../../src/server/services/inventoryService';
import { createCategory, createProduct } from '../../src/server/services/catalogService';
import { openShift, closeShift, calculateShiftExpectedCash } from '../../src/server/services/shiftService';
import { saveHoldDraft, checkoutPosOrder, syncOfflineOrders, voidAndRefundOrder } from '../../src/server/services/orderService';

describe('Order checkout, Combo KDS split, Offline Sync (RF-2.1), and Cross-Shift Refund (RF-2.3)', () => {
  it('keeps Hold Draft free of stock/KDS side effects, then deducts BOM & splits Combo into BAR+KITCHEN on PAID', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db, { ownerPin: '1234' });
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g', minStock: 50 });
    const roti = createIngredient(db, outletId, { name: 'Roti', sku: 'R1', ingredientType: 'RAW', baseUnit: 'pcs', minStock: 2 });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 200, totalCostRp: 40_000 });
    recordStockIn(db, outletId, ownerId, { ingredientId: roti.id, qtyBase: 10, totalCostRp: 50_000 });

    const cat = createCategory(db, outletId, { name: 'Paket', sortOrder: 1 });
    const pBar = createProduct(db, outletId, { categoryId: cat.id, name: 'Latte', productType: 'REGULAR', station: 'BAR', priceRp: 25000, baseRecipe: [{ ingredientId: coffee.id, qty: 20 }] });
    const pKit = createProduct(db, outletId, { categoryId: cat.id, name: 'Croissant', productType: 'REGULAR', station: 'KITCHEN', priceRp: 20000, baseRecipe: [{ ingredientId: roti.id, qty: 1 }] });
    const combo = createProduct(db, outletId, { categoryId: cat.id, name: 'Paket Pagi', productType: 'COMBO', station: 'NONE', priceRp: 40000, comboItems: [{ productId: pBar.id, qty: 1 }, { productId: pKit.id, qty: 1 }] });

    const draft = saveHoldDraft(db, outletId, ownerId, { orderType: 'DINE_IN', items: [{ productId: combo.id, qty: 1 }] });
    expect(draft.status).toBe('DRAFT');
    expect((db.prepare('SELECT current_stock FROM ingredients WHERE id = ?').get(coffee.id) as any).current_stock).toBe(200);
    expect((db.prepare('SELECT COUNT(*) as c FROM kds_tickets').get() as any).c).toBe(0);

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      items: [{ productId: combo.id, qty: 1 }],
      payments: [{ method: 'QRIS_STATIC', amountRp: 46200 }] // 40_000 + 2_000 service + 4_200 PB1
    });
    expect(paid.order.status).toBe('PAID');
    expect(paid.kdsTickets.map(t => t.station).sort()).toEqual(['BAR', 'KITCHEN']);
    expect((db.prepare('SELECT current_stock FROM ingredients WHERE id = ?').get(coffee.id) as any).current_stock).toBe(180);

    // RF-2.1: Offline sync idempotency
    const offPayload = {
      offlineClientId: 'uuid-off-1', localOrderNumber: '#OFF-001', createdAt: new Date().toISOString(),
      orderType: 'TAKEAWAY' as const, items: [{ productId: pBar.id, qty: 1 }], payments: [{ method: 'CASH' as const, amountRp: 27500 }]
    };
    syncOfflineOrders(db, outletId, ownerId, [offPayload]);
    syncOfflineOrders(db, outletId, ownerId, [offPayload]); // duplicate retry
    expect((db.prepare('SELECT current_stock FROM ingredients WHERE id = ?').get(coffee.id) as any).current_stock).toBe(160); // deducted ONCE

    // RF-2.3: Close shift 1, open shift 2, refund shift 1's QRIS order in CASH with RESTOCK
    const s1Closed = closeShift(db, outletId, ownerId, 127_500);
    const s2 = openShift(db, outletId, ownerId, 100_000);
    voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
      ownerPin: '1234', reason: 'Salah input', restockDecision: 'RESTOCK', refundMethod: 'CASH'
    });
    expect(calculateShiftExpectedCash(db, s1Closed.id).expectedCashRp).toBe(127_500); // s1 immutable
    expect(calculateShiftExpectedCash(db, s2.id).expectedCashRp).toBe(100_000 - 46_200); // s2 reduced by cash refund
    expect((db.prepare('SELECT current_stock FROM ingredients WHERE id = ?').get(coffee.id) as any).current_stock).toBe(180); // restocked +20g
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/orders.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `orderService.ts` and `routes/orders.ts`**

Implement atomic `finalizeOrderToPaid` helper inside `orderService.ts` (reused in Plan 3 by `qrOrderService.ts`!) that: deducts resolved BOM for all regular & combo components, records `unit_cogs_snapshot` per `order_items`, creates 1 `kds_tickets` row per distinct station (`BAR`/`KITCHEN`) tagging combo children with `[Paket ...]`, inserts `print_jobs` (`RECEIPT` + enabled station tickets), marks `DINE_IN` table `OCCUPIED`, and triggers `recomputeProductAvailabilityForOutlet`. In `voidAndRefundOrder`, verify Owner PIN, require active shift for `CASH` refund, insert `refunds` row linked to active shift, cancel open KDS tickets, and either log `VOID_RESTOCK` (+stock) or `VOID_WASTE` (0 stock change, waste record).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/orders.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/orderService.ts src/server/routes/orders.ts src/server/app.ts tests/server/orders.test.ts
git commit -m "feat(orders): add Pay-First atomic checkout, Combo KDS split, offline sync, and cross-shift refund"
```

---

### Task 4: IndexedDB Offline Cache & Outbox Client (`#OFF-xxx`)

**Files:**
- Create: `src/client/lib/offlineDb.ts`
- Test: `tests/client/offline-db.test.ts`

**Interfaces:**
- Consumes: `idb`, `src/shared/types.ts`, `POST /api/orders/sync-offline`.
- Produces:
  - `cacheCatalogSnapshot(snapshot): Promise<void>`, `getCachedCatalogSnapshot(): Promise<CatalogSnapshot | null>`
  - `enqueueOfflineOrder(payload): Promise<{ localOrderNumber: string; offlineClientId: string }>` (generates sequential `#OFF-001`, `#OFF-002`, UUID `offlineClientId`)
  - `getPendingOfflineOrders(): Promise<OfflineOrderQueueItem[]>`
  - `flushOfflineOutbox(syncFn): Promise<{ syncedCount: number; failedCount: number }>` (FIFO order, removes item only after server ack).

- [ ] **Step 1: Write the failing test for sequential `#OFF-xxx` numbering and FIFO flush recovery**

```ts
// tests/client/offline-db.test.ts
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { enqueueOfflineOrder, getPendingOfflineOrders, flushOfflineOutbox } from '../../src/client/lib/offlineDb';

describe('Offline IndexedDB outbox', () => {
  it('assigns sequential #OFF-001/#OFF-002 numbers and flushes FIFO only removing acknowledged items', async () => {
    const a = await enqueueOfflineOrder({ orderType: 'TAKEAWAY', items: [], payments: [{ method: 'CASH', amountRp: 20000 }] });
    const b = await enqueueOfflineOrder({ orderType: 'TAKEAWAY', items: [], payments: [{ method: 'CASH', amountRp: 30000 }] });
    expect(a.localOrderNumber).toBe('#OFF-001');
    expect(b.localOrderNumber).toBe('#OFF-002');
    expect((await getPendingOfflineOrders())).toHaveLength(2);

    const syncFn = vi.fn().mockResolvedValue([{ offlineClientId: a.offlineClientId, ok: true }, { offlineClientId: b.offlineClientId, ok: true }]);
    const res = await flushOfflineOutbox(syncFn);
    expect(res.syncedCount).toBe(2);
    expect((await getPendingOfflineOrders())).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/offline-db.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/client/lib/offlineDb.ts`**

Use `openDB('pos01-offline', 1)` with object stores `catalog`, `outbox`, `meta` (storing persistent `offlineSeq` counter).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/client/offline-db.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/client/lib/offlineDb.ts tests/client/offline-db.test.ts
git commit -m "feat(offline): add IndexedDB catalog cache and FIFO #OFF-xxx order outbox"
```

---

### Task 5: POS Cashier Main Screen (`/pos`): `design.md` 64/36 Layout (`AUD-01` to `AUD-12`)

**Files:**
- Create: `src/client/features/pos/PosPage.tsx`, `src/client/features/pos/CatalogPanel.tsx`, `src/client/features/pos/CartPanel.tsx`, `src/client/features/pos/useBarcodeScanner.ts`
- Modify: `src/client/App.tsx` (mount `/pos`)
- Test: `tests/client/pos-screen.test.tsx`

**Interfaces:**
- Consumes: `calculateOrderTotals`, `resolveUnitPriceRp`, `formatRupiah`, `offlineDb.ts`, UI primitives from Plan 1 Task 1, `/api/catalog`, `/api/orders/drafts`, `/api/shifts/active`.
- Produces: Complete 64% Catalog (left) + 36% Cart & Pay (right) screen with header connection pill (`Online`/`Offline (X antrean)`), QR queue badge slot (wired in Plan 3), permanent search + barcode listener, `+ Item custom`, Grid 4-col vs Compact 5-col toggle, swipeable category pills without `< >`, product cards with active qty badge & solid `#1C1917` scrim `Habis`, photo-free cart list with `>= 48px` steppers & 4s `Urungkan` delete toast, receipt-style transparent summary, and unified footer (`Kupon`, `Simpan`, `QR Meja`, `Bayar • Rp...` with `padding-bottom >= 20px`).

- [ ] **Step 1: Write the failing test verifying 64/36 layout rules, channel price switch (RF-2.2), no cart thumbnails (`AUD-06`), and barcode scanner (RF-2.5)**

```tsx
// tests/client/pos-screen.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PosWorkspace } from '../../src/client/features/pos/PosPage';

const sampleCatalog = {
  categories: [{ id: 'c1', name: 'Kopi', sortOrder: 1 }],
  products: [{
    id: 'p1', categoryId: 'c1', name: 'Es Kopi Susu', sku: '89912345', productType: 'REGULAR', station: 'BAR',
    priceRp: 20000, channelPrices: { GOFOOD: 26000 }, isAvailable: true, imageUrl: '/kopi.webp',
    variantGroups: [], comboItems: []
  }],
  taxRules: {
    DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
    TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
    DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true }
  },
  deliveryChannels: [{ code: 'GOFOOD', name: 'GoFood', defaultMarkupPct: 25, commissionPct: 20 }]
};

describe('POS Screen (design.md compliance + RF-2.2 + RF-2.5)', () => {
  it('adds item without thumbnail in cart, shows active qty badge on card, and switches price + drops Service Charge on GoFood', () => {
    render(<MemoryRouter><PosWorkspace initialCatalog={sampleCatalog as any} activeShift={{ id: 's1' } as any} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /Es Kopi Susu/i }));
    // Cart has no product img (AUD-06), Pay CTA shows DINE_IN total (20_000 + 1_000 + 2_100 = 23_100)
    const cart = screen.getByLabelText('Keranjang pesanan');
    expect(cart.querySelectorAll('img')).toHaveLength(0);
    expect(screen.getByRole('button', { name: /Bayar • Rp23\.100/i })).toBeInTheDocument();

    // Switch to Antar -> GoFood (RF-2.2): unit price becomes Rp26.000, Service Charge 0
    fireEvent.click(screen.getByRole('tab', { name: 'Antar' }));
    fireEvent.change(screen.getByLabelText('Channel antar'), { target: { value: 'GOFOOD' } });
    expect(screen.getByRole('button', { name: /Bayar • Rp26\.000/i })).toBeInTheDocument();
  });

  it('adds product via rapid barcode scanner keystrokes + Enter when search is unfocused (RF-2.5)', () => {
    render(<MemoryRouter><PosWorkspace initialCatalog={sampleCatalog as any} activeShift={{ id: 's1' } as any} /></MemoryRouter>);
    for (const ch of '89912345') fireEvent.keyDown(window, { key: ch });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('button', { name: /Bayar • Rp23\.100/i })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/pos-screen.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `PosPage.tsx`, `CatalogPanel.tsx`, `CartPanel.tsx`, and `useBarcodeScanner.ts`**

Enforce `useBarcodeScanner` buffer timing (`< 50ms` inter-keystroke threshold, ignored when any `<dialog>`/`Modal` is open or when an `<input>`/`<textarea>` is focused so typing notes never triggers false scans).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/client/pos-screen.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/client/features/pos/ src/client/App.tsx tests/client/pos-screen.test.tsx
git commit -m "feat(pos): build 64/36 Warm Paper POS screen with barcode scan, channel pricing, and design.md rules"
```

---

### Task 6: POS Interactive Modals (Variant/Combo, Table Grid, Checkout, Shift, PIN Switch, Drafts & Void/Refund)

**Files:**
- Create: `src/client/features/pos/VariantComboModal.tsx`, `src/client/features/pos/TablePickerModal.tsx`, `src/client/features/pos/CheckoutModal.tsx`, `src/client/features/pos/ShiftModal.tsx`, `src/client/features/pos/VoidRefundModal.tsx`, `src/client/features/pos/CustomItemModal.tsx`, `src/client/features/pos/SwitchPinModal.tsx`, `src/client/features/pos/DraftsModal.tsx`
- Modify: `src/client/features/pos/PosPage.tsx` (connect all modals, `QR Meja` quick modal, & online/offline guards)
- Test: `tests/client/pos-modals.test.tsx`

**Interfaces:**
- Consumes: `Modal`, `Numpad`, `Button`, `LabeledInput`, `/api/auth/switch-pin`, `/api/orders/*`, `/api/shifts/*`, `offlineDb.ts`.
- Produces: All interactive cashier flows: Variant/Combo modal (1-tap preset notes, unavailable variant disabled), Table Picker (`Kosong`/`Terisi`/`Dipilih` with icon + text + color), Checkout Sheet (Cash quick tenders `Uang pas` + 3 rounded denominations, Split Payment up to 2 tenders, `Settlement Platform/Ojol` auto-selected for ojol orders, offline fallback to `enqueueOfflineOrder`), Shift Buka/Tutup + Cash In/Out, Quick Cashier PIN Switch (`SwitchPinModal`), Hold Draft Resume/Delete (`DraftsModal`), and PIN-gated Full-Order Void/Refund (`Belum dibuat -> Kembalikan stok` vs `Sudah dibuat -> Catat Waste`).

- [ ] **Step 1: Write the failing test for Checkout quick cash tenders, Split Payment, and offline guard on Void/Shift**

```tsx
// tests/client/pos-modals.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CheckoutModal } from '../../src/client/features/pos/CheckoutModal';
import { VoidRefundModal } from '../../src/client/features/pos/VoidRefundModal';

describe('POS CheckoutModal & VoidRefundModal', () => {
  it('computes Uang pas + quick cash tender buttons and displays exact change', () => {
    const onConfirm = vi.fn();
    render(<CheckoutModal open totalRp={124950} orderType="DINE_IN" isOnline onClose={vi.fn()} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rp150.000' }));
    expect(screen.getByText('Rp25.050')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Selesaikan pembayaran/i }));
    expect(onConfirm).toHaveBeenCalledWith([{ method: 'CASH', amountRp: 124950, tenderRp: 150000 }]);
  });

  it('requires Owner PIN and explicit Restock vs Waste choice on VoidRefundModal', () => {
    const onSubmit = vi.fn();
    render(<VoidRefundModal open orderNumber="#001" totalRp={46200} onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('PIN Owner / Supervisor'), { target: { value: '1234' } });
    fireEvent.change(screen.getByLabelText('Alasan pembatalan'), { target: { value: 'Salah input' } });
    fireEvent.click(screen.getByLabelText(/Sudah dibuat \(catat sebagai Waste\)/i));
    fireEvent.click(screen.getByRole('button', { name: /Konfirmasi batal & refund/i }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ ownerPin: '1234', restockDecision: 'WASTE' }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/pos-modals.test.tsx`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement all 6 modals and wire them in `PosPage.tsx`**

Ensure every modal uses `Modal` (focus trap + Escape), disables `Buka/Tutup shift` and `Void/Refund` with clear Indonesian reason text when `!isOnline`, and disables unavailable individual variants inside `VariantComboModal`.

- [ ] **Step 4: Run full test suite, typecheck, and build**

Run: `npx.cmd vitest run ; npx.cmd tsc --noEmit ; npm.cmd run build`
Expected: All Plan 1 + Plan 2 tests PASS, 0 TypeScript errors, clean Vite build.

- [ ] **Step 5: Commit**

```powershell
git add src/client/features/pos/ tests/client/pos-modals.test.tsx
git commit -m "feat(pos): complete Variant/Combo, Table, Checkout, Shift, and Void/Refund modals"
```
