# Nomor Penanda (Number Stands) dan Meja Tanpa Status Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pesanan dine-in di kasir memakai nomor penanda (1 sampai jumlah penanda outlet) sebagai pengganti pilih meja, status meja kosong/terpakai dimatikan, dan halaman Tables & QR diringkas dengan cetak semua stiker.

**Architecture:** Kolom baru `orders.stand_number` dan `outlets.stand_count` (migrasi 012). Server mewajibkan nomor penanda untuk checkout dine-in dari kasir (kecuali sinkron offline) dan mengisi label `Stand N` ke field `table_label` yang sudah dibaca KDS dan Ready orders, jadi tampilan hilir tidak perlu jalur baru. Kasir mengganti `TablePickerModal` dengan `StandPickerModal`; struk dan tiket memakai label yang sama lewat `standLabel()`. Penandaan `OCCUPIED`, tab Occupied tables, dan rute release dihapus.

**Tech Stack:** TypeScript, node:sqlite, Hono + zod 4, React 19 + Tailwind 4, Phosphor icons, Vitest (node + jsdom).

**Spec:** `docs/superpowers/specs/2026-12-31-number-stands-design.md`

## Global Constraints

- Teks UI dalam bahasa Inggris, tanpa em dash; angka dan tanggal format id-ID.
- Token ukuran huruf: `text-caption|meta|body|lead|title|heading|display`; warna lewat token `var(--color-*)` (theme guard melarang kelas palet bernama).
- Target sentuh minimal `48px`; tombol, chip, dan tile tanpa garis (design.md §5).
- Ikuti akhir baris file yang diubah (CRLF atau LF); jangan campur.
- Vitest dari PowerShell: `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 <files>`. Typecheck `npx tsc --noEmit -p .`. Build `npm run build` lalu hapus `dist`. `git diff --check` bersih.
- Jangan stage `data/`. Jangan regenerasi token QR meja. Jangan `seed:demo --reset`. Kolom `tables.status` tidak dihapus dari database.
- Commit hanya bila pemilik meminta; pesan commit diakhiri `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Penanda: `MIN_STAND_COUNT = 1`, `MAX_STAND_COUNT = 99`, `DEFAULT_STAND_COUNT = 30`; label persis `Stand 12` (`standLabel(12)`).
- Pesan error server, persis:
  - `STAND_REQUIRED` (400): `Choose a stand number for this dine-in order.`
  - `STAND_OUT_OF_RANGE` (400): `Stand 45 doesn't exist. This outlet has stands 1 to 30.` (angka dari input dan `stand_count`)
  - Validasi `standCount` di Settings (server dan klien): `Number stands must be a whole number from 1 to 99.`

## Review Focus

1. Pesanan offline yang antre sebelum pembaruan (dine-in dengan `tableId`, tanpa `standNumber`) disinkron → diterima, `stand_number` NULL, tidak ada error (tes di Task 2).
2. Pemilik menurunkan `Number stands` dari 30 ke 20 saat ada bill tersimpan dengan penanda 25 → checkout bill itu ditolak `STAND_OUT_OF_RANGE` dengan pesan yang menyebut 1 to 20, bukan error 500 (tes di Task 2).
3. Kasir memilih penanda lalu mengganti tipe ke Takeaway → payload checkout membawa `standNumber: null`, dan struk tidak menulis `Stand N` (tes di Task 4).
4. `Print all stickers` dengan pop-up diblokir → banner `The browser blocked the print window. Allow pop-ups or use Download SVG.`; jendela dibuka sebelum SVG diunduh supaya tidak diblokir (tes di Task 6).
5. `Number stands` diisi `0`, `100`, atau kosong → pesan validasi di form, tidak ada request PATCH; server juga menolak `100` (tes di Task 1 dan Task 5).

---

### Task 1: Skema, helper penanda, dan pengaturan jumlah penanda di server

**Files:**
- Create: `src/server/db/migrations/012_number_stands.sql`
- Create: `src/shared/stands.ts`
- Modify: `src/server/services/catalogService.ts` (`OutletProfileRecord`, baris outlet, `updateOutletProfile`)
- Modify: `src/server/routes/settings.ts` (skema body outlet)
- Modify: `src/client/lib/api.ts` (`OutletProfileDto.standCount`, input `updateOutlet`)
- Test: `tests/server/db-migrate.test.ts`, `tests/server/catalog.test.ts` (blok outlet settings yang memakai `kdsSlaWarnMin`), `tests/shared/stands.test.ts`

**Interfaces:**
- Produces:
  - `src/shared/stands.ts`: `MIN_STAND_COUNT`, `MAX_STAND_COUNT`, `DEFAULT_STAND_COUNT`, `standLabel(n: number): string`, `standLabelSql(orderAlias: string): string` → `CASE WHEN <alias>.stand_number IS NOT NULL THEN 'Stand ' || <alias>.stand_number END`
  - `OutletProfileRecord.standCount: number` / `OutletProfileDto.standCount: number`; `updateOutletProfile` menerima `standCount?: number`

- [ ] **Step 1: Tulis tes yang gagal**
  - `tests/shared/stands.test.ts`: `expect(standLabel(12)).toBe('Stand 12')`; `expect(standLabelSql('o')).toBe("CASE WHEN o.stand_number IS NOT NULL THEN 'Stand ' || o.stand_number END")`; konstanta `1`, `99`, `30`.
  - `db-migrate.test.ts`: ubah keempat `toBe(11)` menjadi `toBe(12)`; tambahkan tes bahwa `PRAGMA table_info(orders)` memuat `stand_number` dan `PRAGMA table_info(outlets)` memuat `stand_count` dengan default `30`.
  - `catalog.test.ts`: `PATCH /api/settings/outlet` dengan `{ standCount: 20 }` → 200 dan `outlet.standCount === 20`; `{ standCount: 100 }` → 400 dengan pesan `Number stands must be a whole number from 1 to 99.`; `GET /api/settings` → `outlet.standCount === 30` untuk outlet baru.

- [ ] **Step 2: Jalankan, pastikan gagal**
  Run: `npx vitest run --maxWorkers=1 tests/shared/stands.test.ts tests/server/db-migrate.test.ts tests/server/catalog.test.ts`
  Expected: FAIL (modul `stands` tidak ada, jumlah migrasi 11, `standCount` undefined).

- [ ] **Step 3: Implementasi**
  - Migrasi 012:
    ```sql
    ALTER TABLE orders ADD COLUMN stand_number INTEGER NULL CHECK (stand_number IS NULL OR stand_number BETWEEN 1 AND 99);
    ALTER TABLE outlets ADD COLUMN stand_count INTEGER NOT NULL DEFAULT 30 CHECK (stand_count BETWEEN 1 AND 99);
    ```
  - `stands.ts` sesuai Interfaces.
  - Skema settings: `standCount: z.number().int(MSG).min(1, MSG).max(99, MSG).optional()` dengan `MSG` = pesan di Global Constraints.
  - `updateOutletProfile`: tulis `stand_count` bila `input.standCount !== undefined`; baca ke `standCount`.

- [ ] **Step 4: Jalankan tes yang sama** → PASS. Lalu `npx tsc --noEmit -p .` → 0.

- [ ] **Step 5: Commit** (`feat(stands): stand_number and stand_count columns, outlet setting`)

---

### Task 2: Nomor penanda di pesanan server, tanpa status meja terpakai

**Files:**
- Modify: `src/server/services/orderService.ts` (`SaveHoldDraftInput`, `CheckoutPosOrderInput`, `OfflineOrderPayload`, `OrderRecord`, `resolveOrderContext`, semua INSERT/UPDATE `orders` yang menulis `table_id`, pemetaan baris ke `OrderRecord`, ringkasan draft, blok `Mark DINE_IN table OCCUPIED`)
- Modify: `src/server/routes/orders.ts` (`saveDraftSchema`, `checkoutSchema`, `offlineOrderSchema`)
- Modify: `src/server/services/kdsService.ts`, `src/server/services/activeOrdersService.ts` (label dan `standNumber`)
- Modify: `src/server/db/demoSeed.ts` (`placeOrder`, `holdDraftForDemo`, blok status meja)
- Modify: `src/client/lib/api.ts` (`OrderRecordDto.standNumber`, ringkasan draft `standNumber`, `ActiveOrderSummaryDto.standNumber`, input hold/checkout `standNumber`)
- Test: `tests/server/orders.test.ts`, `tests/server/kds.test.ts`, `tests/server/active-orders.test.ts`; perbarui fixture checkout dine-in POS di `tests/server/reports.test.ts`, `catalog.test.ts`, `realtime-hub.test.ts`, `payment-provider.test.ts`, `demo-seed.test.ts` bila gagal karena `STAND_REQUIRED`

**Interfaces:**
- Consumes: `standLabelSql`, `MAX_STAND_COUNT` dari Task 1.
- Produces:
  - Input hold/checkout/offline: `standNumber?: number | null` (zod: `z.number().int().min(1).max(99).nullable().optional()`)
  - `OrderRecord.standNumber: number | null`; ringkasan draft `standNumber: number | null`
  - `ActiveOrderSummary.standNumber: number | null`; `tableLabel` berisi `Stand N` untuk pesanan berpenanda
  - KDS `tableLabel` berisi `Stand N`, jadi `formatOrderLocationLabel` menghasilkan `Stand N`

Aturan di `resolveOrderContext`:
- `orderType !== 'DINE_IN'` → `standNumber = null`.
- `source === 'POS'`, `DINE_IN`, `strict`, bukan sinkron offline, dan `standNumber` kosong → `STAND_REQUIRED`.
- `standNumber` terisi dan bukan sinkron offline → harus `<= outlets.stand_count`, kalau tidak `STAND_OUT_OF_RANGE`.
- Sinkron offline: `standNumber` opsional, hanya dibatasi skema 1–99.
- Pesanan QR tidak berubah. Validasi `tableId` yang ada dibiarkan untuk payload lama.

- [ ] **Step 1: Tulis tes yang gagal** (`orders.test.ts`)
  - `checkout DINE_IN POS without standNumber` → 400 `STAND_REQUIRED`, pesan persis.
  - `checkout DINE_IN POS standNumber 12` → 200, `order.standNumber === 12`, `order.tableId === null`.
  - `checkout TAKEAWAY with standNumber 12` → tersimpan `standNumber === null`.
  - Review Focus 2: set `stand_count = 20`, simpan draft dine-in dengan `standNumber: 25` (draft tidak strict, jadi berhasil), lalu checkout draft itu → 400 `STAND_OUT_OF_RANGE` dengan pesan `Stand 25 doesn't exist. This outlet has stands 1 to 20.`
  - Review Focus 1: sinkron offline dine-in dengan `tableId` meja aktif dan tanpa `standNumber` → diterima, `stand_number` NULL.
  - Ubah tes lama di `orders.test.ts:229-233`: setelah checkout dine-in, `tables.status` tetap `'AVAILABLE'`.
  - `kds.test.ts`: tiket dari checkout dine-in POS `standNumber: 7` → `locationLabel === 'Stand 7'`.
  - `active-orders.test.ts`: ringkasan membawa `standNumber: 7` dan `tableLabel: 'Stand 7'`; pesanan QR tetap `tableLabel` = label meja dan `standNumber: null`.

- [ ] **Step 2: Jalankan, pastikan gagal**
  Run: `npx vitest run --maxWorkers=1 tests/server/orders.test.ts tests/server/kds.test.ts tests/server/active-orders.test.ts`

- [ ] **Step 3: Implementasi** sesuai aturan di atas.
  - Kolom `stand_number` ikut di setiap INSERT/UPDATE `orders` yang sekarang menulis `table_id`.
  - Hapus blok `UPDATE tables SET status = 'OCCUPIED'`.
  - Query KDS dan active orders: `COALESCE(t.label, ${standLabelSql('o')}) AS table_label` plus `o.stand_number`.
  - Demo seed: pesanan dine-in POS memakai `standNumber` acak `1..30` (dari `this.rng`) dan tanpa `tableId`; draft demo memakai `standNumber: 8`; hapus blok yang menyetel `tables.status` (OCCUPIED/AVAILABLE).

- [ ] **Step 4: Jalankan semua tes server** `npx vitest run --maxWorkers=1 tests/server tests/shared` → PASS. Fixture lama yang gagal karena `STAND_REQUIRED` mendapat `standNumber` (misalnya `5`); jangan longgarkan aturannya. Lalu `npx tsc --noEmit -p .` → 0. Fixture klien yang gagal tsc karena field DTO baru mendapat `standNumber: null`.

- [ ] **Step 5: Commit** (`feat(stands): stand number on POS dine-in orders, no more occupied tables`)

---

### Task 3: Hapus tab Occupied tables dan rute release

**Files:**
- Modify: `src/server/services/qrOrderService.ts` (hapus `OccupiedTableOrderSummary`, `OccupiedTableSummary`, `occupiedTables` dari hasil queue, `ReleasedTableRecord`, `releaseTable`)
- Modify: `src/server/routes/qr.ts` (hapus `occupiedTables` dari respons queue dan rute `POST /api/pos/tables/:id/release`)
- Modify: `src/client/lib/api.ts` (hapus `OccupiedTableOrderSummaryDto`, `OccupiedTableSummaryDto`, `ReleasedTableDto`, `occupiedTables` dari DTO queue, `posQrApi.releaseTable`)
- Modify: `src/client/features/pos/QrQueueDrawer.tsx` (hapus `DrawerTab`, tablist, panel tables, props `occupiedTables` dan `onReleaseTable`; drawer langsung menampilkan daftar pesanan QR yang menunggu)
- Modify: `src/client/features/pos/PosPage.tsx` (hapus `onReleaseTable` dan state `occupiedTables`)
- Test: `tests/server/qr-orders.test.ts`, `tests/client/kds-and-qr-drawer.test.tsx`, `tests/client/ready-orders.test.tsx`

- [ ] **Step 1: Ubah tes**
  - `qr-orders.test.ts:1210-1235`: setelah konfirmasi, respons queue tidak punya properti `occupiedTables` dan `tables.status` tetap `'AVAILABLE'`.
  - Tes baru: `POST /api/pos/tables/<id>/release` → 404.
  - `kds-and-qr-drawer.test.tsx`: hapus tes tab Occupied tables dan Release table. Tambah tes bahwa drawer tidak merender `role="tablist"` dan tidak ada tombol `Release table`.
  - Mock `getQueue` di semua tes klien memakai `{ pendingOrders: [...] }` saja.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest run --maxWorkers=1 tests/server/qr-orders.test.ts tests/client/kds-and-qr-drawer.test.tsx`
- [ ] **Step 3: Implementasi** sesuai Files.
- [ ] **Step 4: Jalankan** tes di atas plus `tests/client/ready-orders.test.tsx` → PASS; `npx tsc --noEmit -p .`.
- [ ] **Step 5: Commit** (`refactor(qr): drop occupied tables and table release`)

---

### Task 4: Pilih nomor penanda di kasir

**Files:**
- Create: `src/client/features/pos/StandPickerModal.tsx`
- Delete: `src/client/features/pos/TablePickerModal.tsx`
- Modify: `src/client/features/pos/activeOrders.ts` (`busyStandNumbers`)
- Modify: `src/client/features/pos/CartPanel.tsx` (field penanda)
- Modify: `src/client/features/pos/PosPage.tsx` (state, payload, label struk/tiket, resume draft, `standCount` dari settings)
- Modify: `src/client/lib/offlineDb.ts` (`standNumber` di payload antrean)
- Test: `tests/client/pos-modals.test.tsx`, `tests/client/pos-screen.test.tsx`, `tests/client/ready-orders.test.tsx`

**Interfaces:**
- Consumes: `standLabel`, `DEFAULT_STAND_COUNT` (Task 1); `ActiveOrderSummaryDto.standNumber`, input checkout/hold `standNumber`, draft `standNumber` (Task 2); `OutletProfileDto.standCount` (Task 1).
- Produces:
  - `StandPickerModal({ open, standCount, selectedStand, busyStands, onSelect, onClose }: { open: boolean; standCount: number; selectedStand: number | null; busyStands: ReadonlySet<number>; onSelect: (stand: number | null) => void; onClose: () => void })`
  - `busyStandNumbers(orders: ActiveOrdersDto | null): Set<number>`: penanda dari `ready` dan `inKitchen` yang `standNumber !== null`
  - `CartPanel` props `selectedStand: number | null`, `onOpenStandPicker: () => void`, `standRequired?: boolean` (menggantikan `selectedTable`, `onOpenTablePicker`, `tableRequired`)
  - `PosPage` prop `standCount?: number` (bawaan `DEFAULT_STAND_COUNT`); prop `onOpenTablePicker` dihapus

UI:
- Modal berjudul `Choose stand number`. Grid tile 1..`standCount`, tiap tile minimal `56×56px`, `aria-pressed` untuk yang terpilih (isian `--color-accent`, teks `--color-on-accent`).
- Tile yang sibuk memakai `aria-label="Stand 12, still on an open order"` dan baris kecil `Open order`, tetap bisa dipilih.
- Footer: `Clear stand` (secondary, hanya bila ada pilihan) dan `Close`. Memilih tile langsung menutup modal.
- Field di keranjang memakai ikon `Hash`, teks `Stand no.` saat kosong dan `Stand 12` saat terisi. Peringatan memakai gaya `fieldClass(true)` yang sama dengan peringatan meja sekarang. Hint `sr-only` id `pos-stand-required-hint`: `Dine-in orders need a stand number.`
- Tombol bayar saat `standRequired` membuka modal penanda.

Aturan:
- `standRequired = orderType === 'DINE_IN' && selectedStand === null`, selalu, tidak bergantung ada meja atau tidak.
- Payload hold, checkout, dan offline membawa `standNumber: orderType === 'DINE_IN' ? selectedStand : null` dan tidak membawa `tableId`.
- Struk dan tiket stasiun memakai `tableLabel: orderType === 'DINE_IN' && selectedStand ? standLabel(selectedStand) : null`.
- Resume draft memulihkan `draft.standNumber`. Penanda dikosongkan di setiap titik yang sekarang mengosongkan meja (selesai bayar, kosongkan keranjang).
- `standCount` dibaca dari `getSettings().outlet.standCount` dan disimpan di cache yang sama dengan nama outlet untuk offline.

- [ ] **Step 1: Tulis tes yang gagal**
  - `pos-modals.test.tsx` (ganti tes TablePicker):
    - `standCount 5` → 5 tile `Stand 1..5`.
    - `busyStands {3}` → tile bernama `Stand 3, still on an open order` dan bisa dipilih (`onSelect(3)`).
    - `Clear stand` → `onSelect(null)`.
  - `ready-orders.test.tsx`: `busyStandNumbers` mengembalikan `{7}` dari satu pesanan ready `standNumber 7` dan mengabaikan `standNumber: null`.
  - `pos-screen.test.tsx`:
    - Ubah tes meja dine-in menjadi tes penanda: dine-in tanpa penanda → tombol bayar membuka `Choose stand number`; pilih `Stand 12` → field berbunyi `Stand 12`; checkout mengirim `standNumber: 12` tanpa `tableId`.
    - Review Focus 3: pilih `Stand 12`, ganti ke Takeaway, checkout → `standNumber: null`.
    - Draft dengan `standNumber: 8` dibuka → field `Stand 8`.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest run --maxWorkers=1 tests/client/pos-modals.test.tsx tests/client/pos-screen.test.tsx tests/client/ready-orders.test.tsx`
- [ ] **Step 3: Implementasi** sesuai Interfaces, UI, dan Aturan.
- [ ] **Step 4: Jalankan** tes di atas → PASS; `npx tsc --noEmit -p .` → 0.
- [ ] **Step 5: Commit** (`feat(pos): stand number picker replaces the table picker`)

---

### Task 5: Field Number stands di Settings

**Files:**
- Modify: `src/client/features/admin/CouponSettingsPage.tsx` (tab `outlet`, di bawah field KDS SLA)
- Test: `tests/client/admin-shell.test.tsx` (blok tes settings outlet)

UI: `LabeledInput` id `outlet-stand-count`, label `Number stands`, `inputMode="numeric"`, hint `How many numbered stands the cashier hands out for dine-in orders (1 to 99).` Disimpan bersama form outlet yang sudah ada (satu tombol simpan).

- [ ] **Step 1: Tulis tes yang gagal**
  - Field memuat `30` dari settings.
  - Ubah ke `20` → PATCH body `standCount: 20`.
  - Review Focus 5: `0`, `100`, dan kosong masing-masing → banner error `Number stands must be a whole number from 1 to 99.` dan tidak ada PATCH.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest run --maxWorkers=1 tests/client/admin-shell.test.tsx`
- [ ] **Step 3: Implementasi.**
- [ ] **Step 4: Jalankan** → PASS; `npx tsc --noEmit -p .`.
- [ ] **Step 5: Commit** (`feat(settings): number stands field`)

---

### Task 6: Tables & QR diringkas, chip area compact, cetak semua stiker

**Files:**
- Create: `src/client/features/admin/tableStickers.ts`
- Modify: `src/client/features/admin/TableQrPage.tsx`
- Modify: `src/server/routes/catalog.ts` (hapus `tableStatusSchema` dan `status` dari skema create/update meja), `src/server/services/catalogService.ts` (hapus `status` dari input dan record meja; kolom DB tetap)
- Modify: `src/client/lib/api.ts` (`TableDto` dan input simpan meja tanpa `status`)
- Test: `tests/client/table-stickers.test.ts`, `tests/client/admin-shell.test.tsx` (blok TableQrPage), `tests/server/catalog.test.ts` (tes meja), fixture `TableDto` di `tests/client/pos-modals.test.tsx`

**Interfaces:**
- Produces: `interface StickerInput { label: string; area: string; code: string; svgText: string }`; `buildStickerSheetHtml(stickers: StickerInput[], title: string): string`. Fungsi ini menghasilkan dokumen print lengkap: satu `.sticker` per input, isi sama dengan stiker sekarang, semua teks di-escape, `.sticker { break-inside: avoid; }`, grid 2 kolom, dan `window.print()` saat load.

UI:
- Kolom tabel tinggal `Table` (nama + kode), `Area`, `Action`.
- Field `Table status` dihapus dari form.
- Chip area memakai `FilterChips` `size="compact"`, label `Filter tables by area`, chip `All` lalu tiap area, dengan jumlah meja.
- Tombol header `Print all stickers` (secondary, ikon `Printer`) di kiri `Add table`. Tombol ini mencetak meja aktif di area yang dipilih, dan disabled bila tidak ada meja aktif yang tampil.
- `Print sticker` di View QR memakai `buildStickerSheetHtml` dengan satu stiker.

Alur cetak semua:
1. `window.open('', '_blank', 'width=900,height=700')` dipanggil sinkron di handler klik, sebelum `await` apa pun. Bila hasilnya null, tampilkan banner blokir yang sudah ada.
2. `popup.opener = null`, lalu tulis halaman `Preparing QR stickers...`.
3. `Promise.all` atas `catalogApi.fetchTableQrSvg(table.id, origin)`.
4. Bila gagal: tutup popup dan tampilkan banner `Couldn't prepare the QR stickers. <pesan server>`.
5. Bila berhasil: tulis `buildStickerSheetHtml(...)` dengan judul `QR stickers`.

- [ ] **Step 1: Tulis tes yang gagal**
  - `table-stickers.test.ts`: dua input menghasilkan dua `class="sticker"`; label `<b>&` muncul sebagai `&lt;b&gt;&amp;`; memuat `window.print()`.
  - `admin-shell.test.tsx`:
    - Header kolom `['Table', 'Area', 'Action']`.
    - Tidak ada teks `Free`, `Occupied`, `QR token`, atau combobox `Table status` di form Edit.
    - Grup `Filter tables by area` ber-`data-size="compact"`.
    - Review Focus 4: `window.open` mengembalikan null → banner blokir dan `fetchTableQrSvg` tidak dipanggil.
    - Jalur sukses: `window.open` dipanggil sebelum fetch selesai, lalu dokumen popup memuat satu stiker per meja aktif di area terpilih.
  - `catalog.test.ts`: `PATCH` meja dengan `{ label: 'Meja 1', status: 'OCCUPIED' }` → 200 (zod membuang kunci yang tidak dikenal) dan kolom `tables.status` tetap `'AVAILABLE'`.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest run --maxWorkers=1 tests/client/table-stickers.test.ts tests/client/admin-shell.test.tsx tests/server/catalog.test.ts`
- [ ] **Step 3: Implementasi.**
- [ ] **Step 4: Jalankan** → PASS; `npx tsc --noEmit -p .`.
- [ ] **Step 5: Commit** (`feat(tables): leaner Tables & QR page with print all stickers`)

---

### Task 7: design.md, verifikasi penuh, cek browser

**Files:**
- Modify: `design.md`:
  - aturan field meja di keranjang kasir menjadi field `Stand no.` dan modal `Choose stand number`;
  - panel QR kasir tanpa tab Occupied tables;
  - halaman Tables & QR;
  - Settings `Number stands`;
  - label `Stand N` di struk, KDS, dan Ready orders.

- [ ] **Step 1:** Perbarui design.md sesuai daftar di atas, dengan tanggal 2026-12-31 dan rujukan ke spec. Tanpa em dash.
- [ ] **Step 2:** `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1` → semua lulus. `npx tsc --noEmit -p .` → 0. `npm run build` → 0, lalu hapus `dist`. `git diff --check` → bersih.
- [ ] **Step 3:** Cek browser (Playwright, API tiruan) di `1280×800` dan `1024×768`:
  - keranjang dine-in menampilkan `Stand no.`;
  - modal penanda tanpa luapan mendatar, tile ≥ 48px;
  - halaman Tables & QR tiga kolom;
  - panel QR kasir tanpa tablist.
- [ ] **Step 4: Commit** (`docs: number stands in design.md`)
