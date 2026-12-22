# POS01 Plan 4: Financial/HPP Reports, ESC/POS Thermal Printing & Android Kiosk Wrapper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver financial/ojol-commission/HPP/shift/inventory reporting with CSV export, the decision-driven `/admin` daily dashboard, pure ESC/POS 58mm/80mm byte generation, non-blocking Bluetooth print queue & KDS relay routing, and the Capacitor Android Kiosk + Bluetooth Classic SPP plugin package.

**Architecture:** Reports aggregate immutable `orders`, `order_items.unit_cogs_snapshot`, `payments`, `refunds`, `shifts`, and `stock_movements` so historical HPP never drifts when ingredient costs change. ESC/POS byte formatting is pure TypeScript in `src/shared/escpos.ts` consumed by a non-blocking client print queue (`printQueue.ts`) that delegates raw Base64 bytes to the Capacitor native Android plugin (`PosHardwarePlugin.java`) for silent Bluetooth SPP printing and Android Lock Task Kiosk Mode.

**Tech Stack:** Plan 1-3 stack + `@capacitor/core`, `@capacitor/cli`, `@capacitor/android` + native Android Java plugin (`BluetoothAdapter` / `BluetoothSocket` SPP + `Activity.startLockTask()` + `WindowInsetsController`).

**Spec:** `PRD.md` (§§2.2, 4.3.3, 4.4.6, 6, 7, 9) and `design.md` (§§3.3, 6, 7).

## Global Constraints

- Workstation note: `java` / Android SDK is not currently installed on this Windows workstation. All TypeScript/Vitest suites (Reports, CSV, ESC/POS bytes, Print Queue, Capacitor bridge contracts, and Vite `dist/` bundle) must pass 100% locally; final `.apk` compilation (`./gradlew assembleDebug`) runs once JDK 17+ and Android SDK are installed.
- Anti-Slop `/admin` dashboard rule (`design.md` §3.3): zero fabricated numbers, zero invented `+12%` deltas when no prior comparison period exists, every chart title names the concrete question it answers with `>= 3:1` segment contrast, honest empty states on fresh outlets.
- Fail-safe printing: Bluetooth disconnect or paper-out must never block `Bayar` or KDS updates; failed jobs enter retry state with a non-blocking toast and `Coba cetak ulang` button.
- CSV exports must neutralize formula injection (`=`, `+`, `-`, `@` prefixed free-text fields escaped with leading `'`).

## Review Focus

- **RF-4.1:** Increasing an ingredient's WAC via a newer `Stock In` must NOT alter historical HPP or Gross Margin reported for past completed orders (proving reports sum `order_items.unit_cogs_snapshot`, tested in Task 1).
- **RF-4.2:** ESC/POS byte builder must wrap long Indonesian menu/variant lines cleanly to 32 columns (58mm) and 48 columns (80mm) and normalize non-ASCII punctuation so thermal printers never output garbled characters (tested in Task 3).
- **RF-4.3:** When `androidBridge.printEscPosRaw` rejects with `BLUETOOTH_DISCONNECTED`, checkout still succeeds and `printQueue` keeps the job retryable while notifying the UI with a non-blocking retry toast (tested in Task 4).
- **RF-4.4:** Exporting orders/waste CSV containing a customer note starting with `=CMD(...)` or `+123` must sanitize the cell to prevent Excel formula injection (tested in Task 1).
- **RF-4.5:** Rendering `DailyDecisionDashboard` on a brand-new outlet with 0 orders must display honest empty guidance (`Belum ada transaksi hari ini`) with zero fabricated stats or fake percentage deltas (tested in Task 2).

---

### Task 1: Financial, Ojol Commission, HPP, Shift & Inventory Reports API + Safe CSV Export

**Files:**
- Create: `src/server/services/reportService.ts`, `src/server/routes/reports.ts`
- Modify: `src/server/app.ts` (mount `/api/reports`)
- Test: `tests/server/reports.test.ts`

**Interfaces:**
- Consumes: `requireAuth(['OWNER'])`, `orders`, `order_items`, `payments`, `refunds`, `shifts`, `ingredients`, `stock_movements`, `batch_productions`.
- Produces:
  - `getFinancialSummary(db, outletId, { fromIso, toIso })`: returns `{ grossSalesRp, discountRp, ojolCommissionRp, netSalesRp, serviceChargeRp, taxRp, totalCogsRp, grossProfitRp, grossMarginPct, byPaymentMethod, byOrderType, bySource, hourlyOrderCounts }`.
  - `getProductPerformance(db, outletId, range)`, `getInventoryReport(db, outletId, range)` (low-stock items, valuation from `current_stock * wac_cost_micros`, waste & opname summary, batch production log).
  - `toSafeCsv(headers: string[], rows: (string | number | null)[][]): string` (RFC-4180 quoting + formula-injection neutralization).
  - Routes: `GET /api/reports/summary`, `GET /api/reports/products`, `GET /api/reports/inventory`, `GET /api/reports/shifts`, `GET /api/reports/export.csv`.

- [ ] **Step 1: Write the failing tests covering historical COGS immutability (RF-4.1), Ojol Net Settlement separation, and CSV injection sanitization (RF-4.4)**

```ts
// tests/server/reports.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createIngredient, recordStockIn } from '../../src/server/services/inventoryService';
import { createCategory, createProduct } from '../../src/server/services/catalogService';
import { openShift } from '../../src/server/services/shiftService';
import { checkoutPosOrder } from '../../src/server/services/orderService';
import { getFinancialSummary, toSafeCsv } from '../../src/server/services/reportService';

describe('Financial/HPP reports (RF-4.1) and CSV formula safety (RF-4.4)', () => {
  it('keeps historical HPP immutable after later price hikes and separates GoFood payout + commission', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db);
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g', minStock: 100 });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 1000, totalCostRp: 200_000 }); // Rp200/g
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const menu = createProduct(db, outletId, {
      categoryId: cat.id, name: 'Americano', productType: 'REGULAR', station: 'BAR', priceRp: 20000,
      channelPrices: [{ channelCode: 'GOFOOD', overridePriceRp: 26000 }],
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }] // COGS = Rp4.000
    });

    checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DELIVERY', deliveryChannel: 'GOFOOD', externalOrderRef: 'GF-100',
      items: [{ productId: menu.id, qty: 1 }],
      payments: [{ method: 'OJOL_SETTLEMENT', channelCode: 'GOFOOD', amountRp: 26000 }]
    });

    // RF-4.1: Later purchase doubles coffee price to Rp400/g
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 1000, totalCostRp: 400_000 });

    const summary = getFinancialSummary(db, outletId, { fromIso: '2020-01-01T00:00:00.000Z', toIso: '2030-01-01T00:00:00.000Z' });
    expect(summary.totalCogsRp).toBe(4000); // still Rp4.000 from snapshot
    expect(summary.ojolCommissionRp).toBe(5200); // 20% of Rp26.000
    expect(summary.byPaymentMethod.OJOL_SETTLEMENT_GOFOOD).toBe(26000);
    expect(summary.byPaymentMethod.CASH ?? 0).toBe(0);
  });

  it('neutralizes spreadsheet formula prefixes in CSV cells (RF-4.4)', () => {
    const csv = toSafeCsv(['Catatan', 'Total'], [['=SUM(A1:A2)', 26000], ['+1234', 10000]]);
    expect(csv).toContain("\"'=SUM(A1:A2)\"");
    expect(csv).toContain("\"'+1234\"");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/reports.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `reportService.ts`, `routes/reports.ts`, and mount on `app.ts`**

Exclude `VOIDED`/`CANCELLED`/`DRAFT` orders from gross sales (or subtract recorded `refunds` by `refunded_at` inside the selected date window so closed prior days stay immutable per `PRD.md` §8.2 #8).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/reports.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/reportService.ts src/server/routes/reports.ts src/server/app.ts tests/server/reports.test.ts
git commit -m "feat(reports): add financial, ojol commission, HPP snapshot, shift, and safe CSV export API"
```

---

### Task 2: Decision-Driven Admin Daily Dashboard & Reports UI (`/admin`)

**Files:**
- Create: `src/client/features/admin/DailyDecisionDashboard.tsx`, `src/client/features/admin/ReportsPage.tsx`
- Modify: `src/client/App.tsx` (set `/admin` index to `DailyDecisionDashboard` and mount `/admin/reports`)
- Test: `tests/client/admin-dashboard.test.tsx`

**Interfaces:**
- Consumes: `/api/reports/*`, `/api/shifts/active`, `AdminShell`, `StateView`, `formatRupiah`.
- Produces: Decision-focused Owner home screen (1. Laba kotor, omzet bersih, komisi ojol, & HPP hari ini; 2. Daftar bahan menipis yang perlu dibeli hari ini dengan tombol langsung ke `Stok Masuk`; 3. Status shift aktif / selisih shift terakhir; 4. Grafik batang berlabel pertanyaan `"Jam ramai pesanan hari ini (per jam)"` dengan kontras segmen `>= 3:1` + tabel data alternatif aksesibel) and filterable `ReportsPage` with real CSV download.

- [ ] **Step 1: Write the failing test verifying honest empty state on a fresh outlet (RF-4.5) and named-question chart accessibility**

```tsx
// tests/client/admin-dashboard.test.tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DailyDecisionDashboardView } from '../../src/client/features/admin/DailyDecisionDashboard';

describe('DailyDecisionDashboard Anti-Slop compliance (RF-4.5)', () => {
  it('renders honest empty guidance with zero invented deltas when outlet has 0 transactions', () => {
    render(
      <MemoryRouter>
        <DailyDecisionDashboardView
          summary={{ grossSalesRp: 0, discountRp: 0, ojolCommissionRp: 0, netSalesRp: 0, serviceChargeRp: 0, taxRp: 0, totalCogsRp: 0, grossProfitRp: 0, grossMarginPct: 0, orderCount: 0, hourlyOrderCounts: [] }}
          lowStockItems={[]}
          latestShift={null}
        />
      </MemoryRouter>
    );
    expect(screen.getByText(/Belum ada transaksi hari ini/i)).toBeInTheDocument();
    expect(screen.queryByText(/\+\d+%/)).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/admin-dashboard.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `DailyDecisionDashboard.tsx` and `ReportsPage.tsx`**

Use semantic `<figure>` + SVG bar chart (`#292524` bars on `#FFFFFF` = `15.17:1` contrast) paired with a toggleable/screen-reader-accessible `<table>`, and wire `Unduh CSV` directly to `/api/reports/export.csv`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/client/admin-dashboard.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/client/features/admin/DailyDecisionDashboard.tsx src/client/features/admin/ReportsPage.tsx src/client/App.tsx tests/client/admin-dashboard.test.tsx
git commit -m "feat(admin-reports): build decision-driven daily dashboard and CSV reports UI"
```

---

### Task 3: Pure ESC/POS 58mm & 80mm Receipt and Bar/Kitchen Ticket Byte Generator

**Files:**
- Create: `src/shared/escpos.ts`
- Test: `tests/shared/escpos.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `formatRupiah`.
- Produces:
  - `buildCustomerReceiptEscPos(data: ReceiptPrintData, paperWidth: 58 | 80): Uint8Array` (init `0x1B 0x40`, bold centered outlet header, order number/time/cashier/table or ojol channel, wrapped item+variant lines within 32 or 48 cols, transparent Subtotal/Discount/Service/PB1/Total/Payment/Change, feed + partial cut `0x1D 0x56 0x42 0x00`).
  - `buildStationTicketEscPos(data: StationTicketPrintData, paperWidth: 58 | 80): Uint8Array` (double-height order number & table/channel, `[Paket ...]` tag, bold qty + item + variant + customer note, zero prices).
  - `uint8ToBase64(bytes: Uint8Array): string`.

- [ ] **Step 1: Write the failing test verifying 58mm (32-col) / 80mm (48-col) wrapping, ASCII sanitization (RF-4.2), and price omission on kitchen tickets**

```ts
// tests/shared/escpos.test.ts
import { describe, it, expect } from 'vitest';
import { buildCustomerReceiptEscPos, buildStationTicketEscPos } from '../../src/shared/escpos';

describe('ESC/POS 58mm & 80mm generator (RF-4.2)', () => {
  it('starts with ESC @, wraps lines within 32 chars on 58mm, sanitizes non-ASCII, and ends with cut command', () => {
    const bytes = buildCustomerReceiptEscPos({
      outletName: 'Kafe POS01', orderNumber: '#001', timestampLabel: '23/12/2026 10:15',
      cashierName: 'Kasir 1', locationLabel: 'Meja 04',
      items: [{ name: 'Es Kopi Susu Gula Aren Ukuran Besar', qty: 1, lineTotalRp: 32000, details: ['Oat Milk (+Rp5.000)'] }],
      subtotalRp: 32000, discountRp: 0, serviceChargeRp: 1600, taxRp: 3360, totalRp: 36960,
      payments: [{ label: 'Tunai', amountRp: 50000 }], changeRp: 13040
    }, 58);
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    const decoded = new TextDecoder('ascii').decode(bytes);
    expect(decoded).toContain('Rp36.960');
    expect(decoded).toContain('Rp13.040');
    // No printable text line exceeds 32 chars
    const lines = decoded.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '').split('\n');
    expect(Math.max(...lines.map(l => l.length))).toBeLessThanOrEqual(32);
  });

  it('omits prices on Bar/Kitchen station tickets and includes [Paket] tag', () => {
    const bytes = buildStationTicketEscPos({
      station: 'BAR', orderNumber: '#QR-042', locationLabel: 'Meja 04 (QR)', timestampLabel: '10:20',
      items: [{ name: 'Es Kopi Susu', qty: 2, comboTag: 'Paket Hemat', details: ['Oat Milk', 'Less Ice'] }]
    }, 58);
    const decoded = new TextDecoder('ascii').decode(bytes);
    expect(decoded).toContain('[Paket Hemat]');
    expect(decoded).toContain('2x Es Kopi Susu');
    expect(decoded).not.toContain('Rp');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/shared/escpos.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/shared/escpos.ts`**

Sanitize non-ASCII glyphs (replace curly quotes, bullet `•` -> `-`, em/en dash -> `-`) before ASCII encoding so standard Indonesian 58mm/80mm thermal printers never print mojibake.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/shared/escpos.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/shared/escpos.ts tests/shared/escpos.test.ts
git commit -m "feat(print): add pure ESC/POS 58mm/80mm customer receipt and station ticket builder"
```

---

### Task 4: Non-Blocking Bluetooth Print Queue, Station Routing & Android Bridge Client

**Files:**
- Create: `src/client/lib/hardware/androidBridge.ts`, `src/client/lib/hardware/printQueue.ts`
- Modify: `src/client/features/pos/PosPage.tsx` & `src/client/features/kds/KdsPage.tsx` (trigger silent print on paid order / relay mode + non-blocking retry toast)
- Test: `tests/client/print-queue.test.ts`

**Interfaces:**
- Consumes: `buildCustomerReceiptEscPos`, `buildStationTicketEscPos`, `uint8ToBase64`, Capacitor `registerPlugin('PosHardware')`.
- Produces:
  - `androidBridge`: `isNativeAndroid(): boolean`, `enableKioskMode(): Promise<void>`, `disableKioskMode(): Promise<void>`, `listPairedBluetoothPrinters(): Promise<{ name: string; macAddress: string }[]>`, `printEscPosRaw(macAddress: string, base64Bytes: string): Promise<void>`.
  - `createPrintQueue(bridge, onErrorToast)`: serializes Bluetooth RFCOMM writes per MAC address (preventing Android SPP socket contention when Kasir + Bar + Kitchen print back-to-back), keeps failed jobs retryable via `retryJob(jobId)`, and supports KDS station relay mode when Bar/Kitchen printers are paired to KDS Android tablets (`> 10m` from cashier).

- [ ] **Step 1: Write the failing test verifying serial queue execution and non-blocking retry on `BLUETOOTH_DISCONNECTED` (RF-4.3)**

```ts
// tests/client/print-queue.test.ts
import { describe, it, expect, vi } from 'vitest';
import { createPrintQueue } from '../../src/client/lib/hardware/printQueue';

describe('Non-blocking Bluetooth print queue (RF-4.3)', () => {
  it('never throws to caller on Bluetooth failure, notifies toast, and succeeds on manual retry', async () => {
    const printRaw = vi.fn()
      .mockRejectedValueOnce(new Error('BLUETOOTH_DISCONNECTED'))
      .mockResolvedValueOnce(undefined);
    const onError = vi.fn();
    const queue = createPrintQueue({ printEscPosRaw: printRaw }, onError);

    const jobId = await queue.enqueue({ label: 'Struk #001', macAddress: 'AA:BB:CC:DD:EE:01', base64Bytes: 'G0A=' });
    await queue.drain();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ jobId, label: 'Struk #001' }));
    expect(queue.getFailedJobs()).toHaveLength(1);

    await queue.retryJob(jobId);
    expect(queue.getFailedJobs()).toHaveLength(0);
    expect(printRaw).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/print-queue.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `androidBridge.ts`, `printQueue.ts`, and connect to `PosPage.tsx` & `KdsPage.tsx`**

In `androidBridge.ts`, detect Capacitor native runtime via `Capacitor.isNativePlatform()`; when running in desktop web browser, expose a clean browser-print fallback (for dev testing) while keeping native SPP path strict on Android.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/client/print-queue.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/client/lib/hardware/ src/client/features/pos/PosPage.tsx src/client/features/kds/KdsPage.tsx tests/client/print-queue.test.ts
git commit -m "feat(hardware): add serial Bluetooth print queue, KDS relay hook, and Capacitor bridge"
```

---

### Task 5: Capacitor Android Wrapper Config, Native Kiosk + Bluetooth SPP Plugin & Physical Tablet Deployment Guide

**Files:**
- Create: `capacitor.config.ts`
- Create: `android-native/PosHardwarePlugin.java`
- Create: `docs/android-kiosk-deployment.md` (exact steps for JDK 17 + Android SDK + `npx.cmd cap add android` + `adb shell dpm set-device-owner` Lock Task setup + physical tablet QA checklist from `design.md` §7)
- Modify: `package.json` (add `@capacitor/core`, `@capacitor/cli`, `@capacitor/android` + `cap:sync` script)
- Test: `tests/client/capacitor-config.test.ts`

**Interfaces:**
- Consumes: Vite production bundle in `dist/`, `androidBridge.ts` plugin contract (`PosHardware`: `enableKioskMode`, `disableKioskMode`, `listPairedBluetoothPrinters`, `printEscPosRaw`).
- Produces: Complete Capacitor configuration pointing to `dist/`, Java plugin implementing Android `Activity.startLockTask()`, `WindowInsetsController` immersive bar hiding, `WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON`, Bluetooth Classic SPP (`UUID 00001101-0000-1000-8000-00805F9B34FB`) raw byte write, and physical deployment checklist.

- [ ] **Step 1: Write the failing test validating `capacitor.config.ts` contract and plugin method parity with `androidBridge.ts`**

```ts
// tests/client/capacitor-config.test.ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import config from '../../capacitor.config';

describe('Capacitor & PosHardwarePlugin contract parity', () => {
  it('points Capacitor webDir to dist and declares all 4 required native methods in PosHardwarePlugin.java', () => {
    expect(config.webDir).toBe('dist');
    const javaSrc = readFileSync('android-native/PosHardwarePlugin.java', 'utf8');
    for (const method of ['enableKioskMode', 'disableKioskMode', 'listPairedBluetoothPrinters', 'printEscPosRaw']) {
      expect(javaSrc).toContain(`public void ${method}(PluginCall call)`);
    }
    expect(javaSrc).toContain('00001101-0000-1000-8000-00805F9B34FB');
    expect(javaSrc).toContain('startLockTask');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/capacitor-config.test.ts`
Expected: FAIL (files not found).

- [ ] **Step 3: Install Capacitor packages, create `capacitor.config.ts`, `android-native/PosHardwarePlugin.java`, and `docs/android-kiosk-deployment.md`**

Ensure `PosHardwarePlugin.java` requests Android 12+ `BLUETOOTH_CONNECT` / `BLUETOOTH_SCAN` runtime permissions cleanly, executes RFCOMM socket I/O on a background executor thread (never on the Android UI thread), and closes sockets in `finally`.

- [ ] **Step 4: Run complete test suite across all 4 plans, TypeScript check, and production build**

Run: `npx.cmd vitest run ; npx.cmd tsc --noEmit ; npm.cmd run build`
Expected: 100% of unit, API, component, and contract tests PASS, 0 TypeScript errors, production `dist/` builds cleanly.

- [ ] **Step 5: Commit**

```powershell
git add capacitor.config.ts android-native/PosHardwarePlugin.java docs/android-kiosk-deployment.md package.json package-lock.json tests/client/capacitor-config.test.ts
git commit -m "feat(android): add Capacitor config, native Kiosk + Bluetooth SPP plugin, and tablet QA guide"
```
