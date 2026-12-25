# POS01 Redesign Part 2a: Cashier Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the cashier screen (`/pos`) into the rail + top bar + catalog + cart layout of spec §6.4, with tap-to-add using default variants, press-and-hold for the variant modal, a default Iced/Hot tag on cards, and payment-method tiles in the cart.

**Architecture:** The tap rules are pure functions in `posCatalog.ts` (Task 1) that `PosWorkspace` calls for card taps and barcode scans (Task 2). The catalog grid moves into a new `ProductCard` component (Task 3) so each card can own a `useLongPress` hook (Task 4). The header and the drawer's contents are split into `PosTopBar` and `PosRail` (Task 5); the cart panel is restructured in place (Task 6) and gains `PaymentMethodTiles`, whose selection pre-selects the method in `CheckoutModal` (Task 7). Business logic, the API and the order payloads do not change.

**Tech Stack:** React 19, TypeScript, Tailwind 4 with CSS tokens in `src/client/styles/tokens.css`, Phosphor icons, Vitest (projects `node` and `client`/jsdom 31, which has `PointerEvent`), Python Playwright for the gate.

**Spec:** `docs/superpowers/specs/2026-12-24-pos01-redesign-terracotta-design.md` §6.1, §6.2, §6.4 (this plan), §7, §8, §9 decisions 8–15. §6.4b (category icons) is plan 2b and is out of scope. The design system is `design.md`; Task 8 updates it.

## Global Constraints

- Branch `pos01-redesign-2a` from `main` at `1737be7`. One commit per task (fix commits allowed); every message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage `docs/screenshots/`.
- Checks before every commit, from PowerShell: `npx tsc --noEmit -p .` exits 0, and `$env:NO_COLOR='1'; npx vitest run --maxWorkers=2 2>&1 | Select-String -Pattern "Test Files|Tests  |FAIL|❯ tests"` shows no FAIL. Baseline: 31 files, 326 tests. (`--maxWorkers=2` because the full parallel suite flakes on timing while the dev servers run.)
- Dev servers already run (API 3001, Vite 5173). Do not start or restart them.
- Palette and roles from spec §6.1 stay binding. Terracotta only for: active category chip; in-cart card ring and qty badge; the + affordance on a card (tint background, terracotta icon); active navigation item (tint background, terracotta icon and label, bold); money buttons (Pay); selected payment-method tile (2px terracotta ring + tint). Non-money primary buttons are ink.
- Borders: only `input`, `select`, `textarea` and buttons drawn as text fields (Task 6 marks them `data-input-field`) carry `border-[var(--color-border-input)]`. Everything else is borderless.
- Pale text token `--color-text-muted: #9A8B81` (spec §6.4 "Teks pucat") only for: item counts ("4 items", "Kopi · 8 items"), the "cashier · Shift open" line under the outlet name (a closed shift stays `--color-warning-text`), placeholders ("Search menu…", "Coupon code", empty customer and table fields), small time and number captions. Never for menu names, prices, totals, button labels, the Iced/Hot tag, or the cart variant summary (that stays `--color-text-secondary` `#6A5C54`). Cashier screen files only.
- Binding numbers (spec §6.4 "Angka yang mengikat"): every touch target ≥ 48px; grid column minimum 168px; at least 8 menu cards fully visible without scrolling at 1280×800. Estimates only: products starting near y≈136 (y≈185 accepted), cart ≈404px (the current `36%` / min 360 / max 440 stays), "5–6 columns at 1920".
- Tap-to-add (spec §6.4, §9 decisions 10 and 15): one tap adds with defaults; a required group without an active default, or a combo with a variant-selectable component, opens the modal instead; a second tap merges per Task 1; ✎ edits; press-and-hold 500ms opens the modal for menus with variants or combos; holding a menu without variants does nothing.
- UI copy is English; numbers and dates stay `id-ID` (`formatRupiah`, `countLabel`). No emoji, no em dash in UI text. MOTION dial stays 1: no hold-progress animation.
- Below `lg`, the rail is hidden and the ☰ button with the current `PosDrawer` stays (Escape closes, focus returns to the trigger).
- Out of scope for 2a: category icons (2b), the active-orders counter and drawer (Part 3; the top-bar slot keeps "Incoming QR (n)"), new `Button` sizes, admin/KDS/QR guest screens.

## Review Focus

1. A required group whose default option is sold out (in `unavailableVariantIds` or `isAvailable: false`): the tap must open the modal, not add the first remaining option. Test in Task 1.
2. A touch scroll that starts on a card: the browser fires `pointercancel` or the finger moves; no modal may open and no item may be added. Tests in Task 4.
3. The click that follows a completed hold must be swallowed, and the next ordinary tap on any card must add normally. Test in Task 4.
4. Payment tile selection when context changes: switching to Delivery/GoFood selects the GoFood settlement; going offline while QRIS or Transfer is selected falls back to Cash; the modal opens on whatever the tiles show. Tests in Task 7.
5. Cart rows with no photo (custom items, menus without `imageUrl`, a product that left the catalog) show the station icon in the 48px thumbnail slot instead of a broken image. Test in Task 6.

---

### Task 1: Tap rules as pure functions

**Files:**
- Modify: `src/client/features/pos/posCatalog.ts` (next to `pickDefaultVariants`, line 232)
- Test: Create `tests/client/pos-catalog.test.ts`

**Interfaces:**
- Consumes: `NormalizedPosProduct` (`CatalogPanel.tsx`), `PosCartItem`, `SelectedCartVariant`, `SelectedComboComponent` (`CartPanel.tsx`), existing `pickDefaultVariants`.
- Produces (exported from `posCatalog.ts`):
  - `type CardTapAction = { kind: 'add'; selectedVariants: SelectedCartVariant[]; comboSelections: SelectedComboComponent[] } | { kind: 'modal' }`
  - `resolveCardTapAction(product: NormalizedPosProduct, productsById: ReadonlyMap<string, NormalizedPosProduct>): CardTapAction`
  - `findMergeableLineIndex(lines: PosCartItem[], productId: string, selectedVariants: SelectedCartVariant[]): number`
  - `resolveTemperatureTag(product: NormalizedPosProduct): string | null`
  - `hasVariantChoices(product: NormalizedPosProduct): boolean` (true when `variantGroups.length > 0` or `productType === 'COMBO'`)

Rules (decided here from spec §6.4):
- A variant is *selectable* when `isActive && isAvailable && !product.unavailableVariantIds.includes(id)`.
- `resolveCardTapAction` returns `modal` when any `isRequired` group has no selectable variant with `isDefault`, or when the product is `COMBO` and any `comboItems` entry has `allowVariantSelection` and its component (looked up in `productsById`) has at least one variant group. Otherwise `add` with `selectedVariants = pickDefaultVariants(product)` and, for `COMBO`, one `comboSelections` entry per combo item sorted by `sortOrder`: `{ componentProductId, componentName, variantIds: [], variantLabels: [], priceDeltaRp: 0 }` (the same shape `VariantComboModal` builds for components without choices); `[]` for other types.
- `findMergeableLineIndex` returns the first index where the line is not custom, `productId` matches, `notes.trim()` is empty, every `comboSelections` entry has empty `variantIds`, and the set of `variantId`s equals the set from `selectedVariants` (order-insensitive); otherwise `-1`.
- `resolveTemperatureTag`: find the group whose `name.trim().toLowerCase()` is `suhu` or `temperature`; take its first selectable `isDefault` variant by `sortOrder`; `dingin`/`iced` → `'Iced'`, `panas`/`hot` → `'Hot'` (case-insensitive, trimmed), any other name returned as written; no such group or no selectable default → `null`.

- [ ] **Step 1: Write the failing tests** in `tests/client/pos-catalog.test.ts` with a local `makeProduct(overrides)` factory:
  - `resolveCardTapAction`: regular product without groups → `{ kind: 'add', selectedVariants: [], comboSelections: [] }`; required group with default "Dingin" plus optional multi-select group without defaults → `add` with exactly the Dingin variant; required group without any default → `modal`; required group whose default is listed in `unavailableVariantIds` → `modal`; required group whose default has `isAvailable: false` → `modal`; combo whose component has `allowVariantSelection: true` and that component has a variant group → `modal`; combo whose components have `allowVariantSelection: false` → `add` with two `comboSelections` in `sortOrder` order, each with empty `variantIds` and `priceDeltaRp: 0`.
  - `findMergeableLineIndex`: same product + same variant ids in a different order → index; different variant id → `-1`; line with a note → `-1`; custom line → `-1`; combo line with a component variant picked → `-1`; combo line with no component picks → index.
  - `resolveTemperatureTag`: group "Suhu" default "Dingin" → `'Iced'`; group "Temperature" default "hot" → `'Hot'`; group "SUHU " default "Hangat" → `'Hangat'`; no temperature group → `null`; temperature group without a default → `null`.
  - `hasVariantChoices`: groups → true; combo without groups → true; plain → false.
- [ ] **Step 2: Run** `npx vitest run tests/client/pos-catalog.test.ts` → FAIL (exports missing).
- [ ] **Step 3: Implement the four functions and the type** in `posCatalog.ts` per the rules above. Leave `pickDefaultVariants` unchanged.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `feat(pos): tap rules for default variants, line merging and the temperature tag`.

---

### Task 2: Tap-to-add in the workspace

**Files:**
- Modify: `src/client/features/pos/PosPage.tsx` (`addProductDirect` ~583, `handleSelectProduct` ~636, `onEditItem` ~1432)
- Modify: `src/client/features/pos/VariantComboModal.tsx:467-484` (submit button)
- Test: `tests/client/pos-modals.test.tsx` (describe "PosWorkspace modal wiring…"), `tests/client/pos-screen.test.tsx` (barcode test)

**Interfaces:**
- Consumes: Task 1 `resolveCardTapAction`, `findMergeableLineIndex`, `hasVariantChoices`.
- Produces: `addProductDirect(product, selectedVariants, comboSelections = [])` inside `PosWorkspace`; `handleSelectProduct(product)` keeps its signature and is still used by the barcode scanner.

- [ ] **Step 1: Write the failing tests** in `pos-modals.test.tsx`, rendering `PosWorkspace` with `sampleDrinkProduct` (Caffe Latte: required "Pilihan Susu" default Fresh Milk; Oat Milk unavailable; optional "Topping"), `sampleSnackProduct`, `sampleComboProduct`:
  - `adds a variant menu with its default options on one tap, without opening the modal`: click the Caffe Latte card → `queryByRole('dialog')` is null; the cart row shows "Fresh Milk".
  - `merges a second tap into the same line and keeps an edited line separate`: tap Caffe Latte twice → one row, qty 2. Click `Edit Caffe Latte` → dialog; pick Soy Milk; click `Save changes` → row shows "Soy Milk". Tap the card again → a new row with "Fresh Milk", qty 1 (two rows total).
  - `opens the modal on tap when a required group has no default`: a copy of Caffe Latte with every `isDefault: false` → tap opens the dialog and the cart stays empty.
  - `uses the ink primary button for Add to cart in the cashier variant modal`: open via ✎ on a tapped line; the `Save changes` button class contains `bg-[var(--color-ink)]` and not `bg-[var(--color-accent)]`.
  - In `pos-screen.test.tsx`, extend the barcode test (`adds product via rapid barcode scanner…`) or add one: scanning the SKU of a product with a defaulted required group adds it without a dialog.
- [ ] **Step 2: Run** `npx vitest run tests/client/pos-modals.test.tsx tests/client/pos-screen.test.tsx` → the new tests FAIL.
- [ ] **Step 3: Implement.** `handleSelectProduct`: return if unavailable; `const action = resolveCardTapAction(product, productsById)`; `modal` → current open path (`onOpenVariantCombo` or `setVariantComboState({ product })`); `add` → `addProductDirect(product, action.selectedVariants, action.comboSelections)`. `addProductDirect` uses `findMergeableLineIndex` for every product type (replacing the `REGULAR`-only branch), still refreshes `unitPriceRp` on merge, and stores `comboSelections` on new lines. `onEditItem` uses `hasVariantChoices`. `VariantComboModal` submit button: `variant="primary"` (spec §9 decision 13).
- [ ] **Step 4: Update existing tests that expected the modal on tap.** `opens VariantComboModal for variant/combo products…` (line ~1213): tap Caffe Latte (adds Fresh Milk directly), then open `Edit Caffe Latte` to keep the "Oat Milk is disabled" assertion and close with `Save changes`; the Pay amount `Rp32.340` must not change. Combo tests (`Paket Pagi` has a variant-selectable component) keep opening the modal on tap.
- [ ] **Step 5: Run** both files, then the full suite → PASS.
- [ ] **Step 6: Commit** `feat(pos): one tap adds a menu with its default variants`.

---

### Task 3: Catalog grid, cards, temperature tag and the pale-text token

**Files:**
- Create: `src/client/features/pos/ProductCard.tsx`
- Modify: `src/client/features/pos/CatalogPanel.tsx`, `src/client/styles/tokens.css`
- Test: `tests/shared/theme-tokens.test.ts`, `tests/shared/theme-guard.test.ts`, `tests/client/pos-screen.test.tsx`

**Interfaces:**
- Consumes: Task 1 `resolveTemperatureTag`.
- Produces:
  - `ProductCard(props: { product: NormalizedPosProduct; displayPriceRp: number; inCartQty: number; compact: boolean; index: number; temperatureTag: string | null; onSelect: () => void })` (Task 4 adds `onLongPress`).
  - `StationPlaceholderIcon(props: { station: Station; isCombo?: boolean; size?: number })` exported from `ProductCard.tsx` (replaces `ProductPlaceholderIcon`; Task 6 reuses it in cart thumbnails).
  - CSS token `--color-text-muted`.

Decisions: grid is `grid gap-3 grid-cols-[repeat(auto-fill,minmax(168px,1fr))]`, compact grid `minmax(136px,1fr)`. Toggle names: aria-label `Switch to the compact grid` / `Switch to the photo grid`, title `Compact grid` / `Photo grid`. A heading row sits between the chips and the grid: `<h2>` 16px/700 ink with the title (`Search results` when the trimmed query is non-empty, else the selected category name, else `All menus`) followed by `· {countLabel(products.length, 'item')}` at 13px/500 in `--color-text-muted`; "Custom item" and the grid toggle move from the search row to the right end of this row. The search input stays in `CatalogPanel` until Task 5. Photo card: 4:3 photo (badge and sold-out scrim as now), name 14px/600 `line-clamp-2`, then one `flex-nowrap` row: price 15px/700 ink, the tag (when not null), and at the right a 32px round `+` affordance (`aria-hidden`, `bg-[var(--color-surface-active)] text-[var(--color-accent)]`, hidden on sold-out cards). Compact card gets the same price row. Tag: `shrink-0 rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.75rem] font-semibold text-[var(--color-text-primary)]`, no emoji. The card remains the only `<button>`.

- [ ] **Step 1: Write the failing tests.**
  - `theme-tokens.test.ts`: `it('defines the pale text token as a documented exception')`: `--color-text-muted` resolves to `#9A8B81`; contrast on canvas `#F6F1EB` is `>= 2.5` and `< 4.5` (the exception is intentional, spec §9 decision 12).
  - `theme-guard.test.ts`: `it('uses the pale text token only on the cashier screen')`: `filesMatching(/--color-text-muted/)` equals a subset of `['src/client/styles/tokens.css', 'src/client/features/pos/CatalogPanel.tsx', 'src/client/features/pos/PosTopBar.tsx', 'src/client/features/pos/CartPanel.tsx', 'src/client/features/pos/PaymentMethodTiles.tsx']` and includes `tokens.css`.
  - `pos-screen.test.tsx`, with a catalog that has an Es Kopi Susu with group "Suhu" (default "Dingin") and a menu without a Suhu group:
    - `shows the default temperature tag on the card in ink on soft fill`: `within(card).getByText('Iced')` class contains `bg-[var(--color-surface-subtle)]` and `text-[var(--color-text-primary)]` and no `accent`; the other card has no `Iced`/`Hot` text.
    - `keeps the + affordance decorative inside a single card button`: `card.querySelectorAll('button')` has length 0; the affordance element has `aria-hidden="true"` and classes `bg-[var(--color-surface-active)]` and `text-[var(--color-accent)]`.
    - `sizes grid columns from the panel width`: the grid container class contains `minmax(168px,1fr)`; after the toggle, `minmax(136px,1fr)`.
    - `titles the grid section with a pale item count`: heading `All menus` with text `· N items` whose class contains `text-[var(--color-text-muted)]`; clicking the "Kopi" chip changes the heading to `Kopi`.
- [ ] **Step 2: Run** `npx vitest run tests/shared tests/client/pos-screen.test.tsx` → new tests FAIL.
- [ ] **Step 3: Implement.** Add `--color-text-muted: #9A8B81;` to `tokens.css` with a comment giving 3.29 on white, 2.93 on canvas, 2.64 on soft fill and "pelengkap saja, lihat spec §6.4". Create `ProductCard.tsx` from the card markup in `CatalogPanel.tsx:298-405`, apply the decisions above, and render it from `CatalogPanel` with `temperatureTag={resolveTemperatureTag(product)}`.
- [ ] **Step 4: Update existing tests** whose selectors changed (grid toggle names in `renders AUD-04 context strip…` still match `/grid/i`; adjust any `4-column`/`5-column` strings).
- [ ] **Step 5: Run** the full suite → PASS.
- [ ] **Step 6: Commit** `feat(pos): card grid by panel width, Iced/Hot tag and the pale text token`.

---

### Task 4: Press and hold for the variant modal

**Files:**
- Create: `src/client/features/pos/useLongPress.ts`
- Modify: `ProductCard.tsx`, `CatalogPanel.tsx`, `PosPage.tsx`, `CartPanel.tsx:440` (empty-cart copy)
- Test: Create `tests/client/use-long-press.test.tsx`; modify `tests/client/pos-modals.test.tsx`

**Interfaces:**
- Consumes: Task 1 `hasVariantChoices`, Task 3 `ProductCard`.
- Produces:
  - `export const LONG_PRESS_DELAY_MS = 500; export const LONG_PRESS_MOVE_TOLERANCE_PX = 10;`
  - `useLongPress(options: { onLongPress: () => void; enabled?: boolean; delayMs?: number; moveTolerancePx?: number }): { onPointerDown; onPointerMove; onPointerUp; onPointerCancel; onPointerLeave; onContextMenu; onClickCapture }` (React pointer/mouse handler types).
  - `ProductCard` prop `onLongPress?: () => void`; `CatalogPanel` prop `onLongPressProduct: (product: NormalizedPosProduct) => void`.

Behavior (spec §6.4 "Tekan lama"): a primary-button `pointerdown` (`button === 0`) starts a timer and records `clientX/Y`; `pointermove` farther than the tolerance (Euclidean), `pointerup`, `pointercancel` or `pointerleave` before the delay clears it; when the timer fires it calls `onLongPress` and marks the press as consumed; `onClickCapture` on a consumed press calls `preventDefault()` and `stopPropagation()` and resets the mark; `onContextMenu` calls `preventDefault()` while `enabled`; the timer is cleared on unmount; `enabled: false` makes every handler a no-op. Do not call `setPointerCapture` (jsdom lacks it). The card adds `select-none [-webkit-touch-callout:none]` and passes `enabled: product.isAvailable`. `PosWorkspace.handleLongPressProduct(product)`: return unless `product.isAvailable && hasVariantChoices(product)`; otherwise open the modal in add mode exactly as `handleSelectProduct`'s modal path does. Holding a menu without variants therefore adds nothing (the click is swallowed).

Empty-cart copy (exact): `The cart is empty. Tap a menu item to add it, or press and hold to choose options.`

- [ ] **Step 1: Write the failing hook tests** in `use-long-press.test.tsx` (fake timers; a test component renders `<button {...handlers} onClick={onClick}>`; dispatch with `fireEvent.pointerDown(el, { button: 0, clientX: 0, clientY: 0 })` and `act(() => vi.advanceTimersByTime(n))`):
  - `fires after 500ms and swallows the click that follows`: onLongPress called once at 500ms, not at 499ms; after `pointerUp` + `click`, onClick not called.
  - `lets a release before 500ms through as a normal click`.
  - `cancels when the pointer moves more than 10px, not within 10px`: move to (11,0) at 200ms → not fired at 600ms; a fresh press moving to (6,8) (=10px) → fired.
  - `cancels on pointercancel` (scroll takeover) and `on pointerleave`.
  - `lets the next tap through after a swallowed click`.
  - `prevents the context menu while enabled`: `fireEvent.contextMenu(el)` returns `false`.
  - `ignores non-primary buttons and does nothing when disabled`.
- [ ] **Step 2: Write the failing workspace tests** in `pos-modals.test.tsx` with a local `longPress(el)` helper (pointerDown, advance 500ms, pointerUp, click):
  - `opens the variant modal on press and hold without adding the item`: hold Caffe Latte → dialog open; the cart still shows the new empty-cart copy; the `Add to cart` button class contains `bg-[var(--color-ink)]`; choose Soy Milk, click `Add to cart` → one row with "Soy Milk" (three actions: hold, option, Add).
  - `adds nothing when holding a menu without variants`: hold Roti Bakar → no dialog, cart empty.
- [ ] **Step 3: Run** `npx vitest run tests/client/use-long-press.test.tsx tests/client/pos-modals.test.tsx` → FAIL.
- [ ] **Step 4: Implement** the hook, wire it in `ProductCard`, `CatalogPanel` and `PosWorkspace`, and change the empty-cart copy. Update any test that asserts the old copy.
- [ ] **Step 5: Run** the two files, then the full suite → PASS.
- [ ] **Step 6: Commit** `feat(pos): press and hold a menu card to choose its options`.

---

### Task 5: Top bar and rail

**Files:**
- Create: `src/client/features/pos/PosTopBar.tsx`, `src/client/features/pos/PosRail.tsx`
- Modify: `PosPage.tsx` (header 1251-1356, root layout 1244-1250, drawer trigger), `CatalogPanel.tsx` (remove the search row and its props)
- Test: `tests/client/pos-screen.test.tsx`, plus scoping fixes in `pos-modals.test.tsx` and `print-queue.test.ts`

**Interfaces:**
- Produces:
  - `PosTopBar(props: { outletName: string; cashierName: string; shiftOpen: boolean; searchQuery: string; onSearchChange: (v: string) => void; qrQueueCount: number; qrDrawerOpen: boolean; qrTriggerRef: RefObject<HTMLButtonElement | null>; onOpenQrQueue: () => void; isOnline: boolean; pendingOfflineCount: number; syncingOutbox: boolean; onOpenOfflineQueue: () => void; navOpen: boolean; navTriggerRef: RefObject<HTMLButtonElement | null>; onOpenNav: () => void; onSwitchCashier: () => void })`
  - `cashierInitials(name: string): string` exported from `PosTopBar.tsx`: first letter of the first two whitespace-separated words, uppercased; `'?'` when empty.
  - `PosRail(props: { isOwner: boolean; pendingOfflineCount: number; onOpenDrafts: () => void; onOpenHistory: () => void; onOpenShift: () => void; onOpenOffline: () => void; onOpenPrinter: () => void; onLogout?: () => void })`
  - `CatalogPanel` loses `searchQuery` and `onSearchChange`.

Decisions:
- Root layout at `lg`: `PosRail` (76px) | column with `PosTopBar` above `CatalogPanel` | `CartPanel`. The ☰ button gets `lg:hidden`; the rail is `hidden lg:flex`.
- Top bar (one row, `h-14`, `flex-nowrap` at `lg`): ☰; outlet name 17px/700 truncated with the line `{cashierName} · Shift open` under it in `--color-text-muted` (a closed shift shows `Shift closed` in `--color-warning-text`); the search input (same `id="pos-search"`, label `Search menu or scan a barcode`, placeholder `Search menu…` in `placeholder:text-[var(--color-text-muted)]`, clear button unchanged); the "Incoming QR (n)" button; the online pill (behavior and labels unchanged); a 48px round initials button on soft fill named `Switch cashier ({cashierName})` that opens the switch-cashier flow. Below `lg`, the search may wrap to its own full-width row (spec §8).
- Rail (`<nav aria-label="Cashier rail">`, 76px, items `min-h-[56px]` stacked icon 22px + 12px label): Cashier (`aria-current="page"`, role-4 styling), Drafts (Saved drafts until Part 3), History, Shift, Offline (with a count badge when > 0; aria-label `Offline orders ({n})` then), KDS (`Link` `/kds`), Admin (`Link` `/admin/inventory`, OWNER only). Bottom group: Printer, Sign out (crimson destructive styling with the `SignOut` icon, only when `onLogout`). The rail opens the same modals the drawer opens. The drawer keeps its current labels, so rail and drawer names differ except "Sign out".
- The search keeps barcode-scanner behavior; `useBarcodeScanner` already ignores focused inputs.

- [ ] **Step 1: Write the failing tests** in `pos-screen.test.tsx`:
  - `renders the rail with labeled items, the active Cashier marker and owner-only Admin`: `getByRole('navigation', { name: 'Cashier rail' })` has class `hidden` and `lg:flex`; `Cashier` has `aria-current="page"` and classes `bg-[var(--color-surface-active)]`, `text-[var(--color-accent)]`; every rail button and link class contains `min-h-[56px]`; no `Admin` link for a CASHIER user; present for OWNER.
  - `opens History, Shift, Offline, Drafts and Printer from the rail`: each click shows its dialog (titles as the drawer path shows today).
  - `moves search into the top bar and names the initials button after the cashier`: `within(getByRole('banner')).getByLabelText('Search menu or scan a barcode')` exists and `getByRole('main')` contains no searchbox; button `Switch cashier (Sari Dewi)` shows `SD` and opens the `Switch cashier` dialog; the shift line class contains `text-[var(--color-text-muted)]`; with no active shift, `Shift closed` has `text-[var(--color-warning-text)]`.
  - `cashierInitials`: `'Sari Dewi'` → `'SD'`, `'budi'` → `'B'`, `'  '` → `'?'`.
  - `hides the ☰ trigger from lg up`: the `Open navigation menu` button class contains `lg:hidden`.
- [ ] **Step 2: Run** `npx vitest run tests/client/pos-screen.test.tsx` → FAIL.
- [ ] **Step 3: Implement** both components and the new root layout; delete the old header markup and the search row from `CatalogPanel`. Keep `DRAWER_ITEM_CLASS` and the drawer as they are.
- [ ] **Step 4: Fix ambiguous queries.** jsdom renders the rail and the open drawer together. Tests that open the drawer (`pos-screen` ~297, ~504, ~524, ~843; `pos-modals` ~1390; `print-queue` ~1046) query inside `within(getByRole('dialog', { name: 'Cashier navigation menu' }))` where a name exists in both. The header single-row test (~702) asserts on `PosTopBar`'s header instead.
- [ ] **Step 5: Run** the full suite → PASS.
- [ ] **Step 6: Commit** `feat(pos): labeled rail and one-row top bar with search`.

---

### Task 6: Cart header, customer fields, item rows and the coupon field

**Files:**
- Modify: `src/client/features/pos/CartPanel.tsx`, `PosPage.tsx` (CartPanel props ~1389-1499)
- Modify: `tests/client/helpers/themeGuards.ts` (field exemption)
- Test: `tests/client/pos-screen.test.tsx`, `tests/client/pos-modals.test.tsx`, `tests/client/theme-guards-helper.test.tsx`

**Interfaces:**
- Consumes: Task 3 `StationPlaceholderIcon`.
- Produces (CartPanel props): add `imageUrlByProductId: ReadonlyMap<string, string | null>` and `onRemoveCoupon: () => void`; remove `onOpenDrafts` (drafts live in the rail and the drawer). Task 7 adds the tile props.

Decisions (spec §6.4 "Keranjang"):
- Order top to bottom: header; order-type segment (unchanged, with the Delivery channel select and order-number input); customer block; scrollable item list (with the existing "Scroll to see more items" cue); a non-scrolling bottom area holding the coupon field, (Task 7 tiles), the breakdown and Pay.
- Header: `<h2>` `New order`/`Active draft`, then `{countLabel(totalQty, 'item')}` in `--color-text-muted` (keep `aria-live="polite"`), a secondary `Save` button (FloppyDisk icon, `Saving...` while saving, disabled when the cart is empty), and the ⋯ menu with `Order note`, `Table QR`, `Clear cart` (drafts removed from it).
- Customer block: Dine in shows two field buttons side by side, `Name / queue no.` (User icon) and the table field (`Choose table` when empty, the table label when set, warning state with the Warning icon when `tableRequired`); Takeaway shows only the name field; Delivery is unchanged. A field button looks like a text input: `data-input-field` attribute, `border border-[var(--color-border-input)] bg-[var(--color-surface)] rounded-[var(--radius-md)] min-h-[48px]`, empty text in `--color-text-muted`, a value in ink. The warning state uses the warning border and background.
- Item row: 48px thumbnail (`rounded-[var(--radius-thumb)]`, `<img alt="">` from `imageUrlByProductId`, else `StationPlaceholderIcon` on soft fill); name 14px/600 max 2 lines; variant summary (`describeCartItemDetail`) in `--color-text-secondary`; a note chip (`Note: …`, pill, soft fill, 12px) when present; line price 15px/700 ink; a ghost ✎ button named `Edit {name}` (48×48); the pill stepper (unchanged, trash at qty 1). Row arrangement is the builder's call within these sizes. Default: thumbnail | text block | price on the first line, ✎ and stepper right-aligned on a second line.
- Coupon field: a field button (same field styling) reading `Coupon code` (muted) with the Tag icon, opening the coupon modal. When applied, it shows a chip with the code and a ghost remove button `Remove coupon {code}` (non-danger: removing a coupon deletes no data). When the coupon is below its minimum, the field shows the warning state and the existing warning text stays.
- The old three-button footer row (Coupon / Save / Table QR) is removed.

- [ ] **Step 1: Write the failing tests.**
  - `theme-guards-helper.test.tsx`: `exempts buttons drawn as text fields`: a `<button data-input-field class="border border-[var(--color-border-input)]">` passes `expectNoBorderedControls`; the same button without the attribute still fails.
  - `pos-screen.test.tsx`:
    - `puts Save and the order menu in the cart header`: `Save` is inside the header region next to `New order`; the `Order options` menu lists `Order note`, `Table QR`, `Clear cart` and not `Saved drafts`; the count text has class `text-[var(--color-text-muted)]`.
    - `draws the name and table as input-style fields with a warning when a table is needed`: the `Name / queue no.` and `Choose table` buttons carry `data-input-field` and `border-[var(--color-border-input)]`; after adding an item with tables configured, the table field has `bg-[var(--color-warning-bg)]`; `expectNoBorderedControls(document.body)` passes.
    - `shows a 48px thumbnail, keeps the variant summary in secondary text, and falls back to the station icon`: a product with `imageUrl` renders an `img` inside the row; a custom item and a product without `imageUrl` render no `img` in their rows; the variant summary class contains `text-[var(--color-text-secondary)]` and not `text-muted`.
    - `applies and removes a coupon from the coupon field`: open the field, apply a valid coupon, the chip shows the code, `Remove coupon {code}` has no destructive classes and clears it.
  - Update existing tests that used the footer buttons (`Coupon` at pos-modals ~1695/~1758 and pos-screen ~396/~608 → the coupon field's accessible name; `Customer` → `Name / queue no.`; `Table QR` → via `Order options`).
- [ ] **Step 2: Run** `npx vitest run tests/client` → the new tests FAIL.
- [ ] **Step 3: Implement** the guard exemption (skip elements with `data-input-field`, document it in the helper's comment), the CartPanel layout, and the new props from `PosWorkspace` (`imageUrlByProductId` built with `useMemo` from `productsById`; `onRemoveCoupon={() => setAppliedCoupon(null)}`).
- [ ] **Step 4: Run** the full suite → PASS.
- [ ] **Step 5: Commit** `feat(pos): cart header, input-style customer and coupon fields, rows with thumbnails`.

---

### Task 7: Payment tiles and Pay with the chosen method

**Files:**
- Create: `src/client/features/pos/PaymentMethodTiles.tsx`
- Modify: `CheckoutModal.tsx` (exports, `initialMethod`), `CartPanel.tsx` (bottom area), `PosPage.tsx` (state, effects, CheckoutModal and `onOpenCheckout` context)
- Test: `tests/client/pos-modals.test.tsx`

**Interfaces:**
- Produces from `CheckoutModal.tsx`:
  - `export const OFFLINE_BLOCKED_METHODS: ReadonlySet<PaymentMethod>` (existing set, now exported)
  - `export function listPaymentMethods(orderType: OrderType, deliveryChannel?: DeliveryChannelCode | null): PaymentMethod[]` (the modal's current `availableMethods` logic, which the modal now calls)
  - `export function resolveDefaultPaymentMethod(orderType: OrderType, deliveryChannel?: DeliveryChannelCode | null): PaymentMethod` (`resolveDefaultSettlementMethod(...) ?? 'CASH'`)
  - prop `initialMethod?: PaymentMethod | null`: on open, the modal selects `initialMethod ?? resolveDefaultPaymentMethod(...)`; the existing offline fallback to Cash still applies.
- Produces `PaymentMethodTiles(props: { methods: PaymentMethod[]; selected: PaymentMethod; defaultMethod: PaymentMethod; isOnline: boolean; onSelect: (m: PaymentMethod) => void })`.
- CartPanel props: `paymentMethods`, `selectedPaymentMethod`, `defaultPaymentMethod`, `isOnline`, `onSelectPaymentMethod`.
- `onOpenCheckout` context gains `paymentMethod: PaymentMethod`.

Decisions (spec §6.4 "Tile metode bayar", §8 leaves More to the builder, decided here):
- Display order: `defaultMethod` first, then the rest in `listPaymentMethods` order. With ≤ 4 methods all show (4 columns); with more, the first 3 show plus a `More` tile.
- Tile: `<button aria-pressed>` inside `role="group" aria-label="Payment method"`, min height 56px, icon (same icons as the modal) and a short label: Cash, QRIS, Card, Transfer, GoFood, GrabFood, ShopeeFood. Selected: `border-2 border-[var(--color-accent)] bg-[var(--color-surface-active)]`; unselected: `border-2 border-transparent bg-[var(--color-surface-subtle)]`. Offline-blocked methods are `disabled` with a second line `Online only` in `--color-warning-text`.
- `More` tile: `aria-haspopup="menu"`, `aria-expanded`; opens a `role="menu"` of the hidden methods as `menuitemradio` with `aria-checked` (offline-blocked ones disabled); Escape and outside click close it (same pattern as the cart ⋯ menu). When the selected method is one of the hidden ones, the More tile shows that method's short label with the selected styling.
- `PosWorkspace` holds `paymentMethod` state, initialised to `resolveDefaultPaymentMethod(orderType, deliveryChannel)`; it resets to that default whenever `orderType` or `deliveryChannel` changes and after a completed checkout or a cleared cart; while offline, an offline-blocked selection falls back to `CASH`. `CheckoutModal` receives `initialMethod={paymentMethod}`.
- Bottom area order: coupon field, tiles, breakdown (Subtotal, Discount, Service, PB1, Total), Pay. Pay's label and the table-first behavior are unchanged.

- [ ] **Step 1: Write the failing tests** in `pos-modals.test.tsx`:
  - `opens CheckoutModal on the initial method`: render `CheckoutModal` with `initialMethod="CARD"` → the Card method is `aria-pressed="true"` and the reference-number field shows; with `initialMethod="QRIS_POS"` and `isOnline={false}` → Cash is pressed.
  - `shows four payment tiles with Cash selected and passes the choice to Pay`: workspace online, Takeaway, one item: tiles Cash, QRIS, Card, Transfer; Cash pressed; click QRIS, then Pay → the checkout dialog's Static QRIS method is pressed.
  - `puts the channel settlement first for GoFood and hides the rest behind More`: Delivery + GoFood → first tile GoFood pressed, then Cash, QRIS, More; open More → Card, Transfer, GrabFood, ShopeeFood; choose Card → the More tile reads Card and is pressed.
  - `blocks QRIS and Transfer offline and falls back to Cash`: select QRIS online, rerender with `isOnlineOverride={false}` → QRIS disabled with `Online only`, Cash pressed.
  - `resets the tile to the default after payment`: after the existing offline cash checkout completes, Cash is pressed again.
- [ ] **Step 2: Run** `npx vitest run tests/client/pos-modals.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the exports and prop in `CheckoutModal`, `PaymentMethodTiles`, the CartPanel bottom area and the workspace state.
- [ ] **Step 4: Run** the full suite → PASS (existing CheckoutModal tests must pass unchanged).
- [ ] **Step 5: Commit** `feat(pos): payment method tiles in the cart that preselect the checkout method`.

---

### Task 8: Update design.md

**Files:**
- Modify: `design.md` (§3.1 sketch, §3.2 A–E, §4 microcopy, §5.1 tokens, §6.2 bans, §7 checklist). Prose stays Indonesian, no em dash.

- [ ] **Step 1: Replace the §3.1 sketch** with the spec §6.4 sketch (rail 76px | catalog | cart) and its height budget, and rename the section to the rail layout.
- [ ] **Step 2: Rewrite §3.2 A–E** to match Tasks 3–7: top bar (with the initials button and search), rail (items, active marker, below `lg` the ☰ drawer), category chips and the section heading, the product card (photo, name, price, Iced/Hot tag, decorative +, tap-to-add, press-and-hold 500ms with its cancel rules, the ✎ path for keyboard and screen readers), and the cart (header, customer fields drawn as inputs with `data-input-field`, item rows, coupon field with a non-danger remove, payment tiles with More, Pay).
- [ ] **Step 3: Add `--color-text-muted`** to the §5.1 token table with its measured ratios, the allowed and forbidden uses from Global Constraints, and the note that `theme-tokens.test.ts` keeps it between 2.5:1 and 4.5:1 on canvas on purpose.
- [ ] **Step 4: Update §6.2 and §7**: ban pale text on names, prices, totals, button labels, the Iced/Hot tag and the cart variant summary; add checklist lines for 8 visible cards at 1280×800, 48px targets, the temperature tag mapping, and the empty-cart hint copy.
- [ ] **Step 5: Run** `git grep -n "—" -- design.md` → no output. Commit `docs(design): cashier rail layout, tap-to-add and the pale text token`.

---

### Task 9: Verification gate

**Files:**
- Create (scratchpad, not committed): `C:\Users\PT-BKS\AppData\Local\Temp\claude\s\032011512592\scratchpad\redesign\part2a_shots.py`; output `…\scratchpad\redesign\part2a\*.png` and `report.json`. Reuse `…\scratchpad\redesign\part1_shots.py` if it still exists.

- [ ] **Step 1: Run tsc and the full suite** (Global Constraints commands) → tsc 0, all files green.
- [ ] **Step 2: Screens.** Log in at `/login` as `sari@rindang.demo` / `rindang123`. Capture `/pos` at 1280×800 (empty cart; 3 items including a variant item; the More menu open on Delivery; the variant modal open from a hold), 1920×865 (3 items), and 1024×768 (below `lg`: no rail, ☰ visible, drawer open). Record per shot: horizontal overflow, clipped text other than 2-line name clamps, console errors; at 1280×800 also the number of product cards fully inside the viewport, the y of the first card, the number of grid columns, and every visible button, link or tab in the rail, top bar and cart whose height or width is under 48px.
- [ ] **Step 3: Flows in the real browser** (Playwright, 1280×800), each recorded pass or fail: tap a plain menu (adds); tap Es Kopi Susu (adds with Dingin, tag reads Iced); hold Es Kopi Susu 600ms with `page.mouse.down/up` (modal opens, nothing added), choose Panas, Add; tap the same card twice (qty 2 on the default line); change qty with the stepper and the numpad, remove the last unit and use Undo; pick a table and enter a customer name; apply coupon `HEMAT10`, then remove it; pay Cash; pay QRIS (online); Save a draft, clear, resume it from the rail's Drafts; Delivery + GoFood (settlement tile first) and pay; go offline (`context.set_offline(True)`): QRIS/Transfer tiles disabled, Cash checkout queues `#OFF-…`, back online syncs. Count the taps for "add 1 plain item then pay cash" and "add 1 defaulted variant item then pay cash": neither may exceed today's (plain: card, Pay, Complete payment = 3; defaulted variant: was 4, now 3).
- [ ] **Step 4: Check.** Pass means zero overflow, no console errors, ≥ 8 fully visible cards and 4 columns at 1280×800, no undersized target, every flow passing, and (by eye) terracotta only in the six roles and pale text only in the allowed places. Fix any failure in the owning task's files, rerun Steps 1–4, commit as `fix(pos): …`.
- [ ] **Step 5: Report** to the owner in Indonesian: test counts, the screenshot folder path, the pass/fail table, tap counts, and anything parked for 2b or Part 3.
