# Desain: tampilan opsi baru (tile + checklist) di popup kasir dan menu QR

Tanggal: 2026-12-29
Status: disetujui 2026-12-29
Base branch: `pos01-brand-azhariv` (keputusan saya: branch itu belum di-merge dan juga mengubah `QrMenuPage.tsx`, jadi kerja ini dimulai dari situ supaya tidak bentrok. Kalau branch brand di-merge ke main lebih dulu, mulai dari main.)

## Maksud dan alasan

Pengguna ingin layar pilihan opsi (suhu, ukuran, susu, tambahan) terasa **lebih modern, dan pilihannya lebih jelas terlihat**. Acuannya dua screenshot aplikasi pemesanan kopi lain di ponsel: opsi pilih-satu tampil sebagai tile besar, opsi pilih-banyak sebagai daftar centang, lalu ada bar bawah yang menempel dengan jumlah dan tombol tambah. Yang diambil hanya polanya, bukan tampilannya. Jangan pakai warna merah, ikon hati, atau nama produk mereka.

Ini berlaku di dua tempat:

1. Popup opsi kasir (`OptionsPanel.tsx` + `VariantComboForm.tsx`)
2. Popup produk di menu QR pelanggan (`QrMenuPage.tsx`, `VariantGroupBlock` dan modal produk)

## Tujuan

- Grup **pilih-satu** (`is_multi_select = false`) tampil sebagai **tile besar**, tanpa nominal harga.
- Grup **pilih-banyak** (`is_multi_select = true`) tampil sebagai **baris checklist** dengan nominal `+Rp6.000` di kanan.
- Setiap grup punya petunjuk singkat berbahasa Inggris (lihat Copy).
- Bar bawah yang sama di kedua layar: stepper jumlah di kiri, tombol `Add to cart • Rp…` di kanan.
- Satu komponen bersama dipakai kedua layar, termasuk untuk opsi komponen paket (combo).
- Nama grup dan opsi di data demo diganti ke bahasa Inggris.

## Bukan tujuan

- Gambar per opsi. Sengaja ditunda ("tanpa gambar dulu").
- Label promosi seperti "Best Value" atau "Popular" di opsi.
- Mengganti nama produk, kategori, atau deskripsi demo. Itu tetap seperti sekarang (usulan saya, pengguna tidak meminta).
- Mengubah skema DB, API, aturan harga, atau resep varian.
- Mengubah CMS admin. CMS sudah bisa mengatur grup (nama, Required, Multi-select) dan opsi (nama, selisih harga, default). Tata letak baru mengikuti setting Multi-select itu secara otomatis.

## Anti-tujuan (gagal walau secara teknis jalan)

- Total di tombol tidak ikut berubah saat memilih opsi yang menaikkan harga. Nominal di tile memang disembunyikan, tapi total harus tetap benar dan langsung ter-update.
- Popup kasir jadi perlu scroll untuk produk demo biasa (Caffe Latte dengan 4 grup) di layar 1280×800. Sekarang tidak perlu scroll, dan itu harus tetap begitu.
- Tile yang terpilih hanya dibedakan lewat warna. Harus ada penanda lain juga (border tebal + teks tebal).
- Navigasi keyboard dan screen reader yang sekarang sudah ada jadi hilang (radiogroup dengan panah, `aria-pressed`, label grup).
- Tampilan terlihat seperti kloning aplikasi acuan.

## Batasan

- Copy UI selalu bahasa Inggris. Format tanggal dan angka tetap id-ID (`Rp6.000`).
- Palet putih + cokelat yang sudah ada. Pakai token, bukan hex mentah:
  - `--color-ink` (#6F4A33) untuk border yang terpilih
  - `--color-surface-active` (#F3ECE7) untuk tint yang terpilih
  - `--color-surface-subtle` untuk isian yang tidak terpilih
- Target sentuh minimal 44px. Tile min-height 56px, baris checklist tinggi 52px.
- React 19, Tailwind 4, ikon Phosphor, Vitest (jsdom). Tidak ada dependensi baru.

## Pendekatan

1. **Satu komponen opsi bersama (dipilih: "cara 1").** Satu komponen grup (tile atau checklist + petunjuk) dan satu komponen bar bawah, dipakai oleh kasir dan QR. Setiap layar tetap memegang logika state-nya sendiri (`useVariantComboForm` di kasir, state lokal di `QrMenuPage`) dan cukup memetakan datanya ke props komponen. Kelebihannya: tampilan pasti sama, dan perbaikan cukup sekali. Kekurangannya: perlu bentuk props netral karena DTO kasir dan QR berbeda.
2. **Ubah dua tempat secara terpisah.** Lebih cepat di awal, tapi kedua layar pasti pelan-pelan berbeda, dan setiap perbaikan aksesibilitas harus dikerjakan dua kali.
3. **Satukan juga logika state.** Terlalu luas. Logika kasir (edit item, catatan preset, validasi combo) dan QR (stok, menu tutup) berbeda, jadi risikonya besar untuk manfaat tampilan saja.

Pengguna memilih cara 1.

## Keputusan pengguna

- Tile untuk semua grup pilih-satu, **tanpa nominal harga sama sekali**. Ini termasuk grup yang punya selisih harga, seperti `Oat milk` +8.000, `Large` +6.000, `Double` +6.000, dan `Level 5` +2.000. Nominal hanya tampil di grup pilih-banyak (sirup/topping/tambahan). Kata pengguna: "tampilan tambahan nominal hanya ada di sirup/toping, jangan di ukuran".
- Tanpa gambar opsi.
- Copy bahasa Inggris.
- Data demo opsi diganti ke bahasa Inggris.
- Satu komponen bersama (cara 1), termasuk opsi komponen combo, plus bar bawah yang sama.

## Desain

### Kepala grup

Baris di atas setiap grup: nama grup di kiri (tebal), petunjuk di kanan (teks sekunder, kecil). Badge `Required`/`Optional` dan teks `Choose one`/`Multiple choice` yang sekarang ada diganti oleh petunjuk ini:

| Grup | Petunjuk |
|---|---|
| Wajib, pilih-satu | `Select 1` |
| Opsional, pilih-satu | `Optional · Select 1` |
| Wajib, pilih-banyak | `Choose at least 1` |
| Opsional, pilih-banyak | `Optional · Choose any` |

### Tile (pilih-satu)

- Tile berjejer dalam satu baris, lebarnya sama rata, maksimal 3 per baris. Opsi ke-4 dan seterusnya turun ke baris berikutnya.
- Min-height 56px, teks nama opsi di tengah, boleh dua baris.
- Tidak terpilih: isian `--color-surface-subtle`, border 2px transparan, teks normal.
- Terpilih: border 2px `--color-ink`, isian `--color-surface-active`, teks tebal.
- Habis: tile dinonaktifkan dan diredupkan, dengan label kecil `Sold out`.
- Tidak ada nominal harga, apa pun nilai `price_delta`-nya.

### Checklist (pilih-banyak)

- Satu opsi per baris, tinggi 52px: kotak centang di kiri, nama di tengah, `+Rp6.000` di kanan (teks sekunder; kosong kalau selisihnya 0).
- Terpilih: kotak terisi `--color-ink` dengan ikon centang putih, dan nama ditebalkan.
- Habis: baris dinonaktifkan, dengan label `Sold out` di tempat nominal.
- Baris dipisahkan garis tipis, tanpa kartu per baris.

### Popup kasir

- Grup tetap dua kolom mulai lebar `@xl` (seperti sekarang), supaya Caffe Latte muat tanpa scroll.
- Stepper `Amount` di atas form dihapus. Stepper pindah ke bar bawah.
- Kepala popup tetap: gambar/placeholder, nama, harga, tombol X. Deskripsi produk ditambahkan di bawah nama, maksimal 2 baris (keputusan saya, sesuai mockup). Buat sebagai perubahan terpisah, supaya mudah dibuang kalau ternyata membuat popup perlu scroll.
- Catatan cepat dan kolom catatan tetap di bawah grup, dengan perilaku yang sama. Judulnya menjadi `Notes`.
- Bar bawah: pesan validasi (kalau ada), lalu satu baris berisi `[− 1 +]` dan tombol `Add to cart • Rp…`. Di mode edit labelnya `Save changes • Rp…`.

### Popup QR

- Satu kolom. Tile maksimal 3 per baris.
- Gambar produk, deskripsi, dan bagian `Combo includes` tetap ada. Grup di dalam combo memakai komponen yang sama.
- Stepper jumlah yang sekarang ada di bawah isi modal pindah ke footer modal, satu baris dengan tombol.
- Tombol tetap `Choose <grup> first` selama grup wajib belum dipilih, dan `Add to cart • Rp…` setelah lengkap. Label yang panjang (misalnya `Choose Americano (Temperature) first`) boleh turun ke dua baris di dalam tombol (keputusan saya).
- Judul catatan cepat juga menjadi `Notes`, sama dengan kasir (keputusan saya).
- Urutan grup tetap seperti dikirim server. QR tidak mengurutkan ulang (keputusan saya).

### Komponen bersama

Satu file baru di `src/client/components/ui/` (atau `features/shared`, terserah builder) dengan dua komponen:

- **`OptionGroup`**: menerima bentuk netral `{ name, isRequired, isMultiSelect, options: [{ id, name, priceDeltaRp, unavailable }], selectedIds, onToggle(id) }`. Komponen yang memilih antara tile atau checklist dan menulis petunjuknya.
- **`OptionsFooter`**: menerima `{ qty, onQtyChange, max?, label, disabled, onSubmit, alert? }`. Jumlah minimal 1. Batas atas mengikuti perilaku sekarang: kasir 999, QR tanpa batas (keputusan saya).
- Di mode edit kasir, jumlah tetap mengikuti baris keranjang seperti sekarang. Yang berpindah hanya letak stepper-nya.

Kasir memetakan `VariantGroupDto` (filter `isActive`, urut `sortOrder` lalu nama) ke bentuk itu. QR memetakan `PublicQrMenuVariantGroupDto`. Aturan "ketuk lagi untuk mengosongkan" di grup opsional pilih-satu tetap ditangani oleh logika masing-masing layar, seperti sekarang.

### Aksesibilitas

Pertahankan semantik yang sekarang dipakai `VariantGroupPills`:

- Wajib pilih-satu: `role="radiogroup"` dengan tombol `role="radio"`. Satu tab stop, panah menggeser dan memilih, opsi habis dilewati.
- Opsional pilih-satu: tombol dengan `aria-pressed`, karena bisa dikosongkan lagi.
- Pilih-banyak: tombol `role="checkbox"` + `aria-checked` (keputusan saya, karena tampilannya sekarang memang kotak centang).
- Grup diberi label dari nama grup, dan petunjuknya lewat `aria-describedby`.

### Data demo (bahasa Inggris)

Hanya nama grup dan nama opsi di `src/server/db/demoSeed.ts`:

| Sekarang | Menjadi |
|---|---|
| Suhu: Dingin, Panas | Temperature: Iced, Hot |
| Ukuran: Regular, Large | Size: Regular, Large |
| Tingkat Manis: Normal, Kurang Manis, Tanpa Gula | Sweetness: Normal, Less sweet, No sugar |
| Pilihan Susu: Susu Sapi, Susu Oat | Milk: Dairy milk, Oat milk |
| Tambahan (minuman): Extra Shot | Add-ons: Extra shot |
| Level Pedas: Tidak Pedas, Sedang, Pedas | Spice level: Not spicy, Medium, Spicy |
| Level Pedas (geprek): Level 1, Level 3, Level 5 | Spice level: Level 1, Level 3, Level 5 |
| Tambahan (makanan): Telur Ceplok, Keju Parut | Add-ons: Fried egg, Grated cheese |
| Bumbu: Original, Balado, Keju | Seasoning: Original, Balado, Cheese |
| Shot: Single, Double | (tetap) |

Tag suhu di kartu kasir (`resolveTemperatureTag`) sudah mengenali `Temperature`/`Iced`/`Hot`, jadi tag Iced/Hot tetap muncul.

Database dev yang sudah ada (`data/pos01.db`) tidak ikut berubah karena seed hanya jalan untuk DB baru. Mengganti namanya di DB dev adalah langkah terpisah dan hanya dilakukan dengan persetujuan pengguna.

## Diserahkan ke builder

- Letak file komponen dan nama props persisnya.
- Cara tile membagi lebar (grid dengan jumlah kolom = min(jumlah opsi, 3), atau yang setara).
- Varian tombol di bar bawah (kasir `primary`, QR `pay`, atau disamakan), asalkan warnanya tetap cokelat seperti sekarang.
- Penyesuaian tes yang mencari teks lama (`Required`, `Choose one`, `Amount`, nama opsi Indonesia di tes seed).
- Pembuktian bahwa popup kasir tidak perlu scroll untuk Caffe Latte di 1280×800. Cek di browser sungguhan; jsdom tidak bisa memverifikasi ini.
