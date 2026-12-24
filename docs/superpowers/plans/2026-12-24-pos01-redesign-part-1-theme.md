# POS01 Redesign Part 1: Terracotta & Cream Theme Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the Terracotta & Cream palette and the borderless surface style to every screen (cashier, admin, KDS, QR guest menu, login) without changing any layout or business logic.

**Architecture:** All color, radius and shadow values live in `src/client/styles/tokens.css` and components reference them through Tailwind arbitrary classes (`bg-[var(--color-…)]`), which is the existing pattern. Task 1 adds the new semantic tokens and points the old names at them as temporary aliases, so the app keeps rendering while Tasks 2–6 migrate each screen group by role; Task 7 deletes the aliases and adds static guards so the old names and raw hex cannot come back. Class-name assertions in jsdom tests pin the roles (jsdom does not compute Tailwind CSS), and a node test pins the token values and their WCAG contrast.

**Tech Stack:** React 19, TypeScript, Tailwind 4 (CSS tokens in `tokens.css`), Phosphor icons, Vitest (projects `node` and `client`/jsdom), Python Playwright for screenshots.

**Spec:** `docs/superpowers/specs/2026-12-24-pos01-redesign-terracotta-design.md` (§6.1, §6.2, §6.3, §7, §8). The current design system is `design.md`; Task 8 rewrites it.

## Global Constraints

- Branch `pos01-redesign`, starting from `41fde5f` (spec commit on top of `9656d3e`). Commit per task; every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage `docs/screenshots/` (left untracked on purpose).
- Palette (spec §6.1, exact): canvas `#F6F1EB`; surface `#FFFFFF`; soft fill `#EDE5DC`; selected tint `#F7E4DA`; ink `#2B201B`; secondary text `#6A5C54`; accent terracotta `#A94A28`; accent pressed `#8C3B1F`; input border `#8C7D74`; divider `#E6DDD3`; status online bg `#ECFDF5` / text `#065F46` / dot `#047857` (unchanged); warning bg `#FEF3C7` / text `#92400E` (unchanged); destructive crimson `#BE123C` on bg `#FFF1F2`.
- Terracotta is allowed only for these six roles (spec §6.1): (1) active menu-category chip, filled, white text; (2) menu card that is in the cart: 2px terracotta ring plus qty badge (tint background optional, the ring is required); (3) the + affordance on a card: tint background, terracotta icon (not built until Part 2); (4) active navigation item: tint background, terracotta icon and label, bold label; (5) money buttons: Pay, confirm paid, QR guest Add to cart / Checkout; (6) selected payment-method tile: 2px terracotta ring plus tint background. Anything else that was green or espresso goes to ink or to a status color, never to terracotta.
- Non-money primary buttons (KDS Start, Open shift, admin Save, QR Order again) use ink `#2B201B`.
- Borders (spec §6.2): only `input`, `select`, `textarea` and fields drawn as text inputs carry the control border. Buttons, chips, cards, tabs, steppers and tiles have no border. Danger buttons: bg `#FFF1F2`, crimson text, an icon, no border. Every destructive action keeps a text label and a trash or warning icon (crimson vs terracotta luminance is only 1.11:1).
- Elevation (spec §6.2, exact): card `0 1px 2px rgba(43,32,27,.06), 0 4px 14px rgba(43,32,27,.05)`; raised `0 1px 3px rgba(43,32,27,.12)`; sticky and modal shadows keep their current values.
- Radius (spec §6.2): 16px cards, modals, drawers; 12px controls and text inputs; pill for chips, steppers, badges; 10px cart thumbnails.
- Type scale (spec §6.2): outlet title 17px/700; section title 16px/700 with count 13px/500 secondary; card name 14px/600 max 2 lines; card price 15px/700 ink (not terracotta); cart item name 14px/600; total 22px/800; Pay 17–18px/700; meta text minimum 12px. Keep `rem` units (200% zoom).
- Layout does not change in Part 1. No new components, no moved controls, no new interactions (the rail, top-bar search, + button, pill stepper with trash, payment tiles and active-orders counter are Parts 2–3).
- Contrast: text at least 4.5:1, control and status markers at least 3:1. A selected state is never shown by the tint alone (tint vs white is 1.23:1).
- UI copy stays English, `id-ID` number and date formats stay, no em dash in UI text. MOTION dial stays 1 (press feedback under 100ms, drawer/modal open-close only).
- Checks before every commit, run from PowerShell: `npx tsc --noEmit -p .` exits 0, and `$env:NO_COLOR='1'; npx vitest run 2>&1 | Select-String -Pattern "Test Files|Tests  |FAIL|❯ tests"` shows no FAIL (baseline 27 files, 294 tests).

## Token Map (every task uses this)

New token names (builder's call under spec §8, decided here): `--color-ink`, `--color-on-ink`, `--color-ink-hover`, `--color-accent`, `--color-accent-pressed`, `--color-on-accent`, `--color-border-input`, `--color-surface-subtle-hover`, `--color-destructive-bg-hover`, `--color-overlay`, `--radius-thumb`, `--shadow-card`, `--shadow-raised`. Existing names that keep their role get new values (`--color-canvas`, `--color-surface-receipt`, `--color-surface-subtle`, `--color-surface-active`, `--color-border-divider`, `--color-text-primary`, `--color-text-secondary`, `--color-focus-ring`, `--color-scrim-solid`, `--color-destructive*`).

How to migrate each old usage. When one element matches two rows, the more specific row wins:

| Old usage | New classes |
|---|---|
| `border-control` on `input`, `select`, `textarea`, LabeledInput, search field | `border border-[var(--color-border-input)]` |
| `border-control` on a button, chip, tab, stepper, tile, numpad key, link | Remove the border. Fill: `bg-[var(--color-surface-subtle)] hover:bg-[var(--color-surface-subtle-hover)]` (or `Button variant="secondary"`) |
| `border-control` on an icon-only button (close ✕, ☰, clear search) | Ghost: `bg-transparent hover:bg-[var(--color-surface-subtle)]`, keep its `aria-label` |
| `border-control` on a non-interactive card or panel sitting on the canvas | Remove the border, add `shadow-[var(--shadow-card)]`, radius `--radius-lg` |
| `border-control` on a panel nested inside a white surface, or on a divider line (`border-t`, `border-b`, dashed) | `border-[var(--color-border-divider)]` |
| `nav-active` fill on a non-money primary button, dark toast, KDS Start, QR Order again, active non-category filter chip or toggle | `bg-[var(--color-ink)] text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]` |
| `nav-active` fill on an active menu-category chip (cashier and QR guest) | `bg-[var(--color-accent)] text-[var(--color-on-accent)] font-semibold` (role 1) |
| `nav-active` fill on the active navigation item (admin sidebar, cashier PosDrawer) | `bg-[var(--color-surface-active)] text-[var(--color-accent)] font-bold`, keep `aria-current="page"` (role 4) |
| `nav-active` border | `border-[var(--color-ink)]` |
| `accent-[…]` on checkbox or radio | `accent-[var(--color-ink)]` |
| `accent-pay` fill on a money button, or the qty badge on a card in the cart | `bg-[var(--color-accent)] text-[var(--color-on-accent)]` (roles 2 and 5) |
| `accent-pay` border on the selected payment-method tile | `border-2 border-[var(--color-accent)] bg-[var(--color-surface-active)]` (role 6) |
| `accent-pay` border on any other selected option (variant, table, shift option, QR option, refund choice) | `border-2 border-[var(--color-ink)] bg-[var(--color-surface-active)]`; the unselected state is `border-2 border-transparent bg-[var(--color-surface-subtle)]` so nothing shifts |
| `accent-pay` paired with `status-online-*` (paid, ready, online, success notice) | `--color-status-online-dot` for the border or icon, `--color-status-online-bg` and `--color-status-online-text` for fill and text |
| `accent-pay` text on a price or amount | `text-[var(--color-text-primary)]`, bold |
| `surface-active` | Keep the name (now the terracotta tint); never the only selected marker |
| `surface-receipt` | Keep the name (now `#FBF8F4`) except the cart totals block (Task 3) |
| `bg-[#1C1917]/50` scrim | `bg-[var(--color-overlay)]` |
| `text-[#FFFFFF]`, `border-[#FFFFFF]` | `--color-on-ink` on ink or scrim backgrounds, `--color-on-accent` on accent backgrounds |
| `hover:bg-[#44403C]` | `hover:bg-[var(--color-ink-hover)]` |
| `hover:bg-[#FEE2E2]` | `hover:bg-[var(--color-destructive-bg-hover)]` |
| Danger button with `border-[var(--color-destructive)]` | Remove the border; keep `bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]`, the icon and the label |
| `border-[var(--color-warning-border)]` (offline pill, warning notices) | Keep as is |
| Category chip, stepper, badge radius | `rounded-[var(--radius-pill)]` |
| Card, modal, drawer radius | `rounded-[var(--radius-lg)]` |

## Review Focus

1. **Offline state stays loud.** With the tablet offline, the header pill must still read "Offline (n queued)" in warning colors with its warning border, because borders are being stripped from every other button. Pinned in Task 3.
2. **Green status does not turn terracotta.** A paid, ready or online marker that used `accent-pay` must end on `status-online-*`; the temporary alias in Task 1 paints it terracotta until its screen is migrated, and a missed one ships as a "terracotta = ready" signal. Pinned in Task 6 (KDS ticket and QR tracker) and Task 4 (checkout success notice).
3. **Danger stays distinguishable from money.** Void, refund, delete and clear actions lose their red border; each must keep crimson text, a trash or warning icon and a text label, or it reads like a terracotta money button. Pinned in Tasks 2 and 4.
4. **Text inputs keep their outline.** The search field, LabeledInput, selects and the delivery reference field are the only bordered elements left; a sweep that strips borders too eagerly leaves an input with no visible edge on white (1.0:1). Pinned in Tasks 2 and 3.
5. **Selection is never tint-only.** The card in the cart, the selected payment tile, selected variant/table options and the active nav item each carry a ring, border, or color plus weight change on top of the 1.23:1 tint. Pinned in Tasks 3, 4 and 5.

## File Structure

- `src/client/styles/tokens.css`: the only place values live (Task 1, cleaned in Task 7).
- `tests/shared/theme-tokens.test.ts` (new, node): token values and contrast; this is the spec's "contrast script".
- `tests/client/helpers/themeGuards.ts` (new): one DOM helper shared by the client tests. Not a test file (no `.test.`), so Vitest does not collect it.
- `tests/shared/theme-guard.test.ts` (new, node, Task 7): static scan of `src/client` for legacy token names and raw hex, plus the demo logo.
- Screen files are edited in place; no file is split in Part 1.

---

### Task 1: Tokens and contrast test

**Files:**
- Modify: `src/client/styles/tokens.css:3-60` (the `:root` block; base layer untouched)
- Create: `tests/shared/theme-tokens.test.ts`

**Interfaces:**
- Produces: every token name in the Token Map; legacy aliases `--color-border-control: var(--color-border-input)`, `--color-nav-active: var(--color-ink)`, `--color-on-nav-active: var(--color-on-ink)`, `--color-accent-pay: var(--color-accent)`, `--color-accent-pay-pressed: var(--color-accent-pressed)`, `--color-on-accent-pay: var(--color-on-accent)` (deleted in Task 7).
- Produces (test-local helpers, reused by Task 7's test by copy or by moving them to `tests/shared/themeTokens.ts`): `parseTokens(css: string): Record<string, string>` (name → raw value, last declaration wins), `resolveToken(tokens: Record<string, string>, name: string): string` (follows `var(--x)` chains, returns uppercase hex or the raw value), `contrastRatio(hexA: string, hexB: string): number` (WCAG 2.x relative luminance).

- [ ] **Step 1: Write the failing test** `tests/shared/theme-tokens.test.ts`, reading `src/client/styles/tokens.css` with `readFileSync(resolve(process.cwd(), 'src/client/styles/tokens.css'), 'utf8')`.

```ts
describe('Terracotta & Cream tokens (spec §6.1, §6.2)', () => {
  it('defines the palette values from spec §6.1', () => {
    const expected = {
      '--color-canvas': '#F6F1EB', '--color-surface': '#FFFFFF', '--color-surface-receipt': '#FBF8F4',
      '--color-surface-subtle': '#EDE5DC', '--color-surface-subtle-hover': '#E3D8CC', '--color-surface-active': '#F7E4DA',
      '--color-border-input': '#8C7D74', '--color-border-divider': '#E6DDD3',
      '--color-text-primary': '#2B201B', '--color-text-secondary': '#6A5C54',
      '--color-ink': '#2B201B', '--color-on-ink': '#FFFFFF', '--color-ink-hover': '#47382F',
      '--color-focus-ring': '#2B201B', '--color-scrim-solid': '#2B201B',
      '--color-accent': '#A94A28', '--color-accent-pressed': '#8C3B1F', '--color-on-accent': '#FFFFFF',
      '--color-status-online-bg': '#ECFDF5', '--color-status-online-text': '#065F46', '--color-status-online-dot': '#047857',
      '--color-warning-bg': '#FEF3C7', '--color-warning-text': '#92400E', '--color-warning-border': '#92400E',
      '--color-destructive': '#BE123C', '--color-destructive-text': '#BE123C',
      '--color-destructive-bg': '#FFF1F2', '--color-destructive-bg-hover': '#FFE4E6',
    };
    for (const [name, hex] of Object.entries(expected)) expect(resolveToken(tokens, name), name).toBe(hex);
    expect(resolveToken(tokens, '--color-overlay').replace(/\s/g, '')).toBe('rgba(43,32,27,0.5)');
  });

  it('keeps every text pair at 4.5:1 or more', () => {
    const pairs: Array<[string, string]> = [
      ['--color-text-primary', '--color-canvas'], ['--color-text-primary', '--color-surface-subtle-hover'],
      ['--color-text-primary', '--color-surface-active'], ['--color-on-ink', '--color-ink'], ['--color-on-ink', '--color-ink-hover'],
      ['--color-on-ink', '--color-scrim-solid'],
      ['--color-text-secondary', '--color-surface'], ['--color-text-secondary', '--color-canvas'],
      ['--color-text-secondary', '--color-surface-subtle'], ['--color-text-secondary', '--color-surface-active'],
      ['--color-text-secondary', '--color-surface-subtle-hover'],
      ['--color-on-accent', '--color-accent'], ['--color-on-accent', '--color-accent-pressed'],
      ['--color-accent', '--color-canvas'], ['--color-accent', '--color-surface-active'],
      ['--color-status-online-text', '--color-status-online-bg'], ['--color-warning-text', '--color-canvas'],
      ['--color-warning-text', '--color-warning-bg'], ['--color-destructive', '--color-surface'],
      ['--color-destructive-text', '--color-destructive-bg'], ['--color-destructive-text', '--color-destructive-bg-hover'],
    ];
    for (const [fg, bg] of pairs) expect(contrastRatio(resolveToken(tokens, fg), resolveToken(tokens, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps input borders and status markers at 3:1 or more', () => {
    const pairs: Array<[string, string]> = [
      ['--color-border-input', '--color-surface'], ['--color-border-input', '--color-canvas'],
      ['--color-border-input', '--color-surface-subtle'], ['--color-border-input', '--color-surface-receipt'],
      ['--color-accent', '--color-surface-subtle'], ['--color-focus-ring', '--color-canvas'],
      ['--color-status-online-dot', '--color-surface'], ['--color-status-online-dot', '--color-status-online-bg'],
      ['--color-warning-border', '--color-surface'], ['--color-ink', '--color-surface-active'],
    ];
    for (const [fg, bg] of pairs) expect(contrastRatio(resolveToken(tokens, fg), resolveToken(tokens, bg)), `${fg} vs ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it('defines the elevation and radius tokens from spec §6.2', () => {
    const squash = (v: string) => v.replace(/\s/g, '');
    expect(squash(resolveToken(tokens, '--shadow-card'))).toBe('01px2pxrgba(43,32,27,.06),04px14pxrgba(43,32,27,.05)');
    expect(squash(resolveToken(tokens, '--shadow-raised'))).toBe('01px3pxrgba(43,32,27,.12)');
    expect(resolveToken(tokens, '--radius-thumb')).toBe('10px');
    expect(resolveToken(tokens, '--radius-md')).toBe('12px');
    expect(resolveToken(tokens, '--radius-lg')).toBe('16px');
  });

  it('points the legacy names at the new roles until Task 7 removes them', () => {
    expect(resolveToken(tokens, '--color-border-control')).toBe('#8C7D74');
    expect(resolveToken(tokens, '--color-nav-active')).toBe('#2B201B');
    expect(resolveToken(tokens, '--color-accent-pay')).toBe('#A94A28');
  });
});
```

Sanity anchor for `contrastRatio`: `contrastRatio('#FFFFFF', '#A94A28')` rounds to 5.68 and `contrastRatio('#2B201B', '#F6F1EB')` to 14.11 (spec values); assert both in the first test so a wrong luminance formula fails loudly.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/shared/theme-tokens.test.ts`
Expected: FAIL, `--color-canvas` resolves to `#F5F3EF`, not `#F6F1EB`.

- [ ] **Step 3: Rewrite the `:root` block of `tokens.css`** with the values above, `--radius-thumb: 10px`, `--shadow-card` and `--shadow-raised` exactly as in the test, `--shadow-sticky` and `--shadow-modal` unchanged, and the six legacy aliases in a block commented as temporary. Update every role comment: Indonesian, stating the role and the measured contrast (copy the numbers from spec §6.1). Change the `--radius-sm` comment to "tag kecil dan foto di kartu" (chips and steppers move to pill). The `@layer base` focus ring already reads `--color-focus-ring`; leave it.

- [ ] **Step 4: Run the test, then tsc and the full suite**

Run: `npx vitest run tests/shared/theme-tokens.test.ts` → 5 passed. Then the two Global Constraints checks → tsc exit 0, 28 files, 299 tests, no FAIL.

- [ ] **Step 5: Commit**

```bash
git add src/client/styles/tokens.css tests/shared/theme-tokens.test.ts
git commit -m "feat(theme): add Terracotta & Cream tokens with contrast test"
```

---

### Task 2: Shared primitives and the DOM guard

**Files:**
- Modify: `src/client/components/ui/Button.tsx:5-27`, `src/client/components/ui/Modal.tsx:119,142`, `src/client/components/ui/Numpad.tsx:53` (and the clear/submit cell class strings next to it), `src/client/components/ui/LabeledInput.tsx:35`, `src/client/App.tsx` (its one `border-control` use; apply the Token Map)
- Create: `tests/client/helpers/themeGuards.ts`
- Test: `tests/client/ui-primitives.test.tsx`

**Interfaces:**
- Consumes: Task 1 tokens.
- Produces: `expectNoBorderedControls(root: HTMLElement): void` in `tests/client/helpers/themeGuards.ts`. It collects `button, [role="tab"], [role="button"], a[href]` under `root`, reads `el.getAttribute('class') ?? ''`, and fails (via `expect`) naming the element's accessible text when the class matches `/border-\[var\(--color-(?:border-input|border-control|destructive)\)\]/` or contains `#` followed by a hex digit inside `[...]`. Warning borders, accent/ink selection borders and `border-transparent` are allowed.
- Produces: `Button` variants with these exact class strings, which later tasks rely on:
  - `primary`: `bg-[var(--color-ink)] text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)] active:bg-[var(--color-ink)]`
  - `pay`: `bg-[var(--color-accent)] text-[var(--color-on-accent)] hover:bg-[var(--color-accent-pressed)] active:bg-[var(--color-accent-pressed)]`
  - `secondary`: `bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]`
  - `danger`: `bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg-hover)]`
  - `ghost`: `bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]`
  - No variant carries any `border` class. Update the doc comment: `pay` is the only terracotta button (money moment); `primary` is ink.

- [ ] **Step 1: Write the failing tests** in `ui-primitives.test.tsx` (new `it` blocks in the existing `describe('Button')`, `describe('Modal accessibility')`, `describe('StateView and LabeledInput')`, `describe('Numpad')`):

```tsx
it('renders the money, primary and secondary tiers without borders', () => {
  const { container } = render(<>
    <Button variant="pay">Pay</Button><Button variant="primary">Start</Button>
    <Button variant="secondary">Save</Button><Button variant="danger">Void</Button><Button variant="ghost" aria-label="Close">x</Button>
  </>);
  const cls = (name: string) => screen.getByRole('button', { name }).className;
  expect(cls('Pay')).toContain('bg-[var(--color-accent)]');
  expect(cls('Pay')).toContain('text-[var(--color-on-accent)]');
  expect(cls('Start')).toContain('bg-[var(--color-ink)]');
  expect(cls('Start')).toContain('hover:bg-[var(--color-ink-hover)]');
  expect(cls('Save')).toContain('bg-[var(--color-surface-subtle)]');
  expect(cls('Void')).toContain('text-[var(--color-destructive-text)]');
  expect(cls('Void')).toContain('hover:bg-[var(--color-destructive-bg-hover)]');
  for (const name of ['Pay', 'Start', 'Save', 'Void', 'Close']) expect(cls(name)).not.toMatch(/\bborder\b|border-\[/);
  expectNoBorderedControls(container);
});

it('dims the page with the overlay token and gives the close button no border', () => { /* render open Modal as in the Escape test */
  expect(document.querySelector('[class*="bg-[var(--color-overlay)]"]')).not.toBeNull();
  expect(document.body.innerHTML).not.toContain('#1C1917');
  expectNoBorderedControls(document.body);
});

it('outlines LabeledInput with the input border token', () => {
  render(<LabeledInput id="kode-kupon" label="Coupon code" />);
  expect(screen.getByLabelText('Coupon code').className).toContain('border-[var(--color-border-input)]');
});

it('draws numpad keys as filled cells without borders', () => { /* render <Numpad value="12" …/> */
  expectNoBorderedControls(screen.getByRole('group', { name: 'Number pad' }));
  expect(screen.getByRole('button', { name: '1' }).className).toContain('bg-[var(--color-surface-subtle)]');
});
```

The existing assertions at `ui-primitives.test.tsx` lines 48, 62, 191, 199–202 (min heights and font classes) must keep passing unchanged. LabeledInput keeps its destructive border when it shows an error; that is an input, so the guard does not apply.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/client/ui-primitives.test.tsx`
Expected: FAIL on `bg-[var(--color-accent)]` (Button still uses `accent-pay`) and on the overlay selector.

- [ ] **Step 3: Implement** the Button class strings above; Modal overlay `bg-[var(--color-overlay)]`, Modal close button ghost (keep `min-h-[48px] min-w-[48px]` and its label); Numpad cells `bg-[var(--color-surface-subtle)] hover:bg-[var(--color-surface-subtle-hover)]` with no border; LabeledInput non-error border `border-[var(--color-border-input)]`; App.tsx per the Token Map; write `themeGuards.ts`.

- [ ] **Step 4: Run the primitives test, then tsc and the full suite** → all green.

- [ ] **Step 5: Commit**

```bash
git add src/client/components/ui src/client/App.tsx tests/client/helpers/themeGuards.ts tests/client/ui-primitives.test.tsx
git commit -m "feat(theme): restyle buttons, modal, numpad and inputs to the three tiers"
```

---

### Task 3: Cashier main screen

**Files:**
- Modify: `src/client/features/pos/CatalogPanel.tsx` (search 137, grid toggle 172–174, chips 198–218, skeleton 243, empty state 270, card 313–397), `src/client/features/pos/CartPanel.tsx` (14 `border-control` uses, line 486 hex, totals block), `src/client/features/pos/PosPage.tsx` (header 1251–1356, toasts 1505–1520, drawer 1551–1567), `src/client/features/pos/PosDrawer.tsx:139`, `src/client/lib/hardware/PrintErrorToast.tsx:56,75`
- Test: `tests/client/pos-screen.test.tsx`

**Interfaces:**
- Consumes: `Button` tiers and `expectNoBorderedControls` from Task 2.
- Produces: nothing new for later tasks.

Decisions for this screen (beyond the Token Map):
- Category chip: `rounded-[var(--radius-pill)]`, active `bg-[var(--color-accent)] text-[var(--color-on-accent)] font-semibold`, inactive `bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] font-medium hover:bg-[var(--color-surface-subtle-hover)]`. Grid toggle when pressed: ink; unpressed: soft fill.
- Type: outlet title `text-[1.0625rem] font-bold`; card name `text-[0.875rem] font-semibold line-clamp-2`; cart item name `text-[0.875rem] font-semibold`; nothing below `text-[0.75rem]`.
- Product card: `rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]`, no border. In cart: add `ring-2 ring-[var(--color-accent)] bg-[var(--color-surface-active)]` (ring, not border, so the card does not shift). Qty badges (both photo and no-photo layouts): accent fill, on-accent text. Price: `text-[0.9375rem] font-bold text-[var(--color-text-primary)]`. Sold-out badge: keep `bg-[var(--color-scrim-solid)]` (pinned by the existing test at line 321), text `text-[var(--color-on-ink)]`. The photo stays inset with its current radius (full-bleed photo is Part 2).
- Order-type tablist: track `bg-[var(--color-surface-subtle)] rounded-[var(--radius-md)] p-1 gap-2` (keep `gap-2`, pinned at line 374); active tab `bg-[var(--color-surface)] shadow-[var(--shadow-raised)] font-bold text-[var(--color-text-primary)]`, inactive `bg-transparent font-medium text-[var(--color-text-secondary)]`. The weight change plus elevation is the non-color cue; `aria-selected` already carries the state.
- Qty stepper in cart rows: buttons `rounded-full bg-[var(--color-surface)] shadow-[var(--shadow-raised)]` on a `rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)]` track; keep 48px targets and the current icons.
- Buttons that open a modal and look like fields ("Choose table", "Customer", "Name / queue no."): soft fill, no border. The delivery channel `select` and "External order number" `input` keep `border-[var(--color-border-input)]`.
- Totals block: drop `bg-[var(--color-surface-receipt)]`; use the panel surface with `border-t border-[var(--color-border-divider)]`. Total 22px/800 (`text-[1.375rem] font-extrabold`).
- Footer Coupon / Save / Table QR: `Button variant="secondary"`. Pay: `variant="pay"`, 17–18px/700; keep the parent `pb-[calc(20px+env(safe-area-inset-bottom))]` (pinned at line 387).
- Header: keep `h-14 flex-nowrap` (pinned at lines 731–732). Outlet title 17px/700. ☰ is ghost. Switch cashier and Incoming QR are secondary. Online pill: `status-online-*`. Offline pill: keep `bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border border-[var(--color-warning-border)]`.
- Notice and undo toasts (1505, 1520): ink fill, remove the `border-control` border; undo button `bg-[var(--color-ink-hover)] text-[var(--color-on-ink)]`, no border. PosDrawer active item: role 4. Sign-out button (1551): danger tier without border, keep its icon and label. Drawer scrim: overlay token.

- [ ] **Step 1: Write the failing tests** in `describe('POS Screen (design.md compliance + RF-2.2 + RF-2.5)')`, using the same render as the test at line 217 (`PosWorkspace initialCatalog={sampleCatalog} activeShift={{ id: 's1' } as any}` in a `MemoryRouter`):

```tsx
it('marks the active category chip and the in-cart card in terracotta, prices in ink, and keeps controls borderless', () => {
  // render as at line 217
  const chips = within(screen.getByRole('tablist', { name: 'Menu categories' })).getAllByRole('tab');
  const active = chips.find((c) => c.getAttribute('aria-selected') === 'true')!;
  const inactive = chips.find((c) => c.getAttribute('aria-selected') !== 'true')!;
  expect(active.className).toContain('bg-[var(--color-accent)]');
  expect(inactive.className).toContain('bg-[var(--color-surface-subtle)]');
  const card = screen.getByRole('button', { name: /Es Kopi Susu/i });
  expect(card.className).not.toContain('ring-[var(--color-accent)]');
  fireEvent.click(card);
  expect(card.className).toContain('ring-2');
  expect(card.className).toContain('ring-[var(--color-accent)]');
  expect(within(card).getByText('1').className).toContain('bg-[var(--color-accent)]');
  expect(within(card).getByText(/Rp20\.000/).className).toContain('text-[var(--color-text-primary)]');
  expect(screen.getByRole('button', { name: /Pay • Rp/ }).className).toContain('bg-[var(--color-accent)]');
  expect(screen.getByLabelText('Search menu or scan a barcode').className).toContain('border-[var(--color-border-input)]');
  expectNoBorderedControls(document.body);
});

it('keeps the offline pill in warning colors with its warning border', () => {
  // render as at line 359 (isOnlineOverride={false} pendingOfflineCount={2})
  const pill = screen.getByText('Offline (2 queued)').closest('button')!;
  expect(pill.className).toContain('border-[var(--color-warning-border)]');
  expect(pill.className).toContain('bg-[var(--color-warning-bg)]');
  expect(pill.className).toContain('text-[var(--color-warning-text)]');
});
```

If the price text or qty badge is nested one level deeper than `getByText` returns, assert on the element that carries the color class (the `span` that renders the number); the assertion value stays the same.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/client/pos-screen.test.tsx`
Expected: FAIL on the chip (`bg-[var(--color-nav-active)]`) and on the guard (bordered chips and footer buttons).

- [ ] **Step 3: Implement** the decisions above in the listed files.

- [ ] **Step 4: Run `pos-screen`, `pos-modals` and `kds-and-qr-drawer`** (PosPage is rendered in all three), then tsc and the full suite → green. The existing assertions at lines 321, 374, 387, 731–732 pass unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/client/features/pos/CatalogPanel.tsx src/client/features/pos/CartPanel.tsx src/client/features/pos/PosPage.tsx src/client/features/pos/PosDrawer.tsx src/client/lib/hardware/PrintErrorToast.tsx tests/client/pos-screen.test.tsx
git commit -m "feat(theme): restyle the cashier catalog, cart and header"
```

---

### Task 4: Cashier modals and drawers

**Files:**
- Modify: `src/client/features/pos/CheckoutModal.tsx` (398–399, 420–425, 459, 487, 600–601, 628, 637, 671–688), `CustomItemModal.tsx`, `DraftsModal.tsx`, `OfflineQueueModal.tsx`, `PosInlineModals.tsx` (7 uses, hex at 585), `QrQueueDrawer.tsx` (6 uses, 2 `nav-active`, 2 checkbox `accent-`), `ShiftModal.tsx` (7 uses, 3 selected options), `SwitchPinModal.tsx`, `TablePickerModal.tsx`, `VariantComboModal.tsx` (4 uses, hex at 188), `VoidRefundModal.tsx` (4 uses), `src/client/lib/hardware/PrinterModal.tsx` (4 uses, checkbox `accent-`), all under `src/client/features/pos/` unless stated
- Test: `tests/client/pos-modals.test.tsx`, `tests/client/kds-and-qr-drawer.test.tsx`

**Interfaces:**
- Consumes: Task 2 tiers and guard.

Decisions for these screens:
- CheckoutModal payment-method buttons: selected uses role 6 (`border-2 border-[var(--color-accent)] bg-[var(--color-surface-active)]`), unselected `border-2 border-transparent bg-[var(--color-surface-subtle)]`. The confirmation notice at 420–425 is a success state: `status-online-bg`, border and icon `status-online-dot`, text `status-online-text`. Change-due amount at 688: `status-online-text` when it signals money back, otherwise ink. Quick-cash and tender buttons: secondary tier. Dashed divider at 680: `border-[var(--color-border-divider)]`. The receipt summary box at 671 keeps `surface-receipt` and changes its border to divider. Inputs (reference number, amount fields) keep `border-input`.
- Other selected options (ShiftModal, VariantComboModal, TablePickerModal "Selected", VoidRefundModal Restock/Waste, QR queue choices): ink border plus tint, per the Token Map.
- Every void, refund, delete, reject and remove button: danger tier, no border, with its existing trash or warning icon and label. If one has no icon today, add Phosphor `Trash` (delete/remove) or `Warning` (void/reject) with `aria-hidden`.

- [ ] **Step 1: Write the failing tests.**

In `pos-modals.test.tsx`, `describe('POS CheckoutModal & VoidRefundModal')`, rendering CheckoutModal exactly as the test at line 313 does:

```tsx
it('marks the selected payment method with a terracotta ring and keeps the modal borderless', () => {
  // render as at line 313 (totalRp={124950}, orderType="DINE_IN", isOnline); Cash is preselected
  const cash = screen.getByRole('button', { name: /^Cash$/i });
  expect(cash.className).toContain('border-[var(--color-accent)]');
  expect(cash.className).toContain('bg-[var(--color-surface-active)]');
  const card = screen.getByRole('button', { name: /Debit\/credit card/i });
  expect(card.className).toContain('border-transparent');
  expect(card.className).not.toContain('border-[var(--color-accent)]');
  expect(screen.getByRole('button', { name: /Complete payment/i }).className).toContain('bg-[var(--color-accent)]');
  expectNoBorderedControls(screen.getByRole('dialog'));
});
```

In the same file, VoidRefundModal rendered as at line 440:

```tsx
it('keeps void and refund actions crimson with an icon and a label, without a border', () => {
  // render as at line 440
  const submit = screen.getByRole('button', { name: /Confirm void & refund/i });
  expect(submit.className).toContain('text-[var(--color-destructive-text)]');
  expect(submit.querySelector('svg')).not.toBeNull();
  expect(submit.textContent?.trim().length).toBeGreaterThan(0);
  expectNoBorderedControls(screen.getByRole('dialog'));
});
```

In `describe('VariantComboModal, TablePickerModal, CustomItemModal, SwitchPinModal, DraftsModal')`, rendering VariantComboModal as at line 724: after choosing a variant option, its class contains `border-[var(--color-ink)]` and `bg-[var(--color-surface-active)]`, and `expectNoBorderedControls(screen.getByRole('dialog'))` passes. Add one `expectNoBorderedControls(screen.getByRole('dialog'))` call at the end of the existing ShiftModal test at line 607 and the DraftsModal test at line 964.

In `kds-and-qr-drawer.test.tsx`, at the end of the QrQueueDrawer test at line 352: `expectNoBorderedControls(screen.getByRole('dialog'))` (use the drawer's own role if it is not `dialog`) and every checkbox in it has `accent-[var(--color-ink)]` in its class.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/client/pos-modals.test.tsx tests/client/kds-and-qr-drawer.test.tsx`
Expected: FAIL on the payment tile border class and on the guard.

- [ ] **Step 3: Implement** the decisions above in the listed files.

- [ ] **Step 4: Run both test files, then tsc and the full suite** → green.

- [ ] **Step 5: Commit**

```bash
git add src/client/features/pos src/client/lib/hardware/PrinterModal.tsx tests/client/pos-modals.test.tsx tests/client/kds-and-qr-drawer.test.tsx
git commit -m "feat(theme): restyle cashier modals, drawers and payment tiles"
```

---

### Task 5: Admin back office and login

**Files:**
- Modify: `src/client/features/admin/AdminShell.tsx` (5 uses, active nav 178, scrim 281), `CouponSettingsPage.tsx` (2 uses, 6 checkbox `accent-`), `DailyDecisionDashboard.tsx` (8 uses, SVG colors 197–257, 338), `InventoryBatchPage.tsx` (3 uses), `MenuRecipePage.tsx` (3 uses, 7 checkbox `accent-`), `ReportsPage.tsx` (4 uses), `TableQrPage.tsx` (4 uses; print CSS 262–268 stays), all under `src/client/features/admin/`; `src/client/features/auth/LoginPage.tsx` only if it renders a bordered non-input after the token change
- Test: `tests/client/admin-shell.test.tsx`, `tests/client/admin-dashboard.test.tsx`

**Interfaces:**
- Consumes: Task 2 tiers and guard.

Decisions for these screens:
- Sidebar active item (expanded rail, collapsed icon rail, mobile drawer): role 4, `bg-[var(--color-surface-active)] text-[var(--color-accent)] font-bold`, icon inherits the accent; keep `aria-current="page"`. Inactive items: `text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]`. Mobile drawer scrim: overlay token.
- Admin cards and panels on the canvas: shadow-card, radius 16, no border. Tables keep divider rows.
- Filter groups with `aria-pressed` (TableQrPage, ReportsPage periods, InventoryBatchPage tabs): pressed ink, unpressed soft fill.
- Save buttons: primary (ink). Delete and deactivate: danger tier.
- DailyDecisionDashboard SVG: move each color from a presentation attribute to a class. Axis lines `stroke-[var(--color-border-input)]`, axis labels `fill-[var(--color-text-secondary)]`, bars `fill-[var(--color-ink)]`, value labels `fill-[var(--color-text-primary)]`. Line 338 follows the Token Map. Bars vs canvas stays far above the 3:1 segment rule.
- TableQrPage print-sticker CSS (262–268) keeps its neutral hex; Task 7's guard allowlists that file for this reason.

- [ ] **Step 1: Write the failing tests.**

In `admin-shell.test.tsx`, extend `describe('AdminShell navigation accessibility')` with the render used at line 37 (`MemoryRouter initialEntries={['/admin/inventory']}` around `AdminShell outletName="Kafe Uji" userName="Owner"`):

```tsx
it('marks the active destination with the tint, a terracotta label and bold weight, and keeps the shell borderless', () => {
  // render as at line 37
  const current = screen.getAllByRole('link').find((l) => l.getAttribute('aria-current') === 'page')!;
  expect(current.className).toContain('bg-[var(--color-surface-active)]');
  expect(current.className).toContain('text-[var(--color-accent)]');
  expect(current.className).toContain('font-bold');
  const other = screen.getAllByRole('link').find((l) => l.getAttribute('aria-current') !== 'page' && l.getAttribute('href')?.startsWith('/admin'))!;
  expect(other.className).not.toContain('text-[var(--color-accent)]');
  expectNoBorderedControls(document.body);
});
```

Repeat the `aria-current` class assertions after collapsing the rail (the collapse button from the line-37 test) so the marker survives icon-only mode.

In `admin-dashboard.test.tsx`, at the end of `it('renders P&L ledger, named-question SVG chart with toggleable table, …')` (line 311), with `container` taken from its `render`, add:

```tsx
const svgs = container.querySelectorAll('svg *');
for (const el of svgs) {
  expect(el.getAttribute('fill') ?? '', el.tagName).not.toMatch(/^#/);
  expect(el.getAttribute('stroke') ?? '', el.tagName).not.toMatch(/^#/);
}
expectNoBorderedControls(container);
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/client/admin-shell.test.tsx tests/client/admin-dashboard.test.tsx`
Expected: FAIL on `bg-[var(--color-surface-active)]` (active link is still `nav-active`) and on `fill="#292524"`.

- [ ] **Step 3: Implement** the decisions above in the listed files.

- [ ] **Step 4: Run both test files, then tsc and the full suite** → green.

- [ ] **Step 5: Commit**

```bash
git add src/client/features/admin src/client/features/auth tests/client/admin-shell.test.tsx tests/client/admin-dashboard.test.tsx
git commit -m "feat(theme): restyle the admin shell, dashboard chart and admin pages"
```

---

### Task 6: KDS and QR guest menu

**Files:**
- Modify: `src/client/features/kds/KdsPage.tsx` (4 uses), `src/client/features/kds/KdsTicketCard.tsx` (109, 177, `nav-active` fill and border), `src/client/features/qr-menu/QrCartSheet.tsx` (6 uses, hex 295, 400), `QrMenuPage.tsx` (14 uses, 5 `nav-active` fills, hex 324, 1462), `QrOrderTracker.tsx` (6 uses; status 117, 124, 148, 273, 289; border 275), `QrPaymentView.tsx` (7 uses)
- Test: `tests/client/kds-and-qr-drawer.test.tsx:240-243`, `tests/client/qr-menu.test.tsx:293` and new assertions in both

**Interfaces:**
- Consumes: Task 2 tiers and guard.

Decisions for these screens:
- KDS Start making: ink primary, keep `min-h-[56px]`. Ready and done markers (KdsTicketCard 109): status-online. SLA warning and critical keep their warning and destructive colors with text and icon. Station tabs: active ink, inactive soft fill.
- QR guest menu: menu-category chips use role 1 (accent). Add to cart and Checkout: pay tier (accent), 44px minimum. Order again: ink primary. Selected variant and option tiles: ink border plus tint. Quantity controls in the QR cart sheet: the cashier stepper style (white raised buttons on a soft pill track).
- QrOrderTracker: every paid/ready/served line that pairs `accent-pay` with `status-online-*` moves to `status-online-dot`; line 275 `border-[var(--color-ink)]`.

- [ ] **Step 1: Update the class-bound tests and write the new ones.**

`kds-and-qr-drawer.test.tsx:240-243` becomes:

```tsx
expect(startBtn.className).toContain('bg-[var(--color-ink)]');
expect(startBtn.className).toContain('text-[var(--color-on-ink)]');
expect(startBtn.className).not.toContain('bg-[var(--color-surface)]');
expect(startBtn.className).not.toContain('text-[var(--color-text-primary)]');
```

`qr-menu.test.tsx:292-293` becomes (comment included):

```tsx
// Reordering starts a new order, so it is the ink primary; terracotta stays for paying.
expect(reorderButtons[0].className).toContain('bg-[var(--color-ink)]');
```

New, in `qr-menu.test.tsx` `describe('QrOrderTracker multi-station display')`, with the exact render of the test at line 241 (BAR station `READY`, KITCHEN `PREPARING`):

```tsx
it('keeps ready markers green, never terracotta', () => {
  // render as at line 241
  const ready = screen.getByText(/Bar \(drinks\): Ready/i).closest('[class*="status-online-bg"]')!;
  expect(ready).not.toBeNull();
  expect(ready.className).toContain('border-[var(--color-status-online-dot)]');
  expect(ready.className).not.toContain('var(--color-accent)');
});
```

New, in `qr-menu.test.tsx`, on the menu route (`renderQrRoute('/m/meja-04?t=tok-abc')` as the existing menu tests do), after the catalog loads: the selected category chip has `bg-[var(--color-accent)]`, the Add to cart button has `bg-[var(--color-accent)]`, and `expectNoBorderedControls(document.body)` passes. In `kds-and-qr-drawer.test.tsx` KdsTicketCard test at line 205, add `expectNoBorderedControls(container)`; in the KdsPage test at line 643, the active station tab has `bg-[var(--color-ink)]`.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/client/kds-and-qr-drawer.test.tsx tests/client/qr-menu.test.tsx`
Expected: FAIL on `bg-[var(--color-ink)]` and on the tracker accent check (the alias makes `accent-pay` markers terracotta).

- [ ] **Step 3: Implement** the decisions above in the listed files.

- [ ] **Step 4: Run both test files, then tsc and the full suite** → green.

- [ ] **Step 5: Commit**

```bash
git add src/client/features/kds src/client/features/qr-menu tests/client/kds-and-qr-drawer.test.tsx tests/client/qr-menu.test.tsx
git commit -m "feat(theme): restyle KDS tickets and the QR guest menu"
```

---

### Task 7: Remove legacy tokens, finish the hex sweep, recolor the demo logo

**Files:**
- Modify: `src/client/styles/tokens.css` (delete the six aliases), any `src/client` file still using a legacy name or raw hex, `public/demo/logo-rindang.svg`, `tests/shared/theme-tokens.test.ts` (last `it`)
- Create: `tests/shared/theme-guard.test.ts`

**Interfaces:**
- Consumes: `parseTokens` / `resolveToken` from Task 1 (move them to `tests/shared/themeTokens.ts` if both tests need them; that file is not a test).

- [ ] **Step 1: Write the failing test** `tests/shared/theme-guard.test.ts` (walks `src/client` recursively with `readdirSync`, reading `.ts`, `.tsx`, `.css`):

```ts
describe('theme guard', () => {
  it('uses no legacy color token anywhere in src/client', () => {
    const legacy = /--color-(?:border-control|nav-active|on-nav-active|accent-pay|accent-pay-pressed|on-accent-pay)\b/;
    expect(filesMatching(legacy)).toEqual([]);
  });

  it('has no raw hex color in components except the printable QR sticker', () => {
    const hex = /#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?\b|\[#[0-9A-Fa-f]{3}\]/;
    expect(filesMatching(hex, { ext: ['.tsx', '.ts'], allow: ['src/client/features/admin/TableQrPage.tsx'] })).toEqual([]);
  });

  it('paints the demo logo terracotta instead of green', () => {
    const svg = readFileSync(resolve(process.cwd(), 'public/demo/logo-rindang.svg'), 'utf8');
    expect(svg).toContain('#A94A28');
    expect(svg).not.toContain('#065F46');
  });
});
```

`filesMatching(re: RegExp, opts?: { ext?: string[]; allow?: string[] }): string[]` returns repo-relative paths with forward slashes. In `theme-tokens.test.ts`, replace the legacy-alias `it` with one asserting that `parseTokens` finds none of the six legacy names.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/shared`
Expected: FAIL listing `tokens.css` (aliases), the logo, and any file Tasks 2–6 missed.

- [ ] **Step 3: Implement.** Delete the aliases; fix every file the guard lists by the Token Map; in the logo replace both `#065F46` with `#A94A28` and keep the cream leaf `#F4EBDD` (cream on terracotta is above 4.5:1 and the leaf is decorative).

- [ ] **Step 4: Run `tests/shared`, then tsc and the full suite** → green. Then run `rg -n "border-\[var\(--color-border-input\)\]" src/client` and confirm by reading each hit that it sits on an `input`, `select`, `textarea` or the LabeledInput field; this is the spec §6.3 "only text inputs" check after the rename. Write the hit count in the commit body.

- [ ] **Step 5: Commit**

```bash
git add src/client public/demo/logo-rindang.svg tests/shared
git commit -m "refactor(theme): drop legacy color tokens and guard against raw hex"
```

---

### Task 8: Rewrite design.md for the new direction

**Files:**
- Modify: `design.md` §1 (lines 8–47), §3.2 (124–166), §3.3 (167–175), §5.1–5.4 (197–331), §6.2 (339–352), §7 (353 to end). Prose stays Indonesian; code identifiers and UI copy examples stay English.

**Interfaces:**
- Consumes: final token names and values from Tasks 1 and 7, the Token Map, the button tiers from Task 2.

- [ ] **Step 1: Rewrite the sections.**
  - §1: direction name "Terracotta & Cream", a short reason (warm modern cafe, borderless surfaces, terracotta reserved for money and selection), the Three Dials with MOTION still 1, and the decision table rows for borders, elevation and terracotta roles (R-31 format already used there).
  - §3.2 and §3.3: replace "kartu datar bergaris" with the card, chip, tab, stepper and button rules from spec §6.2. Leave the §3.1 sketch as is, with one line saying it is redrawn at the end of Part 2.
  - §5.1: token table regenerated from `tokens.css` (name, value, role, measured contrast), including the six terracotta roles verbatim from spec §6.1 and the crimson-vs-terracotta 1.11:1 note.
  - §5.2: the type scale from spec §6.2. §5.3: radius and the four elevation levels with their reasons. §5.4: unchanged except the focus ring color.
  - §6.2: add the bans "garis pada tombol/chip/kartu/tab/stepper/tile", "terakota di luar enam peran", "hex mentah di komponen", "status terpilih hanya dengan tint".
  - §7: add the checks "`tests/shared/theme-tokens.test.ts` dan `theme-guard.test.ts` hijau" and "screenshot palet di lima kelompok layar tanpa overflow".

- [ ] **Step 2: Verify the document**

Run: `rg -n "#F5F3EF|#047857|#78716C|#1C1917|Matcha|Espresso|border-control|nav-active|accent-pay|—" design.md`
Expected: hits only where `#047857` is the status-online dot (and nowhere else); no em dash.

- [ ] **Step 3: Commit**

```bash
git add design.md
git commit -m "docs(design): rewrite design.md for Terracotta & Cream"
```

---

### Task 9: Verification gate

**Files:**
- Create (scratchpad, not committed): `C:\Users\PT-BKS\AppData\Local\Temp\claude\s\032011512592\scratchpad\redesign\part1_shots.py`, built from `…\scratchpad\webtest\modern_audit.py` and `…\scratchpad\webtest\en_check.py` (same folder). If the scratchpad was cleared, write it from the requirements below.
- Output: `…\scratchpad\redesign\part1\*.png` and a JSON report next to them.

- [ ] **Step 1: Run tsc and the full suite** from PowerShell → tsc exit 0; Vitest 29 files (27 + `theme-tokens` + `theme-guard`; the helper files are not collected), all green, no FAIL.

- [ ] **Step 2: Take the screenshots.** Dev servers already run (API on 3001, Vite on 5173; do not restart them). Log in through `/login` as the demo cashier `sari@rindang.demo` / `rindang123` for `/pos` and `/kds`, and as the owner `owner@pos01.local` / `admin123` for `/admin`. Capture:

  | Screen | URL | Viewports |
  |---|---|---|
  | Login | `/login` | 1280×800 |
  | Cashier, empty cart and with 3 items | `/pos` | 1280×800, 1920×865 |
  | Checkout modal open | `/pos` | 1280×800 |
  | Admin dashboard, inventory, menu, tables, settings, reports | `/admin`, `/admin/inventory`, `/admin/menu`, `/admin/tables`, `/admin/settings`, `/admin/reports` | 1280×800 |
  | KDS | `/kds` | 1280×800 |
  | QR guest menu and cart sheet | `/m/a01?t=oQpU19Q7jqIxJP0n3RdGiRnD` (never regenerate this token) | 360×780, 390×844 |

  For every shot the script records: `document.documentElement.scrollWidth > innerWidth` (horizontal overflow), elements whose `scrollWidth > clientWidth` with `overflow: hidden` and visible text (clipped text), console errors, and, on `/pos` at 1280×800, the number of product cards fully inside the viewport.

- [ ] **Step 3: Check the results.** Pass means: zero horizontal overflow on every shot; no clipped text other than intentional 2-line clamps on card names; zero console errors; at least 8 fully visible menu cards on `/pos` at 1280×800 (spec anti-goal); and, by looking at the screenshots, terracotta appears only in the six roles of spec §6.1.

- [ ] **Step 4: Audit against the new `design.md`.** Walk the §7 checklist of the rewritten `design.md` over the screenshots and list each item as pass or fail with the screenshot name. Fix any fail in the owning task's files, rerun Steps 1–3, and commit the fix as `fix(theme): …` with the trailer.

- [ ] **Step 5: Report** to the owner (in Indonesian): the test counts, the screenshot folder path, the audit table, and anything parked for Part 2.
