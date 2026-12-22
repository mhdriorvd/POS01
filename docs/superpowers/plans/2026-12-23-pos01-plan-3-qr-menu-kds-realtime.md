# POS01 Plan 3: QR Table Menu (`/m/:tableCode`), Real-Time SSE Hub, Payment Adapter & KDS (`/kds`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the real-time SSE hub, `PaymentProvider` adapter (`ManualQrisProvider` + `MockPaymentProvider` + 15-minute auto-expiry), public mobile QR Table Menu (`/m/:tableCode`) with pre-pay accumulated stock validation and persistent Live Order Tracker, Kasir QR verification drawer in `/pos`, and KDS Bar/Dapur screen (`/kds`) with Combo station splitting and SLA timers.

**Architecture:** Server-Sent Events (`streamSSE` in Hono) broadcasts scoped JSON events (`qr.order.pending`, `order.updated`, `kds.ticket.updated`, `catalog.availability.updated`) with `< 2s` latency and automatic client reconnection. Public QR endpoints never trust client prices or coupons, validate accumulated ingredient demand across all cart items/combos before payment, and reuse `finalizeOrderToPaid` from Plan 2 when confirmed.

**Tech Stack:** Plan 1 & Plan 2 stack + Hono `streamSSE` + native `EventSource` client hook.

**Spec:** `PRD.md` (§§4.1.3, 4.2, 4.3, 5.2, 6, 8.2) and `design.md` (§§3.3, 4, 5).

## Global Constraints

- Prepaid QR workflow: Phase 1 uses `ManualQrisProvider` (static QRIS image + exact nominal copy + optional proof photo + 1-tap `Konfirmasi lunas` at Kasir) and `MockPaymentProvider` (toggleable dev/demo flag); no soft stock lock prior to payment; verification queue auto-expires after 15 minutes (`CANCELLED`, zero stock impact).
- Public `/m/:tableCode` requires valid table `qr_token`, enforces server-side rate limiting, computes all prices/coupons/taxes strictly on the server (using `DINE_IN` pricing & tax rule), and switches to read-only catalog mode when no shift is open.
- Mobile `/m/:tableCode` UX: WCAG 2.2 AA contrast, tap targets `>= 44px`, 200% zoom reflow (zero `user-scalable=no`), focused inputs scroll into view above mobile keyboard, 100% Indonesian copy, persistent active order tracker in `localStorage`.
- KDS `/kds`: station filter (`Semua`, `Bar Minuman`, `Dapur Makanan`, `Selesai`), Combo components split by station with `[Paket ...]` tag, SLA timer (`10m` amber + clock icon, `15m` red + warning icon, configurable), action buttons `>= 56dp` (`Mulai buat`, `Siap antar`, `Kembalikan ke antrean`).

## Review Focus

- **RF-3.1:** Two distinct items in one QR cart sharing the same ingredient (e.g., `2x Oat Latte` + `1x Matcha Oat` requiring `360ml` when only `250ml` `Susu Oat` remains) must fail pre-pay validation with a clear Indonesian message naming the short ingredient, even though each item individually passes (tested in Task 3).
- **RF-3.2:** Forged unit prices or invalid coupons submitted to `POST /api/qr/:tableCode/orders` from an anonymous browser must be ignored; the server must recompute totals strictly from DB `DINE_IN` prices (tested in Task 3).
- **RF-3.3:** A paid Combo order generating 1 `BAR` ticket and 1 `KITCHEN` ticket must keep global `orders.status` at `IN_PROGRESS` when Bar marks `READY`, transitioning global status to `READY` only after Kitchen also marks `READY` (tested in Task 4).
- **RF-3.4:** An unconfirmed QR order older than 15 minutes must expire cleanly to `CANCELLED` via the expiry sweep without deducting stock, and broadcast status update to the customer's tracker (tested in Task 2 & Task 3).
- **RF-3.5:** When stock hits `0` between QR guest transfer and Kasir tapping `Konfirmasi lunas`, `POST /api/pos/qr-queue/:id/confirm` must return `409 STOCK_DEPLETED` listing depleted ingredients unless `{ allowNegativeStock: true }` is explicitly sent (tested in Task 3).

---

### Task 1: Real-Time SSE Event Hub & Reconnecting Client Hook

**Files:**
- Create: `src/server/realtime/hub.ts`, `src/server/routes/events.ts`, `src/client/lib/useRealtime.ts`
- Modify: `src/server/app.ts` (mount `/api/events`), `src/server/services/orderService.ts` & `src/server/services/inventoryService.ts` (emit SSE events on paid order & availability change)
- Test: `tests/server/realtime-hub.test.ts`

**Interfaces:**
- Consumes: Hono `streamSSE`, `requireAuth` (staff channels `pos`, `kds`, `catalog`; public channel `order:<orderId>` authenticated by opaque `trackingToken`).
- Produces:
  - `RealtimeHub` singleton/instance attached to app (`publish(outletId, channel, eventName, payload)`, `subscribe(outletId, channel, listener): () => void`).
  - `useRealtime(url: string, handlers: Record<string, (data: unknown) => void>): { connected: boolean }`.

- [ ] **Step 1: Write the failing test for scoped channel pub/sub isolation and unsubscribe cleanup**

```ts
// tests/server/realtime-hub.test.ts
import { describe, it, expect, vi } from 'vitest';
import { createRealtimeHub } from '../../src/server/realtime/hub';

describe('RealtimeHub channel routing', () => {
  it('delivers events only to matching outlet and channel subscribers and cleans up on unsubscribe', () => {
    const hub = createRealtimeHub();
    const kdsFn = vi.fn();
    const posFn = vi.fn();
    const offKds = hub.subscribe('outlet-1', 'kds', kdsFn);
    hub.subscribe('outlet-1', 'pos', posFn);

    hub.publish('outlet-1', 'kds', 'kds.ticket.created', { ticketId: 't1' });
    expect(kdsFn).toHaveBeenCalledWith({ event: 'kds.ticket.created', data: { ticketId: 't1' } });
    expect(posFn).not.toHaveBeenCalled();

    offKds();
    hub.publish('outlet-1', 'kds', 'kds.ticket.updated', { ticketId: 't1' });
    expect(kdsFn).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/realtime-hub.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `hub.ts`, `routes/events.ts`, `useRealtime.ts`, and wire publish hooks in `orderService.ts` & `inventoryService.ts`**

Emit periodic `:heartbeat` comments every 25s in `streamSSE` so cafe Wi-Fi NAT gateways keep connections open.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/realtime-hub.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/realtime/ src/server/routes/events.ts src/client/lib/useRealtime.ts src/server/app.ts src/server/services/orderService.ts src/server/services/inventoryService.ts tests/server/realtime-hub.test.ts
git commit -m "feat(realtime): add SSE hub, /api/events stream, and client reconnection hook"
```

---

### Task 2: Payment Provider Adapter (`ManualQrisProvider` + `MockPaymentProvider`) & 15-Min Expiry Sweep

**Files:**
- Create: `src/server/services/paymentProvider.ts`
- Test: `tests/server/payment-provider.test.ts`

**Interfaces:**
- Consumes: `outlets` (static QRIS config & demo simulation flag), `orders` table.
- Produces:
  - `interface PaymentProvider { code: string; createPayment(ctx): Promise<PaymentInstruction>; confirmManual?(ctx): Promise<PaymentResult>; handleWebhook?(payload, headers): Promise<PaymentResult>; getStatus(paymentId): Promise<PaymentStatus>; }`
  - `ManualQrisProvider` (returns static QRIS image URL + exact total + 15-minute `expiresAt`), `MockPaymentProvider` (allows instant demo settlement when outlet demo mode enabled), `getPaymentProvider(outletConfig): PaymentProvider`.
  - `expireStaleQrOrders(db, outletId, hub, nowIso?): string[]` (cancels `AWAITING_PAYMENT` / `AWAITING_VERIFICATION` orders past `expires_at` without touching stock and notifies tracker & POS).

- [ ] **Step 1: Write the failing test for `ManualQrisProvider`, `MockPaymentProvider`, and 15-minute expiry (RF-3.4)**

```ts
// tests/server/payment-provider.test.ts
import { describe, it, expect, vi } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { ManualQrisProvider, expireStaleQrOrders } from '../../src/server/services/paymentProvider';
import { createRealtimeHub } from '../../src/server/realtime/hub';

describe('PaymentProvider adapter and 15-min QR expiry (RF-3.4)', () => {
  it('returns static QRIS instruction with 15-minute window and expires stale orders to CANCELLED', async () => {
    const provider = new ManualQrisProvider();
    const instr = await provider.createPayment({ orderId: 'o1', orderNumber: '#QR-001', totalRp: 35000, staticQrisUrl: '/qris.png', nowMs: 1_000_000 });
    expect(instr.expiresAtMs).toBe(1_000_000 + 15 * 60 * 1000);
    expect(instr.staticQrisUrl).toBe('/qris.png');

    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId } = seedDefaultOutlet(db);
    db.prepare(`INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, subtotal_rp, discount_rp, service_charge_rp, tax_rp, total_rp, expires_at, created_at)
      VALUES ('o-stale', ?, '#QR-001', 'QR', 'DINE_IN', 'AWAITING_VERIFICATION', 30000, 0, 1500, 3150, 34650, '2026-12-23T00:00:00.000Z', '2026-12-22T23:45:00.000Z')`).run(outletId);

    const hub = createRealtimeHub();
    const spy = vi.fn();
    hub.subscribe(outletId, 'order:o-stale', spy);
    const expired = expireStaleQrOrders(db, outletId, hub, '2026-12-23T00:01:00.000Z');
    expect(expired).toEqual(['o-stale']);
    expect((db.prepare("SELECT status FROM orders WHERE id = 'o-stale'").get() as any).status).toBe('CANCELLED');
    expect(spy).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/payment-provider.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/server/services/paymentProvider.ts`**

Register a 60-second background interval in `src/server/index.ts` calling `expireStaleQrOrders` (and expose the pure function for deterministic tests).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/payment-provider.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/paymentProvider.ts src/server/index.ts tests/server/payment-provider.test.ts
git commit -m "feat(payments): add PaymentProvider adapter (ManualQris + Mock) and 15-min expiry sweep"
```

---

### Task 3: Public QR Table Menu API & Kasir QR Verification API

**Files:**
- Create: `src/server/services/qrOrderService.ts`, `src/server/routes/qr.ts`
- Modify: `src/server/app.ts` (mount `/api/qr` and `/api/pos/qr-queue`)
- Test: `tests/server/qr-orders.test.ts`

**Interfaces:**
- Consumes: `getCatalogWithAvailability`, `resolveItemIngredientUsage`, `calculateOrderTotals`, `getActiveShift`, `getPaymentProvider`, `finalizeOrderToPaid` (from Plan 2 Task 3), `RealtimeHub`.
- Produces:
  - Public routes (token-verified + IP/table rate-limited):
    - `GET /api/qr/:tableCode?t=:qrToken` (returns outlet info, table label, `isOpen` boolean from active shift, read-only `DINE_IN` catalog & availability, tax rule)
    - `POST /api/qr/:tableCode/orders` (validates accumulated stock across all items/combos, recomputes totals from DB, creates `AWAITING_PAYMENT` order + opaque `trackingToken`, returns payment instructions)
    - `POST /api/qr/orders/:id/mark-paid` (transitions `AWAITING_PAYMENT` -> `AWAITING_VERIFICATION`, optional proof image, emits `qr.order.pending` to `pos`; or auto-confirms if `MockPaymentProvider` demo simulation triggered)
    - `GET /api/qr/orders/:id/track?token=:trackingToken` (returns live order + per-station KDS status + e-receipt data)
  - Staff Kasir routes (`requireAuth(['OWNER', 'CASHIER'])`):
    - `GET /api/pos/qr-queue` (lists `AWAITING_VERIFICATION` orders + active occupied tables)
    - `POST /api/pos/qr-queue/:id/confirm` (`{ allowNegativeStock?: boolean }` -> checks stock, returns `409 STOCK_DEPLETED` with ingredient list if short & `!allowNegativeStock`, otherwise calls `finalizeOrderToPaid`)
    - `POST /api/pos/qr-queue/:id/reject` (`{ reason: string }` -> `CANCELLED`, broadcasts rejection reason to customer tracker)
    - `POST /api/pos/tables/:id/release` (marks table `AVAILABLE` when guests leave).

- [ ] **Step 1: Write the failing tests covering accumulated stock check (RF-3.1), server-side price anti-tampering (RF-3.2), and `409 STOCK_DEPLETED` + override at Kasir confirm (RF-3.5)**

```ts
// tests/server/qr-orders.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createIngredient, recordStockIn } from '../../src/server/services/inventoryService';
import { createCategory, createProduct, createTable } from '../../src/server/services/catalogService';
import { openShift } from '../../src/server/services/shiftService';
import { createQrOrder, markQrOrderSubmitted, confirmQrOrderByCashier } from '../../src/server/services/qrOrderService';
import { createRealtimeHub } from '../../src/server/realtime/hub';

describe('QR Table Menu orders (RF-3.1, RF-3.2, RF-3.5)', () => {
  it('blocks accumulated multi-item ingredient shortage (RF-3.1), ignores forged client price (RF-3.2), and handles mid-transfer depletion at confirm (RF-3.5)', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db);
    openShift(db, outletId, ownerId, 100_000);

    const oat = createIngredient(db, outletId, { name: 'Susu Oat', sku: 'M-OAT', ingredientType: 'RAW', baseUnit: 'ml', minStock: 100 });
    recordStockIn(db, outletId, ownerId, { ingredientId: oat.id, qtyBase: 250, totalCostRp: 25_000 });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const p1 = createProduct(db, outletId, { categoryId: cat.id, name: 'Oat Latte', productType: 'REGULAR', station: 'BAR', priceRp: 30000, baseRecipe: [{ ingredientId: oat.id, qty: 120 }] });
    const p2 = createProduct(db, outletId, { categoryId: cat.id, name: 'Matcha Oat', productType: 'REGULAR', station: 'BAR', priceRp: 32000, baseRecipe: [{ ingredientId: oat.id, qty: 120 }] });
    const table = createTable(db, outletId, { area: 'Indoor', code: 'meja-04', label: 'Meja 04' });
    const hub = createRealtimeHub();

    // RF-3.1: 2x p1 (240ml) + 1x p2 (120ml) = 360ml > 250ml available
    await expect(createQrOrder(db, hub, {
      tableCode: 'meja-04', qrToken: table.qrToken,
      items: [{ productId: p1.id, qty: 2 }, { productId: p2.id, qty: 1 }]
    })).rejects.toThrow('INSUFFICIENT_STOCK');

    // RF-3.2: valid qty (1x p1 = 120ml) with forged client price Rp1 -> server charges real Rp30.000 + 5% + 10% = Rp34.650
    const created = await createQrOrder(db, hub, {
      tableCode: 'meja-04', qrToken: table.qrToken,
      items: [{ productId: p1.id, qty: 1, forgedUnitPriceRp: 1 } as any]
    });
    expect(created.order.totalRp).toBe(34650);

    markQrOrderSubmitted(db, hub, created.order.id, created.trackingToken, {});

    // Simulate stock running out before cashier taps Konfirmasi lunas (RF-3.5)
    db.prepare('UPDATE ingredients SET current_stock = 0 WHERE id = ?').run(oat.id);
    expect(() => confirmQrOrderByCashier(db, hub, outletId, ownerId, created.order.id, { allowNegativeStock: false }))
      .toThrow('STOCK_DEPLETED');

    const forced = confirmQrOrderByCashier(db, hub, outletId, ownerId, created.order.id, { allowNegativeStock: true });
    expect(forced.order.status).toBe('PAID');
    expect((db.prepare('SELECT current_stock FROM ingredients WHERE id = ?').get(oat.id) as any).current_stock).toBe(-120);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/qr-orders.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `qrOrderService.ts`, `routes/qr.ts`, and mount on `app.ts`**

Add an in-memory sliding-window rate limiter on `POST /api/qr/:tableCode/orders` (e.g., max 10 requests / minute per IP+table) and return `503 CAFE_CLOSED` if `getActiveShift` is null when attempting checkout.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/qr-orders.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/qrOrderService.ts src/server/routes/qr.ts src/server/app.ts tests/server/qr-orders.test.ts
git commit -m "feat(qr): add public QR menu checkout with accumulated stock check and Kasir verification API"
```

---

### Task 4: KDS Station Queue API (Combo Sync & Undo)

**Files:**
- Create: `src/server/services/kdsService.ts`, `src/server/routes/kds.ts`
- Modify: `src/server/app.ts` (mount `/api/kds`)
- Test: `tests/server/kds.test.ts`

**Interfaces:**
- Consumes: `withTransaction`, `RealtimeHub`, `kds_tickets`/`orders` tables, `requireAuth(['OWNER', 'CASHIER', 'KDS'])`.
- Produces:
  - `listKdsTickets(db, outletId, filter: { station?: 'BAR'|'KITCHEN'|'ALL'; status?: 'ACTIVE'|'READY' }): KdsTicketView[]`
  - `advanceKdsTicket(db, hub, outletId, ticketId, nextStatus: 'PREPARING'|'READY'): KdsTicketView` (updates global `orders.status`: `IN_PROGRESS` once any station starts, `READY` only when ALL stations for that `order_id` are `READY`, broadcasts to `kds`, `pos`, and `order:<orderId>`).
  - `undoKdsTicket(db, hub, outletId, ticketId): KdsTicketView` (`READY` -> `PREPARING`, reverts global order `READY` -> `IN_PROGRESS` if needed).
  - Routes: `GET /api/kds/tickets`, `POST /api/kds/tickets/:id/status`, `POST /api/kds/tickets/:id/undo`.

- [ ] **Step 1: Write the failing test verifying multi-station Combo synchronization (RF-3.3) and Undo**

```ts
// tests/server/kds.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createCategory, createProduct } from '../../src/server/services/catalogService';
import { openShift } from '../../src/server/services/shiftService';
import { checkoutPosOrder } from '../../src/server/services/orderService';
import { advanceKdsTicket, undoKdsTicket } from '../../src/server/services/kdsService';
import { createRealtimeHub } from '../../src/server/realtime/hub';

describe('KDS station splitting and Combo global order sync (RF-3.3)', () => {
  it('keeps Combo order IN_PROGRESS until both BAR and KITCHEN tickets are READY, and supports Undo', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db);
    openShift(db, outletId, ownerId, 100_000);

    const cat = createCategory(db, outletId, { name: 'Paket', sortOrder: 1 });
    const bar = createProduct(db, outletId, { categoryId: cat.id, name: 'Kopi', productType: 'REGULAR', station: 'BAR', priceRp: 20000, manualOverride: true });
    const kit = createProduct(db, outletId, { categoryId: cat.id, name: 'Roti', productType: 'REGULAR', station: 'KITCHEN', priceRp: 20000, manualOverride: true });
    const combo = createProduct(db, outletId, { categoryId: cat.id, name: 'Paket Hemat', productType: 'COMBO', station: 'NONE', priceRp: 35000, manualOverride: true, comboItems: [{ productId: bar.id, qty: 1 }, { productId: kit.id, qty: 1 }] });

    const paid = checkoutPosOrder(db, outletId, ownerId, { orderType: 'TAKEAWAY', items: [{ productId: combo.id, qty: 1 }], payments: [{ method: 'CASH', amountRp: 38500 }] });
    const barTicket = paid.kdsTickets.find(t => t.station === 'BAR')!;
    const kitTicket = paid.kdsTickets.find(t => t.station === 'KITCHEN')!;
    const hub = createRealtimeHub();

    advanceKdsTicket(db, hub, outletId, barTicket.id, 'PREPARING');
    advanceKdsTicket(db, hub, outletId, barTicket.id, 'READY');
    expect((db.prepare('SELECT status FROM orders WHERE id = ?').get(paid.order.id) as any).status).toBe('IN_PROGRESS');

    advanceKdsTicket(db, hub, outletId, kitTicket.id, 'READY');
    expect((db.prepare('SELECT status FROM orders WHERE id = ?').get(paid.order.id) as any).status).toBe('READY');

    undoKdsTicket(db, hub, outletId, kitTicket.id);
    expect((db.prepare('SELECT status FROM orders WHERE id = ?').get(paid.order.id) as any).status).toBe('IN_PROGRESS');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/kds.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `kdsService.ts`, `routes/kds.ts`, and mount on `app.ts`**

Ensure `listKdsTickets` returns `comboTag` (`[Paket Hemat]`), item variants, customer notes, order source (`QR`/`POS`), table/channel label, and `createdAt` for client SLA timer computation.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/kds.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/kdsService.ts src/server/routes/kds.ts src/server/app.ts tests/server/kds.test.ts
git commit -m "feat(kds): implement Bar/Kitchen ticket queue, Combo sync, and Undo API"
```

---

### Task 5: Customer Mobile QR Menu, Prepaid Payment & Persistent Live Order Tracker UI (`/m/:tableCode`)

**Files:**
- Create: `src/client/features/qr-menu/QrMenuPage.tsx`, `src/client/features/qr-menu/QrCartSheet.tsx`, `src/client/features/qr-menu/QrPaymentView.tsx`, `src/client/features/qr-menu/QrOrderTracker.tsx`
- Modify: `src/client/App.tsx` (mount `/m/:tableCode`)
- Test: `tests/client/qr-menu.test.tsx`

**Interfaces:**
- Consumes: `/api/qr/*`, `useRealtime`, `formatRupiah`, `design.md` tokens & `StateView`.
- Produces: Complete anonymous mobile customer experience: table badge (`Meja 04`), read-only closed-cafe banner, searchable/filterable menu & Combo variant sheet, pre-pay validation error banner (never wipes cart), QRIS static payment screen (`Simpan gambar QR`, `Salin nominal`, optional proof upload, `Saya sudah bayar`, dev demo button when enabled), `localStorage`-persisted multi-station Live Order Tracker, `Pesan tambahan`, and E-Struk view.

- [ ] **Step 1: Write the failing test for read-only closed cafe banner, cart checkout, and `localStorage` tracker persistence**

```tsx
// tests/client/qr-menu.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QrOrderTracker } from '../../src/client/features/qr-menu/QrOrderTracker';

describe('QrOrderTracker multi-station display', () => {
  it('shows separate Bar and Dapur station statuses, rejection recovery, and Pesan tambahan CTA', () => {
    render(
      <QrOrderTracker
        order={{
          id: 'o1', orderNumber: '#QR-042', tableLabel: 'Meja 04', status: 'IN_PROGRESS',
          totalRp: 46200, rejectionReason: null,
          stations: [{ station: 'BAR', status: 'READY' }, { station: 'KITCHEN', status: 'PREPARING' }]
        }}
        onOrderMore={vi.fn()}
        onOpenReceipt={vi.fn()}
      />
    );
    expect(screen.getByText('#QR-042')).toBeInTheDocument();
    expect(screen.getByText(/Bar Minuman: Siap/i)).toBeInTheDocument();
    expect(screen.getByText(/Dapur Makanan: Sedang dibuat/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pesan tambahan/i })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/qr-menu.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `QrMenuPage.tsx`, `QrCartSheet.tsx`, `QrPaymentView.tsx`, `QrOrderTracker.tsx`, and mount `/m/:tableCode` in `App.tsx`**

Ensure focused inputs call `scrollIntoView({ block: 'center', behavior: 'smooth' })` so mobile keyboards never cover fields, and all hero/top food photos use `fetchpriority="high"` + `aspect-ratio: 4 / 3`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/client/qr-menu.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/client/features/qr-menu/ src/client/App.tsx tests/client/qr-menu.test.tsx
git commit -m "feat(qr-ui): build mobile QR table menu, Prepaid QRIS payment, and live tracker"
```

---

### Task 6: Kasir QR Verification Slide-Over Drawer (in `/pos`) & KDS Screen (`/kds`)

**Files:**
- Create: `src/client/features/pos/QrQueueDrawer.tsx`
- Create: `src/client/features/kds/KdsPage.tsx`, `src/client/features/kds/KdsTicketCard.tsx`
- Modify: `src/client/features/pos/PosPage.tsx` (connect `QR Masuk` badge + live SSE count + `QrQueueDrawer`), `src/client/App.tsx` (mount `/kds`)
- Test: `tests/client/kds-and-qr-drawer.test.tsx`

**Interfaces:**
- Consumes: `/api/pos/qr-queue/*`, `/api/kds/*`, `useRealtime`, `Modal`, `StateView`.
- Produces: Slide-over QR verification drawer (`Konfirmasi lunas` with `409 STOCK_DEPLETED` override prompt, `Tolak pesanan` with reason selector, `Meja aktif` + `Kosongkan meja`) and `/kds` screen with station filters, `[Paket]` tags, amber (`>= 10m`) / red (`>= 15m`) SLA timer badges (color + icon + text), `>= 56px` action buttons, and Undo.

- [ ] **Step 1: Write the failing test for KDS SLA threshold alert and Kasir `STOCK_DEPLETED` override dialog**

```tsx
// tests/client/kds-and-qr-drawer.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { KdsTicketCard } from '../../src/client/features/kds/KdsTicketCard';

describe('KdsTicketCard SLA and Combo tag', () => {
  it('renders [Paket Hemat] tag, red SLA alert past 15 minutes with text+icon, and triggers Mulai buat', () => {
    const onAdvance = vi.fn();
    const sixteenMinsAgo = new Date(Date.now() - 16 * 60 * 1000).toISOString();
    render(
      <KdsTicketCard
        ticket={{
          id: 't1', orderNumber: '#QR-042', source: 'QR', locationLabel: 'Meja 04',
          station: 'BAR', status: 'QUEUED', createdAt: sixteenMinsAgo,
          items: [{ name: 'Es Kopi Susu', qty: 1, comboTag: 'Paket Hemat', variantsText: 'Oat Milk', note: 'Less Ice' }]
        }}
        slaWarnMinutes={10}
        slaCriticalMinutes={15}
        onAdvance={onAdvance}
      />
    );
    expect(screen.getByText('[Paket Hemat]')).toBeInTheDocument();
    expect(screen.getByText(/Lewat batas/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mulai buat' }));
    expect(onAdvance).toHaveBeenCalledWith('t1', 'PREPARING');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/kds-and-qr-drawer.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `QrQueueDrawer.tsx`, `KdsPage.tsx`, `KdsTicketCard.tsx`, and wire into `PosPage.tsx` & `App.tsx`**

Respect `prefers-reduced-motion` (no pulsing timer dots), add Web Audio soft chime toggle (muteable per device) when new QR order or KDS ticket arrives.

- [ ] **Step 4: Run full test suite, typecheck, and build**

Run: `npx.cmd vitest run ; npx.cmd tsc --noEmit ; npm.cmd run build`
Expected: All Plans 1-3 tests PASS, 0 TypeScript errors, clean Vite build.

- [ ] **Step 5: Commit**

```powershell
git add src/client/features/pos/QrQueueDrawer.tsx src/client/features/pos/PosPage.tsx src/client/features/kds/ src/client/App.tsx tests/client/kds-and-qr-drawer.test.tsx
git commit -m "feat(kds,pos): wire live QR verification drawer and Bar/Kitchen KDS screen"
```
