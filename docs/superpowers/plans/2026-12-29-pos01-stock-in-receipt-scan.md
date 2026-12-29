# Stock in: Manual + Scan struk + Foto bukti, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tab Stock in mendapat cara input `Scan receipt` (struk dibaca Tesseract di perangkat, banyak baris disimpan sekaligus) dan foto bukti di kedua cara input.

**Architecture:** Server mendapat satu endpoint multipart yang menyimpan foto ke disk lalu mencatat semua baris stok masuk dalam satu transaksi di bawah satu "nota" (`stock_in_receipts`), plus endpoint untuk membuka foto. Klien memperkecil foto di perangkat, membaca struk lewat `tesseract.js` yang di-load dinamis dari aset lokal `/tesseract/`, mengurai teks dengan parser murni, lalu menampilkan daftar baris yang bisa dikoreksi.

**Tech Stack:** React 19, Vite 6, TypeScript, Tailwind 4, Hono 5 (`c.req.parseBody`, `hono/body-limit`), node:sqlite, Vitest 5.1.2, `tesseract.js@7`, `@tesseract.js-data/ind@1`, `@tesseract.js-data/eng@1`.

**Spec:** `docs/superpowers/specs/2026-12-29-pos01-stock-in-receipt-scan-design.md`

## Global Constraints

- Mulai dari working tree bersih di branch `pos01-inventory-polish`: perubahan inventory yang belum di-commit harus di-commit dulu (dengan izin pemilik). Langkah commit di rencana ini juga hanya dijalankan dengan izin pemilik.
- Teks UI dalam bahasa Inggris; angka dan tanggal format id-ID (`formatRupiah`, `formatQty`, `formatDateTimeWib`). Tanpa em dash di teks UI.
- File repo memakai CRLF; file baru dikonversi ke CRLF. Jangan stage `data/`.
- Jalankan Vitest dari **PowerShell**: `$env:NO_COLOR='1'; npx vitest run --maxWorkers=1 <files>`. Dari Git Bash sering gagal dengan `reading 'config'` / `failed to find the current suite` (masalah lingkungan, bukan kode).
- Typecheck `npx tsc --noEmit -p .`; build `npm run build` sebagai perintah terpisah, lalu hapus `dist/`.
- Foto: maksimal **3** per simpan; server menolak foto > **5 242 880** byte; tipe **image/jpeg, image/png, image/webp** dicek dari byte awal file. Klien memperkecil ke sisi terpanjang **1600 px**, JPEG kualitas **0.8**.
- Baris per simpan: **1 sampai 30**.
- Folder foto: `process.env.UPLOADS_DIR ?? './data/uploads'`, subfolder `stock-in/`. Nama file di disk = `<photoId>.<jpg|png|webp>`; tidak pernah memakai nama file dari klien.
- Foto hanya untuk OWNER (`requireAuth(['OWNER'])`), dan hanya foto milik outlet user.
- Aset Tesseract dilayani dari `/tesseract/` (folder `public/tesseract/`, di-generate, masuk `.gitignore`). Tidak ada request ke CDN.
- Endpoint lama `POST /api/inventory/stock-in` tidak diubah perilakunya.

## Review Focus

1. **Simpan gagal setelah foto tertulis** (misalnya baris 2 berisi bahan yang sudah dihapus): tidak ada stok berubah dan tidak ada file tertinggal di `UPLOADS_DIR`. Test di Task 1.
2. **Struk tanpa baris berharga** (foto buram, bukan struk): pesan `We couldn't find any items on this receipt. Check the photo or enter the purchase manually.` dan foto tetap terpasang sebagai bukti. Test di Task 7.
3. **Foto yang tidak bisa dibaca browser** (misalnya HEIC dari iPhone): pesan `This photo can't be opened. Take it again with the camera or choose a JPG or PNG.`, tidak ada upload. Test di Task 3.
4. **Offline / APK**: scan tetap jalan tanpa internet. Dicek di Task 6 dengan Playwright yang memblokir semua host selain localhost.
5. **Ketuk Save dua kali**: hanya satu request terkirim. Test di Task 3 (manual) dan Task 7 (scan).

---

### Task 1: Server: migrasi nota, penyimpanan foto, endpoint simpan nota

**Files:**
- Create: `src/server/db/migrations/006_stock_in_receipts.sql`
- Create: `src/server/lib/photoStore.ts`
- Modify: `src/server/services/inventoryService.ts` (`recordStockIn` di sekitar baris 1144; fungsi baru di bawahnya)
- Modify: `src/server/routes/inventory.ts` (route baru di `createInventoryRoutes`)
- Modify: `src/server/app.ts` (`createApp` menerima opsi `uploadsDir`)
- Test: `tests/server/stock-in-receipt.test.ts`

**Interfaces:**
- Produces:
  - Tabel `stock_in_receipts(id TEXT PK, outlet_id TEXT NOT NULL REFERENCES outlets(id), user_id TEXT REFERENCES users(id), note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')))`.
  - Tabel `stock_in_photos(id TEXT PK, receipt_id TEXT NOT NULL REFERENCES stock_in_receipts(id) ON DELETE CASCADE, outlet_id TEXT NOT NULL, file_name TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sort_order INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))` + index `(receipt_id, sort_order)`.
  - `photoStore.ts`: `detectImageType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null`; `writePhoto(uploadsDir: string, photoId: string, mime: string, bytes: Uint8Array): string` (mengembalikan `file_name`, membuat folder `stock-in/` bila belum ada); `photoFilePath(uploadsDir: string, fileName: string): string`; `removePhotoFiles(uploadsDir: string, fileNames: string[]): void` (abaikan file yang sudah tidak ada).
  - `recordStockIn(db, outletId, userId, input, receiptId?: string)`: `receiptId` diisi ke `reference_id`.
  - `recordStockInReceipt(db, outletId, userId, input: { lines: RecordStockInInput[]; note?: string }, photos: { id: string; fileName: string; mime: string; size: number }[]): { receiptId: string; photoIds: string[]; stockIns: StockInResult[] }`.
  - `POST /api/inventory/stock-in/receipt` (OWNER), multipart: field `payload` = JSON `{ lines: RecordStockInInput[]; note?: string }`, field `photos` = 0..3 file. Jawaban `201 { receipt: { receiptId, photoIds, stockIns } }`.
  - `createApp(db, hub?, options?: { uploadsDir?: string })`; nilai dipasang ke context sebagai `c.get('uploadsDir')` (tambahkan ke `AppEnv`).

- [ ] **Step 1: Tulis test yang gagal** di `tests/server/stock-in-receipt.test.ts`, pakai `setup()` seperti `tests/server/ingredient-delete.test.ts` ditambah `uploadsDir = mkdtempSync(join(tmpdir(), 'pos01-up-'))` dan `createApp(db, undefined, { uploadsDir })`. Login owner seperti test server lain. Foto uji: `const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(20).fill(0)])`.
  - `saves every line under one receipt with its photo` : 2 baris (milk `purchaseQty: 2`, sugar `qtyBase: 500`) + 1 foto → 201; `stockIns.length === 2`; kedua `stock_movements.reference_id === receiptId`; `stock_in_photos` 1 baris; file `join(uploadsDir, 'stock-in', fileName)` ada.
  - `keeps nothing when one line fails`: baris 2 memakai `ingredientId: 'missing'` → 404; stok milk tidak berubah; `stock_in_receipts` dan `stock_in_photos` kosong; `readdirSync(join(uploadsDir,'stock-in'))` kosong (atau folder tidak ada).
  - `rejects a fourth photo` → 400 `code: 'TOO_MANY_PHOTOS'`, pesan `Add up to 3 photos.`
  - `rejects a file that is not an image` (bytes `%PDF`) → 400 `code: 'PHOTO_TYPE'`, pesan `Photos must be JPG, PNG, or WebP.`
  - `rejects a photo over 5 MB` → 400 `code: 'PHOTO_TOO_LARGE'`, pesan `Each photo must be 5 MB or less.`
  - `rejects an empty line list` → 400 `code: 'NO_LINES'`, pesan `Add at least one item.`; 31 baris → 400 `code: 'VALIDATION_ERROR'`.
  - `names the line that is wrong`: baris 2 `purchaseQty: 0` → 400, pesan diawali `Line 2: `.
  - `allows a save without photos` → 201, `photoIds: []`.
  - `is for the owner only`: sesi kasir → 403.
- [ ] **Step 2: Jalankan, pastikan gagal** (PowerShell): `npx vitest run --maxWorkers=1 tests/server/stock-in-receipt.test.ts tests/client/inventory-helpers.test.ts` → FAIL (route belum ada).
- [ ] **Step 3: Implementasi.**
  - Migrasi `006` sesuai Interfaces.
  - `photoStore.ts`: magic bytes JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF....WEBP` (byte 0-3 dan 8-11).
  - Route: `bodyLimit({ maxSize: 16 * 1024 * 1024 })` hanya di route ini, `parseBody({ all: true })`, validasi jumlah/ukuran/tipe foto **sebelum** menulis apa pun, validasi `payload` dengan zod (lines 1..30, item sama dengan skema stock-in lama).
  - Tulis file dulu, lalu `recordStockInReceipt` di dalam `withTransaction`. Kalau melempar error, panggil `removePhotoFiles` lalu teruskan error lewat penanganan `InventoryError` yang sudah ada.
  - Error baris dibungkus menjadi `Line N: <pesan asli>` dengan status dan kode asli.
- [ ] **Step 4: Jalankan, pastikan lolos**, juga `tests/server/ingredient-delete.test.ts` dan semua `tests/server/inventory*.test.ts`.
- [ ] **Step 5: Commit** (dengan izin): `feat(stock-in): receipts with proof photos and multi-line save`

### Task 2: Server: membuka foto dan foto di Stock card

**Files:**
- Modify: `src/server/routes/inventory.ts`, `src/server/services/inventoryService.ts` (`listStockMovements` di sekitar baris 1850)
- Modify: `src/client/lib/api.ts` (`StockMovementDto`)
- Test: `tests/server/stock-in-receipt.test.ts`

**Interfaces:**
- Consumes: tabel dan `photoFilePath` dari Task 1.
- Produces:
  - `GET /api/inventory/stock-in/photos/:photoId` (OWNER): mengirim byte file dengan `Content-Type` dari `mime_type`, `Cache-Control: private, max-age=86400`. Foto outlet lain atau id tidak dikenal → 404 `code: 'PHOTO_NOT_FOUND'`, pesan `Photo not found.`. File hilang dari disk → 404 yang sama.
  - `StockMovementDto.photoIds: string[]` (kosong bila tidak ada; urut `sort_order`).

- [ ] **Step 1: Test gagal**: `serves a saved photo to the owner` (byte sama, content-type `image/jpeg`); `hides photos from other outlets and from cashiers` (404 / 403); `lists photo ids on the ledger` (`GET /api/inventory/ledger?movementType=STOCK_IN` → baris dari nota punya `photoIds` = id foto; stok masuk lama punya `[]`).
- [ ] **Step 2: Jalankan → FAIL.**
- [ ] **Step 3: Implementasi.** `photoIds` diambil dengan satu query tambahan `SELECT receipt_id, id FROM stock_in_photos WHERE receipt_id IN (...) ORDER BY sort_order` lalu dipetakan, bukan query per baris.
- [ ] **Step 4: Jalankan → PASS.** Perbarui juga mock klien yang membangun `StockMovementDto` (`tests/client/inventory-page.test.tsx`) dengan `photoIds: []` sampai `tsc` bersih.
- [ ] **Step 5: Commit** (dengan izin): `feat(stock-in): open proof photos and list them on the stock card`

### Task 3: Klien: foto bukti di input manual

**Files:**
- Create: `src/client/features/admin/photoCompress.ts`
- Create: `src/client/features/admin/ProofPhotosField.tsx`
- Modify: `src/client/lib/api.ts` (helper upload + `inventoryApi.recordStockInReceipt`)
- Modify: `src/client/features/admin/InventoryBatchPage.tsx` (form `Record stock in`, `handleStockInSubmit`)
- Test: `tests/client/inventory-page.test.tsx`, `tests/client/proof-photos.test.tsx`

**Interfaces:**
- Consumes: endpoint Task 1.
- Produces:
  - `compressPhoto(file: File): Promise<Blob>`: decode dengan `createImageBitmap`; gagal decode → lempar `PhotoReadError` (kelas yang diekspor) dengan pesan `This photo can't be opened. Take it again with the camera or choose a JPG or PNG.`; perkecil ke sisi terpanjang 1600 (tidak memperbesar); `canvas.toBlob(..., 'image/jpeg', 0.8)`.
  - `ProofPhoto = { id: string; blob: Blob; previewUrl: string }`.
  - `<ProofPhotosField photos={ProofPhoto[]} onChange={(next: ProofPhoto[]) => void} disabled?: boolean />`: label `Proof photos (optional)`, hint `Receipt or the items you bought. Up to 3 photos.`; dua tombol `Take photo` (input `accept="image/*" capture="environment"`) dan `Upload photo` (input `accept="image/*" multiple`); thumbnail 72×72 dengan tombol hapus `aria-label="Remove photo N"`; tombol tambah hilang saat sudah 3; error decode tampil di bawah field (`role="alert"`). Komponen memanggil `URL.revokeObjectURL` saat foto dihapus dan saat unmount.
  - `inventoryApi.recordStockInReceipt(payload: { lines: StockInPayload[]; note?: string }, photos: Blob[]): Promise<{ receipt: { receiptId: string; photoIds: string[]; stockIns: StockInResultDto[] } }>` lewat `FormData` (`payload` JSON + `photos` sebagai `photo-1.jpg` dst.), memakai penanganan error yang sama dengan `apiRequest` (ekstrak jadi fungsi bersama; jangan set `Content-Type` manual).
- [ ] **Step 1: Test gagal.**
  - `proof-photos.test.tsx` (mock `photoCompress`): menambah 2 foto menampilkan 2 thumbnail; `Remove photo 1` menghapus; setelah 3 foto tombol `Take photo` dan `Upload photo` tidak ada; `PhotoReadError` menampilkan pesan di Global Review Focus 3.
  - `inventory-page.test.tsx`: simpan manual dengan 1 foto mengirim satu request ke `/api/inventory/stock-in/receipt` berisi `payload.lines[0]` = `{ ingredientId: 'ing-coffee', purchaseQty: 1, totalCostRp: 300000 }` dan 1 file; foto dikosongkan setelah sukses; dua klik `Save stock in` cepat → hanya 1 request.
- [ ] **Step 2: Jalankan → FAIL.**
- [ ] **Step 3: Implementasi.** Form manual selalu memakai `recordStockInReceipt` (satu baris), termasuk tanpa foto. Field foto diletakkan di atas `Note (optional)`. Tombol Save sudah `disabled` saat menyimpan; tambahkan guard `if (savingStockIn) return` di awal handler.
- [ ] **Step 4: Jalankan → PASS** (`inventory-page`, `proof-photos`, `admin-dashboard`, `admin-shell`).
- [ ] **Step 5: Commit** (dengan izin): `feat(stock-in): proof photos on manual stock in`

### Task 4: Klien: lihat foto dari Recent stock in dan Stock card

**Files:**
- Create: `src/client/features/admin/PhotoViewer.tsx`
- Modify: `src/client/features/admin/InventoryBatchPage.tsx` (kartu `Recent stock in`, tabel Stock card)
- Test: `tests/client/inventory-page.test.tsx`

**Interfaces:**
- Consumes: `StockMovementDto.photoIds` (Task 2).
- Produces: `<PhotoViewer photoIds={string[]} title={string} onClose={() => void} />` memakai `Modal` yang sudah ada; gambar `src="/api/inventory/stock-in/photos/<id>"`, `alt="Proof photo N of M for <title>"`; tombol `Previous` / `Next` bila lebih dari 1.
- [ ] **Step 1: Test gagal**: baris Recent stock in dengan `photoIds: ['p1','p2']` punya tombol `aria-label="View 2 photos for Arabica beans"` (1 foto: `View photo for …`); klik membuka dialog dengan `img` ber-`src` `/api/inventory/stock-in/photos/p1`; `Next` → `p2`. Baris tanpa foto tidak punya tombol. Stock card: tombol yang sama di baris STOCK_IN bernota.
- [ ] **Step 2: Jalankan → FAIL.**
- [ ] **Step 3: Implementasi.** Tombol ikon Phosphor `Image` 44×44 di ujung kanan baris.
- [ ] **Step 4: Jalankan → PASS.**
- [ ] **Step 5: Commit** (dengan izin): `feat(stock-in): view proof photos from recent stock in and the stock card`

### Task 5: Parser struk dan pencocokan bahan (fungsi murni)

**Files:**
- Create: `src/client/features/admin/receiptParser.ts`
- Test: `tests/client/receipt-parser.test.ts`

**Interfaces:**
- Produces:
  - `ReceiptLineDraft = { key: string; rawText: string; name: string; qty: number; totalRp: number }`.
  - `parseReceiptText(text: string): ReceiptLineDraft[]`.
  - `matchIngredient(name: string, ingredients: { id: string; name: string; sku: string }[]): string | null`.
- Aturan parser (bukan ditebak implementer):
  - Pecah per baris, trim, rapatkan spasi. Abaikan baris yang setelah dikecilkan diawali `sub total`, `subtotal`, `total`, `grand total`, `ppn`, `pajak`, `tax`, `diskon`, `discount`, `tunai`, `cash`, `kembali`, `kembalian`, `change`, `debit`, `kredit`, `credit`, `qris`, `bayar`, `jumlah item`, `terima kasih`, `thank`.
  - Harga = angka terakhir di ujung baris: `(\d{1,3}(?:[.,]\d{3})+|\d{4,}|\d{3})` (titik/koma ribuan dibuang). Harga < 100 diabaikan (bukan harga). *(Diubah saat dikerjakan: `\d{3}` ditambahkan karena contoh struk sendiri memuat `KANTONG PLASTIK 500`.)*
  - Baris yang hanya berisi `qty x harga_satuan total` (contoh `2 x 12.000   24.000`) digabung dengan baris nama sebelumnya yang tidak berharga: nama dari baris sebelumnya, `qty` dari angka sebelum `x`/`X`/`@`, `totalRp` = harga terakhir.
  - Baris bernama dengan pola `<qty> x` atau `x<qty>` di dalamnya memakai qty itu, selain itu `qty = 1`. Ukuran kemasan seperti `1KG`, `1L`, `500ML` tetap bagian nama, bukan qty.
  - `key` = `line-<urutan mulai 1>`.
- Aturan pencocokan: lipat huruf (tanpa aksen, huruf kecil), token = kata ≥ 3 huruf. Token yang sama dengan SKU bahan (5 huruf) langsung cocok. Selain itu skor = jumlah token bahan yang muncul di nama struk / jumlah token bahan; ambil skor tertinggi ≥ 0.5; seri → urutan pertama di daftar; tidak ada → `null`.
- [ ] **Step 1: Test gagal** dengan teks struk contoh:
  ```
  TOKO SUMBER SUSU
  SUSU UHT FULL CREAM 1L
  12 x 19.500        234.000
  GULA PASIR 1KG  2X   34.000
  KANTONG PLASTIK        500
  SUBTOTAL           268.500
  TUNAI              300.000
  KEMBALI             31.500
  ```
  Hasil: 3 baris → `{ name: 'SUSU UHT FULL CREAM 1L', qty: 12, totalRp: 234000 }`, `{ name: 'GULA PASIR 1KG', qty: 2, totalRp: 34000 }`, `{ name: 'KANTONG PLASTIK', qty: 1, totalRp: 500 }`. Teks kosong → `[]`. `matchIngredient('SUSU UHT FULL CREAM 1L', [{name:'Susu UHT Full Cream', sku:'SUUFC'}, {name:'Gula', sku:'GULAX'}])` → id susu; `'GULA PASIR 1KG'` → id gula; `'KANTONG PLASTIK'` → `null`; `'SUUFC 1L'` → id susu (SKU).
- [ ] **Step 2: Jalankan → FAIL.**
- [ ] **Step 3: Implementasi** sesuai aturan.
- [ ] **Step 4: Jalankan → PASS.**
- [ ] **Step 5: Commit** (dengan izin): `feat(stock-in): receipt text parser and ingredient matching`

### Task 6: Tesseract di perangkat, offline

**Files:**
- Modify: `package.json` (dependensi + script `prepare:tesseract` yang dipanggil oleh `predev` dan `prebuild`)
- Create: `scripts/copy-tesseract-assets.mjs`
- Create: `src/client/features/admin/receiptOcr.ts`
- Modify: `.gitignore` (`public/tesseract/`)

**Interfaces:**
- Produces: `readReceiptText(image: Blob, onProgress: (fraction: number) => void): Promise<string>`: `await import('tesseract.js')`, `createWorker('ind+eng', 1, { workerPath: '/tesseract/worker.min.js', corePath: '/tesseract/core', langPath: '/tesseract/lang', gzip: true, logger })`, kembalikan `data.text`, selalu `worker.terminate()` (juga saat error). Progress dari `logger` saat `status === 'recognizing text'`.
- [ ] **Step 1: Pasang paket**: `npm install tesseract.js@7 @tesseract.js-data/ind@1 @tesseract.js-data/eng@1`. Lalu periksa isi paket: `ls node_modules/tesseract.js/dist node_modules/tesseract.js-core node_modules/@tesseract.js-data/ind node_modules/@tesseract.js-data/eng` dan catat path file `worker.min.js`, file core `*.wasm.js`, dan `ind.traineddata.gz` / `eng.traineddata.gz` (pilih varian `best_int` bila ada beberapa).
- [ ] **Step 2: Tulis `copy-tesseract-assets.mjs`** yang menyalin file-file itu ke `public/tesseract/` (`worker.min.js`, `core/<semua file core>`, `lang/ind.traineddata.gz`, `lang/eng.traineddata.gz`) dan keluar dengan error yang menyebut file yang hilang.
- [ ] **Step 3: Cek di browser** (dev server jalan): Playwright memblokir semua request yang host-nya bukan `localhost`, membuat gambar struk contoh Task 5 di `<canvas>` (font monospace 28px, latar putih) lalu memanggil `readReceiptText` lewat halaman uji sementara di scratchpad (bukan di repo). Hasil harus memuat `SUSU UHT` dan `234.000`, dan tidak ada request ke luar localhost. Catat ukuran total `public/tesseract/`.
- [ ] **Step 4: Build** `npm run build` → exit 0, `dist/tesseract/` berisi aset, chunk `tesseract` terpisah dari bundle utama (cek nama file di `dist/assets`). Hapus `dist/`.
- [ ] **Step 5: Commit** (dengan izin): `feat(stock-in): bundle on-device receipt reader`

### Task 7: Klien: mode Scan receipt dan simpan banyak baris

**Files:**
- Create: `src/client/features/admin/ReceiptScanPanel.tsx`
- Modify: `src/client/features/admin/InventoryBatchPage.tsx` (pilihan mode di atas kartu form)
- Test: `tests/client/receipt-scan.test.tsx` (mock `receiptOcr`, `photoCompress`)

**Interfaces:**
- Consumes: `readReceiptText` (Task 6), `parseReceiptText` / `matchIngredient` (Task 5), `ProofPhotosField` / `compressPhoto` (Task 3), `recordStockInReceipt` (Task 3).
- Produces: `<ReceiptScanPanel ingredients={IngredientDto[]} onSaved={(message: string) => void} />`. Pemilihan mode di halaman: radio group bergaya segmen `Manual | Scan receipt` (legend sr-only `How to enter the purchase`), bawaan `Manual`.
- Perilaku panel:
  - Awal: tombol `Take receipt photo` (kamera) dan `Upload receipt photo`. Foto struk otomatis masuk ke foto bukti (slot pertama).
  - `ProofPhotosField` tampil di panel ini juga (di bawah tabel hasil), jadi pemilik bisa menambah foto bahan di samping foto struk; total tetap maksimal 3.
  - Saat membaca: `Reading the receipt... 45%` (`role="status"`), tombol `Cancel` mengembalikan ke awal.
  - Hasil: tabel baris (`<table>` dengan caption sr-only `Items found on the receipt`): kolom centang (`aria-label="Include <rawName>"`), teks struk (kecil, abu), pilihan bahan (`Choose ingredient...` bila tidak cocok; memilih bahan mencentang baris), `Quantity` + toggle satuan beli/dasar seperti form manual, `Total` dengan awalan `Rp` dan titik ribuan.
  - Baris cocok mulai tercentang; tidak cocok mulai tidak tercentang.
  - Ringkasan di bawah tabel: `<n> items, Rp<total>` dari baris tercentang.
  - Tombol `Save <n> stock ins` (`Save 1 stock in` untuk satu), `disabled` saat 0 baris tercentang atau sedang menyimpan.
  - Validasi per baris tercentang: tanpa bahan → `Choose an ingredient or untick this line.`; qty ≤ 0 → `Enter how much you bought, more than 0.`; pesan di sel baris itu dan fokus ke kontrol pertama yang salah.
  - Tidak ada baris berharga → pesan Review Focus 2 dan tombol `Enter manually` yang pindah ke mode Manual dengan foto bukti ikut terbawa.
  - Error server → pesan di dalam panel; sukses → `onSaved('Saved <n> stock ins from the receipt.')`, panel kembali ke awal, `Recent stock in` dimuat ulang.
- *Diubah saat dikerjakan:* panel menerima prop tambahan `onEnterManually(photos: ProofPhoto[])` agar foto bukti pindah ke form Manual; pesan sukses tampil di panel sendiri (`onSaved(message)` dipakai halaman untuk memuat ulang stok dan `Recent stock in`); panel juga punya `Note (optional)` dan tombol `Start over` seperti form manual. Saat mode Scan, ringkasan stok di kolom kanan disembunyikan karena milik form Manual.
- [ ] **Step 1: Test gagal** (teks OCR mock = struk contoh Task 5; bahan: `Susu UHT Full Cream` ml/liter, `Gula` gram/kg):
  - `fills one row per item and ticks only the matched ones`: 3 baris; susu dan gula tercentang dengan bahan terpilih; plastik tidak.
  - `saves the ticked rows in one request with the receipt photo`: klik `Save 2 stock ins` → satu request `stock-in/receipt`, `payload.lines` = `[{ ingredientId: susu, purchaseQty: 12, totalCostRp: 234000 }, { ingredientId: gula, purchaseQty: 2, totalCostRp: 34000 }]`, 1 file.
  - `asks for an ingredient on a ticked row without one`: centang plastik → Save → pesan di baris plastik, tidak ada request.
  - `offers manual entry when nothing was found`: OCR mock `'TERIMA KASIH'` → pesan Review Focus 2; `Enter manually` → mode Manual dengan 1 thumbnail foto.
  - Dua klik Save cepat → 1 request.
- [ ] **Step 2: Jalankan → FAIL.**
- [ ] **Step 3: Implementasi.**
- [ ] **Step 4: Jalankan → PASS** bersama semua test inventory.
- [ ] **Step 5: Commit** (dengan izin): `feat(stock-in): scan a receipt and save all its items at once`

### Task 8: Dokumentasi dan verifikasi akhir

**Files:**
- Modify: `design.md` (§3.3, poin Stock & ingredients)

- [ ] **Step 1:** Tambahkan ke `design.md` §3.3: mode `Manual | Scan receipt`, foto bukti (batas, kompresi, folder, akses OWNER), alur scan dan aturan centang, simpan satu transaksi, ikon foto di Recent stock in dan Stock card.
- [ ] **Step 2:** `npx tsc --noEmit -p .` → bersih. `npm run build` → exit 0, lalu hapus `dist/`. `git diff --check` → bersih. File baru CRLF.
- [ ] **Step 3:** Full suite dari PowerShell → semua lolos.
- [ ] **Step 4:** Browser (Playwright, API di-mock kecuali alur offline dari Task 6): mode Scan di 1536×650 dan 390×844 tanpa geser ke samping; foto bukti bisa ditambah dan dihapus; tabel hasil scan muat di 390 (boleh menggulir di dalam kartu, tidak di halaman).
- [ ] **Step 5: Commit** (dengan izin): `docs: stock in receipt scan and proof photos`
