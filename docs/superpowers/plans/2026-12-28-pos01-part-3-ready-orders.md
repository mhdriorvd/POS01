# POS01 Part 3: Ready Orders and Picked Up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the cashier see which orders are ready (top-bar icon with a count, a drawer, a short toast) and let the cashier or the barista close a ready order (`Picked up` / `Served`) from the cashier or the KDS Done tab.

**Architecture:** A new server service `activeOrdersService.ts` lists today's (WIB) orders with KDS tickets as `ready` and `inKitchen` summaries and moves `READY` to `COMPLETED`, publishing `order.updated` (Tasks 1–2). The cashier gets a `ReadyOrdersDrawer` opened from a new top-bar icon; the `PosPage` container fetches the list and refetches on realtime events, and `PosWorkspace` owns the drawer, the toast and completion (Tasks 3–4). The KDS ticket card gets the same complete action (Task 5).

**Tech Stack:** Hono + node:sqlite, React 19, TypeScript, Tailwind 4 with CSS tokens in `src/client/styles/tokens.css`, Phosphor icons, Vitest (node + jsdom), Python Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-28-pos01-ready-orders-picked-up-design.md` (replaces §6.5 of `2026-12-24-pos01-redesign-terracotta-design.md`).

## Global Constraints

- Branch `pos01-part3-ready-orders` (from `main`, spec commit `a26459b`). One commit per task (fix commits allowed); every message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage `docs/screenshots/`, `.superpowers/` or `data/`.
- Checks before every commit, from PowerShell: `npx tsc --noEmit -p .` exits 0, and `$env:NO_COLOR='1'; npx vitest run --maxWorkers=2 2>&1 | Select-String -Pattern "Test Files|Tests  |FAIL|❯ tests"` shows no FAIL. Known load flakes that pass alone: kds-and-qr-drawer, server/orders, server/shifts lifecycle.
- Dev servers may be running (API 3001, Vite 5173). Do not start, stop or restart them, and do not create orders or change data in the dev database.
- "Ready" is decided only by the server: an order is `READY` when every KDS ticket is `READY` (`recomputeParentOrderStatus` in `kdsService.ts`). No client code derives readiness from tickets.
- No schema change. `COMPLETED` and `orders.completed_at` already exist.
- `GET /api/orders/active` roles: OWNER, CASHIER. `POST /api/orders/:id/complete` roles: OWNER, CASHIER, BARISTA, KITCHEN.
- "Today" is the WIB day of `resolveReportDateRange({}, nowMs)` in `reportService.ts`, applied to `orders.created_at` parsed with `parseUtcTimestampMs` (`paymentProvider.ts`), so SQLite `datetime('now')` text and ISO strings from offline sync both count.
- Exact copy (English UI, no emoji, no em dash):
  - Complete button: `Picked up` for `TAKEAWAY` and `DELIVERY`, `Served` for `DINE_IN`. Done label in KDS: the same word.
  - 409 messages: `This order was already picked up.` (status `COMPLETED`), `This order isn't ready yet.` (`PAID`, `IN_PROGRESS`, `AWAITING_PAYMENT`, `AWAITING_VERIFICATION`, `DRAFT`), `This order can't be completed.` (`CANCELLED`, `VOIDED`, `REFUNDED`). 404: `Order not found.`
  - Error on complete (not 409): `Couldn't mark order [orderNumber] as picked up. Try again.` (`served` for Dine in).
  - Empty Ready: `No orders are ready. They show up here when the kitchen and bar finish them.` Empty In the kitchen: `Nothing is being made right now.`
  - Offline note: `Offline. Showing the last update.`
  - Toast: `Order [orderNumber] ([who]) is ready` or `Order [orderNumber] is ready` when there is no who; several at once: `[n] orders are ready`; action button `View`.
  - Top-bar icon: `aria-label` and `title` `Ready orders (n)`, or `Ready orders` at zero. Drawer `aria-label` `Ready orders`, close `Close ready orders`. Section headings `Ready` and `In the kitchen`.
  - Station names `Bar`, `Kitchen`; ticket states `QUEUED` → `Waiting`, `PREPARING` → `Making`, `READY` → `Ready`. Ready time: `Ready [n] min` (`Ready just now` under one minute).
- Touch targets ≥ 48px. Count badge uses `COUNT_BADGE_BASE_CLASS` from `countBadge.ts`, same corner offset as the QR icon.
- No sound for ready orders. The existing QR chime is untouched.
- Out of scope: the QR queue drawer, Drafts and History in the Bill, reports, who-completed tracking, the logo.

## Review Focus

1. Cashier and barista tap complete on the same order a moment apart: the second gets 409 and its row disappears without an error message. Tests in Task 4 (cashier) and Task 5 (KDS).
2. A combo whose bar ticket is ready and kitchen ticket is not: not in `ready`, in `inKitchen` with `Bar: Ready`, `Kitchen: Making`. Test in Task 1.
3. Undo on the KDS after an order turned READY sends it back to `IN_PROGRESS`; the cashier's next refetch moves it from Ready to In the kitchen. Server test in Task 1, refetch-on-event test in Task 4.
4. An order created 23:50 WIB yesterday and still `READY`: not listed today; an offline-synced order with an ISO `created_at` from today: listed. Tests in Task 1.
5. A refetch that returns the same ready ids (every ticket event refetches): no second toast. Test in Task 4.

---

### Task 1: Active orders list (server)

**Files:**
- Create: `src/server/services/activeOrdersService.ts`
- Modify: `src/server/services/kdsService.ts` (export the location label formatter)
- Modify: `src/server/routes/orders.ts` (new `GET /active`, registered before any `/:id` route)
- Test: `tests/server/active-orders.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ActiveOrderStation { station: 'BAR' | 'KITCHEN'; status: KdsStatus }
  export interface ActiveOrderSummary {
    id: string; orderNumber: string; orderType: OrderType; source: 'POS' | 'QR';
    customerName: string; queueNumber: string | null;
    tableCode: string | null; tableLabel: string | null;
    deliveryChannel: DeliveryChannelCode | null; externalOrderRef: string | null;
    locationLabel: string;          // same text the KDS card shows
    status: OrderStatus;
    createdAt: string;              // ISO
    readyAt: string | null;         // latest ticket ready_at, ISO; null unless status READY
    stations: ActiveOrderStation[]; // one per ticket, BAR before KITCHEN
  }
  export interface ActiveOrdersResult { ready: ActiveOrderSummary[]; inKitchen: ActiveOrderSummary[] }
  export function listActiveOrders(db: DatabaseSync, outletId: string, nowMs?: number): ActiveOrdersResult;
  export function getActiveOrderSummary(db: DatabaseSync, outletId: string, orderId: string): ActiveOrderSummary | null;
  ```
  `kdsService.ts` exports `formatOrderLocationLabel(fields: { orderType: OrderType; tableLabel: string | null; customerName: string; queueNumber: string | null; deliveryChannel: DeliveryChannelCode | null; externalOrderRef: string | null }): string`, and its own `formatLocationLabel(row)` calls it (KDS output unchanged).
- HTTP: `GET /api/orders/active` → `200 { ready, inKitchen }`.

- [ ] **Step 1: Write the failing tests** in `tests/server/active-orders.test.ts`, with a `setupEnv()` modelled on `tests/server/kds.test.ts` lines 41–107 (owner, cashier, barista, kitchen tokens; a second outlet). Create orders with `checkoutPosOrder` and move tickets with `advanceKdsTicket` / `undoKdsTicket`; set `created_at` with `UPDATE orders SET created_at = ? WHERE id = ?` where a test needs a date. Fix `nowMs` at `Date.parse('2026-12-28T10:00:00.000+07:00')` for service tests.
  - `lists an order as ready only when every ticket is ready`: combo with BAR and KITCHEN; BAR ready → `ready` empty, `inKitchen[0].stations` equals `[{ station: 'BAR', status: 'READY' }, { station: 'KITCHEN', status: 'QUEUED' }]`; KITCHEN ready → `ready[0].id === order.id`, `inKitchen` empty, `readyAt` ends with `Z`.
  - `moves an order back to inKitchen after a ticket undo`: after both ready, `undoKdsTicket` on KITCHEN → order in `inKitchen`, not `ready`.
  - `keeps to the WIB day`: order with `created_at = '2026-12-27 16:50:00'` (23:50 WIB on the 27th) and READY → not listed; order with `created_at = '2026-12-27T17:05:00.000Z'` (00:05 WIB on the 28th, ISO) → listed.
  - `orders ready by oldest readyAt and inKitchen by oldest createdAt`.
  - `leaves out orders without KDS tickets, other outlets, COMPLETED, VOIDED and CANCELLED orders`.
  - `uses the KDS location label`: Takeaway with `customerName: 'Budi'`, queue `'12'` → `locationLabel === 'Takeaway - Budi (queue 12)'`; Dine in with a table → its label.
  - `GET /api/orders/active` route: 401 without token; 200 for owner and cashier; 403 for barista and kitchen; body has no `subtotal`, `totalAmount`, `items` or `totalCogsSnapshot` keys on any summary.
- [ ] **Step 2: Run and see them fail**
  Run: `npx vitest run tests/server/active-orders.test.ts`
  Expected: FAIL, `activeOrdersService` not found.
- [ ] **Step 3: Implement** `listActiveOrders` and `getActiveOrderSummary`. One query joins `orders`, `tables` and `kds_tickets` for orders of the outlet with status in `PAID`, `IN_PROGRESS`, `READY` and at least one ticket; filter to today in TypeScript with `resolveReportDateRange({}, nowMs)` and `parseUtcTimestampMs(created_at)`; group tickets per order; `READY` → `ready`, others → `inKitchen`. Timestamps out as ISO (`normalizeSqliteUtcToIso`-style, as `kdsService` does). Add `router.get('/active', requireAuth(['OWNER', 'CASHIER']), ...)` returning `c.json(listActiveOrders(db, user.outletId))`.
- [ ] **Step 4: Run the tests and see them pass**, plus `npx vitest run tests/server/kds.test.ts` (KDS labels unchanged).
- [ ] **Step 5: Commit**
  ```bash
  git add src/server/services/activeOrdersService.ts src/server/services/kdsService.ts src/server/routes/orders.ts tests/server/active-orders.test.ts
  git commit -m "feat(orders): list today's ready and in-kitchen orders"
  ```

### Task 2: Complete a ready order (server)

**Files:**
- Modify: `src/server/services/activeOrdersService.ts`
- Modify: `src/server/routes/orders.ts` (new `POST /:id/complete`)
- Test: `tests/server/active-orders.test.ts`

**Interfaces:**
- Consumes: `getActiveOrderSummary` (Task 1).
- Produces: `export function completeReadyOrder(db: DatabaseSync, hub: RealtimeHub | null | undefined, outletId: string, orderId: string): ActiveOrderSummary`, throwing `OrderError` (from `orderService.ts`) with status 404 code `ORDER_NOT_FOUND`, or 409 with codes `ORDER_ALREADY_COMPLETED`, `ORDER_NOT_READY`, `ORDER_NOT_COMPLETABLE` and the messages in Global Constraints.
- HTTP: `POST /api/orders/:id/complete` → `200 { order: ActiveOrderSummary }` (its `status` is `COMPLETED`, `readyAt` kept); errors through `handleOrderError` as `{ error, code }`.

- [ ] **Step 1: Write the failing tests**
  - `completes a READY order`: status becomes `COMPLETED`, `completed_at` and `updated_at` set; the order leaves `listActiveOrders`.
  - `rejects other statuses with 409`: an `IN_PROGRESS` order → `ORDER_NOT_READY` / `This order isn't ready yet.`; completing twice → `ORDER_ALREADY_COMPLETED` / `This order was already picked up.`; a voided order (`voidAndRefundOrder` after READY) → `ORDER_NOT_COMPLETABLE`.
  - `rejects an order of another outlet with 404`.
  - `publishes order.updated to pos, kds and order:<id>` after commit, payload `{ orderId, orderNumber, status: 'COMPLETED', tableId, queueNumber, updatedAt }` (subscribe as `kds.test.ts` lines 611–617 do).
  - `KDS undo is refused once the order is completed` (`undoKdsTicket` throws `INVALID_ORDER_STATUS`).
  - `report numbers do not change`: `getFinancialSummary` for today gives a deep-equal result before and after completing, and `getProductPerformance` likewise.
  - Route: all four tokens get 200 on their own READY order; 401 without token; 409 body `{ error: 'This order was already picked up.', code: 'ORDER_ALREADY_COMPLETED' }` on a second call.
- [ ] **Step 2: Run and see them fail** (`npx vitest run tests/server/active-orders.test.ts`).
- [ ] **Step 3: Implement** in one transaction: read the order for the outlet (404 when missing), map status to the 409 codes, `UPDATE orders SET status = 'COMPLETED', completed_at = datetime('now'), updated_at = datetime('now')`, then `afterCommit` publish as `scheduleKdsRealtimeEvents` does for orders (hub from the argument, else `getRealtimeHub(db)`). Route: `router.post('/:id/complete', requireAuth(['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN']), ...)` with `c.get('realtimeHub')`.
- [ ] **Step 4: Run the tests and see them pass**, plus `npx vitest run tests/server/reports.test.ts tests/server/kds.test.ts tests/server/qr-orders.test.ts`.
- [ ] **Step 5: Commit** — `feat(orders): mark a ready order picked up`.

### Task 3: Ready orders drawer (client component)

**Files:**
- Modify: `src/client/lib/api.ts` (DTOs and two calls)
- Create: `src/client/features/pos/activeOrders.ts`
- Create: `src/client/features/pos/ReadyOrdersDrawer.tsx`
- Test: `tests/client/ready-orders.test.tsx`

**Interfaces:**
- Consumes: the HTTP shapes of Tasks 1–2.
- Produces:
  - `api.ts`: `ActiveOrderSummaryDto`, `ActiveOrderStationDto`, `ActiveOrdersDto` (same fields as the server types), and on `ordersApi`: `listActive(): Promise<ActiveOrdersDto>` (`GET /api/orders/active`), `complete(orderId: string): Promise<{ order: ActiveOrderSummaryDto }>` (`POST /api/orders/${id}/complete`).
  - `activeOrders.ts`: `completeActionLabel(orderType: OrderType): 'Picked up' | 'Served'`; `readyOrderWho(order: ActiveOrderSummaryDto): string | null` (customer name, else `queue [n]`, else table label, else null; Delivery: `[channel label] [ref]`, else channel label); `readyAgoLabel(readyAt: string, nowMs: number): string` (`Ready just now`, `Ready [n] min`); `readyToastMessage(orders: ActiveOrderSummaryDto[]): string` (the toast copy).
  - `ReadyOrdersDrawer` props: `{ open: boolean; onClose: () => void; triggerRef: RefObject<HTMLButtonElement | null>; ready: ActiveOrderSummaryDto[]; inKitchen: ActiveOrderSummaryDto[]; offline: boolean; completingIds: ReadonlySet<string>; errorById: ReadonlyMap<string, string>; onComplete: (order: ActiveOrderSummaryDto) => void }`. Built on `PosDrawer` (`ariaLabel="Ready orders"`, `closeAriaLabel="Close ready orders"`, `widthClass` as `QrQueueDrawer` uses). Ready row: order number, `locationLabel`, `readyAgoLabel` (ticks each minute while open), a 48px primary button with `completeActionLabel`, disabled while completing or offline, and `errorById` text under it in `role="alert"`. In the kitchen row: order number, `locationLabel`, then `Bar: Making` style lines.

- [ ] **Step 1: Write the failing tests** (pure helpers, then the drawer rendered alone):
  - `completeActionLabel` gives `Served` for `DINE_IN`, `Picked up` for `TAKEAWAY` and `DELIVERY`.
  - `readyToastMessage` for one order with customer `Budi` → `Order A012 (Budi) is ready`; one order with nothing → `Order A012 is ready`; three → `3 orders are ready`.
  - `readyAgoLabel` at 30 s → `Ready just now`; at 4 min 10 s → `Ready 4 min`.
  - Drawer: both headings; ready row shows `Picked up` for takeaway and `Served` for dine in; tapping calls `onComplete` with that order; `offline` disables the buttons and shows `Offline. Showing the last update.`; empty texts for both sections; an `errorById` entry renders in `role="alert"`; stations render `Bar: Ready` and `Kitchen: Making`.
- [ ] **Step 2: Run and see them fail** (`npx vitest run tests/client/ready-orders.test.tsx`).
- [ ] **Step 3: Implement** the DTOs, API calls, helpers and drawer.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(pos): ready orders drawer`.

### Task 4: Top-bar icon, toast and completion on the cashier

**Files:**
- Modify: `src/client/features/pos/PosTopBar.tsx`
- Modify: `src/client/features/pos/PosPage.tsx` (`PosWorkspace` and the `PosPage` container)
- Test: `tests/client/ready-orders.test.tsx`; update `tests/client/pos-screen.test.tsx` or `tests/client/kds-and-qr-drawer.test.tsx` only where the top bar's button list is asserted.

**Interfaces:**
- Consumes: `ReadyOrdersDrawer`, `ordersApi.listActive`, `ordersApi.complete`, helpers (Task 3).
- Produces:
  - `PosTopBar` props `readyOrdersCount: number; readyDrawerOpen: boolean; readyTriggerRef: RefObject<HTMLButtonElement | null>; onOpenReadyOrders: () => void`. The button sits right of the QR icon, same 48px round shape, a Phosphor icon of the builder's choice that differs from the QR and connection icons.
  - `PosWorkspace` props `activeOrders?: ActiveOrdersDto | null` (null until the first load), `activeOrdersOffline?: boolean`, `onCompleteOrder?: (orderId: string) => Promise<void>` (rejects with `ApiError`), `onActiveOrdersChanged?: () => void` (asks the container to refetch).
  - `showNotice(message: string, action?: { label: string; onClick: () => void })` in `PosWorkspace`; the notice toast renders the action as a 48px button like the Undo toast's. Existing calls keep working unchanged.

- [ ] **Step 1: Write the failing tests** (render `PosWorkspace` as `pos-screen.test.tsx` does, passing `activeOrders`):
  - Icon: `Ready orders (2)` with two ready orders and the badge shows `2`; `Ready orders` and no badge at zero; tapping opens the drawer, Escape closes it and focus returns to the icon.
  - Toast: the first non-null `activeOrders` shows no toast; a rerender adding order `A013` (customer `Sari`) shows `Order A013 (Sari) is ready` with `View`, and `View` opens the drawer; a rerender with the same ready ids shows no new toast; two new ids at once → `2 orders are ready`; no toast while the drawer is open.
  - Complete: tapping `Picked up` calls `onCompleteOrder('o-1')` and the row leaves when the next `activeOrders` arrives; a rejection with `ApiError` status 409 removes the row at once, calls `onActiveOrdersChanged`, and shows no error; a rejection with status 500 keeps the row and shows `Couldn't mark order A012 as picked up. Try again.`
  - Offline: `activeOrdersOffline` disables the complete buttons and shows the offline note.
  - Container (`PosPage`, mocking `ordersApi` as the `PosPage SSE wiring` tests in `kds-and-qr-drawer.test.tsx` mock the QR API): loads `listActive` on mount, refetches after an `order.updated` and after a `kds.ticket.updated` event, and `onCompleteOrder` calls `ordersApi.complete`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Container: `activeOrders` state, `refreshActiveOrders` with a sequence ref like `refreshQrQueue`, called on mount, on SSE reconnect, and from the existing `order.updated` and `kds.ticket.updated` handlers through a 300 ms debounce; offline keeps the last value and passes `activeOrdersOffline={!isOnline}`. Workspace: drawer open state and `readyTriggerRef`, `completingIds` and `errorById` state, a ref holding the previous ready ids (null until the first non-null value) to decide the toast.
- [ ] **Step 4: Run** `npx vitest run tests/client/ready-orders.test.tsx tests/client/pos-screen.test.tsx tests/client/pos-modals.test.tsx tests/client/kds-and-qr-drawer.test.tsx` and see them pass.
- [ ] **Step 5: Commit** — `feat(pos): ready orders icon, toast and picked up`.

### Task 5: Picked up on the KDS Done tab

**Files:**
- Modify: `src/client/features/kds/KdsTicketCard.tsx`
- Modify: `src/client/features/kds/KdsPage.tsx`
- Test: `tests/client/kds-and-qr-drawer.test.tsx`

**Interfaces:**
- Consumes: `ordersApi.complete`, `completeActionLabel` (Task 3).
- Produces: `KdsTicketCard` prop `onComplete?: (orderId: string) => void`. A ticket with `status === 'READY'`:
  - `orderStatus === 'READY'`: primary `lg` full-width button `Picked up` / `Served` (`completeActionLabel(ticket.orderType)`) above the existing `Back to queue` button.
  - `orderStatus === 'COMPLETED'`: the text `Picked up` / `Served` in place of both buttons (no undo).
  - Other order statuses: unchanged (`Back to queue` only).

- [ ] **Step 1: Write the failing tests**
  - Card: READY order shows `Picked up` (takeaway) or `Served` (dine in) and `Back to queue`; tapping calls `onComplete(ticket.orderId)`; COMPLETED order shows the label and no buttons.
  - Page: on the Done tab, tapping `Picked up` calls `ordersApi.complete` with the order id and reloads the tickets; a 409 reloads without an error notice; another error shows `Couldn't mark order [n] as picked up. Try again.` in the page's existing error/notice area; an order with two tickets shows the button on both cards.
- [ ] **Step 2: Run and see them fail** (`npx vitest run tests/client/kds-and-qr-drawer.test.tsx`).
- [ ] **Step 3: Implement** `handleComplete(orderId)` in `KdsPage` next to `handleUndo`, using the same busy marker and reload path (busy on every card of that order).
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** — `feat(kds): picked up on the done tab`.

### Task 6: design.md and browser check

**Files:**
- Modify: `design.md` (top bar section near line 167 for the new icon; a new cashier subsection for the drawer and toast after §D2; KDS section for the Done tab button; the checklist near line 571)

- [ ] **Step 1: Document** the icon, drawer, toast, offline state and KDS button with the exact copy from Global Constraints.
- [ ] **Step 2: Browser check** with Python Playwright at `1280×800`, logged in as `sari@rindang.demo` / `rindang123`, read-only: the top bar does not overflow with the new icon (`document.documentElement.scrollWidth <= innerWidth`), the icon is 48×48 right of the QR icon, the drawer opens and closes with Escape, and the notice toast (`role="status"` at the bottom left) does not overlap the `Pay` button. Screenshots to the session scratchpad, not the repo. Do not tap `Picked up` on dev data.
- [ ] **Step 3: Full checks** (Global Constraints), then commit — `docs(design): ready orders and picked up`.
