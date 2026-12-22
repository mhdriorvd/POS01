# POS01 Plan 1: Foundation, Database, Auth & Inventory/BOM Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the project foundation, `design.md` UI design system, complete SQLite schema, RBAC/PIN authentication, pure Inventory/Sub-Recipe/BOM/Combo/Auto-Habis engine, and `/admin` configuration screens for `POS01`.

**Architecture:** Single TypeScript repository with Vite 6 + React 19 + Tailwind CSS v4 frontend and Hono + Node 26 built-in `node:sqlite` backend. Pure domain math (`wac.ts`, `bom.ts`) lives in `src/shared/` with zero IO dependencies so unit tests and client/server share identical rules. All SQLite tables include `outlet_id` from day one for Phase 2 multi-outlet readiness.

**Tech Stack:** Node.js v26 (`node:sqlite`, `npm.cmd` on Windows PowerShell), TypeScript 5.8, Hono + `@hono/node-server`, Zod, React 19, Vite 6, React Router 7, Tailwind CSS v4, `@phosphor-icons/react`, `qrcode`, Vitest, `@testing-library/react`, `jsdom`.

**Spec:** `PRD.md` (§§1-5, §4.4, §8) and `design.md` (§§1-7).

## Global Constraints

- Windows PowerShell environment: invoke `npm.cmd` and `npx.cmd` instead of `npm`/`npx` (PowerShell script execution policy blocks `.ps1` shims).
- Zero Docker dependency: use Node 26 built-in `node:sqlite` (`DatabaseSync`) with `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`.
- All currency values stored and computed as integer Rupiah (no floats); WAC stored as integer Rupiah per 1000 base units (or rounded integer/millirupiah clearly documented: use `wac_cost_micros` = integer micro-Rupiah = `Rupiah * 1000` so per-gram/ml costs like Rp250/g or Rp18.5/ml avoid rounding drift, rounded to integer Rupiah on item COGS snapshot).
- Strict `design.md` tokens: canvas `#F5F3EF`, surface `#FFFFFF`, primary ink `#1C1917`, secondary `#57534E`, control border `#78716C`, espresso active `#292524`, 1 accent `#047857` (pressed `#065F46`), destructive `#B91C1C`, warning `#92400E` on `#FEF3C7`.
- Touch targets `>= 48px` on tablet controls (`>= 44px` on mobile), base-layer `cursor: pointer` / `cursor: not-allowed`, `:focus-visible` `3px solid #1C1917`, native `<button>`/`<a href>` (no `<div onClick>`), visible `<label for>`, `<html lang="id">`, zero `user-scalable=no`.
- 100% Indonesian UI copy, zero em dashes, zero decorative emojis, `Phosphor Icons` (`regular`/`fill`) only, empty/loading/error states on every data view, no fabricated seed menus/sales or fake logos (`[LOGO KAFE]` / outlet name text).

## Review Focus

- **RF-1.1:** Recording `Stock In` when prior ingredient `current_stock <= 0` (e.g., after negative override) must set new WAC directly to the incoming unit cost without negative denominator or division by zero (tested in Task 4).
- **RF-1.2:** Cross-variant recipe evaluation for `Large` (`SCALE` `MILK` x `1.35`) + `Oat Milk` (`REPLACE` `MILK` with `Susu Oat`) must apply `REPLACE` before `SCALE` so `Susu Oat` is scaled, not `Susu Full Cream` (tested in Task 4).
- **RF-1.3:** Alternative-variant `Auto-Habis`: when base `Susu Full Cream = 0` but required variant option `Susu Oat` has stock, only the `Susu Full Cream` variant becomes unavailable while the product remains orderable; if a Combo has 1 unavailable mandatory component, the whole Combo becomes `Habis` (tested in Task 4 & Task 5).
- **RF-1.4:** `SUB_RECIPE` batch production where actual yield is less than theoretical yield due to evaporation (e.g., `920 ml` actual from `1000 ml` formula) must deduct full raw ingredients, add `920 ml`, and divide total raw batch cost by `920 ml` for accurate WAC (tested in Task 5).
- **RF-1.5:** Creating or editing a `SUB_RECIPE` formula that references itself (or another `SUB_RECIPE` forming a cycle) must be rejected with `400 INVALID_RECIPE_CYCLE` (tested in Task 5).

---

### Task 1: Project Scaffold, Design System Tokens & Accessible UI Primitives

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`
- Create: `src/shared/types.ts`
- Create: `src/client/styles/tokens.css`, `src/client/main.tsx`, `src/client/App.tsx`, `src/client/lib/format.ts`
- Create: `src/client/components/ui/Button.tsx`, `src/client/components/ui/Modal.tsx`, `src/client/components/ui/StateView.tsx`, `src/client/components/ui/LabeledInput.tsx`, `src/client/components/ui/Numpad.tsx`
- Test: `tests/client/ui-primitives.test.tsx`

**Interfaces:**
- Consumes: `design.md` §5 CSS tokens & §4 state copy rules.
- Produces:
  - `src/shared/types.ts`: `Role`, `OrderType`, `DeliveryChannelCode`, `Station`, `IngredientType`, `RecipeRuleType`, `ProductType`, `OrderStatus`, `KdsStatus`, `RestockDecision`, `Outlet`, `User`, `Ingredient`, `Product`, `VariantGroup`, `Variant`, `ComboItem`, `TableItem`, `TaxRule`, `DeliveryChannelConfig`.
  - `src/client/lib/format.ts`: `formatRupiah(amount: number): string`, `formatDateTimeWib(iso: string): string`.
  - UI components: `<Button variant="primary"|"secondary"|"danger"|"ghost" size="md"|"lg" />`, `<Modal open title onClose children />` (traps Tab, closes on Escape, restores opener focus), `<StateView status="empty"|"loading"|"error" title description actionLabel? onAction? />`, `<LabeledInput id label error? ... />`, `<Numpad value onChange onSubmit />`.

- [ ] **Step 1: Initialize Git repo, `package.json`, TypeScript, Vite, Vitest, and Tailwind v4 config**

Initialize `git init` in `c:\RIO\POS01`, create `package.json` with scripts (`dev`, `dev:server`, `build`, `test`, `typecheck`), install runtime deps (`hono`, `@hono/node-server`, `zod`, `react`, `react-dom`, `react-router-dom`, `@phosphor-icons/react`, `idb`, `qrcode`) and dev deps (`typescript`, `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`, `tsx`, `@types/react`, `@types/react-dom`, `@types/qrcode`). Create `index.html` with `<html lang="id">`, `<meta name="viewport" content="width=device-width, initial-scale=1">`, Google Fonts `Plus Jakarta Sans` & `IBM Plex Mono`, and skip link target `#main-content`.

- [ ] **Step 2: Write the failing test for UI primitives and `formatRupiah`**

```tsx
// tests/client/ui-primitives.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { formatRupiah } from '../../src/client/lib/format';
import { Modal } from '../../src/client/components/ui/Modal';
import { StateView } from '../../src/client/components/ui/StateView';
import { LabeledInput } from '../../src/client/components/ui/LabeledInput';

describe('formatRupiah', () => {
  it('formats positive and negative integer Rupiah with dot separators', () => {
    expect(formatRupiah(124950)).toBe('Rp124.950');
    expect(formatRupiah(0)).toBe('Rp0');
    expect(formatRupiah(-5000)).toBe('-Rp5.000');
  });
});

describe('Modal accessibility', () => {
  it('closes on Escape and traps focus inside dialog', () => {
    const onClose = vi.fn();
    render(<Modal open title="Pilih meja" onClose={onClose}><button type="button">Meja 01</button></Modal>);
    expect(screen.getByRole('dialog', { name: 'Pilih meja' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('StateView and LabeledInput', () => {
  it('renders error cause with recovery action and associates label with input', () => {
    const retry = vi.fn();
    render(
      <>
        <StateView status="error" title="Daftar menu gagal dimuat." description="Periksa koneksi jaringan." actionLabel="Coba lagi" onAction={retry} />
        <LabeledInput id="kode-kupon" label="Kode kupon" error="Kode kupon sudah kedaluwarsa." />
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Kode kupon')).toHaveAttribute('aria-invalid', 'true');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/ui-primitives.test.tsx`
Expected: FAIL (modules not found).

- [ ] **Step 4: Implement `src/shared/types.ts`, `src/client/styles/tokens.css`, `src/client/lib/format.ts`, and `src/client/components/ui/*`**

Copy the verified `:root` CSS tokens and base-layer `cursor: pointer`, `:disabled { cursor: not-allowed }`, `:focus-visible`, and `prefers-reduced-motion` rules verbatim from `design.md` §5 into `src/client/styles/tokens.css`. Implement `Button` (`min-h-[48px]`, native `<button type="button">` default), `Modal` (native focus trap + Escape + restore opener focus), `StateView`, `LabeledInput` (explicit `<label for>` + `aria-describedby` error with `role="alert"`), and `Numpad` (`56px` touch cells).

- [ ] **Step 5: Run tests and typecheck to verify pass**

Run: `npx.cmd vitest run tests/client/ui-primitives.test.tsx ; npx.cmd tsc --noEmit`
Expected: PASS, 0 TypeScript errors.

- [ ] **Step 6: Commit**

```powershell
git add package.json package-lock.json tsconfig.json vite.config.ts vitest.config.ts index.html src/ tests/client/ui-primitives.test.tsx
git commit -m "chore: scaffold POS01 with design.md tokens and accessible UI primitives"
```

---

### Task 2: SQLite Database Layer, Complete Schema (`001_initial.sql`) & Clean Seed

**Files:**
- Create: `src/server/db/client.ts`, `src/server/db/migrations/001_initial.sql`, `src/server/db/migrate.ts`, `src/server/db/seed.ts`
- Create: `src/server/app.ts`, `src/server/index.ts`
- Test: `tests/server/db-migrate.test.ts`

**Interfaces:**
- Consumes: `node:sqlite` (`DatabaseSync`), `src/shared/types.ts`.
- Produces:
  - `openDb(path: string): DatabaseSync` (enables `WAL` for file DBs + `PRAGMA foreign_keys = ON`).
  - `withTransaction<T>(db: DatabaseSync, fn: () => T): T` (uses `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`).
  - `runMigrations(db: DatabaseSync): void` (idempotent via `_migrations` table).
  - `seedDefaultOutlet(db: DatabaseSync, opts?: { ownerEmail?: string; ownerPassword?: string; ownerPin?: string }): { outletId: string; ownerId: string }`.
  - `createApp(db: DatabaseSync): Hono`.

- [ ] **Step 1: Write the failing test for schema migrations and idempotent seed**

```ts
// tests/server/db-migrate.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';

describe('Database migrations and seed', () => {
  it('applies 001_initial.sql idempotently with all PRD tables containing outlet_id', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    runMigrations(db); // idempotent second run
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(r => r.name);
    for (const required of [
      'outlets', 'users', 'sessions', 'shifts', 'cash_movements',
      'tables', 'categories', 'products', 'product_channel_prices', 'combo_items',
      'variant_groups', 'variants', 'delivery_channels',
      'ingredients', 'sub_recipe_formulas', 'batch_productions',
      'product_recipes', 'variant_recipe_rules', 'stock_movements', 'stock_opnames',
      'coupons', 'coupon_usages', 'order_type_tax_rules',
      'orders', 'order_items', 'order_item_variants', 'payments', 'refunds', 'kds_tickets', 'print_jobs'
    ]) {
      expect(tables).toContain(required);
    }
  });

  it('seeds 1 outlet, Owner account, default tax rules (Service Charge DINE_IN only), and 3 ojol channels with zero fake menus or orders', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId } = seedDefaultOutlet(db);
    const taxRules = db.prepare('SELECT order_type, service_charge_pct, tax_pct FROM order_type_tax_rules WHERE outlet_id = ?').all(outletId) as any[];
    expect(taxRules.find(r => r.order_type === 'DINE_IN')?.service_charge_pct).toBe(5);
    expect(taxRules.find(r => r.order_type === 'TAKEAWAY')?.service_charge_pct).toBe(0);
    expect(taxRules.find(r => r.order_type === 'DELIVERY')?.service_charge_pct).toBe(0);
    const productCount = (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;
    expect(productCount).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/db-migrate.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `001_initial.sql`, `client.ts`, `migrate.ts`, `seed.ts`, `app.ts`, `index.ts`**

Write `001_initial.sql` matching every entity and key column in `PRD.md` §5.1, with `UNIQUE(outlet_id, offline_client_id)` on `orders`, `wac_cost_micros INTEGER NOT NULL DEFAULT 0` on `ingredients`, `CHECK` constraints on enums, and foreign keys. Implement `seedDefaultOutlet` (using `crypto.scryptSync` for password & PIN hashes; defaults: `DINE_IN` Service `5%` / PB1 `10%`, `TAKEAWAY` Service `0%` / PB1 `10%`, `DELIVERY` Service `0%` / PB1 `0%`; `GOFOOD`, `GRABFOOD`, `SHOPEEFOOD` channels with configurable markup & commission; zero fake products/orders per R-38). Add `GET /api/health` in `app.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/db-migrate.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/ tests/server/db-migrate.test.ts
git commit -m "feat(db): add SQLite migration runner, full POS01 schema, and clean seed"
```

---

### Task 3: Auth, Session, RBAC Middleware & PIN Verification

**Files:**
- Create: `src/server/services/authService.ts`, `src/server/middleware/auth.ts`, `src/server/routes/auth.ts`
- Modify: `src/server/app.ts` (mount `/api/auth`)
- Test: `tests/server/auth.test.ts`

**Interfaces:**
- Consumes: `openDb`, `withTransaction`, `users`/`sessions` tables.
- Produces:
  - `hashSecret(plain: string): string`, `verifySecret(plain: string, stored: string): boolean` (`crypto.scryptSync` + `timingSafeEqual`).
  - `requireAuth(allowedRoles?: Role[]): MiddlewareHandler` (attaches `c.get('user')` with `{ id, outletId, name, role }`).
  - `verifyOwnerPin(db: DatabaseSync, outletId: string, pin: string): { valid: boolean; ownerId?: string }`.
  - Routes: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/switch-pin` (fast cashier PIN switch), `POST /api/auth/verify-owner-pin`, `POST /api/auth/users` (Owner only CRUD for staff accounts).

- [ ] **Step 1: Write the failing test for login, RBAC enforcement, cashier PIN switch, and Owner PIN check**

```ts
// tests/server/auth.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createApp } from '../../src/server/app';

describe('Auth, RBAC, and PIN verification', () => {
  it('logs in Owner, creates Cashier user, switches active session via Cashier PIN, and blocks Cashier from Owner-only user creation', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    seedDefaultOutlet(db, { ownerEmail: 'owner@kafe.local', ownerPassword: 'password123', ownerPin: '1234' });
    const app = createApp(db);

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' })
    });
    expect(loginRes.status).toBe(200);
    const { token: ownerToken } = await loginRes.json();

    const createStaff = await app.request('/api/auth/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ name: 'Kasir 1', email: 'kasir@kafe.local', password: 'password123', role: 'CASHIER', pin: '5678' })
    });
    expect(createStaff.status).toBe(201);

    const switchRes = await app.request('/api/auth/switch-pin', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ pin: '5678' })
    });
    expect(switchRes.status).toBe(200);
    const { token: cashierToken, user } = await switchRes.json();
    expect(user.role).toBe('CASHIER');

    const forbidden = await app.request('/api/auth/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cashierToken}` },
      body: JSON.stringify({ name: 'X', email: 'x@kafe.local', password: 'password123', role: 'KDS', pin: '9999' })
    });
    expect(forbidden.status).toBe(403);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/auth.test.ts`
Expected: FAIL (`404` on `/api/auth/login`).

- [ ] **Step 3: Implement `authService.ts`, `middleware/auth.ts`, `routes/auth.ts`, and mount on `app.ts`**

Validate all inputs with Zod; generate random 32-byte hex session tokens stored in `sessions` with expiry; enforce `requireAuth(['OWNER'])` on staff management endpoints.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/auth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/authService.ts src/server/middleware/auth.ts src/server/routes/auth.ts src/server/app.ts tests/server/auth.test.ts
git commit -m "feat(auth): implement session auth, RBAC middleware, and PIN switching"
```

---

### Task 4: Pure WAC, BOM (`ADD`/`REPLACE`/`REMOVE`/`SCALE`), Combo & `Auto-Habis` Engine

**Files:**
- Create: `src/shared/wac.ts`, `src/shared/bom.ts`
- Test: `tests/shared/wac-bom.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`.
- Produces:
  - `computeNewWacMicros(oldStock: number, oldWacMicros: number, addedQty: number, totalPurchaseCostRp: number): number`
  - `resolveItemIngredientUsage(baseRecipe: RecipeLine[], variantRules: VariantRecipeRule[], qty: number): Map<string, number>` (execution order: `REMOVE` -> `REPLACE` -> `SCALE` -> `ADD` so `Large + Oat Milk` scales `Susu Oat`!)
  - `computeItemCogsRp(usage: Map<string, number>, ingredientWacMicros: Map<string, number>): number`
  - `evaluateProductAvailability(product: ProductAvailabilityInput, stockByIngredient: Map<string, number>): { isAvailable: boolean; unavailableVariantIds: string[] }` (handles alternative-variant `Auto-Habis` and Combo component dependency).

- [ ] **Step 1: Write the failing tests covering WAC, RF-1.1, RF-1.2, and RF-1.3**

```ts
// tests/shared/wac-bom.test.ts
import { describe, it, expect } from 'vitest';
import { computeNewWacMicros } from '../../src/shared/wac';
import { resolveItemIngredientUsage, computeItemCogsRp, evaluateProductAvailability } from '../../src/shared/bom';

describe('WAC calculations (including RF-1.1 negative prior stock)', () => {
  it('computes weighted average in micro-Rupiah and resets cleanly when oldStock <= 0', () => {
    // 1000g @ Rp200/g (200_000 micros) + 1000g bought for Rp260_000 -> Rp230/g (230_000 micros)
    expect(computeNewWacMicros(1000, 200_000, 1000, 260_000)).toBe(230_000);
    // RF-1.1: prior stock -50g -> reset to incoming unit cost Rp260/g
    expect(computeNewWacMicros(-50, 200_000, 1000, 260_000)).toBe(260_000);
  });
});

describe('BOM cross-variant rules (RF-1.2) and Hot removal', () => {
  it('applies REMOVE/REPLACE before SCALE so Large + Oat Milk scales Oat Milk and Hot removes Ice/Straw', () => {
    const base = [
      { ingredientId: 'coffee', qty: 18, roleTag: 'COFFEE' },
      { ingredientId: 'milk-fc', qty: 120, roleTag: 'MILK' },
      { ingredientId: 'ice', qty: 100, roleTag: 'ICE' },
      { ingredientId: 'cup-cold', qty: 1, roleTag: 'CUP' }
    ];
    const rulesLargeOat = [
      { ruleType: 'SCALE' as const, targetRoleTag: 'MILK', scaleFactor: 1.35 },
      { ruleType: 'ADD' as const, ingredientId: 'coffee', qty: 6 },
      { ruleType: 'REPLACE' as const, targetRoleTag: 'MILK', replacementIngredientId: 'milk-oat' }
    ];
    const usage = resolveItemIngredientUsage(base, rulesLargeOat, 1);
    expect(usage.get('coffee')).toBe(24);
    expect(usage.get('milk-fc')).toBeUndefined();
    expect(usage.get('milk-oat')).toBeCloseTo(162, 2);

    const rulesHot = [
      { ruleType: 'REMOVE' as const, targetRoleTag: 'ICE' },
      { ruleType: 'REPLACE' as const, targetRoleTag: 'CUP', replacementIngredientId: 'cup-hot' }
    ];
    const hotUsage = resolveItemIngredientUsage(base, rulesHot, 2);
    expect(hotUsage.get('ice')).toBeUndefined();
    expect(hotUsage.get('cup-hot')).toBe(2);
    expect(computeItemCogsRp(usage, new Map([['coffee', 250_000], ['milk-oat', 40_000], ['ice', 5_000], ['cup-cold', 800_000]]))).toBe(13780);
  });
});

describe('Alternative-variant and Combo Auto-Habis (RF-1.3)', () => {
  it('keeps latte orderable when Full Cream = 0 but required variant Oat Milk has stock, disabling only Full Cream', () => {
    const res = evaluateProductAvailability({
      productType: 'REGULAR',
      manualOverride: false,
      baseRecipe: [{ ingredientId: 'coffee', qty: 18, roleTag: 'COFFEE' }, { ingredientId: 'milk-fc', qty: 120, roleTag: 'MILK' }],
      requiredVariantGroups: [{
        id: 'vg-milk',
        variants: [
          { id: 'v-fc', rules: [] },
          { id: 'v-oat', rules: [{ ruleType: 'REPLACE', targetRoleTag: 'MILK', replacementIngredientId: 'milk-oat' }] }
        ]
      }]
    }, new Map([['coffee', 500], ['milk-fc', 0], ['milk-oat', 1000]]));
    expect(res.isAvailable).toBe(true);
    expect(res.unavailableVariantIds).toEqual(['v-fc']);
  });

  it('marks Combo unavailable when any mandatory component is unavailable', () => {
    const res = evaluateProductAvailability({
      productType: 'COMBO',
      manualOverride: false,
      componentAvailability: [true, false]
    }, new Map());
    expect(res.isAvailable).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/shared/wac-bom.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `src/shared/wac.ts` and `src/shared/bom.ts`**

Apply rule precedence deterministically (`REMOVE` -> `REPLACE` -> `SCALE` -> `ADD`) on a cloned base recipe array, aggregate identical `ingredientId` quantities, multiply by `qty`, and compute COGS as `Math.round(totalMicros / 1000)`. For `evaluateProductAvailability`, return `{ isAvailable: true, unavailableVariantIds: [] }` immediately when `manualOverride` is true; otherwise evaluate every required variant option against `stockByIngredient`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/shared/wac-bom.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/shared/wac.ts src/shared/bom.ts tests/shared/wac-bom.test.ts
git commit -m "feat(domain): implement pure WAC, cross-variant BOM, and Auto-Habis engine"
```

---

### Task 5: Inventory, Sub-Recipe Batch Production, Opname, Waste & Ledger API

**Files:**
- Create: `src/server/services/inventoryService.ts`, `src/server/routes/inventory.ts`
- Modify: `src/server/app.ts` (mount `/api/inventory`)
- Test: `tests/server/inventory.test.ts`

**Interfaces:**
- Consumes: `withTransaction`, `computeNewWacMicros`, `requireAuth`.
- Produces:
  - `inventoryService`: `createIngredient`, `listIngredients`, `recordStockIn`, `saveSubRecipeFormula`, `produceBatch`, `recordStockOpname`, `recordWaste`, `listStockMovements`, `recomputeProductAvailabilityForOutlet`.
  - Routes (Owner only, except `GET /api/inventory/ingredients` readable by Kasir): `GET/POST/PATCH /api/inventory/ingredients`, `POST /api/inventory/stock-in`, `PUT /api/inventory/sub-recipes/:ingredientId`, `POST /api/inventory/batches`, `POST /api/inventory/opname`, `POST /api/inventory/waste`, `GET /api/inventory/ledger`.

- [ ] **Step 1: Write the failing tests covering Stock In WAC, Batch Production yield shrinkage (RF-1.4), Cycle Rejection (RF-1.5), Opname, and Waste**

```ts
// tests/server/inventory.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createIngredient, recordStockIn, saveSubRecipeFormula, produceBatch, recordStockOpname, listStockMovements } from '../../src/server/services/inventoryService';

describe('Inventory & Sub-Recipe Batch Production', () => {
  it('computes sub-recipe WAC from actual evaporated batch yield (RF-1.4) and rejects self-cycle (RF-1.5)', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db);

    const gula = createIngredient(db, outletId, { name: 'Gula Aren', sku: 'RAW-01', ingredientType: 'RAW', baseUnit: 'g', minStock: 500 });
    const sirup = createIngredient(db, outletId, { name: 'Sirup Gula Aren', sku: 'SUB-01', ingredientType: 'SUB_RECIPE', baseUnit: 'ml', minStock: 300 });

    // Stock In 1000g @ Rp40.000 -> 40_000 micros/g (Rp40/g)
    recordStockIn(db, outletId, ownerId, { ingredientId: gula.id, qtyBase: 1000, totalCostRp: 40_000, note: 'Supplier A' });

    // RF-1.5: self-referencing sub-recipe must throw INVALID_RECIPE_CYCLE
    expect(() => saveSubRecipeFormula(db, outletId, sirup.id, { yieldQty: 1000, lines: [{ ingredientId: sirup.id, qty: 100 }] }))
      .toThrow('INVALID_RECIPE_CYCLE');

    saveSubRecipeFormula(db, outletId, sirup.id, { yieldQty: 1000, lines: [{ ingredientId: gula.id, qty: 500 }] });

    // RF-1.4: 1 batch uses 500g gula (Rp20.000), yields 920ml actual -> WAC = round(20_000 * 1000 / 920) = 21_739 micros/ml
    const batch = produceBatch(db, outletId, ownerId, { subRecipeId: sirup.id, batchMultiplier: 1, actualYieldQty: 920 });
    expect(batch.actualYieldQty).toBe(920);
    expect(batch.newWacMicros).toBe(21739);

    const ledger = listStockMovements(db, outletId, { ingredientId: gula.id });
    expect(ledger[0].balanceAfter).toBe(500);

    // Opname finds 480g physically -> -20g adjustment logged
    recordStockOpname(db, outletId, ownerId, { items: [{ ingredientId: gula.id, physicalStock: 480, note: 'Susut harian' }] });
    const afterOpname = listStockMovements(db, outletId, { ingredientId: gula.id });
    expect(afterOpname[0].balanceAfter).toBe(480);
    expect(afterOpname[0].movementType).toBe('OPNAME');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/inventory.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `inventoryService.ts` and `routes/inventory.ts`**

Enforce `BEGIN IMMEDIATE` atomicity on `recordStockIn`, `produceBatch`, `recordStockOpname`, and `recordWaste`. In `saveSubRecipeFormula`, run DFS cycle detection across `sub_recipe_formulas` and throw `Error('INVALID_RECIPE_CYCLE')` on cycle. Append immutable rows into `stock_movements` for every delta and invoke `recomputeProductAvailabilityForOutlet` inside the same transaction.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/inventory.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/inventoryService.ts src/server/routes/inventory.ts src/server/app.ts tests/server/inventory.test.ts
git commit -m "feat(inventory): implement RAW/SUB_RECIPE stock, batch production WAC, opname, and ledger"
```

---

### Task 6: Catalog, Recipes, Menu Paket/Combo, Ojol Pricing, Coupons, Tables & Settings API

**Files:**
- Create: `src/server/services/catalogService.ts`, `src/server/routes/catalog.ts`, `src/server/routes/settings.ts`
- Modify: `src/server/app.ts` (mount `/api/catalog` and `/api/settings`)
- Test: `tests/server/catalog.test.ts`

**Interfaces:**
- Consumes: `evaluateProductAvailability`, `computeItemCogsRp`, `recomputeProductAvailabilityForOutlet`, `qrcode`.
- Produces:
  - `catalogService`: Categories CRUD, Products (`REGULAR`/`COMBO`) CRUD with recipe lines, `variant_groups`/`variants` + `variant_recipe_rules`, `product_channel_prices` (fallback to `delivery_channels.default_markup_pct` when override omitted), `combo_items`, `setManualOverride`, `getCatalogWithAvailability`, Tables CRUD + `regenerateTableQrToken` + `generateTableQrSvg`, Coupons CRUD, Outlet Settings (tax/service rules per `order_type`, ojol channel markup/commission, static QRIS image upload/data URL, KDS SLA thresholds, printer MAC mapping).

- [ ] **Step 1: Write the failing test for Combo creation, Ojol price resolution, alternative-variant Auto-Habis persistence, and Table QR token regeneration**

```ts
// tests/server/catalog.test.ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createIngredient, recordStockIn } from '../../src/server/services/inventoryService';
import { createCategory, createProduct, createTable, regenerateTableQrToken, getCatalogWithAvailability } from '../../src/server/services/catalogService';

describe('Catalog, Combo, Ojol Prices, and QR Tables', () => {
  it('computes HPP, applies GoFood override/default markup, links Combo availability, and rotates table QR token', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db);

    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g', minStock: 100 });
    const pastry = createIngredient(db, outletId, { name: 'Croissant', sku: 'P1', ingredientType: 'RAW', baseUnit: 'pcs', minStock: 5 });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 500, totalCostRp: 100_000 });
    // pastry stock intentionally 0

    const cat = createCategory(db, outletId, { name: 'Paket Hemat', sortOrder: 1 });
    const kopiMenu = createProduct(db, outletId, {
      categoryId: cat.id, name: 'Americano', productType: 'REGULAR', station: 'BAR', priceRp: 22000,
      channelPrices: [{ channelCode: 'GOFOOD', overridePriceRp: 28000 }],
      baseRecipe: [{ ingredientId: coffee.id, qty: 18, roleTag: 'COFFEE' }]
    });
    const rotiMenu = createProduct(db, outletId, {
      categoryId: cat.id, name: 'Butter Croissant', productType: 'REGULAR', station: 'KITCHEN', priceRp: 25000,
      baseRecipe: [{ ingredientId: pastry.id, qty: 1 }]
    });
    const combo = createProduct(db, outletId, {
      categoryId: cat.id, name: 'Paket Pagi', productType: 'COMBO', station: 'NONE', priceRp: 40000,
      comboItems: [{ productId: kopiMenu.id, qty: 1 }, { productId: rotiMenu.id, qty: 1 }]
    });

    const catalog = getCatalogWithAvailability(db, outletId);
    expect(catalog.products.find(p => p.id === kopiMenu.id)?.isAvailable).toBe(true);
    expect(catalog.products.find(p => p.id === kopiMenu.id)?.channelPrices.GOFOOD).toBe(28000);
    expect(catalog.products.find(p => p.id === combo.id)?.isAvailable).toBe(false); // roti stock = 0

    const table = createTable(db, outletId, { area: 'Indoor', code: 'meja-04', label: 'Meja 04' });
    const rotated = regenerateTableQrToken(db, outletId, table.id);
    expect(rotated.qrToken).not.toBe(table.qrToken);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/server/catalog.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `catalogService.ts`, `routes/catalog.ts`, `routes/settings.ts`, and mount on `app.ts`**

Ensure `createProduct` / `updateProduct` computes and returns `estimatedCogsRp`, `normalMarginPct`, and `ojolNetMarginPct` using current ingredient WAC, and triggers `recomputeProductAvailabilityForOutlet`. Implement `GET /api/catalog/tables/:id/qr-svg` returning print-ready QR SVG containing `/m/:tableCode?t=:qrToken`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx.cmd vitest run tests/server/catalog.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/server/services/catalogService.ts src/server/routes/catalog.ts src/server/routes/settings.ts src/server/app.ts tests/server/catalog.test.ts
git commit -m "feat(catalog): add menu, variants, combo BOM, ojol channel pricing, settings, and QR tables API"
```

---

### Task 7: Designed Admin Shell (`/admin`) & Management UI (Menu/Recipe/Combo, Inventory/Batch, Tables/QR, Settings)

**Files:**
- Create: `src/client/lib/api.ts`
- Create: `src/client/features/auth/LoginPage.tsx`
- Create: `src/client/features/admin/AdminShell.tsx`
- Create: `src/client/features/admin/InventoryBatchPage.tsx`
- Create: `src/client/features/admin/MenuRecipePage.tsx`
- Create: `src/client/features/admin/TableQrPage.tsx`
- Create: `src/client/features/admin/CouponSettingsPage.tsx`
- Modify: `src/client/App.tsx` (wire `/login` and `/admin/*` routes)
- Test: `tests/client/admin-shell.test.tsx`

**Interfaces:**
- Consumes: `/api/auth/*`, `/api/inventory/*`, `/api/catalog/*`, `/api/settings/*`, UI primitives from Task 1.
- Produces: Complete accessible `/admin` shell (grouped navigation, `aria-expanded` collapse, mobile drawer with Escape & focus return, `StateView` on every list/table) and management workflows for Owner to configure ingredients, sub-recipe batch production, menus/variants/combos, ojol pricing, tables & downloadable QR stickers, coupons, and outlet tax/service/QRIS settings.

- [ ] **Step 1: Write the failing test for `AdminShell` accessibility and `InventoryBatchPage` empty state**

```tsx
// tests/client/admin-shell.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdminShell } from '../../src/client/features/admin/AdminShell';

describe('AdminShell navigation accessibility', () => {
  it('groups destinations, toggles collapse with aria-expanded, and marks active route with aria-current', () => {
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Pemilik" onLogout={vi.fn()}>
          <h1>Stok dan Sub-Resep</h1>
        </AdminShell>
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: /Stok & Bahan/i })).toHaveAttribute('aria-current', 'page');
    const toggle = screen.getByRole('button', { name: /Ciutkan menu/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run tests/client/admin-shell.test.tsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `api.ts`, `LoginPage.tsx`, `AdminShell.tsx`, `InventoryBatchPage.tsx`, `MenuRecipePage.tsx`, `TableQrPage.tsx`, `CouponSettingsPage.tsx`, and wire `App.tsx`**

Follow `design.md` §3.3 strictly: grouped sidebar (`Operasional`, `Katalog & Resep`, `Inventory`, `Laporan`, `Pengaturan`), Phosphor Icons (`regular`/`fill`), visible `<label for>` on every form control, inline HPP & Ojol net margin preview on `MenuRecipePage`, real `StateView` empty/loading/error states on every table, and zero fake data.

- [ ] **Step 4: Run all tests, typecheck, and Vite production build**

Run: `npx.cmd vitest run ; npx.cmd tsc --noEmit ; npm.cmd run build`
Expected: All Plan 1 tests PASS, 0 TypeScript errors, `dist/` builds cleanly.

- [ ] **Step 5: Commit**

```powershell
git add src/client/ tests/client/admin-shell.test.tsx
git commit -m "feat(admin): build accessible AdminShell, inventory/batch, menu/combo, QR tables, and settings UI"
```
