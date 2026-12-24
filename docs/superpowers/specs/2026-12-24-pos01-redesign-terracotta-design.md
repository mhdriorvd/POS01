# Redesign POS01: Terracotta & Cream

- Tanggal: 2026-12-24
- Status: draf, menunggu persetujuan pemilik
- Menggantikan arah desain: "Warm Paper & Espresso Ink" di `design.md`
- Dikerjakan dalam 3 bagian berurutan; setiap bagian harus lolos verifikasi sebelum bagian berikutnya dimulai

## 1. Maksud dan alasan

Pemilik menilai layar kasir "sangat jadul dan tidak modern". Ia ingin tampilan modern dan minimalis, bernuansa kafe santai, dengan palet Terracotta & Cream. Tujuan jangka dekatnya adalah demo.

Audit 2026-12-24 (diukur di 1920×865 dan 1280×800) menemukan bahwa kesan jadul datang dari gaya permukaan, bukan dari kerangka tata letak. Penyebabnya:

- 22 dari 31 tombol dan input bergaris 1px `#78716C`, semua setinggi 48px dengan sudut 12px. Aturan ini tertulis di `design.md` §3.2 dan dipakai 141 kali di 33 file. Hasilnya layar terlihat seperti formulir.
- Sembilan tombol sekunder tampil identik, tanpa tingkatan.
- Kartu menu bergaris dan fotonya masuk 14px ke dalam (bingkai dalam bingkai), datar tanpa bayangan.
- Grid berhenti di 4 kolom (`xl:grid-cols-4`).
- Ada dua warna "aktif" yang bersaing: chip espresso, sedangkan item terpilih dan tombol bayar hijau.
- Stepper keranjang berupa tiga kotak bergaris.
- Navigasi tersembunyi di tombol ☰, dan pencarian memakan satu baris sendiri.

Arah baru diambil dari dua referensi Dribbble yang diaudit bersama pemilik (POS kopi bernuansa cokelat dan "Rasa Nusa"). Yang dipakai hanya polanya; tata letaknya tidak disalin 1:1. Daftar ambil/tolak ada di §4.

## 2. Sasaran, bukan sasaran, anti-sasaran

**Sasaran**
- Palet Terracotta & Cream di semua layar: kasir `/pos`, admin `/admin`, KDS `/kds`, menu QR tamu `/m/:tableCode`, dan login.
- Gaya permukaan modern: tombol, chip, dan kartu tanpa garis; garis hanya di kolom ketik; kedalaman lewat bayangan tipis; tiga tingkat tombol.
- Tata letak kasir baru: rail ikon berlabel, bar atas berisi pencarian, keranjang dengan blok pelanggan, foto kecil, stepper pil, kolom promo, tile metode bayar, dan baris Diskon.
- Penghitung pesanan aktif di bar atas ("QR 2 · Draft 3 · Ready 1") yang membuka satu laci gabungan.
- `design.md` ditulis ulang mengikuti arah baru.

**Bukan sasaran**
- Mode gelap.
- Mengganti font (Plus Jakarta Sans dan IBM Plex Mono tetap).
- Mengubah tata letak admin, KDS, atau menu QR tamu; layar-layar itu hanya mendapat palet dan gaya permukaan.
- Ikon kategori.
- Pemilih varian di dalam kartu menu.
- Perubahan di sisi Android/Capacitor.
- Perubahan logika bisnis, selain endpoint pesanan aktif dan aksi di laci (§6.3).

**Anti-sasaran (gagal walaupun secara teknis berjalan)**
- Kasir butuh lebih banyak ketukan dari sekarang untuk menambah item atau membayar.
- Ada teks di bawah 4.5:1, atau penanda kontrol/status di bawah 3:1.
- Terakota muncul di luar daftar peran pada §6.1, sehingga aksen jadi ada di mana-mana.
- Alur offline (antrean outbox, metode yang diblokir saat offline) rusak.
- Grid menu di 1280×800 menampilkan kurang dari 8 menu tanpa gulir.

## 3. Batasan

- **Perangkat utama:** tablet Android landscape 1280×800 (Capacitor, kiosk). Layar lebar 1920 juga dipakai. Menu QR tamu dibuka di ponsel 360–390px.
- **Target sentuh:** minimal 48px di kasir, KDS, dan admin; minimal 44px di menu QR tamu.
- **Kontras:** teks minimal 4.5:1. Penanda kontrol dan status minimal 3:1. Garis hanya wajib bila garis adalah satu-satunya penanda kontrol (WCAG 1.4.11), jadi kolom ketik tetap bergaris.
- **Bahasa dan data:** teks UI berbahasa Inggris; format tanggal dan angka `id-ID`; data demo tetap berbahasa Indonesia.
- **Teknologi yang sudah ada:** React 19, Tailwind 4 dengan token CSS di `src/client/styles/tokens.css`, ikon Phosphor, hub realtime SSE (`/api/events`), dan node:sqlite.
- **Pemeriksaan wajib di setiap bagian:**
  - `npx tsc --noEmit -p .` bersih;
  - seluruh tes Vitest hijau (saat ini 294; jalankan dari PowerShell);
  - tidak ada em dash di teks UI.
- **Motion:** dial MOTION tetap 1. Hanya respons tekan di bawah 100ms dan transisi buka/tutup laci dan modal. Tidak ada animasi berulang.
- **Titik awal:** pekerjaan sebelumnya (data demo, terjemahan Inggris, perbaikan audit) sudah di-commit sebagai `9656d3e` di `pos01-demo-data`, dengan tsc bersih dan 294/294 tes lolos. Redesign dibangun di branch `pos01-redesign` yang bercabang dari commit itu.

## 4. Referensi: yang diambil dan yang ditolak

| Diambil | Dari |
|---|---|
| Rail ikon ramping berlabel, item aktif ditandai blok | POS kopi |
| Kartu putih tanpa garis, bayangan tipis, foto penuh di atas | POS kopi |
| Foto kecil dan chip catatan di baris keranjang | POS kopi |
| Judul bagian dengan jumlah ("Kopi · 8 menu") | POS kopi |
| Profil kasir di kanan atas (inisial, bukan foto) | POS kopi |
| Metode bayar sebagai tile di panel keranjang | POS kopi |
| Ringkasan pesanan aktif dengan status | Rasa Nusa |
| Blok pelanggan: nama, tipe pesanan, meja | Rasa Nusa |
| Baris item: varian, ubah, hapus | Rasa Nusa |
| Kolom kode promo di panel dan baris Diskon | Rasa Nusa |

| Ditolak | Alasan |
|---|---|
| Pemilih varian, stepper, dan tombol tambah di setiap kartu (kedua referensi) | Kartu jadi raksasa (sekitar 3 menu per layar); varian kita berbeda per menu |
| Tombol varian kecil | Di bawah 48px |
| Teks abu-abu pucat (terukur 1.6–3.7:1) | Di bawah 4.5:1 |
| Label "Mood" dengan emoji 🔥/❄️ | Ambigu; pakai teks "Hot / Iced" |
| Ikon kategori 3D | Kategori dibuat admin sendiri; gayanya tidak cocok dengan ikon rail |
| Judul instruksi "Choose Category" dan sapaan "Welcome" | Memakan ruang tanpa informasi |
| Sidebar lebar sekitar 180px | Katalog hanya muat 3 kolom di 1280 |
| Tipe pesanan berupa dropdown | Butuh 2 ketukan; tombol segmen cukup 1 |
| Tombol utama tanpa nominal ("Print Bills", "Confirm Payment"), total kecil | Tetap "Pay • Rp…" dan total besar |
| Warna cokelat `#714433` dan biru | Cokelat menyatu dengan foto demo yang berlatar krem; biru bentrok dengan palet |

## 5. Pendekatan yang dipertimbangkan

1. **Bertahap dalam tiga bagian, masing-masing bisa didemokan. (Dipilih pemilik.)** Bagian 1 adalah fondasi tema di semua layar, Bagian 2 tata letak kasir, Bagian 3 pesanan aktif. Bagian 1 saja sudah menghilangkan kesan jadul di seluruh aplikasi dengan risiko terkecil. Setiap bagian bisa dicek dan dikoreksi sebelum bagian berikutnya, dan pekerjaan server (Bagian 3) dipisah dari pekerjaan tampilan.
2. **Sekaligus dalam satu gelombang.** Satu diff yang sangat besar, sekitar 294 tes harus hijau sekaligus, dan tidak ada titik demo di tengah. Kalau arahnya kurang pas, koreksinya baru ketahuan di akhir.
3. **Kasir dulu, layar lain menyusul.** Di antara dua tahap, aplikasi punya dua gaya sekaligus. Token warna juga harus dipisah per layar, padahal sekarang semua layar memakai satu sumber token.

## 6. Desain

### 6.1 Palet dan peran warna (berlaku untuk semua bagian)

Semua nilai sudah dihitung dengan rumus kontras WCAG.

| Peran | Nilai | Kontras terukur |
|---|---|---|
| Kanvas (latar halaman) | `#F6F1EB` | |
| Permukaan (kartu, panel, modal) | `#FFFFFF` | |
| Isian lembut (chip biasa, tombol sekunder, track segmen, latar field yang membuka modal) | `#EDE5DC` | |
| Tint terpilih (latar item terpilih, item nav aktif, tombol + di kartu) | `#F7E4DA` | 1.23:1 dengan putih, jadi tidak boleh jadi satu-satunya penanda |
| Tinta (teks utama, tombol primer non-uang, ring fokus, scrim) | `#2B201B` | 14.11 di kanvas; 15.85 putih di atasnya |
| Teks sekunder | `#6A5C54` | 6.42 putih, 5.72 kanvas, 5.15 isian lembut, 5.22 tint |
| **Aksen terakota** | `#A94A28` | putih di atasnya 5.68; terakota di kanvas 5.06; di tint 4.62; vs isian lembut 4.56 |
| Aksen ditekan | `#8C3B1F` | putih di atasnya 7.61 |
| Garis kolom ketik (input, select, textarea) | `#8C7D74` | 3.96 putih, 3.53 kanvas, 3.18 isian lembut |
| Garis pemisah dekoratif | `#E6DDD3` | dekoratif, tidak wajib kontras |
| Status online/lunas (tetap) | latar `#ECFDF5`, teks `#065F46`, titik `#047857` | 7.29 |
| Peringatan (tetap) | latar `#FEF3C7`, teks `#92400E` | 6.31 di kanvas |
| Bahaya (hapus/void), digeser ke crimson | `#BE123C`, latar `#FFF1F2` | 6.29 putih, 5.72 di latarnya |

**Terakota hanya boleh dipakai untuk peran berikut**, dan tidak untuk yang lain:
1. Chip kategori yang aktif (isian penuh, teks putih).
2. Kartu menu yang ada di keranjang: ring 2px terakota dan badge jumlah. Latar tint boleh ditambahkan, tapi yang wajib adalah ring-nya.
3. Tombol + di kartu: latar tint, ikon terakota.
4. Item navigasi aktif (rail kasir, sidebar admin): latar tint, ikon dan label terakota, label tebal.
5. Tombol "momen uang" (varian `pay` sekarang): Pay, konfirmasi lunas, Add to cart/Checkout di menu QR tamu.
6. Tile metode bayar yang terpilih: ring 2px terakota dan latar tint.

**Tombol primer yang bukan aksi uang** (misalnya Start di KDS, Open shift, Save di admin) memakai tinta `#2B201B`.

**Crimson dan terakota luminansnya hampir sama (1.11:1).** Pembeda keduanya adalah rona warna, ikon, dan label. Karena itu setiap aksi berbahaya wajib berlabel teks dan memakai ikon tempat sampah atau peringatan.

### 6.2 Aturan gaya permukaan (Bagian 1)

**Garis**
- Garis kontrol hanya untuk `input`, `select`, `textarea`, dan field yang tampil sebagai kolom ketik.
- Tombol, chip, kartu, tab, stepper, dan tile tidak bergaris. Mereka dibedakan oleh isian (`#EDE5DC`), permukaan putih di atas kanvas, atau bayangan.
- Tombol bahaya: latar `#FFF1F2`, teks crimson, ikon, tanpa garis.

**Tiga tingkat tombol**

| Tingkat | Tampilan | Dipakai untuk |
|---|---|---|
| Uang | Terakota penuh | Aksi pembayaran (lihat §6.1 peran 5) |
| Primer | Tinta penuh | Aksi utama yang bukan uang |
| Sekunder | Isian lembut, tanpa garis | Aksi pendukung |

Selain itu ada tombol ikon (ghost): transparan, hover berisi isian lembut, dan wajib punya `aria-label`.

**Elevasi.** Ini menggantikan aturan "kartu datar bergaris" di `design.md` §1 dan §3.2. Setiap level dipakai karena alasan tertulis:

| Level | Nilai | Dipakai untuk | Alasan |
|---|---|---|---|
| Kartu | `0 1px 2px rgba(43,32,27,.06), 0 4px 14px rgba(43,32,27,.05)` | Kartu menu, kartu admin | Memisahkan kartu dari kanvas tanpa garis |
| Terangkat | `0 1px 3px rgba(43,32,27,.12)` | Segmen aktif, tombol stepper | Menandai elemen yang aktif atau bisa ditekan |
| Sticky | Tetap seperti sekarang | Footer sticky | |
| Modal | Tetap seperti sekarang | Modal dan laci | |

**Radius**

| Radius | Elemen |
|---|---|
| 16px | Kartu, modal, laci |
| 12px | Kontrol dan kolom ketik |
| Pil | Chip, stepper, badge |
| 10px | Foto kecil di keranjang |

**Skala teks**

| Teks | Ukuran / bobot |
|---|---|
| Judul outlet | 17px / 700 |
| Judul bagian | 16px / 700, ditambah jumlah 13px / 500 berwarna sekunder |
| Nama menu di kartu | 14px / 600, maksimal 2 baris |
| Harga di kartu | 15px / 700, warna tinta (bukan terakota) |
| Nama item di keranjang | 14px / 600 |
| Total | 22px / 800 |
| Tombol Pay | 17–18px / 700 |
| Teks meta (minimum) | 12px |

Tetap pakai unit `rem` agar lolos zoom 200%.

**Lain-lain**
- Warna hex yang di-hardcode di 15 file client diganti token. Contoh: hover `#44403C` dan `#FEE2E2` di `Button.tsx`, scrim `#1C1917/50` di Modal/AdminShell/PosDrawer, warna grafik di `DailyDecisionDashboard.tsx`. CSS stiker cetak di `TableQrPage.tsx` boleh tetap netral karena itu untuk dicetak.
- Logo demo `public/demo/logo-rindang.svg` (latar `#065F46`) diwarnai ulang memakai terakota. Logo outlet asli tetap dari upload.
- Blok total keranjang tidak lagi memakai latar "kertas struk" terpisah. Pemisahnya garis tipis.

### 6.3 Bagian 1: fondasi tema

**Lingkup**
- `tokens.css`: nilai baru sesuai §6.1, ditambah token bayangan dan radius dari §6.2.
- Varian `Button.tsx` mengikuti tiga tingkat tombol.
- Semua pemakaian `border-[var(--color-border-control)]` pada elemen yang bukan kolom ketik dihapus atau diganti isian lembut.
- Chip, kartu, tab, dan stepper di kelima kelompok layar diubah. Tata letak tidak diubah.
- Hex hardcode diganti token, dan logo demo diwarnai ulang.
- `design.md` ditulis ulang. Bagian yang wajib diperbarui:
  - nama arah, dial, dan alasan (§1);
  - sketsa dan komponen kasir (§3; sketsa kasir diperbarui lagi di akhir Bagian 2);
  - tabel token (§5.1–5.3);
  - daftar larangan dan checklist (§6.2, §7).

  Prosa `design.md` tetap berbahasa Indonesia.

**Selesai bila**
- Pencarian `border-[var(--color-border-control)]` hanya menemukan kolom ketik.
- Screenshot Playwright kasir (1280×800 dan 1920×865), admin, KDS, menu QR (360 dan 390), dan login menunjukkan palet baru tanpa overflow horizontal.
- Skrip kontras lolos untuk semua pasangan di §6.1.
- tsc dan seluruh tes hijau.

**Tes yang terikat nama kelas.** Kalau nama token berubah, tes berikut ikut disesuaikan: `kds-and-qr-drawer.test.tsx:240-243`, `qr-menu.test.tsx:293`, `pos-screen.test.tsx:321`. Kalau nama token tetap, tes tetap lolos. Pemilihan nama token diserahkan ke builder (§8).

### 6.4 Bagian 2: tata letak kasir

Sketsa di 1280×800 (rail 76px | katalog ±800px | keranjang ±404px):

```
┌────┬───────────────────────────────────────────────┬──────────────────────────┐
│logo│ Rindang Kopi & Dapur  [🔍 Search menu…] [counter] ●Online (SA) │ New order   4 items  [Save] [⋯] │
│▣Kas│ Sari · Shift open                              │ [Dine in|Takeaway|Delivery]│
│ His│ (All)(Kopi)(Non-Kopi)(Makanan)(Camilan)…      │ 👤 Name / queue │ Table A01 │
│ Shi│ Kopi · 8 menu              [+ Custom] [▦]      │ ▢ Es Kopi Susu  ⊖ 2 ⊕ 50.000│
│ Off│ ┌──────┐┌──────┐┌──────┐┌──────┐               │   Regular, gula normal  ✎ │
│ KDS│ │ foto ││ foto ││ foto ││ foto │               │ ▢ Nasi Goreng   ⊖ 1 ⊕ 35.000│
│ Adm│ │ Nama ││      ││      ││      │               │ ───────────────────────── │
│    │ │ Rp ⊕ ││      ││      ││      │   (2 baris)   │ 🏷 Coupon code            │
│ Prn│ └──────┘└──────┘└──────┘└──────┘               │ [Cash][QRIS][Card][Transfer]│
│ Out│                                                │ Subtotal · Discount · PB1  │
│    │                                                │ Total           Rp119.900  │
│    │                                                │ [     Pay • Rp119.900    ] │
└────┴───────────────────────────────────────────────┴──────────────────────────┘
```

**Rail** (lebar sekitar 76px, hanya di breakpoint `lg` ke atas)
- Isinya menggantikan isi `PosDrawer`:
  - Cashier (aktif);
  - History (modal riwayat);
  - Shift (modal shift);
  - Offline (modal antrean offline, dengan jumlah bila lebih dari 0);
  - KDS (`/kds`);
  - Admin (`/admin/inventory`, khusus OWNER).
- Di bagian bawah: Printer (modal printer) dan Sign out (crimson).
- "Saved drafts" tetap di rail sampai Bagian 3, lalu dipindah ke laci pesanan aktif.
- Penanda item aktif tetap terlihat (lihat §6.1 peran 4). Setiap item punya label teks dan target 48px.
- Di bawah `lg`, rail disembunyikan dan tombol ☰ dengan `PosDrawer` yang sekarang tetap dipakai, termasuk Escape dan fokus kembali ke pemicu.

**Bar atas** (satu baris, sekitar 48px)
- Nama outlet, dengan "kasir · Shift open/closed" di bawahnya. Status shift tutup tetap berwarna peringatan.
- Kolom pencarian dipindah dari `CatalogPanel` ke bar atas. Pemindai barcode tetap bekerja seperti sekarang.
- Slot penghitung pesanan aktif. Di Bagian 2 slot ini berisi tombol "Incoming QR (n)" yang sekarang.
- Pill status online/offline. Perilakunya tetap; ketukan membuka antrean offline.
- Profil kasir berupa lingkaran inisial yang membuka "Switch cashier". Tombol ini wajib punya `aria-label` berisi nama kasir.

**Katalog**
- Chip kategori berupa pil isian lembut, dengan yang aktif berwarna terakota. Jumlah item per kategori boleh ditampilkan bila datanya tersedia di client.
- Judul bagian dengan jumlah ("Kopi · 8 menu"). Di kanannya tombol "Custom item" dan tombol ganti grid ringkas.
- Grid dengan kolom otomatis menurut lebar panel, bukan breakpoint viewport. Minimal sekitar 168px per kolom, sehingga 4 kolom di 1280 dan 5–6 kolom di 1920.
- Kartu dengan foto penuh di atas (4:3), nama, harga, dan tombol + bulat.
  - Tombol + hanya penanda visual (`aria-hidden`) di dalam tombol kartu. Tidak boleh ada tombol bersarang.
  - Sekali ketuk kartu langsung menambah item. Modal varian hanya muncul bila ada grup varian wajib, sama seperti sekarang.
  - Badge "Habis" dan perilaku menu habis tidak berubah.

**Keranjang** (sekitar 404px)
- **Kepala:** "New order" atau "Active draft", jumlah item, tombol "Save" (simpan draf, dipindah dari footer), dan menu ⋯. Menu ⋯ berisi catatan pesanan, Table QR (dipindah dari footer), dan kosongkan keranjang.
- **Tombol segmen Dine in / Takeaway / Delivery** tetap dipakai, termasuk pilihan kanal dan nomor pesanan ojol untuk Delivery.
- **Blok pelanggan:**
  - Field "Name / queue no.": tampil sebagai kolom, ketukannya membuka modal nama yang sekarang.
  - Field "Table": tampil sebagai kolom, ketukannya membuka `TablePickerModal`. Saat Dine in tanpa meja, field ini tampil dalam status peringatan.
- **Baris item:**
  - foto kecil 48px (item custom tanpa foto memakai ikon);
  - nama, ringkasan varian, dan chip catatan bila ada;
  - harga baris;
  - tombol ubah (✎, membuka modal ubah yang sekarang);
  - stepper pil (− qty +). Mengetuk angka qty membuka numpad seperti sekarang. Saat qty 1, tombol − berubah jadi ikon tempat sampah berlabel "Remove …" yang menghapus baris, sama seperti tombol hapus sekarang.
  - Daftar item bisa digulir, sedangkan bagian bawah panel tetap terlihat.
- **Kolom promo:** tampil sebagai kolom "Coupon code", ketukannya membuka modal kupon yang sekarang. Setelah diterapkan, kolom menampilkan chip kode dengan tombol hapus. Peringatan minimal belanja tetap ada.
- **Tile metode bayar:**
  - Isinya sama dengan yang ditawarkan `CheckoutModal` sekarang: Cash, Static QRIS, Card, Transfer, ditambah settlement ojol saat Delivery. Paling banyak 4 tile terlihat; sisanya lewat tile "More".
  - Saat offline, QRIS dan Transfer dinonaktifkan dengan alasan yang tertulis.
  - Bawaan: Cash. Untuk Delivery dengan kanal ojol, bawaannya settlement kanal tersebut.
- **Rincian:** Subtotal, Discount (bila ada), biaya layanan (bila dikonfigurasi), PB1, dan Total besar.
- **Tombol Pay:**
  - Labelnya "Pay • Rp…". Tombol ini membuka `CheckoutModal` dengan metode yang sudah dipilih dari tile, jadi langkah memilih metode dilewati: Cash ke numpad, QRIS ke konfirmasi, Card/Transfer ke nomor referensi.
  - Split payment tetap tersedia di dalam modal.
  - "Choose a table first" tetap berlaku untuk Dine in tanpa meja.

**Anggaran tinggi di 1280×800:** produk mulai sekitar y=136 (sekarang 192), dan dua baris kartu muat tanpa gulir. Di keranjang, kepala dan blok pelanggan sekitar 170px, bagian bawah (promo, tile, rincian, Pay) sekitar 306px, jadi tersisa sekitar 4 baris item sebelum digulir.

**Selesai bila**
- Screenshot di 1280×800 dan 1920×865 sesuai sketsa.
- Alur berikut lolos di browser sungguhan:
  - tambah item, termasuk yang bervarian;
  - ubah qty dan hapus;
  - pilih meja dan pelanggan;
  - kupon;
  - bayar Cash dan QRIS;
  - simpan dan buka draf;
  - Delivery;
  - offline.
- Jumlah ketukan untuk "tambah 1 item lalu bayar tunai" tidak lebih banyak dari sekarang.
- Tes `pos-screen` dan `pos-modals` diperbarui, dan seluruh tes hijau.
- Sketsa §3.1 di `design.md` diganti sketsa ini.

### 6.5 Bagian 3: pesanan aktif

**Server.** Endpoint baru `GET /api/pos/active-orders` (OWNER dan CASHIER) yang mengembalikan:
- **draf:** isi `listHoldDrafts`;
- **QR menunggu:** isi `getQrVerificationQueue`, yaitu pesanan yang menunggu bayar atau verifikasi, plus meja terisi;
- **di dapur:** pesanan hari ini (WIB) dengan status `PAID` atau `IN_PROGRESS` yang punya tiket KDS;
- **siap:** pesanan hari ini (WIB) dengan status `READY`.

Endpoint ini memakai `redactOrderForRole` seperti endpoint lain.

**Aksi "Picked up" (diputuskan pemilik).** Ini endpoint baru `POST /api/pos/orders/:id/complete` (OWNER dan CASHIER):
- Hanya mengubah `READY` menjadi `COMPLETED`. Status lain ditolak dengan 409 dan pesan yang jelas.
- Ikut mencatat `updated_at` dan mempublikasikan `order.updated` ke kanal `pos` dan `order:<id>`, supaya pelacak pesanan tamu QR ikut berubah.
- Tidak ada perubahan skema, karena status `COMPLETED` sudah ada.

Dampaknya sudah diperiksa:
- `reportService` menghitung `READY` dan `COMPLETED` sama-sama sebagai terbayar;
- `REFUNDABLE_STATUSES` di `orderService` memuat keduanya;
- data demo sudah memakai `COMPLETED` untuk pesanan lama.

Perilaku tab Done di KDS tidak diubah.

**Realtime.** Client mengambil ulang data saat menerima `order.updated`, `kds.ticket.updated`, atau `qr.order.pending` di kanal `pos`. Ketiga event ini sudah dipublikasikan ke kanal itu.

**Penghitung di bar atas**
- Tampilannya "QR 2 · Draft 3 · Ready 1". Segmen yang nol disembunyikan, dan bila semuanya nol tampil "Orders".
- Satu tombol 48px dengan `aria-label` lengkap (misalnya "Active orders: 2 QR waiting, 3 drafts, 1 ready").
- Menggantikan tombol "Incoming QR".
- Saat offline, angka terakhir ditampilkan dengan keterangan bahwa data tidak terbaru.

**Laci pesanan aktif** (menggantikan `QrQueueDrawer` dan `DraftsModal`), dengan empat bagian:
1. **Incoming QR:** konten dan aksi `QrQueueDrawer` yang sekarang (lihat bukti, konfirmasi, tolak, meja terisi).
2. **Saved drafts:** konten dan aksi `DraftsModal` (buka, hapus).
3. **In the kitchen:** daftar baca-saja berisi stasiun dan status.
4. **Ready:** daftar pesanan siap berisi nomor, nama/antrean atau meja, waktu siap, dan tombol 48px. Label tombolnya "Picked up" untuk Takeaway dan Delivery, dan "Served" untuk Dine in. Sekali ketuk menandai pesanan selesai tanpa konfirmasi tambahan. Bila gagal, tampil pesan "Couldn't …" dan pesanan tetap di daftar.

Setelah Bagian 3, item "Saved drafts" di rail dihapus.

**Selesai bila**
- Ada tes server untuk kedua endpoint baru: peran, batas hari WIB, redaksi, dan penolakan 409 untuk status selain `READY`.
- Ada tes client untuk penghitung, laci, dan aksi Picked up.
- Laporan harian tetap memberi angka yang sama sebelum dan sesudah pesanan ditandai Picked up.
- Alur konfirmasi QR dan buka draf tetap lolos lewat laci baru.
- Angka di penghitung berubah tanpa muat ulang saat KDS menandai pesanan siap.

## 7. Verifikasi dan audit di akhir setiap bagian

1. tsc dan seluruh Vitest (dari PowerShell).
2. Screenshot Playwright untuk ukuran di §6.3/§6.4, ditambah probe overflow, teks terpotong, dan error konsol (pakai ulang `en_check.py` dan `modern_audit.py` di scratchpad sebagai dasar).
3. Skrip kontras untuk semua pasangan warna baru.
4. Audit desain terhadap `design.md` yang baru. Pemilik sejak awal meminta "audit design saya" setelah adaptasi.

## 8. Keputusan yang diserahkan ke builder

- **Nama token.** Boleh mempertahankan nama sekarang dengan nilai baru, atau mengganti ke nama semantik (misalnya `--color-accent`, `--color-ink`) dalam satu sapuan. Komentar peran di `tokens.css` wajib diperbarui. Tes yang terikat nama kelas ada di §6.3.
- **Bentuk ikon rail** (Phosphor, bobot regular; aktif boleh fill) dan urutan item di dalam grup.
- **Ukuran minimal kolom grid** di antara 160–180px, selama 4 kolom muat di 1280.
- **Isi tile "More"** dan urutan tile, selama isinya sama dengan metode di `CheckoutModal`.
- **Jumlah item per kategori di chip:** tampilkan bila murah dihitung di client; boleh dihilangkan.
- **Susunan bar atas di bawah `lg`:** bila tidak muat satu baris, pencarian boleh kembali ke baris sendiri. Rail tetap diganti ☰.
- **Struktur komponen:** misalnya memecah `PosPage.tsx` (2.450 baris) saat memindahkan header ke `PosTopBar` dan rail ke `PosRail`.

## 9. Keputusan pemilik (dari percakapan 2026-12-24)

1. **Palet Terracotta & Cream**, dipilih dari empat opsi pratinjau (Sage & Oat, Terracotta & Cream, Mocha Mousse, Mono & Apricot). Pilihan ini tetap dipertahankan setelah melihat referensi POS kopi yang berwarna cokelat.
2. **Palet berlaku untuk semua layar** ("ubah total tema warna").
3. **Tata letak kasir mengikuti pratinjau dan referensi**: rail ikon, pencarian di bar atas, foto kecil di keranjang.
4. **Pesanan aktif ditampilkan sebagai penghitung di bar atas yang membuka laci**, bukan strip kartu di atas menu.
5. **Dikerjakan bertahap dalam tiga bagian.**
6. **Pesanan siap ditutup dengan tombol "Picked up"**, yang mengubah status `READY` menjadi `COMPLETED`.
7. **Pekerjaan sebelumnya di-commit dulu**, lalu redesign dibangun di branch baru `pos01-redesign`.
