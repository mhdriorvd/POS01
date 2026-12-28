# Option Tiles + Checklist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Choose-one option groups become large tiles without a price, choose-many groups become checklist rows with `+Rp…`, and the cashier popup and the QR product popup share one option component and one bottom bar (qty stepper + add button). Demo option names change to English.

**Architecture:** Two new presentational components in `src/client/components/ui/`: `OptionGroup` (tiles or checklist, hint, a11y) and `OptionsFooter` (stepper + submit). Each screen keeps its own state and maps its DTOs to the shared props: the cashier through `useVariantComboForm`, the QR menu through its local state in `QrMenuPage`. The seed change only renames groups and options.

**Tech Stack:** React 19, TypeScript, Tailwind 4 (CSS tokens, container queries), Phosphor icons, Vitest + Testing Library (jsdom), node:sqlite seed.

**Spec:** `docs/superpowers/specs/2026-12-29-pos01-options-tiles-checklist-design.md`

**Base branch:** `pos01-brand-azhariv` (the spec says so). Work on a new branch `pos01-options-tiles` from it.

## Global Constraints

- All UI copy is English. Money uses id-ID format through `formatRupiah` (`Rp6.000`).
- Hints, exactly:
  - `Select 1` (required, choose-one)
  - `Optional · Select 1` (optional, choose-one)
  - `Choose at least 1` (required, choose-many)
  - `Optional · Choose any` (optional, choose-many)
- Other copy, exactly: `Sold out`, `Notes`, `Add to cart • Rp…`, `Save changes • Rp…`, `Choose <group> first`.
- Choose-one tiles never show a price delta, whatever the value. Choose-many rows show `+Rp…`, or `-Rp…` for a negative delta, and nothing for 0.
- The total on the button still includes every picked delta.
- Colors come from tokens only, never raw hex:
  - selected border `--color-ink`
  - selected fill `--color-surface-active`
  - unselected fill `--color-surface-subtle`
- Sizes: tile `min-h-[56px]`, 2px border. Checklist row `min-h-[52px]`. Stepper buttons `min-h-[48px] min-w-[48px]`.
- Tiles share a row equally, at most 3 per row.
- A11y:
  - Required choose-one: `role="radiogroup"` + `role="radio"`/`aria-checked`, one roving tab stop, and arrow keys move and pick, skipping sold-out options and wrapping at the ends.
  - Optional choose-one: `role="group"` + `aria-pressed` buttons.
  - Choose-many: `role="group"` + buttons with `role="checkbox"`/`aria-checked`.
  - Every group is labelled by its name (`aria-labelledby`) and described by its hint (`aria-describedby`).
- No new dependencies. No DB schema, API, pricing or recipe changes. No admin CMS changes.
- Do not change product names, categories or descriptions in the seed. Do not touch `data/pos01.db`.
- Never stage `docs/screenshots/`, `.superpowers/` or `data/`.
- Run tests with one worker: `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 <file>`. Type check: `npx tsc --noEmit -p .`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Picking a choose-one option with a delta (`Oat milk` +8.000, `Large` +6.000) hides the delta on the tile, but the button total still rises by that amount. Tested in Tasks 3 and 5.
2. A required group whose options are all sold out: every tile is disabled, no tile is a tab stop, nothing crashes, and the existing validation message or `Choose <group> first` still blocks adding. Tested in Task 1 (component) and Task 5 (QR).
3. Price deltas in choose-many rows: a negative delta shows `-Rp2.000`, and a zero delta shows no amount at all. Tested in Task 1.
4. Option count vs. columns: 1 option gives 1 column, 2 give 2, 3 give 3, and 5 options still give 3 columns and wrap. Tested in Task 1.
5. Cashier edit mode: the quantity in the footer stepper still follows the cart line while the popup is open, and Save changes keeps it. Tested in Task 3, by moving the existing tests to the footer.

---

### Task 1: `OptionGroup` shared component

**Files:**
- Create: `src/client/components/ui/OptionGroup.tsx`
- Test: `tests/client/option-group.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export interface OptionItem { id: string; name: string; priceDeltaRp: number; unavailable: boolean }
  export interface OptionGroupProps {
    name: string;
    isRequired: boolean;
    isMultiSelect: boolean;
    options: OptionItem[];
    selectedIds: readonly string[];
    onToggle: (optionId: string) => void;
  }
  export function OptionGroup(props: OptionGroupProps): JSX.Element
  export function optionGroupHint(isRequired: boolean, isMultiSelect: boolean): string
  export function formatPriceDelta(priceDeltaRp: number): string | null
  /** Drops variants with isActive === false, sorts by sortOrder then name ('id-ID'),
   *  marks unavailable = !isAvailable || unavailableIds.has(id). */
  export function toOptionItems(
    variants: ReadonlyArray<{ id: string; name: string; priceDeltaRp: number; sortOrder: number; isAvailable: boolean; isActive?: boolean }>,
    unavailableIds: ReadonlySet<string>,
  ): OptionItem[]
  ```

- [ ] **Step 1: Write the failing tests** in `tests/client/option-group.test.tsx`. Use a small helper that renders `<OptionGroup>` with given props and `vi.fn()` for `onToggle`.
  - `optionGroupHint returns the four hints`: `(true,false)→'Select 1'`, `(false,false)→'Optional · Select 1'`, `(true,true)→'Choose at least 1'`, `(false,true)→'Optional · Choose any'`.
  - `formatPriceDelta`: `6000→'+Rp6.000'`, `-2000→'-Rp2.000'`, `0→null`.
  - `toOptionItems drops inactive, sorts, and marks unavailable`. Input order `[B sort 2, A sort 1, C inactive, D sort 3 isAvailable false, E sort 4 in unavailableIds]` gives ids `['A','B','D','E']`, with `unavailable` `[false,false,true,true]`.
  - `required choose-one renders radio tiles without prices`. Use options `Dairy milk` 0 and `Oat milk` 8000 with `selectedIds ['dairy']`:
    - `getByRole('radiogroup', { name: 'Milk' })` exists and has the accessible description `Select 1`.
    - Both radios have class `min-h-[56px]` and `border-2`.
    - `queryByText(/Rp/)` is null.
    - The checked radio has `aria-checked="true"`, `tabindex="0"`, and classes `border-[var(--color-ink)]`, `bg-[var(--color-surface-active)]` and `font-bold`.
    - The other radio has `border-transparent`, `bg-[var(--color-surface-subtle)]` and `tabindex="-1"`.
  - `arrow keys move and pick, skipping sold out and wrapping`. Three options, the middle one unavailable, the first one selected. ArrowRight on the first calls `onToggle('third')`. Rerender with `third` selected, then ArrowDown on the third calls `onToggle('first')`.
  - `optional choose-one uses aria-pressed buttons`: `getByRole('group', { name: 'Sweetness' })` has the description `Optional · Select 1`. Its buttons carry `aria-pressed`, and there are no radios. Clicking the selected one calls `onToggle` with its id.
  - `choose-many renders checklist rows with deltas`. Options `Extra shot` 6000, `Less ice` 0 and `Discount` -2000, with `selectedIds ['shot']`:
    - `getByRole('group', { name: 'Add-ons' })` has the description `Optional · Choose any`.
    - `getAllByRole('checkbox')` has length 3, each with `min-h-[52px]`.
    - `Extra shot` has `aria-checked="true"`, text `+Rp6.000` and `font-bold` on its name.
    - `Less ice` has no `Rp` text. `Discount` shows `-Rp2.000`.
    - Clicking `Less ice` calls `onToggle('ice')`.
  - `sold out options are disabled and labelled`. In both layouts, an unavailable option is `disabled`, shows `Sold out`, is never `aria-checked="true"` even if its id is in `selectedIds`, and its row shows no price.
  - `all sold out required group has no tab stop`. Every radio is disabled, and none has `tabindex="0"`.
  - `tiles use at most three columns`. The tile container has class `grid-cols-1` for 1 option, `grid-cols-2` for 2, `grid-cols-3` for 3, and `grid-cols-3` for 5.
  - `no bordered controls`: call `expectNoBorderedControls(container)` from `tests/client/helpers/themeGuards.ts` on each layout.

- [ ] **Step 2: Run them to confirm they fail.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/client/option-group.test.tsx`. Expected: FAIL, because the module is not found.

- [ ] **Step 3: Implement `OptionGroup.tsx`.**
  - Port the radiogroup roving and arrow logic from `VariantGroupPills` (`src/client/features/pos/VariantComboForm.tsx:408-508`, `ARROW_STEPS`).
  - Use literal `grid-cols-1|2|3` class names picked from `Math.min(options.length, 3)`, so Tailwind sees them.
  - Header row: the group name on the left (`id` for `aria-labelledby`), and the hint on the right (`text-[0.8125rem]`, `--color-text-secondary`, `id` for `aria-describedby`).
  - Checklist rows: a check box drawn with a `span` (selected: `bg-[var(--color-ink)]` with a white Phosphor `Check`), then the name, then the delta or `Sold out` on the right. Rows are separated by `divide-y divide-[var(--color-border-divider)]` on the container.
  - The `Sold out` badge keeps the existing style: `--color-scrim-solid`, `--color-on-ink`, `text-[0.8125rem] font-bold`.

- [ ] **Step 4: Run the tests to confirm they pass.** Use the same command as Step 2, then `npx tsc --noEmit -p .`. Expected: all pass, with no type errors.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/client/components/ui/OptionGroup.tsx tests/client/option-group.test.tsx
  git commit -m "feat(options): shared option group with tiles and checklist"
  ```

### Task 2: `OptionsFooter` shared component

**Files:**
- Create: `src/client/components/ui/OptionsFooter.tsx`
- Test: `tests/client/options-footer.test.tsx`

**Interfaces:**
- Consumes: `Button` and `ButtonVariant` from `src/client/components/ui/Button.tsx`.
- Produces:
  ```ts
  export interface OptionsFooterProps {
    qty: number;
    onQtyChange: (next: number) => void;
    max?: number;              // undefined = no upper limit
    label: string;             // full button text, e.g. 'Add to cart • Rp30.000'
    disabled?: boolean;
    onSubmit: () => void;
    buttonVariant: ButtonVariant;
    alert?: ReactNode;         // rendered above the row (cashier validation message)
  }
  export function OptionsFooter(props: OptionsFooterProps): JSX.Element
  ```

- [ ] **Step 1: Write the failing tests.**
  - `renders a quantity stepper and the submit button in one row`:
    - `getByRole('group', { name: 'Quantity' })` contains `Decrease quantity`, the qty text and `Increase quantity`.
    - Both stepper buttons have `min-h-[48px]` and `min-w-[48px]`.
    - The button is named by `label`, and its row container also holds the stepper group.
  - `decrease is disabled at 1, increase calls onQtyChange(qty + 1)`.
  - `increase is disabled at max`: `qty 999, max 999`. With no `max`, `qty 999` still enables increase.
  - `disabled blocks submit`: with `disabled`, clicking does not call `onSubmit`. Without it, clicking calls `onSubmit` once.
  - `shows the alert above the row`: an `alert` node renders before the stepper group in DOM order.
  - `the label may wrap`: the submit button's class contains neither `whitespace-nowrap` nor `truncate`.
  - `expectNoBorderedControls(container)`.

- [ ] **Step 2: Run them to confirm they fail.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/client/options-footer.test.tsx`. Expected: FAIL, because the module is not found.

- [ ] **Step 3: Implement `OptionsFooter.tsx`.** The stepper is a pill on `--color-surface-subtle` with Phosphor `Minus`/`Plus` and the qty in `aria-live="polite"` `tabular-nums`. The `Button` takes `flex-1` (`fullWidth` is not needed). If `Button` itself adds `whitespace-nowrap`, override it with `whitespace-normal` through `className`.

- [ ] **Step 4: Run the tests to confirm they pass**, plus `npx tsc --noEmit -p .`.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/client/components/ui/OptionsFooter.tsx tests/client/options-footer.test.tsx
  git commit -m "feat(options): shared footer with quantity stepper and add button"
  ```

### Task 3: Cashier popup uses the shared components

**Files:**
- Modify: `src/client/features/pos/VariantComboForm.tsx`:
  - Remove the `Amount` stepper at 522-556.
  - Replace `VariantGroupPills` at 381-508 with `OptionGroup`.
  - Retitle `Quick notes` to `Notes`.
- Modify: `src/client/features/pos/OptionsPanel.tsx`: the footer at 127-150 becomes `OptionsFooter`.
- Modify: `tests/client/pos-modals.test.tsx`: update the tests that asserted the old pills, `Amount`, `Required`/`Choose one`, solid-accent selection and `aria-pressed` multi-select.

**Interfaces:**
- Consumes:
  - From Task 1: `OptionGroup`, `toOptionItems`.
  - From Task 2: `OptionsFooter`.
  - Unchanged: `form.qty`, `form.setQty`, `form.parentSelections`, `form.toggleParentVariant(group, id)`, `form.comboVariantSelections`, `form.toggleComboVariant(productId, group, id)`, `form.validationErrors`, `form.canSubmit`, `form.buildResult()` and `form.itemTotalRp`.
- Produces: nothing new for later tasks.

- [ ] **Step 1: Update the tests first.** In `tests/client/pos-modals.test.tsx`, change the assertions to the new behaviour, then add the new tests:
  - Stepper lookups: `getByRole('group', { name: 'Amount' })` becomes `getByRole('group', { name: 'Quantity' })`, and the buttons `Decrease/Increase item quantity` become `Decrease quantity`/`Increase quantity`. This covers lines 1344, 1401-1406, 1686, 1722, 1736, 1758, 2187-2188 and 2279-2342. Those edit-mode tests must still pass unchanged otherwise (Review Focus 5).
  - The stepper group sits outside the scrolling body: `body.contains(quantityGroup) === false`, in the same row as `Add to cart • Rp28.000`.
  - The label rows at 1409-1414: `Pilihan Susu` now has the description `Select 1`, and `Topping` has `Optional · Choose any`. No `Required`, `Optional`, `Choose one` or `Multiple choice` text remains.
  - The pills block at 1416-1430 becomes:
    - The radios have `min-h-[56px]`, and `+Rp4.000` is **not** inside `Soy Milk`.
    - `Extra Shot` is `getByRole('checkbox', { name: /Extra Shot/i })` with text `+Rp5.000`.
    - The selected radio has `border-[var(--color-ink)]` and `bg-[var(--color-surface-active)]`. Replace the old `bg-[var(--color-accent)]` expectations at 1246-1251 and 1493-1500 the same way.
    - Multi-select uses `aria-checked` instead of `aria-pressed`.
  - New test, `a choose-one delta is hidden but still counted`: pick `Soy Milk` (+4.000), then expect the button `Add to cart • Rp32.000` (base Rp28.000) and no `+Rp4.000` text anywhere in the panel.
  - New test, `combo components use the same tiles`: with `sampleComboProduct`, a component's required choose-one group renders as a `radiogroup` whose radios have `min-h-[56px]`.
  - New test, `notes heading reads Notes`: `getByText('Notes')` exists, and `queryByText('Quick notes')` is null. The quick-note pills keep their current look and `aria-pressed`.

- [ ] **Step 2: Run them to confirm the changed tests fail.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/client/pos-modals.test.tsx`. Expected: FAIL on the updated and new assertions.

- [ ] **Step 3: Implement.**
  - In `VariantComboForm`, render each parent and combo-component group as follows:
    ```tsx
    <OptionGroup name={group.name} isRequired={group.isRequired} isMultiSelect={group.isMultiSelect}
      options={toOptionItems(group.variants, unavailable)} selectedIds={...}
      onToggle={(id) => form.toggleParentVariant(group, id)} />
    ```
  - Keep the `@xl:grid-cols-2` group grid and the group sort (`bySortOrderThenName`).
  - Delete `VariantGroupPills`, the `Amount` block and any helpers nothing uses any more. `pillTone` and `PILL_CLASS` stay for the quick notes.
  - Leave `useVariantComboForm` untouched.
  - In `OptionsPanel`, render this as the footer:
    ```tsx
    <OptionsFooter qty={form.qty} onQtyChange={form.setQty} max={999} buttonVariant="primary"
      label={`${actionLabel} • ${formatRupiah(form.itemTotalRp)}`} disabled={!form.canSubmit}
      onSubmit={...existing buildResult/onSave...} alert={validationError ? <existing alert div/> : undefined} />
    ```
  - Update the doc comments that mention `Amount` or pills.

- [ ] **Step 4: Run the tests to confirm they pass.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/client/pos-modals.test.tsx tests/client/pos-screen.test.tsx`, then `npx tsc --noEmit -p .`. Expected: all pass.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/client/features/pos/VariantComboForm.tsx src/client/features/pos/OptionsPanel.tsx tests/client/pos-modals.test.tsx
  git commit -m "feat(pos): option tiles, checklist and footer stepper in the cashier popup"
  ```

### Task 4: Cashier popup header shows the description

Kept separate so it can be reverted alone if it breaks the no-scroll goal (spec).

**Files:**
- Modify: `src/client/features/pos/OptionsPanel.tsx`: header at 98-112, under the price.
- Modify: `tests/client/pos-modals.test.tsx`.

**Interfaces:** Consumes `product.description` (already on `NormalizedPosProduct`).

- [ ] **Step 1: Write the failing tests.**
  - `shows the menu description under the name, two lines at most`: with a product whose `description` is `'Espresso with steamed milk'`, `within(panel).getByText('Espresso with steamed milk')` has classes `line-clamp-2` and `text-[var(--color-text-secondary)]`, and it sits in the header (outside the `.overflow-y-auto` body).
  - `no description, no paragraph`: with `description: ''`, the header has no extra `p` besides the price.

- [ ] **Step 2: Run them to confirm they fail.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/client/pos-modals.test.tsx -t "description"`.

- [ ] **Step 3: Implement.** Add a `p` with classes `mt-0.5 line-clamp-2 text-[0.8125rem] leading-snug text-[var(--color-text-secondary)]`, rendered only when `product.description.trim()` is not empty.

- [ ] **Step 4: Run the tests to confirm they pass**, plus `npx tsc --noEmit -p .`.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/client/features/pos/OptionsPanel.tsx tests/client/pos-modals.test.tsx
  git commit -m "feat(pos): menu description in the options popup header"
  ```

### Task 5: QR product popup uses the shared components

**Files:**
- Modify: `src/client/features/qr-menu/QrMenuPage.tsx`:
  - Remove `VariantGroupBlock` at 252-337 and `formatPriceDelta` at 212 if nothing else uses it.
  - Change the modal footer at 1534-1554.
  - Change the group and combo rendering at 1579-1620.
  - Retitle `Quick notes` to `Notes` at about 1622.
  - Remove the `Quantity` row at 1676-1700.
- Modify: `tests/client/qr-menu.test.tsx`.

**Interfaces:**
- Consumes:
  - From Task 1: `OptionGroup`, `toOptionItems`.
  - From Task 2: `OptionsFooter`.
  - Unchanged: `parentSelections`, `comboSelections`, `handleToggleParentVariant(group, id)`, `handleToggleComboVariant(productId, group, id)`, `itemQty`/`setItemQty`, `missingRequiredGroup` and `handleAddConfiguredItem`.

- [ ] **Step 1: Update the tests first.** In `tests/client/qr-menu.test.tsx`:
  - The theme test at 460-469 changes. The fixture's `Panas`/`Dingin` group is required choose-one, so use `getByRole('radio', { name: /Panas/i })` with `aria-checked="true"` after the click, plus the same ink/tint/`border-transparent` class checks. Keep the `Add to cart` accent and 44px checks.
  - New test, `quantity lives in the footer row`:
    - In the product dialog, `getByRole('group', { name: 'Quantity' })` and the `Add to cart` button share a parent row.
    - No `Quantity` text row remains in the body.
    - Clicking `Increase quantity` twice makes the button read `Add to cart • ` plus three times the unit price.
    - Increase is never disabled at high counts (QR has no max).
  - New test, `choose-one deltas are hidden but counted`: for a fixture option with a non-zero delta in a choose-one group, no `+Rp` text appears in the dialog, and picking it raises the button total by that delta.
  - New test, `required group still blocks adding`. With a required group that has nothing picked, or whose options are all sold out (Review Focus 2), the button reads `Choose <group> first` and is disabled.
  - New test, `notes heading reads Notes`.
  - New test, `combo includes uses the same tiles`. Only if `makeSampleMenu()` has a combo with `allowVariantSelection`. Otherwise extend the fixture with one: a component group renders as `radiogroup`.

- [ ] **Step 2: Run them to confirm they fail.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/client/qr-menu.test.tsx`.

- [ ] **Step 3: Implement.**
  - Groups (parent and combo):
    ```tsx
    <OptionGroup name={group.name} isRequired={group.isRequired} isMultiSelect={group.isMultiSelect}
      options={toOptionItems(group.variants, new Set(product.unavailableVariantIds))}
      selectedIds={...} onToggle={(id) => handleToggle…(…, group, id)} />
    ```
  - Keep the server's group order; do not sort the groups.
  - Footer:
    ```tsx
    <OptionsFooter qty={itemQty} onQtyChange={setItemQty} buttonVariant="pay"
      label={missingRequiredGroup ? `Choose ${missingRequiredGroup} first` : `Add to cart • ${formatRupiah(calculateLineTotalRp(...))}`}
      disabled={!menu?.isOpen || Boolean(missingRequiredGroup)} onSubmit={handleAddConfiguredItem} />
    ```
    Keep no `max`.

- [ ] **Step 4: Run the tests to confirm they pass.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/client/qr-menu.test.tsx tests/client/kds-and-qr-drawer.test.tsx`, then `npx tsc --noEmit -p .`.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/client/features/qr-menu/QrMenuPage.tsx tests/client/qr-menu.test.tsx
  git commit -m "feat(qr-menu): option tiles, checklist and footer stepper in the product popup"
  ```

### Task 6: English option names in the demo seed

**Files:**
- Modify: `src/server/db/demoSeed.ts`: the group builders at 313-438.
- Test: `tests/server/demo-seed.test.ts`.

**Interfaces:** None for other tasks. `resolveTemperatureTag` (`src/client/features/pos/posCatalog.ts:369`) already maps `Temperature`/`Iced`/`Hot`.

- [ ] **Step 1: Write the failing tests** in `tests/server/demo-seed.test.ts`, using the existing `seededDb()`:
  - `option groups and options are in English`. Query `variant_groups` and `variants` joined to `products`:
    - `Caffe Latte` groups by sort order: `['Temperature','Size','Milk','Add-ons']`.
    - `Temperature` options: `['Iced','Hot']`, with `Iced` as default.
    - `Milk` options: `['Dairy milk','Oat milk']`.
    - `Add-ons` options: `['Extra shot']`.
    - `Es Kopi Susu Gula Aren` has `Sweetness` options `['Normal','Less sweet','No sugar']`.
    - Some product has `Spice level` with `['Not spicy','Medium','Spicy']`.
    - Some product has `Spice level` with `['Level 1','Level 3','Level 5']`.
    - Some product has `Add-ons` containing `Grated cheese`, and one has `Fried egg`.
    - Some product has `Seasoning` with `['Original','Balado','Cheese']`.
    - `Shot` keeps `['Single','Double']`.
  - `no Indonesian option names remain`: no group or variant name is in `['Suhu','Dingin','Panas','Ukuran','Tingkat Manis','Kurang Manis','Tanpa Gula','Pilihan Susu','Susu Sapi','Susu Oat','Tambahan','Level Pedas','Tidak Pedas','Sedang','Pedas','Telur Ceplok','Keju Parut','Bumbu','Keju']`.
  - Prices and defaults are unchanged: `Large` +6000, `Oat milk` +8000, `Extra shot` +6000, `Level 5` +2000, `Balado` +2000, `Cheese` +4000, `Double` +6000.

- [ ] **Step 2: Run them to confirm they fail.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/server/demo-seed.test.ts`.

- [ ] **Step 3: Implement.** Rename only the `name` strings, using the table in the spec. Builder identifiers like `suhu` and `ukuran` may stay or be renamed. Then run `git grep -n "Suhu\|Pilihan Susu\|Tambahan\|Level Pedas\|Bumbu" -- src tests` and fix any other place that relied on the seeded names. Test fixtures with their own data may keep Indonesian names.

- [ ] **Step 4: Run the tests to confirm they pass.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 tests/server/demo-seed.test.ts tests/client/pos-catalog.test.ts`, then `npx tsc --noEmit -p .`.

- [ ] **Step 5: Commit.**
  ```bash
  git add src/server/db/demoSeed.ts tests/server/demo-seed.test.ts
  git commit -m "feat(demo): English option group and option names"
  ```

### Task 7: design.md, full suite and browser check

**Files:**
- Modify: `design.md`, §Options popup at lines 225-227 and 235.

- [ ] **Step 1: Update `design.md`.**
  - Line 225: the stepper moves to the footer, the header gains the description, and `Quick notes` becomes `Notes`.
  - Line 226: describe tiles (no price, ink border + tint + bold), the checklist rows, and the four hints.
  - Line 227: choose-many now uses `role="checkbox"`, and the same component serves the QR popup.
  - Write it in Indonesian, matching the file.

- [ ] **Step 2: Run the full suite.** Run `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 2>&1 | Select-String -Pattern "Test Files|Tests  |FAIL"` and `npx tsc --noEmit -p .`. Expected: no FAIL, 0 type errors.

- [ ] **Step 3: Browser check.** Use Python Playwright, run as `python script.py`, against the running dev servers (Vite 5173, API 3001). Mock the API with `page.route` if logging in is not possible. Do not create orders or change data.
  - **Cashier, 1280×800 and 1024×768:** open `Caffe Latte` (4 groups). The popup body's `scrollHeight <= clientHeight`, so there is no scroll. There is no horizontal overflow. The stepper and `Add to cart` sit in one row.
  - **QR, 390×844:** open a drink. Tiles sit 3 per row at most, the footer row is visible, and there is no horizontal overflow.
  - Save screenshots to the scratchpad, not the repo.
  - If the cashier popup scrolls because of Task 4, record that in the ledger and revert Task 4's commit (spec).

- [ ] **Step 4: Commit.**
  ```bash
  git add design.md
  git commit -m "docs(design): option tiles, checklist and shared footer"
  ```
