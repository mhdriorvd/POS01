# Kategori Add-on (Syrup, Topping) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kategori menu bisa ditandai Add-on; item di dalamnya tersembunyi dari kasir dan menu QR, dan otomatis menjadi grup pilihan opsional di setiap menu yang mencentang kategori itu.

**Architecture:** Server menyalin item add-on menjadi grup varian biasa (`variant_groups.addon_category_id`, `variants.addon_product_id`) lewat satu fungsi sinkron `syncAddonCategory`, dipanggil setiap kali item, kategori, atau pilihan add-on sebuah menu berubah. Kasir, menu QR, harga, potong stok, HPP dan laporan tetap memakai jalur varian yang sudah ada. Klien hanya mengirim daftar `addonCategoryIds` per menu dan menyaring kategori add-on dari katalog kasir.

**Tech Stack:** TypeScript, node:sqlite, Hono + zod 4, React 19 + Tailwind 4, Vitest (node + jsdom).

**Spec:** `docs/superpowers/specs/2026-12-29-addon-categories-design.md`

## Global Constraints

- Teks UI dalam bahasa Inggris, tanpa em dash; angka dan tanggal format id-ID.
- Token ukuran huruf: `text-caption|meta|body|lead|title|heading|display` (bukan `text-[..rem]`).
- File berakhiran CRLF; jangan campur akhir baris.
- Vitest dijalankan dari PowerShell: `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 <files>`.
- Typecheck `npx tsc --noEmit -p .`; build `npm run build` lalu hapus `dist`; `git diff --check` bersih.
- Jangan stage `data/`. Jangan regenerasi token QR meja. Jangan `seed:demo --reset`.
- Commit hanya di branch kerja fitur, bukan `main`; pesan commit diakhiri `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Grup add-on: nama = nama kategori, `is_required 0`, `is_multi_select 1`, `preset NULL`, `sort_order = 1000 + categories.sort_order`.
- Opsi add-on: nama = nama produk, `price_delta = base_price`, `is_default 0`, `sort_order` = indeks urutan produk (`sort_order`, lalu nama), `is_active 1`, aturan `ADD` per baris resep (`target_ingredient_id`, `qty`).

## Review Focus

1. Item add-on dinonaktifkan (`isActive: false`) → opsinya hilang dari semua menu yang mencentang kategorinya (tes di Task 2).
2. Stok bahan item add-on habis → opsi tampil di `unavailableVariantIds` menu itu (Sold out), menu tetap tersedia (tes di Task 2).
3. Menu disimpan ulang dari admin tanpa mengubah add-on (klien mengirim `variantGroups` tanpa grup add-on dan `addonCategoryIds` yang sama) → id grup dan id opsi add-on tidak berubah, jadi keranjang offline tetap valid (tes di Task 2).
4. Kategori add-on diganti nama → nama grup di semua menu ikut; tanda Add-on dicabut → grup itu terhapus dari semua menu (tes di Task 2).
5. Pesanan QR yang langsung mengirim `productId` item add-on → ditolak `404 PRODUCT_NOT_FOUND` (tes di Task 3).

---

### Task 1: Skema dan tanda Add-on di kategori

**Files:**
- Create: `src/server/db/migrations/008_addon_categories.sql`
- Modify: `src/server/services/catalogService.ts` (CategoryRecord, Create/UpdateCategoryInput, CategoryRow, toCategoryRecord, createCategory, updateCategory)
- Modify: `src/server/routes/catalog.ts` (createCategorySchema, updateCategorySchema)
- Modify: `src/client/lib/api.ts` (CategoryDto, createCategory/updateCategory payload)
- Test: `tests/server/db-migrate.test.ts`, `tests/server/addon-categories.test.ts` (baru)

**Interfaces:**
- Produces: kolom `categories.is_addon`, `variant_groups.addon_category_id`, `variants.addon_product_id`; `CategoryRecord.isAddon: boolean`; `CreateCategoryInput.isAddon?: boolean`; `UpdateCategoryInput.isAddon?: boolean`; `CategoryDto.isAddon?: boolean` (opsional agar katalog lama di cache tetap terbaca).

- [ ] **Step 1: Tulis tes gagal**

Di `db-migrate.test.ts`: ubah tiga ekspektasi jumlah migrasi `7` → `8`, dan di tes pertama tambahkan:
```ts
const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
expect(cols('categories')).toContain('is_addon');
expect(cols('variant_groups')).toContain('addon_category_id');
expect(cols('variants')).toContain('addon_product_id');
```
Buat `tests/server/addon-categories.test.ts` dengan `setup()` dan `ownerToken()` meniru `tests/server/standard-groups.test.ts`, lalu:
```ts
it('saves and returns the add-on mark on a category', async () => {
  // POST /api/catalog/categories { name: 'Syrup', isAddon: true } → 201, category.isAddon === true
  // POST { name: 'Coffee' } → category.isAddon === false
  // PATCH /api/catalog/categories/:id { isAddon: false } on Syrup → category.isAddon === false
});
```

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `npx vitest run --maxWorkers=1 tests/server/db-migrate.test.ts tests/server/addon-categories.test.ts`
Expected: FAIL (jumlah migrasi 7, `isAddon` undefined).

- [ ] **Step 3: Migrasi `008_addon_categories.sql`**

```sql
-- Marks a menu category whose items are add-ons (syrup, topping): hidden from the cashier and
-- QR menu, and copied as an option group into the menus that tick it.
ALTER TABLE categories ADD COLUMN is_addon INTEGER NOT NULL DEFAULT 0 CHECK (is_addon IN (0, 1));
-- The add-on category an option group was made from; NULL for standard and hand-made groups.
ALTER TABLE variant_groups ADD COLUMN addon_category_id TEXT NULL REFERENCES categories(id) ON DELETE CASCADE;
-- The add-on item an option was made from; NULL for every other option.
ALTER TABLE variants ADD COLUMN addon_product_id TEXT NULL REFERENCES products(id) ON DELETE SET NULL;
```

- [ ] **Step 4: Service dan route kategori**

`isAddon` dibaca dari `is_addon === 1`; `createCategory` menyimpan `input.isAddon ? 1 : 0`; `updateCategory` menambah `is_addon = ?` bila `input.isAddon !== undefined`. Skema zod: `isAddon: z.boolean().optional()` di kedua skema. `api.ts`: `isAddon?: boolean` di `CategoryDto` dan di payload `createCategory`/`updateCategory`.

- [ ] **Step 5: Jalankan tes, pastikan lulus**

Run: perintah Step 2. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/server/db/migrations/008_addon_categories.sql src/server/services/catalogService.ts src/server/routes/catalog.ts src/client/lib/api.ts tests/server/db-migrate.test.ts tests/server/addon-categories.test.ts
git commit -m "feat(catalog): mark a menu category as add-on"
```

---

### Task 2: Grup add-on otomatis di menu

**Files:**
- Modify: `src/server/services/catalogService.ts`
- Modify: `src/server/routes/catalog.ts` (createProductSchema, updateProductSchema)
- Modify: `src/client/lib/api.ts` (VariantGroupDto, SaveProductPayload)
- Test: `tests/server/addon-categories.test.ts`

**Interfaces:**
- Consumes: kolom dan `CategoryRecord.isAddon` dari Task 1.
- Produces:
  - `export function syncAddonCategory(db: DatabaseSync, outletId: string, categoryId: string): void`
  - `VariantGroupRecord.addonCategoryId: string | null` dan `VariantGroupDto.addonCategoryId?: string | null`
  - `CreateProductInput.addonCategoryIds?: string[]`, `UpdateProductInput.addonCategoryIds?: string[]`, `SaveProductPayload.addonCategoryIds?: string[]`
  - Zod: `addonCategoryIds: z.array(z.string().trim().min(1)).max(10).optional()` di kedua skema produk.

- [ ] **Step 1: Tulis tes gagal** (semua lewat API `/api/catalog/...` kecuali disebut lain)

Fixture: kategori `Coffee` (biasa) dan `Syrup` (add-on, sortOrder 3); bahan `Hazelnut syrup` (ml, stok 1000) dan `Milk`; item add-on `Hazelnut` (Rp5.000, resep hazelnut 20 ml) dan `Vanilla` (Rp4.000, tanpa resep) di `Syrup`; menu `Latte` di `Coffee` dengan `addonCategoryIds: [syrupId]`.

```ts
it('gives a menu that ticks an add-on category an optional multi-pick group of its items', ...)
  // Latte.variantGroups has one group with addonCategoryId === syrupId:
  // name 'Syrup', isRequired false, isMultiSelect true, preset null, sortOrder 1003
  // variants by product sortOrder then name: ['Hazelnut', 'Vanilla'], priceDeltaRp [5000, 4000], isDefault false
  // Hazelnut rules: [{ ruleType: 'ADD', targetIngredientId: hazelnutId, qty: 20 }]; Vanilla rules: []

it('follows price, recipe, name and new items of the add-on category', ...)
  // PATCH Hazelnut { priceRp: 6000, name: 'Hazelnut syrup' } and POST new item 'Caramel' in Syrup
  // → Latte group variants: names ['Caramel', 'Hazelnut syrup', 'Vanilla'] (same sortOrder → by name), Hazelnut delta 6000

it('drops an option when its add-on item is turned off', ...)          // Review Focus 1
  // PATCH Vanilla { isActive: false } → Latte group names ['Hazelnut']

it('marks the option sold out when the add-on ingredient runs out', ...) // Review Focus 2
  // set Hazelnut syrup stock to 0 (UPDATE ingredients SET current_stock = 0) →
  // GET /api/catalog: Latte.isAvailable true, Latte.unavailableVariantIds contains the Hazelnut option id

it('keeps add-on group and option ids when the menu is saved again', ...) // Review Focus 3
  // PATCH Latte { variantGroups: [], addonCategoryIds: [syrupId] } → same group id and option ids as before
  // PATCH Latte { name: 'Caffe Latte' } (no addonCategoryIds) → add-on group still there, same ids

it('renames the group with the category and removes it when the add-on mark is taken off', ...) // Review Focus 4
  // PATCH Syrup { name: 'Syrups' } → group name 'Syrups'
  // PATCH Syrup { isActive: false } → group not in Latte.variantGroups; PATCH { isActive: true } → back, same id
  // PATCH Syrup { isAddon: false } → no group with addonCategoryId in Latte; row gone from variant_groups

it('removes the group when the menu unticks the category', ...)
  // PATCH Latte { addonCategoryIds: [] } → no add-on group

it('rejects add-on items that are combos or have their own options, and ticks of a normal category', ...)
  // POST product in Syrup with productType 'COMBO' → 400, error "Add-ons can't be combos."
  // POST product in Syrup with variantGroups [one group] → 400, error "Add-ons can't have their own options."
  // POST product in Syrup with addonCategoryIds [syrupId] → 400, same message
  // PATCH Latte { addonCategoryIds: [coffeeId] } → 400, error "Pick an add-on category."
  // PATCH Latte { addonCategoryIds: ['nope'] } → 404 CATEGORY_NOT_FOUND
```

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `npx vitest run --maxWorkers=1 tests/server/addon-categories.test.ts`
Expected: FAIL (`addonCategoryId` undefined, grup tidak dibuat).

- [ ] **Step 3: Implementasi di `catalogService.ts`**

- `syncAddonCategory(db, outletId, categoryId)`: baca kategori. Jika `is_addon = 0` → hapus semua `variant_groups` dengan `addon_category_id = categoryId` (varian dan aturannya ikut terhapus lewat cascade) lalu selesai. Selain itu, untuk tiap grup dengan `addon_category_id = categoryId`: set nama, `is_required 0`, `is_multi_select 1`, `sort_order = 1000 + sort_order kategori`; daftar item = produk `category_id = categoryId AND is_active = 1 AND product_type = 'REGULAR'` urut `sort_order, name` (kosong bila kategori `is_active = 0`); upsert varian per item dicocokkan lewat `addon_product_id` (id varian tetap), ganti aturan resepnya dengan `ADD` per baris `product_recipes` item; hapus varian grup itu yang itemnya tidak lagi ada di daftar.
- Fungsi internal `setProductAddonGroups(db, outletId, productId, categoryIds: string[]): void`: buang duplikat; tiap id harus ada (`requireCategoryRow` → 404) dan `is_addon = 1` (selain itu 400 `VALIDATION_ERROR` "Pick an add-on category."); buat grup yang belum ada, hapus grup add-on produk itu yang tidak ada di daftar, lalu `syncAddonCategory` untuk tiap kategori di daftar.
- `saveProductVariantGroups`: kueri grup dan varian yang ada ditambah `AND addon_category_id IS NULL` (pada grup), supaya grup add-on tidak pernah dihapus atau disentuh oleh daftar manual dari klien; id grup add-on yang dikirim klien jatuh ke 404 `VARIANT_GROUP_NOT_FOUND` yang sudah ada.
- `createProduct`/`updateProduct`: bila kategori tujuan add-on → tolak `COMBO` ("Add-ons can't be combos.") dan `variantGroups` atau `addonCategoryIds` tak kosong ("Add-ons can't have their own options."). Setelah simpan: jika `addonCategoryIds !== undefined` → `setProductAddonGroups`; lalu `syncAddonCategory` untuk kategori add-on lama dan baru produk itu (bila ada).
- `updateCategory`: setelah simpan, panggil `syncAddonCategory(categoryId)` bila kategori itu add-on atau `isAddon` baru saja dicabut.
- `hydrateOutletProducts`: isi `addonCategoryId` dari kolom; lewati grup ber-`addon_category_id` yang tidak punya varian.
- Bungkus perubahan dalam `withTransaction` yang sudah dipakai fungsi pemanggil.

- [ ] **Step 4: Route dan DTO**

Tambahkan `addonCategoryIds` ke kedua skema produk (Interfaces di atas) dan sertakan dalam pemeriksaan `hasRelationUpdate` di `updateProduct`. `api.ts`: `addonCategoryId?: string | null` di `VariantGroupDto`, `addonCategoryIds?: string[]` di `SaveProductPayload`.

- [ ] **Step 5: Jalankan tes, pastikan lulus**

Run: `npx vitest run --maxWorkers=1 tests/server/addon-categories.test.ts tests/server/catalog.test.ts tests/server/standard-groups.test.ts tests/server/orders.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/server/services/catalogService.ts src/server/routes/catalog.ts src/client/lib/api.ts tests/server/addon-categories.test.ts
git commit -m "feat(catalog): add-on categories become option groups on the menus that tick them"
```

---

### Task 3: Sembunyikan add-on dari kasir dan menu QR

**Files:**
- Modify: `src/server/services/qrOrderService.ts` (`getPublicQrMenu`, kueri produk di validasi item pesanan ~baris 959)
- Modify: `src/client/features/pos/posCatalog.ts` (`PosFixtureCategory`, `normalizeCatalog`)
- Test: `tests/server/qr-orders.test.ts`, `tests/client/pos-catalog.test.ts`

**Interfaces:**
- Consumes: `CategoryRecord.isAddon` (Task 1), grup add-on (Task 2).
- Produces: `PosFixtureCategory.isAddon?: boolean`.

- [ ] **Step 1: Tulis tes gagal**

`pos-catalog.test.ts`:
```ts
it('leaves add-on categories and their items out of the cashier catalog', () => {
  // categories: Coffee, Syrup { isAddon: true }; products: Latte (Coffee, with an add-on group), Hazelnut (Syrup)
  // normalizeCatalog → categories ['Coffee'], products ['Latte'], Latte keeps its add-on variant group
});
```
`qr-orders.test.ts` (tes baru, pola setup tes yang sudah ada):
```ts
it('hides add-on categories from the public menu and refuses an add-on item as an order line', async () => {
  // GET /api/qr/:code?t=token → categories without Syrup, products without Hazelnut,
  //   Latte still has the Syrup option group
  // POST /api/qr/:code/orders with items [{ productId: hazelnutId, qty: 1 }] → 404, code PRODUCT_NOT_FOUND
});
```

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `npx vitest run --maxWorkers=1 tests/client/pos-catalog.test.ts tests/server/qr-orders.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementasi**

`normalizeCatalog`: kumpulkan id kategori `isAddon === true`; buang kategori itu dan produk yang `categoryId`-nya ada di kumpulan itu. `getPublicQrMenu`: saring dengan cara yang sama dari `catalog.categories`/`catalog.products`. Kueri produk pesanan QR: `LEFT JOIN categories c ON c.id = p.category_id` dengan syarat `COALESCE(c.is_addon, 0) = 0`, sehingga item add-on jatuh ke 404 `PRODUCT_NOT_FOUND` yang sudah ada.

- [ ] **Step 4: Jalankan tes, pastikan lulus**

Run: perintah Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/qrOrderService.ts src/client/features/pos/posCatalog.ts tests/server/qr-orders.test.ts tests/client/pos-catalog.test.ts
git commit -m "feat(pos,qr): hide add-on categories from the cashier and QR menu"
```

---

### Task 4: Admin: tanda Add-on, form item add-on, centang di menu

**Files:**
- Modify: `src/client/features/admin/StandardGroupsPanel.tsx`
- Modify: `src/client/features/admin/MenuRecipePage.tsx`
- Test: `tests/client/standard-groups-panel.test.tsx`

**Interfaces:**
- Consumes: `CategoryDto.isAddon`, `VariantGroupDto.addonCategoryId`, `SaveProductPayload.addonCategoryIds` (Task 1–2).
- Produces:
  - `StandardFormState.addons: string[]` (id kategori add-on yang dicentang); `emptyStandardForm()` → `addons: []`; `standardFormFromGroups` mengisinya dari grup ber-`addonCategoryId`.
  - Prop baru `StandardGroupsPanelProps.addonCategories: { id: string; name: string; optionNames: string[] }[]`.

- [ ] **Step 1: Tulis tes gagal** (`standard-groups-panel.test.tsx`)

```ts
it('reads ticked add-on categories from the saved groups', () => {
  // groups: one with addonCategoryId 'cat-syrup' → standardFormFromGroups(...).addons === ['cat-syrup']
});
it('shows one tick per add-on category with its items, and ticks it', async () => {
  // addonCategories [{ id: 'cat-syrup', name: 'Syrup', optionNames: ['Hazelnut', 'Vanilla'] },
  //                  { id: 'cat-top', name: 'Topping', optionNames: [] }]
  // checkbox named 'Syrup' with text 'Hazelnut, Vanilla'; 'Topping' with text 'No items yet. Add them in Menus & recipes.'
  // clicking 'Syrup' → onChange called with addons ['cat-syrup']; clicking again → []
});
```

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `npx vitest run --maxWorkers=1 tests/client/standard-groups-panel.test.tsx`
Expected: FAIL.

- [ ] **Step 3: `StandardGroupsPanel`**

Di bawah empat kotak standar, dalam grid yang sama (`sm:grid-cols-2`), satu kotak centang per `addonCategories` dengan gaya kotak yang sama: judul nama kategori, teks kecil `optionNames.join(', ')` atau `No items yet. Add them in Menus & recipes.` bila kosong.

- [ ] **Step 4: `MenuRecipePage`**

- Form kategori: kotak centang `Add-on category` dengan petunjuk `Hidden from the cashier and QR menu. Its items show up as options in the menus that tick it.`; disimpan sebagai `isAddon`. Baris kategori di daftar menampilkan badge `Add-on`.
- Form produk: `isAddonItem` = kategori terpilih `isAddon`. Bila benar: sembunyikan pilihan jenis produk, station, label, foto, Standard options, More option groups & recipe rules, Combo components, Delivery channel prices; label harga `Extra price (Rp)`; judul resep `Recipe per portion`; catatan di bawah Basics `Add-on item. The price is the extra charge; the recipe is what one portion uses.`; payload memaksa `productType: 'REGULAR'`, `station: 'NONE'`, `variantGroups: []`, `addonCategoryIds: []`.
- Menu biasa: grup manual memakai `filter((g) => !g.preset && !g.addonCategoryId)`; `addonCategories` untuk panel = kategori `isAddon && isActive` dengan `optionNames` dari produk aktif di kategori itu (urut `sortOrder`, nama); payload `addonCategoryIds: prodForm.standard.addons`.

- [ ] **Step 5: Jalankan tes, pastikan lulus**

Run: `npx vitest run --maxWorkers=1 tests/client/standard-groups-panel.test.tsx` lalu `npx tsc --noEmit -p .`
Expected: PASS, TSC tanpa error.

- [ ] **Step 6: Commit**

```bash
git add src/client/features/admin/StandardGroupsPanel.tsx src/client/features/admin/MenuRecipePage.tsx tests/client/standard-groups-panel.test.tsx
git commit -m "feat(admin): add-on categories, add-on item form, and add-on ticks on menus"
```

---

### Task 5: Dokumentasi, data dev, dan verifikasi akhir

**Files:**
- Modify: `design.md` (aturan grup varian baris 226 dan bagian Menu & recipes)
- Scratch (tidak di-commit): `scratchpad/seedmenu/addon-convert.ts`

- [ ] **Step 1: `design.md`**

Tambahkan aturan kategori add-on (spec bagian "Aturan grup add-on di menu") dan catat bahwa grup add-on dihitung sebagai grup buatan untuk aturan baris tiga kolom.

- [ ] **Step 2: Konversi data dev** (backup dulu dengan `VACUUM INTO` ke `scratchpad/seedmenu/pos01-before-addon-categories.db`)

Skrip memakai fungsi service: buat kategori `Syrup` (sortOrder 3) dan `Topping` (sortOrder 4) dengan `isAddon: true`; buat item add-on persis seperti grup manual sekarang: Syrup → Hazelnut syrup Rp5.000 (Hazelnut syrup 20 ml), Aren syrup Rp4.000 (Aren sugar syrup 20 ml); Topping → Extra espresso shot Rp6.000 (Espresso beans 18 g), Chocolate dusting Rp3.000 (Chocolate powder 5 g), Condensed milk drizzle Rp4.000 (Sweetened condensed milk 15 g), semuanya `station: 'NONE'`. Di lima menu: kirim ulang grup non-add-on tanpa grup manual bernama `Syrup`/`Topping`, plus `addonCategoryIds: [syrup, topping]`. Jalankan `--dry-run` dulu, lalu nyata. Cek: grup standar Black Aren Latte identik dengan backup.

- [ ] **Step 3: Verifikasi penuh**

Run: full Vitest, `npx tsc --noEmit -p .`, `npm run build` lalu hapus `dist`, `git diff --check`.
Expected: semua lulus.

- [ ] **Step 4: Cek browser (Playwright, data tiruan)**

Kasir 1280 dan 1024: daftar kategori tanpa Syrup/Topping; pop up Black Aren Latte menampilkan Temperature | Size, Ice level | Sugar level, lalu Syrup | Topping (dropdown), tanpa scroll horizontal. Admin: form kategori dengan centang Add-on; form item add-on tanpa bagian yang disembunyikan; centang Syrup/Topping di Standard options.

- [ ] **Step 5: Commit**

```bash
git add design.md
git commit -m "docs: add-on categories"
```
