# POS01: Spesifikasi Desain UI/UX dan Design System (`design.md`)

> Status: Disetujui dan telah diaudit dengan standar Anti-Slop (UI, Human Accessibility, Copywriting).
> Lingkup: Panduan visual, interaksi, aksesibilitas, dan microcopy untuk aplikasi Point of Sale kafe (`POS01`) di tablet Android, web QR menu pelanggan, layar KDS, dan back-office admin.

---

## 1. Arah Desain dan Liveliness (*Design Read & Three Dials*)

**Design Read:**
> Membaca proyek ini sebagai: aplikasi operasional kasir kafe (tablet landscape) beserta QR menu pelanggan (mobile), KDS dapur/bar, dan panel admin untuk tim kafe di Indonesia, bergaya kedai kopi modern yang bersih dan minimalis (*Putih & Coklat*), dial `ENERGY 2 / RHYTHM 2 / MOTION 1`.

**Alasan arah:** layar kasir yang dipenuhi tombol dan input bergaris 1px dengan ukuran seragam terbaca seperti formulir dan terasa jadul. Arah *Putih & Coklat* membuatnya terasa seperti kedai kopi yang modern: panel putih bersih di atas kanvas abu muda tanpa garis dengan kedalaman dari bayangan tipis, teks cokelat tua yang hampir hitam, dan satu warna cokelat (`#6F4A33`) untuk semua tombol serta penanda terpilih.

### Deklarasi Three Dials

| Dial | Nilai | Arti di `POS01` |
|---|---|---|
| **ENERGY** | **2 (Balanced)** | Tenang dan fokus untuk operasional kasir seharian, namun tetap berkarakter kedai kopi melalui panel putih (`--color-surface`) di atas kanvas abu muda (`--color-canvas`), tinta cokelat (`--color-ink`), dan satu aksen cokelat (`--color-accent`) yang hanya muncul di momen uang dan penanda terpilih. |
| **RHYTHM** | **2 (Varied with Purpose)** | Grid menu seragam untuk kecepatan pemindaian mata, dipatahkan secara sengaja oleh proporsi asimetris katalog lebar dan keranjang `31.5%` di bawah satu bar atas, ringkasan harga gaya struk (di keranjang tanpa latar terpisah, rincian terlipat di balik baris `Total` dengan garis pemisah padat tipis; di modal bayar hanya panel `Total due` di atas `--color-surface-receipt` dengan garis pemisah tipis, dan satu garis putus-putus memisahkan uang diterima dari kembalian), dan tombol bayar lebar penuh. |
| **MOTION** | **1 (Tactile Feedback Only)** | Hanya respons tekan `< 100ms` dan transisi buka/tutup modal ringkas. Nol animasi berulang, nol titik berdenyut, nol animasi masuk bertumpuk. |

### Liveliness Levers (Karakter yang Membedakan `POS01`)
1. **Satu titik fokus per layar:** di `/pos` fokus tunggalnya tombol `Pay • Rp...`; di `/m/:tableCode` tombol `Checkout • Rp...`; di `/kds` kartu tiket dengan timer paling lama.
2. **Satu aksen terarah:** cokelat aksen (`--color-accent`) hanya dipakai untuk tujuh peran (daftar lengkap di §5.1): chip atau tile kategori menu yang aktif, kartu menu yang ada di keranjang, tombol + di kartu, item navigasi aktif, tombol momen uang, tile metode bayar yang terpilih, dan pil opsi terpilih di panel pilihan kasir. Tidak disebar ke ikon dekoratif, link biasa, harga, atau latar dekoratif. Di kode, tombol beraksen hanya `Button variant="pay"` (Pay, Confirm paid, serta Add to cart, View cart, dan Checkout di menu QR tamu; `Add to cart` dan `Save changes` di panel pilihan kasir memakai tinta); tombol utama lain (simpan, tambah, masuk, terapkan, aksi tiket di KDS) memakai tinta lewat `variant="primary"`, dan aksi pendukung memakai `variant="secondary"` (isian lembut tanpa garis). Status normal tampil netral; warna dipakai untuk pengecualian (stok menipis, menu habis, meja terisi) dan status hidup (online, shift aktif, lunas, siap) yang selalu hijau status (`--color-status-online-*`), tidak pernah cokelat aksen. `--color-ink` dan `--color-accent` kini sama-sama `#6F4A33`, jadi pembeda keduanya bukan lagi warna melainkan peran, bentuk, dan posisi (chip bulat, tile kategori di kolom kiri, ring di kartu, tombol lebar penuh); keduanya tetap dua token agar salah satunya bisa diubah tanpa menyentuh yang lain.
3. **Motif identitas (*Receipt & Ticket Tactile Language*):** panel putih (`--color-surface`) di atas kanvas abu muda (`--color-canvas`), garis pemisah putus-putus gaya struk (di struk antara rincian dan total, di modal bayar sebelum kembalian; Bill memakai garis padat tipis sejak 2026-12-28), angka Rupiah rata kanan (`tabular-nums`), dan kepala tiket kontras pada KDS serta pelacak pesanan tamu. Jika nama kafe diganti, antarmuka ini tetap terbaca sebagai sistem kasir kedai kopi, bukan template dasbor generik.
4. **Ruang kosong struktural:** jarak `12px` memisahkan kartu yang setara, `16px` memisahkan panel fungsional, dan `20px` mengamankan tepi bawah dari jepitan stand tablet.

### Tabel Alasan Keputusan Utama (R-31)

| Keputusan | Pilihan di `POS01` | Alasan Satu Baris |
|---|---|---|
| **Palet warna** | Panel putih (`#FFFFFF`) di atas kanvas abu muda (`#F5F5F4`) + teks cokelat tua (`#241B16`) + satu cokelat (`#6F4A33`) untuk tombol dan penanda terpilih | Permukaan putih terbaca bersih dan terang, foto kopi dan makanan menjadi satu-satunya warna besar di layar, dan satu warna cokelat membuat semua tombol langsung dikenali sebagai tombol. |
| **Garis** | Tanpa garis, kecuali kolom ketik (`input`, `select`, `textarea`, dan field yang tampil seperti kolom ketik) | Garis wajib hanya bila garis adalah satu-satunya penanda kontrol (WCAG 1.4.11), jadi kolom ketik tetap bergaris (`3.77:1` di putih) sedangkan tombol, chip, kartu, tab, stepper, dan tile terbaca dari isian, permukaan, dan bayangan. |
| **Elevasi** | Empat level: kartu, terangkat, sticky, modal (tabel di §5.3) | Kartu terpisah dari kanvas oleh bayangan tipis, bukan garis; setiap level punya satu alasan tertulis sehingga tidak ada bayangan dekoratif. |
| **Peran aksen cokelat** | Cokelat aksen hanya untuk tujuh peran: chip atau tile kategori aktif, kartu menu di keranjang, tombol + di kartu, navigasi aktif, tombol uang, tile bayar terpilih, pil opsi terpilih di panel pilihan kasir | Tombol primer non-uang (tinta) kini sama cokelatnya, jadi sinyal uang dan terpilih dibedakan oleh bentuk dan posisi (tombol bayar lebar penuh di bawah total, ring di kartu dan tile) dan oleh label. Selain tujuh peran itu, teks utama atau warna status, tidak pernah cokelat aksen. |
| **Tema tetap terang (R-21)** | Light Mode tetap untuk `/pos`, `/m/:tableCode`, `/kds`, `/admin` | Kafe beroperasi di bawah cahaya siang dan lampu overhead; tema gelap di layar kaca tablet memantulkan cahaya seperti cermin dan membuat foto makanan kusam. |
| **Tata letak utama** | Bar atas selebar layar, lalu tiga kolom: kolom kategori berfoto `208px` di kiri (dari `xl`, `1280px`; di bawahnya deret chip di atas grid), grid menu di tengah, Keranjang dan Bayar menyatu di kanan (`31.5%`, minimal `360px`, maksimal `440px`); tanpa rail dan tanpa drawer navigasi | Mengikuti arah baca kiri ke kanan dan menempatkan tombol bayar dalam jangkauan tangan kanan kasir tepat di bawah nominal total. |
| **Tipografi** | `Plus Jakarta Sans` (`tabular-nums`) + `IBM Plex Mono` khusus kode struk/SKU | `Plus Jakarta Sans` (karya studio Indonesia Tokotype) punya bukaan huruf lebar yang terbaca dari jarak 60 cm; `IBM Plex Mono` dipakai sebatas nomor struk dan pratinjau cetak thermal 58mm/80mm. |
| **Radius sudut** | Bertingkat: `4px` tag, `8px` foto dalam kartu dan segmen, `12px` kontrol dan kolom ketik, `16px` kartu, tile kategori, modal, dan laci; pill untuk chip, stepper, dan badge | Mencegah semua komponen berbentuk kapsul seragam sehingga jenis kontrol langsung dikenali dari bentuknya (R-11). |
| **Set ikon** | `Phosphor Icons` (`regular` untuk diam, `fill` untuk aktif) | Garis geometrisnya lebih tegas daripada set garis tipis standar sehingga tetap terbaca dari jarak berdiri, dan varian `regular`/`fill` membedakan status tanpa menggeser tata letak (R-04). |

### Target Perangkat dan Breakpoint

| Perangkat | Resolusi Target | Perilaku Layout |
|---|---|---|
| Tablet Android landscape (utama) | `1024×768` hingga `1440×900` (10 hingga 11 inci) | Bar atas selebar layar; di bawahnya grid menu dan keranjang `31.5%` (minimal `360px`, maksimal `440px`, sekitar `403px` di `1280`) berdampingan permanen. Dari `1280` kolom kategori `208px` tampil di kiri grid; di `1024` sampai `1279` deret chip di atas grid menggantikannya. |
| Desktop / monitor KDS & Admin | `≥ 1440px` | Keranjang tertahan `440px`, kolom kategori tetap `208px`, grid menu menyerap sisanya (grid foto kolom otomatis, enam kolom di `1920`); dukungan penuh keyboard dan barcode scanner. |
| Mobile QR Menu & Tablet Portrait | `360px` hingga `768px` | Satu kolom penuh tanpa scroll horizontal, sticky bottom bar (`Lihat keranjang • Total`), modal sheet penuh untuk checkout. |

---

## 2. Matriks Audit Kompetitor dan Solusi Final (`AUD-01` s/d `AUD-12`)

Seluruh 12 temuan audit dari referensi kompetitor berikut menjadi syarat wajib antarmuka `POS01`.

### [CRITICAL] Kecepatan dan Pencegahan Salah Pencet saat Jam Sibuk

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-01** | **Split-brain checkout:** `Total` di pojok kiri bawah terpisah jauh dari tombol `Checkout` kecil di pojok kanan bawah yang tidak menampilkan nominal. | Balik komposisi ke katalog di kiri dan keranjang + bayar di kanan (`31.5%`, minimal `360px`, maksimal `440px`). Letakkan tombol `Bayar • Rp...` selebar panel (`height: 56px`) tepat di bawah `Total`. | Kasir memeriksa total dan menekan bayar dalam satu titik pandang tanpa menyilang layar. |
| **AUD-02** | **Bentrok safe-area Android:** taskbar dan navigasi Android (`|||`, `O`, `<`) aktif persis di bawah tombol aksi dan jepitan stand tablet. | Aktifkan Android Lock Task Kiosk Mode melalui Android Native Wrapper di Fase 1, plus `padding-bottom` minimal `20px` di atas `env(safe-area-inset-bottom)`. | Nol tombol interaktif berada dalam jarak `< 20px` dari tepi bawah layar atau tertutup bilah OS. |
| **AUD-03** | **Touch target terlalu kecil dan rapat:** stepper `- 1 +`, panah kategori `< >`, dan ikon pojok kanan atas di bawah `48×48dp`. | Tetapkan semua area sentuh minimal `48×48dp` (`44px` minimum di mobile web) dengan jarak antar kontrol minimal `8px`. Ketuk angka qty membuka numpad cepat. | Seluruh tombol interaktif lolos pengukuran `≥ 48×48dp` di tablet Android dan jarak `≥ 8px`. |
| **AUD-04** | **Alur Dine In tidak cocok untuk kasir cepat:** kolom utama `Customer Name` memicu keyboard virtual menutupi separuh layar, tanpa pemilih meja cepat. | Saat `Makan di Tempat` aktif, tampilkan tombol 1-tap `Pilih meja` (membuka grid meja) + tombol opsional `Pelanggan`. Pisahkan tombol `Simpan` (*hold cart* sementara sebelum bayar) dari `Bayar` (*Pay-First*). | Memilih meja dan menyimpan draf selesai dalam `≤ 2` ketukan tanpa memunculkan keyboard virtual. |

### [HIGH] Kecepatan Pemindaian dan Pencegahan Salah Input

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-05** | **Tile `Open Item` tampak seperti gambar rusak:** teks melayang di pojok grid tanpa wadah, border, atau ikon. | Katalog tidak lagi membuat item custom sama sekali (keputusan pemilik 2026-12-25): tidak ada tile `Open Item` dan tidak ada tombol `Custom item`. Grid katalog 100% berisi produk dengan bentuk kartu seragam. Baris custom yang sudah ada (draf, pesanan yang dilanjutkan) tetap diubah lewat ✎ di keranjang. | Tidak ada sel grid kosong atau teks melayang di dalam katalog produk. |
| **AUD-06** | **Duplikasi foto di cart dan katalog polos:** foto besar di cart membuat hanya 3 dari 6 item terlihat tanpa penanda scroll; kartu menu yang sudah masuk cart tidak punya tanda jumlah. | Ganti foto besar dengan baris Bill tanpa foto (redesign 2026-12-25: thumbnail `48×48px` Bagian 2a dihapus, tiap pilihan tampil sebagai baris `Grup  Nilai`, lihat E.4), ditambah penanda `Scroll to see more items` yang melayang di dasar daftar saat baris meluap (tanpa baris sendiri), dan rincian harga keranjang terlipat di balik baris `Total` (lihat E.7). Tampilkan badge angka jumlah (`1`, `2`) + ring cokelat aksen `2px` pada kartu produk aktif di katalog. | Di `1280×800`, daftar baris menggulir sendiri dengan penanda saat meluap, bersama kupon, tile metode bayar, baris `Total`, dan Pay yang tidak ikut menggulir, tanpa luapan mendatar, dan kartu produknya menampilkan badge sinkron. Target di Dine in (area bawah paling padat): tiga baris menu polos, atau dua baris berpilihan (minuman tiga pilihan dan combo), terlihat penuh tanpa gulir. Diukur ulang 2026-12-28: daftar `300px` di ketiga tipe pesanan, tiga baris polos dan dua baris berpilihan terlihat penuh, jadi target terpenuhi; di `1024×768` daftar `268px`, dua dari tiga baris polos dan satu dari dua baris berpilihan (lihat E.4). Sebelum penanda dibuat melayang dan rincian dilipat, daftar `195px` sampai `242px` dan hanya baris pertama terlihat penuh. |
| **AUD-07** | **Kontras warna gagal di bawah lampu kafe:** badge hijau di header biru, teks varian, `SERVICE CHARGE`, dan tab non-aktif terlalu pudar. | Terapkan palet Putih & Coklat yang seluruh pasangan teks (`≥ 4.5:1`) dan penanda kontrolnya (`≥ 3.0:1`) dihitung otomatis oleh `tests/shared/theme-tokens.test.ts`. | 100% pasangan warna teks dan non-teks lolos rasio WCAG 2.2 AA tanpa menebak dengan mata. |
| **AUD-08** | **Ruang mati dan hirarki footer terpecah:** `Generate QR` terisolasi di kiri bawah dengan ruang kosong lebar menuju `Coupon` dan `Checkout`. | Satukan aksi pembayaran di area bawah panel kanan yang tidak ikut menggulir: kolom `Coupon code`, tile metode bayar, rincian harga (terlipat di balik baris `Total`), lalu satu tombol uang lebar penuh (`Pay • Rp...`). `Save` pindah ke kepala keranjang dan `Table QR` ke menu ⋯ (`Order options`). | Nol ruang kosong tak terpakai di footer dan tepat satu CTA primer di seluruh layar. |

### [MEDIUM] Kerapian Visual, Konsistensi, dan Kepercayaan Struk

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-09** | **Kartu tanpa batas jelas dan hirarki harga lemah:** foto mengambang di latar, bobot nama dan harga mirip, kapitalisasi acak (`Pepes ikan kembung` vs `Ayam Bakar`). | Bungkus tiap produk dalam kartu putih (`--color-surface`) tanpa garis, dengan `--shadow-card` dan sudut `16px`. Gunakan `SemiBold 14px` (maksimal 2 baris) untuk nama produk (sentence/title case konsisten) dan `Bold 15px tabular-nums` berwarna tinta untuk harga. | Batas klik tiap kartu jelas dan harga langsung tertangkap mata saat memindai grid. |
| **AUD-10** | **Navigasi kategori pakai panah `< >` dan pencarian tersembunyi:** panah mikro tidak ramah sentuh, ikon cari terlalu kecil di pojok. | Ubah kategori menjadi tile setinggi `64px` di kolom kategori kiri dari `xl` (`1280px`), dan di bawah `xl` menjadi deretan pill horizontal yang bisa digeser dengan efek pudar di tepi kanan (bagian C). Kolom pencarian berukuran penuh (`48px`) ada di tengah bar atas, selebar sisa ruang sampai `560px` (pindah dari ujung deret chip 2026-12-25, bagian A). Pemindai barcode tetap bekerja lewat pendengar keyboard global tanpa mengetuk kolom itu. | Kategori dipilih tanpa tombol panah (tile, atau chip yang digeser), kolom pencarian selalu terlihat di bar atas tanpa ikon kecil di pojok, dan scan barcode langsung menambah atau membuka menu tanpa mengetuk kolom apa pun. |
| **AUD-11** | **Bahasa campur aduk:** label Inggris (`Dine In`, `New Order`, `Coupon`, `Checkout`) bercampur Indonesia (`Varian`, `Lainnya`). | Seluruh teks antarmuka memakai Bahasa Inggris yang singkat dan konsisten (diputuskan 2026-12-24), sedangkan format tanggal, jam, dan angka tetap `id-ID` (`23 Des`, `07.00`, `Rp184.800`). Data demo (nama menu, bahan, kafe) tetap Bahasa Indonesia. | Nol pencampuran bahasa pada tombol, label, maupun pesan status. |
| **AUD-12** | **Ringkasan harga tidak transparan:** potongan `SERVICE CHARGE` langsung ke `Total` tanpa `Subtotal` dan `PB1` jelas; selisih harga varian tidak terbaca. | Tampilkan urutan lengkap rata kanan (`tabular-nums`): `Subtotal`, `Diskon` (bila aktif), `Layanan (%)` (sesuai tipe pesanan), `Pajak PB1 (%)`, garis pemisah, dan `Total`. Tampilkan selisih varian (`+Rp3.000`) dengan kontras penuh. Di keranjang, `Subtotal`, `Service (%)`, dan `PB1 tax (%)` terlipat di balik tombol `Show price details` pada baris `Total` (mulai terlipat; `Discount` tetap tampil saat berlaku). Urutan lengkap tampil di rincian keranjang itu dan di struk; `CheckoutModal` hanya menampilkan panel `Total due` (lihat E.7). | Kasir dan tamu dapat memeriksa hitungan struk langsung tanpa kalkulator. |

---

## 3. Arsitektur Layar Utama Kasir (`/pos`)

### 3.1 Sketsa Tata Letak (Bar Atas | Katalog | Keranjang dan Bayar)

> Catatan (R-23, R-38): Nama outlet, kasir, menu, dan angka di bawah adalah **`[CONTOH WIREFRAME / DATA PLACEHOLDER]`** untuk menunjukkan proporsi layar, bukan data produksi. Bar atas memakai teks nama outlet sampai pemilik menyediakan berkas logo resmi.
> Sketsa ini menggantikan sketsa rail `76px` (keputusan pemilik 2026-12-25: rail dipecah, `History` ke Bill, `Shift` ke profil, sisanya dihapus; `Drafts` tetap di Bill). Lebar di `1280×800`: bar atas `1280px` setinggi `56px`, kolom kategori `208px`, grid menu sekitar `669px`, keranjang sekitar `403px` (kolom kategori ditambahkan 2026-12-25, keputusan pemilik: tiga kolom seperti referensi).

```text
+-------------------------------------------------------------------------------------------------------------------------+
| Azhariv Cafe          [Q Search menu…                                   ]          [wifi] [QR (2)] (Sari Dewi v)        |
| Shift open                                                                                                              |
+--------------------+----------------------------------------------------------------+-----------------------------------+
| [ft] Best Seller   | +----------------+ +----------------+ +----------------+       | New order    [Save][Dr 1][Hi][...]|
| [ft] New Menu      | |  [foto 4:3]    | |  [foto 4:3]    | |  [foto]  (1)   |       | 4 items                           |
| Drinks             | |                | |                | |                |       | [Dine in][Takeaway][Delivery]     |
| [## Kopi #######]  | | Menu A         | | Menu B         | | Menu C         |       | [Name / queue no.] [Table 04]     |
| [ft] Non-Kopi      | | Rp25.000 Iced +| | Rp32.000 Hot + | | Rp20.000 Iced @|       |-----------------------------------|
| Food               | +----------------+ +----------------+ +----------------+       | Es Kopi Susu             Rp50.000 |
| [ft] Makanan       | +----------------+ +----------------+ +----------------+       |   Ukuran                  Regular |
| [ft] Camilan       | |  [Sold out]    | |  [foto 4:3]    | |  [foto 4:3]    |       |   Note                   Less ice |
| [ft] Pastry        | | Menu D         | | Menu E         | | Menu F         |       | [- 2 +]                       [/] |
| Bundles            | | Rp23.000       | | Rp30.000 Hot + | | Rp18.000 +     |       |-----------------------------------|
| [ft] Paket Hemat   | +----------------+ +----------------+ +----------------+       | [Coupon code]                     |
|                    | (baris ketiga: 9 kartu terlihat penuh di 1280x800)             | [Cash][QRIS][Card]                |
|                    |                                                                | Total [v]               Rp113.300 |
|                    |                                                                | [        Pay • Rp113.300        ] |
+--------------------+----------------------------------------------------------------+-----------------------------------+
  Safe-area bottom >= 20px + Android Lock Task Kiosk Mode (bilah navigasi sistem disembunyikan)
```

Keterangan sketsa: `[Q Search menu…]` adalah kolom pencarian di tengah bar atas; `[wifi]` adalah tombol ikon status koneksi yang membuka antrean offline; `[QR (2)]` adalah tombol ikon antrean QR dengan badge jumlah; `(Sari Dewi v)` adalah tombol profil yang membuka menu `Switch cashier`, `Shift`, `Printer`, `Sign out`. Di kepala Bill, `[Save]` adalah tombol berteks, `[Dr 1]` tombol ikon `Drafts` dengan badge jumlah draf tersimpan, `[Hi]` tombol ikon `History`, dan `[...]` menu `Order options`. Kolom kiri adalah kolom kategori (bagian C): `[ft]` tile berfoto setinggi `64px` (foto menu pertama di kategori itu di bawah lapisan gelap, nama putih), `[## Kopi ##]` tile aktif cokelat solid tanpa foto, dan `Drinks`, `Food`, `Bundles` judul grup kecil. Di atas grid tidak ada deret chip, judul bagian, `Custom item`, atau tombol ganti grid (di bawah `xl`, yaitu di bawah `1280px`, deret chip kembali di atas grid); `+` di kartu hanya penanda visual, bukan tombol, dan `@` adalah `+` pada kartu yang ada di keranjang (lingkaran cokelat aksen, ikon putih); `(1)` adalah badge jumlah di keranjang. Baris Bill tanpa thumbnail: `Ukuran  Regular` adalah baris pilihan (nama grup, nilai) dan `Note  Less ice` baris catatan; `[- 2 +]` adalah stepper di kiri baris kontrol, dan pada qty `1` tombol kurang berubah menjadi tombol hapus; `[/]` adalah tombol ubah (ikon pensil) di ujung kanan. `Total [v]` adalah baris `Total` dengan tombol caret `Show price details` yang membuka rincian `Subtotal`, `Service`, dan `PB1 tax` (terlipat sejak 2026-12-28, lihat E.7). Nilai `Iced` dan `Hot` di kartu adalah tag suhu bawaan. Tile `Best Seller` dan `New Menu` di puncak kolom hanya tampil bila sedikitnya satu menu memakai label itu (lihat bagian C dan D).

**Angka tata letak** (hanya butir `Mengikat` yang wajib; sisanya hasil ukur di `1280×800`):
- **Lebar keranjang `31.5%` dari lebar layar, minimal `360px`, maksimal `440px`** (sekitar `403px` di `1280`). Angka ini dipertahankan setelah rail dihapus. Dari `xl` (`1280px`), kolom kategori `208px` mengambil sisi kiri katalog, jadi grid menu sekitar `669px` di `1280` (area grid `645px` di dalam padding, diukur).
- **Grid foto memakai kolom otomatis `minmax(176px, 1fr)` dengan gap `12px`, dan itu satu-satunya grid** (grid ringkas tanpa foto dihapus 2026-12-25). Hasilnya tiga kolom di `1280` (kartu sekitar `204px`) dan enam kolom di `1920` (kartu sekitar `197px`, keranjang `440px`). Spesifikasi membolehkan minimal `160px` sampai `180px`; `176px` tetap dipakai karena memberi tiga kolom di `1280` di samping kolom kategori dan menampilkan tag `Iced` / `Hot` secara penuh di semua lebar yang diukur (`1024`, `1280`, `1920`).
- **Mengikat:** di `1280×800` minimal 8 kartu menu terlihat penuh tanpa gulir (diukur 9: tiga baris tiga kolom), dan semua target sentuh `≥ 48px`.
- **Diukur ulang di gerbang redesign (Task 21, 2026-12-28)**, dengan data demo, di keempat lebar uji (`1280×800`, `1024×768`, `1000×768`, `1920×1080`): nol luapan mendatar, nol teks terpotong, nol target di kasir di bawah `48px` (juga di menu profil, laci QR, dan semua modal kasir), dan nol galat konsol setelah masuk. Angka per lebar:

| Lebar | Kategori | Kolom grid (kartu) | Kartu pertama | Kartu terlihat penuh | Panel pilihan terbuka (Caffe Latte) | Daftar Bill |
|---|---|---|---|---|---|---|
| `1280×800` | kolom `208px`, 8 tile, tile terakhir berakhir di `y=744` | 3 (`204px`) | `y=68` | 9 | panel `427px` (`60%` dari `712px`), grid `281px`, 3 kartu penuh (satu baris) | `300px` di ketiga tipe pesanan: 3 baris polos, atau minuman tiga pilihan dan combo, terlihat penuh (target AUD-06) |
| `1024×768` | deret chip `52px` | 3 (`203px`) | `y=132` | 6 | panel `408px` (`60%` dari `680px`), deret chip, grid `204px`, baris pertama terlihat sebagian (keputusan pengendali) | `268px`: 2 dari 3 baris polos, atau 1 dari 2 baris berpilihan (keputusan pengendali) |
| `1000×768` | deret chip, bar atas `65px` | 5 (`184px`) | `y=141` | 10 | panel `461px` (`60vh`), `Add to cart` terlihat, halaman menggulir | keranjang di bawah katalog, daftar setinggi isinya |
| `1920×1080` | kolom `208px` | 6 (`197px`), keranjang `440px` | `y=68` | 24 | panel `595px` (`60%` dari `992px`), grid `393px`, 6 kartu penuh | `580px` |

- **Tinggi katalog:** dari `xl` tidak ada deret chip di atas grid, jadi kartu pertama duduk setinggi yang diizinkan bar atas: bar atas `56px` (dengan garis pemisah di bawahnya) lalu padding atas `12px`, kartu pertama di `y=68` (diukur 2026-12-25, sama di gerbang 2026-12-28). Di `1280×800` tiga kolom, sembilan kartu terlihat penuh, dan tanpa luapan mendatar; di `1920×1080` enam kolom dan 24 kartu terlihat penuh. Di bawah `xl` deret chip kembali di atas grid: padding atas `12px`, baris chip `52px` (chip `48px` dan ruang `4px` untuk bilah gulir), jarak `12px`. Di `1024×768` (diukur ulang 2026-12-28 setelah kolom dipindah ke `xl`): kartu pertama di `y=132`, tiga kolom (kartu `203px`), enam kartu terlihat penuh, tanpa luapan mendatar; dengan kolom `208px` di lebar ini grid tinggal dua kolom dan empat kartu, karena itu kolom baru tampil dari `1280`. Di `1279×800` deret chip, empat kolom, delapan kartu. Di bawah `lg` (diukur di `1000×768`): bar atas `65px`, kartu pertama di `y=141`, lima kolom, sepuluh kartu terlihat penuh.
- **Panel pilihan (bagian D2):** saat terbuka panel mengambil paling banyak `60%` dari tinggi isi kolom grid dan grid tetap di bawahnya. Di `1280×800` (Caffe Latte) panel `427px` dan grid `281px`, satu baris penuh tiga kartu terlihat; di `1024×768` panel `408px`, deret chip, lalu grid `204px` dengan baris pertama terlihat sebagian (keputusan pengendali: selama pilihan dibuka, grid hanya pendukung); di `1920×1080` panel `595px` dan grid `393px` dengan satu baris penuh enam kartu.
- **Tinggi keranjang:** kepala dan blok pelanggan di atas; kupon, tile metode bayar, baris `Total` (rincian terlipat), dan Pay di bawah tidak ikut menggulir (area bawah `257px`). Sisanya untuk daftar baris Bill: di `1280×800` setinggi `300px` di ketiga tipe pesanan, cukup untuk tiga baris menu polos atau dua baris berpilihan (minuman tiga pilihan dan combo) sebelum daftar menggulir; di `1024×768` setinggi `268px`. Penanda gulir melayang di atas daftar, jadi tidak mengurangi tinggi ini. Membuka rincian menambah `79.5px` ke area bawah (daftar `220.5px` di `1280×800`, Dine in). Diukur ulang 2026-12-28, lihat E.4 dan E.7.
- **Breakpoint `lg` mulai `1024px`:** dari lebar itu katalog dan keranjang berdampingan di bawah bar atas dan halaman tidak menggulir. Kolom kategori punya breakpoint sendiri, `xl` (`1280px`): di `1024px` sampai `1279px` tata letak halaman tetap `lg` (keranjang di samping, tanpa gulir halaman) tetapi kategori memakai deret chip. Di `1023px` ke bawah deret chip tetap, keranjang turun ke bawah katalog, dan halaman menggulir; bar atas boleh membungkus (diukur di `1000×768`: masih satu baris, tinggi `65px`). Tidak ada rail, tombol ☰, atau drawer navigasi di lebar mana pun.

### 3.2 Spesifikasi Komponen Utama

#### Aturan Permukaan Komponen (berlaku di semua layar)

Kontrol dibedakan oleh isian, permukaan putih di atas kanvas, dan bayangan tipis, bukan oleh garis. Aturan ini menggantikan pola "kartu datar bergaris". Semua warna ditulis sebagai token (nilai di §5.1), tidak sebagai hex.

- **Garis:** hanya `input`, `select`, `textarea`, dan field yang tampil sebagai kolom ketik memakai `border: 1px solid var(--color-border-input)`. Tombol, chip, kartu, tab, stepper, dan tile tidak bergaris. Pengecualian yang diizinkan terdaftar di §5.3.
- **Kartu:** permukaan `--color-surface` di atas kanvas, radius `--radius-lg` (`16px`), `--shadow-card`, tanpa garis. Kartu menu yang ada di keranjang mendapat ring `2px` `--color-accent` ditambah badge jumlah; latar `--color-surface-active` boleh ditambahkan, tetapi ring-nya yang wajib.
- **Chip:** pil (`--radius-pill`), isian `--color-surface-subtle`, hover `--color-surface-subtle-hover`, tanpa garis. Chip kategori menu yang aktif terisi `--color-accent` dengan teks `--color-on-accent` SemiBold; chip, filter, atau toggle aktif lainnya terisi `--color-ink` dengan teks `--color-on-ink`.
- **Tab segmen:** track `--color-surface-subtle` dengan radius `--radius-md`; segmen aktif berlatar `--color-surface` dengan `--shadow-raised` dan teks tebal; segmen tidak aktif transparan dengan teks `--color-text-secondary`. Tanpa garis. Tab filter antrean hidup, yaitu filter stasiun di KDS (`KdsPage`) dan tab tampilan di laci antrean QR kasir (`QrQueueDrawer`), memakai keadaan aktif tinta (`--color-ink` dengan teks `--color-on-ink`) di atas track lembut yang sama, karena keduanya menyaring antrean yang sedang berjalan dan tidak memilih pengaturan pesanan.
- **Stepper:** track pil `--color-surface-subtle`; tombol kurang dan tambah berbentuk bulat berlatar `--color-surface` dengan `--shadow-raised`; angka qty di tengah membuka numpad. Tanpa garis.
- **Tombol:** tiga tingkat ditambah tombol ikon, semuanya tanpa garis, radius `--radius-md`, tinggi minimal `48px`.

| Tingkat | `Button variant` | Tampilan | Dipakai untuk |
|---|---|---|---|
| Uang | `pay` | Isian `--color-accent`, teks `--color-on-accent`, ditekan `--color-accent-pressed` (hanya saat aktif). Nonaktif: isian `--color-surface-subtle` dengan teks `--color-text-secondary` (`6.23:1`), tanpa opasitas pudar, jadi label seperti `Add a menu item first` tetap terbaca; tingkat lain memakai opasitas `60%` saat nonaktif | Pay, Confirm paid, serta Add to cart, View cart, dan Checkout di menu QR tamu (peran 5 di §5.1) |
| Primer | `primary` | Isian `--color-ink`, teks `--color-on-ink`, hover `--color-ink-hover` | Aksi utama yang bukan uang: Save di admin, Start making di KDS, Open shift, serta Add to cart dan Save changes di panel pilihan kasir (bagian D2) |
| Sekunder | `secondary` | Isian `--color-surface-subtle`, teks `--color-text-primary`, hover `--color-surface-subtle-hover` | Aksi pendukung: Save (draf), Edit di baris admin |
| Bahaya | `danger` | Isian `--color-destructive-bg`, teks `--color-destructive-text`, hover `--color-destructive-bg-hover`; wajib berlabel teks dan berikon sampah atau peringatan, kecuali dua pengecualian terdaftar di §5.3 (hapus qty dan hapus-baris) | Void, refund, hapus, kosongkan |
| Ikon (ghost) | `ghost` | Transparan, hover `--color-surface-subtle`; wajib `aria-label` | Tutup, menu |

#### A. Bar Atas (`height: 56px` dari `lg`)
- Satu baris selebar layar di atas katalog dan keranjang, berlatar `--color-surface` dengan garis pemisah dekoratif `--color-border-divider` di bawahnya. Di bawah `lg` bar boleh membungkus: kontrol yang tidak muat turun ke baris berikutnya. Tidak ada tombol menu ☰.
- Identitas outlet di kiri: nama outlet (`17px Bold`, satu baris, terpotong dengan elipsis, `title` berisi nama lengkap, lebar maksimal `18rem`) dan di bawahnya `Shift open` (`13px`, `--color-text-muted`). Shift tutup tampil sebagai `Shift closed` dengan warna `--color-warning-text`, tidak pernah pucat. Nama kasir tidak ada di sini karena sudah tampil di tombol profil di kanan. Logo belum dipakai: teks nama outlet sampai pemilik menyediakan berkas logo resmi.
- **Kolom pencarian di tengah** (pindah dari deret chip 2026-12-25): wadah `role="search"` dengan `flex: 1`, lebar maksimal `560px`, minimal `200px` dari `md` dan `160px` di bawah `md`; margin otomatis kiri dan kanan menaruhnya di tengah ruang antara identitas dan tombol kanan. Isinya `input type="search"` (`id="pos-search"`) dengan label `sr-only` `Search menu or scan a barcode`, placeholder `Search menu…` (`--color-text-muted`), tinggi `48px`, radius `--radius-md`, latar `--color-surface`, border `1px` `--color-border-input` (kolom ketik, jadi boleh bergaris), teks `16px` tinta, dan ikon `MagnifyingGlass` `20px` (`--color-text-secondary`, `aria-hidden`) di kiri. Saat terisi, tombol ghost `48×48px` berikon X (`aria-label="Clear search"`) muncul di ujung kanan kolom dan mengosongkannya; tombol batal bawaan Chromium disembunyikan supaya tidak ada dua X. Diukur: `560px` di `1280` dan di `1024`.
- Tombol kanan, berurutan: ikon koneksi, ikon QR, lalu tombol profil, berjarak `8px`.
- Tombol ikon koneksi (`48×48px`, bulat, tanpa teks tampak). Mengetuknya membuka modal antrean offline; ini satu-satunya jalan ke antrean offline sejak item `Offline` di rail dihapus. Nama tombol ada di `aria-label`, yang tidak dibacakan oleh live region, jadi teks yang sama juga ada di elemen `role="status"` tersembunyi (`sr-only`) di sebelahnya: offline, antrean bertambah, dan sinkronisasi diumumkan pembaca layar.
  - Online: ikon `WifiHigh` berwarna `--color-status-online-dot` di atas latar `--color-status-online-bg`, tanpa garis, tanpa glow dan tanpa animasi berdenyut (R-19). `aria-label="Online. View offline queue"`.
  - Offline: ikon `WifiSlash` berwarna `--color-warning-text` di atas latar `--color-warning-bg`, dan **tetap memakai border `1px` `--color-warning-border`**. Ini satu-satunya tombol bar atas yang bergaris: karena semua tombol lain tanpa garis, border inilah yang menjaga status offline tetap menonjol. `aria-label="Offline (3 queued). View offline queue"`.
  - Online dengan antrean tertunda: gaya peringatan yang sama dengan ikon `ArrowsClockwise` yang diam, juga selama sinkronisasi (MOTION 1: nol animasi berulang). `aria-label="Offline queue (3 waiting to sync)"`, ditambah `. Syncing now` saat sinkronisasi berjalan, jadi status sinkron terbaca dari teks, bukan dari putaran.
  - Saat ada pesanan menunggu sinkronisasi, badge angka tampil di pojok kanan atas ikon. Status tidak dibedakan hanya dengan warna: bentuk ikon berganti (`WifiHigh`, `WifiSlash`, `ArrowsClockwise`) dan teks lengkapnya ada di `aria-label` dan `title` (C-4).
- Tombol ikon `Incoming QR` (`48×48px`, bulat, isian `--color-surface-subtle`, hover `--color-surface-subtle-hover`, ikon `QrCode`, tanpa teks tampak): `aria-label="Incoming QR orders (n)"` (tanpa `(n)` bila kosong), `title` yang sama, dan `aria-expanded`. Ia membuka laci antrean QR tanpa menghapus keranjang kasir dan mengembalikan fokus ke tombol ini saat laci ditutup. Bila ada pesanan menunggu verifikasi, badge angka tampil di pojok kanan atas ikon; tanpa pesanan, tanpa badge. Di Bagian 3 slot ini diganti penghitung pesanan aktif.
  - Badge angka (dipakai bersama oleh ikon QR, ikon koneksi, dan tombol `Drafts` di kepala Bill, lewat `COUNT_BADGE_BASE_CLASS` di `countBadge.ts`): pil `--radius-pill`, latar `--color-warning-bg`, teks `--color-warning-text`, `12px` tebal, lebar minimal `18px`. Badge bersifat dekoratif (`aria-hidden`) karena jumlahnya sudah ada di `aria-label` tombol.
- Tombol profil (tinggi minimal `48px`, pil, isian `--color-surface-subtle`, hover `--color-surface-subtle-hover`): berisi nama pengguna yang sedang masuk, yaitu kasir atau pemilik (`14px SemiBold`, `--color-text-primary`), dan ikon `CaretDown` `14px`; lebar maksimal `12rem`, nama terpotong dengan elipsis, `title` berisi nama lengkap. `aria-label="Profile (Nama pengguna)"`, `aria-haspopup="menu"`, `aria-expanded`, dan `aria-controls` ke menu saat terbuka. Ia membuka menu profil (bagian B).

#### B. Menu Profil (menggantikan rail dan drawer navigasi)
- Rail kiri `76px` dan drawer ☰ (`PosDrawer` sebagai navigasi) dihapus dari kasir di semua lebar (keputusan pemilik 2026-12-25). Isinya dipindah atau dihapus: `Cashier` dihapus; `Drafts` dan `History` pindah ke kepala Bill (bagian E); `Shift` ke menu profil; `Offline` dihapus karena ikon koneksi sudah membuka antreannya; `KDS` dan `Admin` dihapus dari kasir (pemilik membuka `/kds` dan `/admin` lewat URL atau login); `Printer` dan `Sign out` ikut ke menu profil supaya tetap terjangkau (keputusan pengembang). `PosDrawer` tetap dipakai laci antrean QR.
- Menu (`role="menu"`, `aria-label="Profile"`) muncul di bawah tombol profil, rata kanan, lebar `224px`, berlatar `--color-surface` dengan garis dekoratif `--color-border-divider`, radius `--radius-md`, dan `--shadow-modal`, sama dengan menu `Order options` di keranjang. Isinya, berurutan: `Switch cashier` (ikon `UserSwitch`, membuka modal PIN `Switch cashier`), `Shift` (ikon `Wallet`, membuka modal shift kasir), `Printer` (ikon `Printer`, membuka modal printer Bluetooth), garis pemisah, lalu `Sign out` (ikon `SignOut`, gaya bahaya: teks SemiBold `--color-destructive-text`, hover `--color-destructive-bg`). `Sign out` tidak tampil bila halaman tidak diberi aksi keluar.
- Tiap item `role="menuitem"`, `tabindex="-1"`, tinggi `48px`, ikon `18px` dan teks `14px` (tinta `Medium`, kecuali `Sign out`), hover `--color-surface-subtle`.
- Keyboard: membuka menu (ketuk, Enter, Space, atau ArrowDown) memindah fokus ke item pertama, ArrowUp di tombol membukanya di item terakhir; ArrowDown dan ArrowUp berpindah item dan memutar di ujung, Home dan End melompat ke item pertama dan terakhir. Escape menutup menu dan mengembalikan fokus ke tombol profil, di mana pun fokus berada selama menu terbuka (pendengar `keydown` di dokumen, sama dengan menu `Order options` di keranjang); Tab menutupnya dari tombol profil sehingga fokus lanjut ke kontrol berikutnya. Ketukan di luar menu atau ketukan kedua pada tombol profil juga menutupnya.
- Memilih item mengembalikan fokus ke tombol profil lebih dulu, jadi modal yang dibukanya mengembalikan fokus ke tombol profil saat ditutup.

#### C. Kolom Kategori (dari `xl`) dan Deret Chip (di bawah `xl`)
- Dari `xl` (`1280px`), katalog terdiri atas dua kolom: kolom kategori di kiri, lalu grid foto (keputusan pemilik 2026-12-25, tiga kolom seperti referensi). Di bawah `xl` kolom kategori disembunyikan dan deret chip di atas grid menjadi kontrol kategori, termasuk di `1024` sampai `1279` (keputusan pengendali 2026-12-28: di `1024` kolom `208px` menyisakan dua kolom grid dan empat kartu, sedangkan deret chip memberi tiga kolom dan enam kartu; kolom yang lebih sempit tetap hanya dua kolom grid). Keduanya memakai pilihan yang sama dengan aturan yang sama, dan peramban hanya menampilkan salah satunya, jadi keduanya bernama `Menu categories`. Kolom pencarian ada di bar atas (bagian A). Tidak ada judul bagian di atas grid (`All menus`, nama kategori, `Best Seller`) dengan hitungan `· N items`, tombol `Custom item`, atau tombol ganti grid. Region `<main>` katalog memakai `aria-label="Menus"` karena tidak punya judul tampak.
- **Kolom kategori:** lebar `208px` (tidak menyusut), tinggi penuh di bawah bar atas dengan gulir vertikal sendiri, panel `--color-surface` dengan garis pemisah dekoratif `--color-border-divider` di kanan (seperti garis kiri keranjang), padding `12px`. Isinya `role="group"` dengan `aria-label="Menu categories"`, dari atas ke bawah: tile label `Best Seller` lalu `New Menu` (masing-masing hanya bila ada menu berlabel itu, seperti chip), lalu kategori di bawah judul grup kecil `Drinks`, `Food`, `Bundles`. Jarak antar tile `8px`, antar blok `16px`. Tanpa tile sama sekali (menu sedang dimuat, gagal dimuat, atau belum ada menu) kolom tidak digambar, jadi tidak ada panel kosong `208px`: grid dan state-nya mengambil lebar itu.
- **Judul grup:** huruf kalimat (bukan kapital semua dan tanpa jarak huruf lebar), `13px SemiBold`, `--color-text-secondary`. Tiap grup adalah `role="group"` yang diberi nama oleh judulnya (`aria-labelledby`), jadi pembaca layar menyebut `Drinks` saat masuk ke grup; judul bukan heading. Judul hanya tampil bila grupnya punya tile.
- **Grup diturunkan dari menu** (keputusan pengembang, karena data kategori belum punya grup; fungsi `categoryGroupOf` di `posCatalog.ts`, teruji unit): dari menu aktif di kategori itu, bila semuanya `COMBO` grupnya `Bundles`; bila tidak, menu non-combo memberi suara menurut stasiun KDS, `BAR` untuk `Drinks` dan selain itu (`KITCHEN`, atau tanpa stasiun seperti pastry dari etalase) untuk `Food`, dan seri jatuh ke `Drinks`; kategori tanpa menu masuk `Food`. Urutan kategori di dalam grup mengikuti urutan kategori katalog. Data demo: `Drinks` berisi Kopi dan Non-Kopi, `Food` berisi Makanan, Camilan, dan Pastry, `Bundles` berisi Paket Hemat.
- **Tile:** tombol `aria-pressed` setinggi `64px`, lebar penuh kolom (`183px` di `1280`), radius `--radius-lg`, nama rata kiri `15px SemiBold` satu baris yang terpotong dengan elipsis (`title` berisi nama lengkap). Foto tile diambil otomatis dari menu pertama di kategori itu (urut `sortOrder` menu lalu nama, `id-ID`) yang punya foto; tile label memakai foto menu berlabel pertama. Foto mengisi tile (`object-fit: cover`, `alt=""`, `loading="lazy"`, `width` dan `height` diisi) di bawah lapisan `--color-overlay-photo` (tinta gelap `65%`), dan nama berwarna `--color-on-ink`. Di bawah foto ada latar `--color-scrim-solid`, jadi nama tetap terbaca selama foto belum termuat. Sentuhan lama pada foto tidak membuka menu gambar Android (sama seperti kartu menu).
- **Kontras nama di atas foto:** lapisan `65%` di atas piksel foto putih murni menghasilkan `#716B68`, jadi nama putih paling rendah `5.24:1` apa pun fotonya (`theme-tokens.test.ts`). Diukur di peramban dengan mengambil sampel piksel di kotak nama (teks disembunyikan sementara): titik terterang di semua tile demo `5.38:1` (Makanan) sampai `5.81:1` (Camilan); rata-rata kotak nama dari `7.03:1` (Paket Hemat, foto paling terang) sampai `8.55:1` (Camilan, foto paling gelap). Lapisan `50%` (`--color-overlay`) hanya memberi `3.28:1` di atas putih, karena itu tidak dipakai.
- **Tile tanpa foto:** isian `--color-surface-subtle` (hover `--color-surface-subtle-hover`), nama `--color-text-primary`, dan ikon stasiun `24px` di ujung kanan (`StationPlaceholderIcon`, `--color-text-secondary`): cangkir untuk `Drinks`, garpu dan pisau untuk `Food`, paket untuk `Bundles`.
- **Tile aktif:** isian solid `--color-accent`, nama `--color-on-accent` (`7.77:1`), tanpa foto dan tanpa ikon (peran 1 di §5.1). Aturan ketuknya sama dengan chip: mengetuk tile yang sedang aktif melepas pilihan (semua menu tampil), mengetuk tile lain memindahkan pilihan.
- Di `1280×800` dengan data demo kedelapan tile (dua label, enam kategori) terlihat tanpa menggulir kolom; tile terakhir berakhir di `y=744` dari tinggi layar `800`.
- **Deret chip (di bawah `xl`):** deret chip mengisi lebar katalog di bawah bar atas; bila chip lebih lebar daripada katalog, jalur chip digeser mendatar. Urutannya label lalu kategori menurut urutan katalog, tanpa judul grup.
- Chip berada di jalur yang bisa digeser mendatar tanpa membungkus (`overflow-x: auto`), berupa `role="group"` dengan `aria-label="Menu categories"` berisi tombol `aria-pressed` (bukan `role="tab"`, karena pilihan boleh dilepas). Chip pil dengan `min-height: 48px`, `white-space: nowrap`, selebar isinya (tidak menyusut), jarak `8px`. Tidak ada chip `All`: tanpa chip terpilih semua menu tampil; mengetuk chip yang sedang aktif sekali lagi melepas pilihan, dan mengetuk chip lain memindahkan pilihan.
- **Tile dan chip label menu `Best Seller` dan `New Menu`:** urutannya `Best Seller`, lalu `New Menu`, lalu kategori, di kolom maupun di deret chip. Masing-masing hanya tampil selama sedikitnya satu menu di katalog memakai label itu (`highlight` bernilai `BEST_SELLER` atau `NEW_MENU`). Bentuk, warna, tinggi, dan perilaku ketuknya sama persis dengan tile atau chip kategori; chip label hanya teks tanpa ikon (ikon kategori pilihan admin menyusul di Bagian 2b). Bila terpilih, grid hanya berisi menu dengan label itu. Labelnya hanya dibaca kasir: pemilik yang menentukannya di form menu Admin (lihat bagian D). Tablet kasir melihat perubahan label pada pemuatan ulang katalog berikutnya, karena perubahan itu tidak didorong (tanpa push) ke tablet yang sedang terbuka. Bila pada saat itu label yang sedang terpilih tidak lagi punya menu, pilihan otomatis kembali ke semua menu dan tile serta chip itu hilang; label itu tidak terpilih kembali saat pemilik memberi label lagi nanti. Aturan yang sama berlaku untuk kategori terpilih yang hilang dari katalog. Kategori terpilih yang masih ada tetapi kehilangan semua menunya tetap terpilih (grid menampilkan `No menus in this category yet.`), dan tile-nya pindah ke grup `Food` karena kategori tanpa menu masuk `Food`.
- Chip aktif: latar `--color-accent`, teks `--color-on-accent SemiBold` (peran 1 di §5.1).
- Chip non-aktif: latar `--color-surface-subtle`, teks `--color-text-primary Medium`, hover `--color-surface-subtle-hover`, tanpa garis.
- Tepi kanan jalur chip menampilkan gradasi pudar `24px` dari warna kanvas sebagai penanda geser bila jumlah chip melebihi lebar jalur. Tidak ada tombol panah `< >` (`AUD-10`).
- Kueri dari kolom pencarian bar atas menyaring nama, SKU, atau barcode menu (huruf besar-kecil diabaikan) di dalam tile atau chip yang sedang terpilih, baik label maupun kategori; tanpa pilihan kueri mencari di semua menu. Mengosongkan kueri tidak melepas pilihan.
- Pemindai barcode tidak memakai kolom pencarian: ia mendengarkan ketikan cepat dari pemindai di seluruh layar (`useBarcodeScanner`) dan mengikuti aturan ketuk kartu (bagian D), apa pun isi kolom pencarian. Ia diam saat fokus ada di kolom ketik (termasuk kolom pencarian) atau saat modal atau drawer terbuka. Panel pilihan (bagian D2) bukan modal, jadi pemindai tetap bekerja selama panel itu terbuka.
- Bila tile atau chip terpilih tidak punya menu sama sekali, area grid menampilkan kartu kosong singkat `No menus in this category yet.` tanpa tombol apa pun. Bila kueri tidak cocok dengan menu mana pun, kartu kosong itu berbunyi `No menus match "[kueri]".` dengan satu tombol sekunder `Clear search`.
- Grid foto (kolom `minmax(176px, 1fr)`) adalah satu-satunya tampilan; grid ringkas tanpa foto sudah dihapus. Jumlah kolom mengikuti lebar area grid, bukan lebar layar: tiga di `1280` dan enam di `1920` (dengan kolom kategori), empat di `1279`, tiga di `1024`, dan lima di `1000` (dengan deret chip).

#### D. Kartu Produk (*Product Card*)
- Elemen semantik `<button type="button">` dan satu-satunya kontrol di kartu (bukan `<div onClick>`, R-39), mengikuti aturan kartu di atas: latar `--color-surface` di atas kanvas, radius `16px`, padding `12px`, `--shadow-card`, tanpa garis. Hover memakai `--color-surface-receipt`. Teks dicegah terpilih (`select-none`) supaya ketukan beruntun yang cepat tidak memilih teks. Sentuhan lama pada foto tidak memunculkan menu gambar bawaan WebView: `-webkit-touch-callout: none` menanganinya di iOS, dan di Android kartu membatalkan event `contextmenu` (`onContextMenu` memanggil `preventDefault()`).
- State aktif (ada di keranjang): ring `2px` `--color-accent` (wajib), latar `--color-surface-active` (penguat, tidak pernah satu-satunya penanda karena hanya `1.17:1` dengan putih), dan badge lingkaran `28×28px` (`--color-accent` dengan angka `--color-on-accent Bold`, `aria-label="N in cart"`) di pojok kanan atas foto.
- **Label menu ditentukan pemilik, bukan kasir:** kartu menu tidak punya badge label atau kontrol label apa pun; label hanya tampil lewat tile dan chip `Best Seller` dan `New Menu` (bagian C). Satu-satunya kontrol di kartu tetap tombol kartu itu sendiri.
  - **Pemilik mengatur di form menu:** di `Menu & recipes`, modal `Edit menu & recipe` dan `New menu` punya `select` berlabel `Menu label` tepat setelah `Category`, dengan pilihan `None`, `Best Seller`, dan `New Menu`, serta teks bantu `Shown as a category on the cashier screen.` (`13px`, `--color-text-secondary`, terhubung lewat `aria-describedby`). Kolomnya memakai border input `--color-border-input` seperti select lain di form itu. Mengubah menu yang sudah berlabel memilihkan labelnya. Menyimpan mengirim `highlight` (`null` untuk `None`) bersama data menu lain lewat rute produk yang sudah ada (hanya OWNER; kasir mendapat 403). Baris tabel menu tidak punya tombol label: kolom aksinya `[Force available?] [Edit]`.
  - **Satu label per menu, disimpan di menu:** kolom `products.highlight` (`BEST_SELLER`, `NEW_MENU`, atau `NULL`, dijaga `CHECK` di SQLite; migrasi `004` mengubah favorit lama menjadi `Best Seller` lalu menghapus tabel `product_favorites`). Pada update, `highlight` yang tidak dikirim berarti tidak berubah, `null` menghapus label, dan nilai lain ditolak `400 VALIDATION_ERROR`. Katalog (`GET /api/catalog`) membawa `highlight` per menu untuk OWNER dan kasir; data demo memberi `Best Seller` pada empat menu populer dan `New Menu` pada Red Velvet Latte dan Nasi Ayam Sambal Matah.
  - **Kasir hanya membaca:** offline, tile, chip, dan isinya tetap tampil dari katalog yang tersimpan di tablet. Katalog lama di tablet yang belum punya `highlight` dibaca sebagai tanpa label.
- Foto: elemen `<img>` eksplisit dengan `width`, `height`, dan `aspect-ratio: 4 / 3`, `object-fit: cover`, `border-radius: 8px` (`--radius-sm`), `alt="[Nama menu]"`. Empat kartu pertama memuat eager (`fetchpriority="high"` hanya untuk kartu pertama), kartu berikutnya `loading="lazy"` (R-40). Menu tanpa foto menampilkan ikon stasiun (cangkir untuk bar, garpu dan pisau untuk dapur, paket untuk `COMBO`) berwarna `--color-text-secondary` di atas `--color-surface-subtle`, tidak pernah gambar rusak.
- Teks kartu: nama menu `14px SemiBold` maksimal 2 baris; badge `Combo` untuk `COMBO` (`--radius-xs`, isian lembut). Di bawahnya satu baris harga: harga `15px Bold tabular-nums` berwarna tinta (`--color-text-primary`), bukan cokelat aksen; tag suhu; dan di tepi kanan penanda `+` (lingkaran `32×32px`, latar `--color-surface-active`, ikon `--color-accent`, peran 3 di §5.1). Pada kartu yang ada di keranjang, yang sudah berlatar tint yang sama, lingkaran berganti isian `--color-accent` dengan ikon `--color-on-accent` (`7.77:1`), sehingga tetap terlihat: `6.65:1` terhadap tint kartu (diukur di peramban), sedangkan lingkaran tint di atas tint hanya `1:1`. Penanda `+` hanya hiasan (`aria-hidden`), tidak boleh menjadi tombol bersarang, dan tidak tampil pada menu habis.
  - Baris harga selalu satu baris (`flex-nowrap`) sehingga tag tidak menambah tinggi kartu. Harga dan `+` tidak pernah menyusut; tag yang menyusut (`min-w-0 truncate`, teks lengkap di `title`) bila ruang sempit.
- **Tag suhu bawaan:** bila menu punya grup varian bernama `Suhu` atau `Temperature` (huruf besar-kecil diabaikan), kartu menampilkan opsi bawaan yang masih tersedia. `Dingin` atau `Iced` tampil sebagai **Iced**; `Panas` atau `Hot` tampil sebagai **Hot**; nama lain tampil apa adanya. Menu tanpa grup suhu tidak diberi tag. Tag berupa pil kecil (`12px SemiBold`) berisi isian `--color-surface-subtle` dengan teks `--color-text-primary`: bukan cokelat aksen, bukan teks pucat, tanpa emoji.
- **Ketuk kartu:** menu yang punya pilihan membuka panel pilihan (bagian D2), menu tanpa pilihan langsung masuk keranjang (keputusan pemilik 2026-12-25; panel menggantikan modal pilihan sejak 2026-12-28, keputusan 5 spesifikasi redesign).
  - **Menu dengan pilihan** (punya grup varian atau berupa `COMBO`, `hasVariantChoices`): satu ketukan membuka panel pilihan di atas grid. Tidak ada yang masuk keranjang sebelum kasir menekan `Add to cart`. Panel sudah memilihkan opsi bawaan (misalnya Caffe Latte: Dingin, Regular, Susu Sapi), jadi pesanan yang umum cukup dua aksi: ketuk kartu, lalu `Add to cart`. Pilihan lain tinggal diubah di panel yang sama.
  - **Menu tanpa pilihan:** satu ketukan langsung menambah satu item tanpa membuka panel. Ketukan kedua pada kartu yang sama menambah qty pada baris yang sama. Bila panel pilihan sedang terbuka, menu tanpa pilihan tetap langsung masuk dan panel tetap terbuka.
  - Pemindai barcode memakai jalur yang sama dengan ketukan kartu: menu yang dipindai dan punya pilihan membuka panel (atau mengganti isinya) tanpa menambah apa pun, menu tanpa pilihan langsung masuk.
  - `Add to cart` di panel untuk item baru bergabung ke baris keranjang yang sudah ada (qty bertambah sebesar qty di panel) bila `productId` sama, himpunan `variantId` sama persis, catatan kosong, dan tanpa pilihan varian pada komponen combo (`findMergeableLineIndex`). Menyimpan perubahan lewat ✎ (`Save changes`) mengubah baris itu di tempat dan tidak menggabungkannya. Baris yang diubah ke pilihan lain tidak menyerap penambahan berikutnya yang memakai pilihan bawaan: penambahan itu menjadi baris baru.
  - Mengubah pilihan baris yang sudah ada dilakukan lewat tombol ✎ di baris keranjang (E.4), yang membuka panel yang sama dalam mode edit. Di panel, `Add to cart` dan `Save changes` memakai tingkat primer (tinta), bukan `pay`.
  - Kartu menu habis `disabled` dan tidak membuka apa pun.
  - Keyboard dan pembaca layar memakai kartu sebagai tombol biasa (Enter atau Space), tanpa jalan pintas yang tersembunyi.
- Overlay status `Sold out` di atas foto: **wajib memakai latar scrim solid gelap** (`--color-scrim-solid` dengan teks `--color-on-ink Bold`, rasio `16.89:1` terjamin walau foto di belakangnya putih terang, R-25), disertai `disabled` (dengan opsi tombol `Force available` terpisah di admin menu).

#### D2. Panel Pilihan (menggantikan modal pilihan di kasir)
- **Tempat:** menu dengan pilihan tidak lagi membuka `VariantComboModal`. Komponen itu dihapus karena tidak dipakai layar lain (menu QR tamu punya dialognya sendiri); logika pilihannya dipindah ke `VariantComboForm` (`useVariantComboForm` dan isi form), yang dipakai panel. Ketukan membuka panel pilihan (`OptionsPanel`) sebagai elemen pertama di kolom grid menu, di atas deret chip (di bawah `xl`) dan di atas grid, di dalam tata letak gulir yang sama. Panel `shrink-0` dengan tinggi maksimal `60%` dari kolom (`lg:max-h-[60%]`) dan gulir sendiri untuk isinya; grid di bawahnya tetap menggulir sendiri. Di bawah `lg` kolom tidak punya tinggi tetap karena halaman yang menggulir, jadi batas yang sama diambil dari layar (`max-h-[60vh]`, keputusan pengembang) supaya `Add to cart` tetap terlihat.
- **Region, bukan dialog:** `<section role="region" aria-label="Options for [Nama]">`. Grid, keranjang, dan pemindai barcode tetap bisa dipakai selama panel terbuka; tidak ada scrim dan tidak ada jebakan fokus.
- **Tampilan:** kartu putih (`--color-surface`, `--radius-lg`, `--shadow-card`, tanpa garis). Kepala: foto menu `80×80px` (`--radius-md`, `object-fit: cover`, `alt=""` karena namanya tepat di sebelah; tanpa foto, ikon stasiun di atas `--color-surface-subtle`), nama menu sebagai `h2` (`18px Bold`, maksimal dua baris), harga dasar (`15px SemiBold`, tinta, mengikuti tipe pesanan dan channel), dan tombol tutup ghost berikon X `48×48px` (`aria-label="Close options"`). Badan yang menggulir: `Amount` dengan stepper (tombol `48px`, `Decrease item quantity` dan `Increase item quantity`), tiap grup varian, komponen combo, lalu `Quick notes` dan kolom `Extra note (optional)`. Kaki yang tidak ikut menggulir, dipisah garis dekoratif `--color-border-divider`: pesan validasi (`role="alert"`) bila ada, lalu tombol primer (tinta) lebar penuh `Add to cart • Rp...` berisi total baris (harga dasar ditambah selisih, dikali qty).
- **Grup varian:** baris label berisi nama grup, badge `Required` atau `Optional` (isian lembut; `Required` bertulisan tinta, `Optional` bertulisan sekunder, keduanya tidak cokelat), dan petunjuk `Choose one` atau `Multiple choice` (`13px`, `--color-text-secondary`). Di bawahnya opsi sebagai tombol pil (`min-height: 48px`, `--radius-pill`, `14px SemiBold`). Tidak terpilih: isian `--color-surface-subtle` dengan teks tinta (hover `--color-surface-subtle-hover`). Terpilih: isian penuh `--color-accent` dengan teks `--color-on-accent` (`7.77:1`) dan ikon centang (peran 7 di §5.1). Selisih harga tampil di dalam pil (`+Rp6.000`, sekunder saat tidak terpilih). Opsi habis `disabled`, tetap isian lembut dengan teks sekunder dan badge `Sold out` (`--color-scrim-solid`, teks putih `13px Bold`). Opsi bawaan sudah terpilih saat panel dibuka; grup wajib tanpa bawaan memilih opsi tersedia pertama.
- **Semantik:** grup `Choose one` adalah `role="radiogroup"` yang dinamai nama grupnya (`aria-labelledby`; badge dan petunjuk lewat `aria-describedby`), tiap pil `role="radio"` dengan `aria-checked`. Satu tab stop per grup (pil terpilih, atau pil tersedia pertama); panah kanan atau bawah dan kiri atau atas memindah fokus sekaligus memilih, melompati opsi habis dan berputar di ujung. Mengetuk pil terpilih di grup opsional melepasnya (perilaku modal lama dipertahankan). Grup `Multiple choice` adalah `role="group"` berisi tombol `aria-pressed`, sama seperti di modal lama. `Quick notes` memakai pil yang sama dengan `aria-pressed`.
- **Komponen combo:** tiap komponen tampil di kotak `--color-surface-receipt` dengan garis pemisah dekoratif (`2x Caffe Latte` dan badge stasiun), berisi grup varian komponen dalam pil yang sama bila komponen boleh dipilih variannya. Selisih harga komponen dikali qty komponen di combo.
- **Validasi:** grup wajib tanpa pilihan menampilkan `Choose at least one option for "[Grup]".` (atau `Every option in "[Grup]" is sold out.` bila semuanya habis; untuk komponen combo `Choose "[Grup]" for [Komponen].`) di kaki panel, dan tombol konfirmasi nonaktif sampai grup itu terisi.
- **Perilaku:** `Add to cart` menambah (dengan aturan gabung di bagian D) lalu menutup panel. Tombol X, atau Escape saat fokus ada di dalam panel, menutup tanpa menambah. Mengetuk atau memindai menu lain yang punya pilihan mengganti isi panel dan membuang pilihan yang belum disimpan; mengetuk menu yang sama membukanya lagi dari opsi bawaan. Mengetuk atau memindai menu tanpa pilihan saat panel terbuka menambah menu itu dan membiarkan panel tetap terbuka dengan pilihannya. Pilihan tidak direset bila katalog dimuat ulang selama panel terbuka.
- **Menu dari katalog terbaru:** panel selalu memakai menu itu seperti di katalog saat ini, bukan salinan saat dibuka, jadi harga baru sampai ke kepala panel, tombol konfirmasi, dan baris yang ditambahkan, sementara pilihan kasir tetap. Bila menu itu habis atau keluar dari katalog selama panel terbuka, panel menutup tanpa menambah apa pun dan pemberitahuan menyebut sebabnya: `"[Nama]" just sold out, so its options were closed.` atau `"[Nama]" was taken off the menu, so its options were closed.` Pada mode edit barisnya tetap di keranjang. ✎ pada baris yang menunya sedang habis tidak membuka panel dan memberi tahu `"[Nama]" is sold out.`
- **Mode edit:** ✎ pada baris yang punya pilihan membuka panel yang sama, terisi dari baris itu (pilihan, qty, catatan), dengan tombol `Save changes • Rp...`. Menyimpan mengubah baris itu di tempat dan tidak pernah menggabungkannya. Bila baris itu keluar dari keranjang selama panel terbuka (dihapus, keranjang dikosongkan, dibayar, atau draf lain dilanjutkan), panel menutup sendiri.
- **Fokus:** saat panel terbuka, fokus pindah ke judul panel (`h2` dengan `tabIndex={-1}`; cincin fokus bawaan tampil bila panel dibuka dari keyboard). Urutan `Tab` berikutnya: X, stepper, satu tab stop per grup pilihan tunggal, tombol pilihan ganda, catatan cepat, kolom catatan, lalu tombol konfirmasi. Saat panel menutup, fokus kembali ke kartu yang membukanya (atau ke tombol ✎ pada mode edit) bila elemen itu masih ada; bila sudah hilang (tersaring pencarian atau kategori lain, katalog dimuat ulang) atau nonaktif (menu habis), fokus pindah ke area menu (`#main-content`, `tabIndex={-1}`), tidak jatuh ke `body`. Panel yang ditutup oleh katalog (menu habis atau hilang) hanya memindah fokus bila fokus tadinya ada di panel, jadi kasir yang sedang mengetik di kolom pencarian tidak kehilangan kursornya. Kartu dan tombol ✎ menyerahkan elemennya sendiri, jadi aturan ini berlaku juga di peramban yang tidak memfokuskan tombol saat diketuk. Panel yang dibuka pemindai mengembalikan fokus ke elemen yang tadi difokus.
- **Ukuran (diukur 2026-12-28, Caffe Latte dengan empat grup):** di `1280×800` panel `427px` (tepat `60%` dari tinggi isi kolom `712px`): kepala `104px`, badan menggulir `250px` (isi `650px`), kaki `73px`. Grid di bawahnya `281px` dengan satu baris penuh tiga kartu terlihat (kartu `228px`), tanpa luapan mendatar. Di `1024×768` panel `408px` (`60%` dari `680px`), deret chip di bawahnya, lalu grid `204px`: bagian atas baris pertama (foto dan nama) terlihat, baris harga terpotong. Di `1000×768` (di bawah `lg`) panel `461px` (`60vh`) dengan `Add to cart` terlihat, deret chip dan grid di bawahnya, dan halaman menggulir. Di `1920×1080` panel `595px` (`60%` dari `992px`) dan grid `393px` dengan satu baris penuh enam kartu (diukur di gerbang 2026-12-28, yang juga mengulang angka `1280` dan `1024` di atas).

#### E. Panel Keranjang & Pembayaran Kanan (`width: 31.5%`, `min-width: 360px`, `max-width: 440px`)
Elemen `<aside aria-label="Order cart">` berlatar `--color-surface`, mulai di bawah bar atas dan mengisi sisa tinggi layar, dipisah dari katalog oleh garis pemisah dekoratif `--color-border-divider`.
1. **Kepala (satu baris):** di kiri blok judul berisi nomor pesanan (`16px Bold`, `New order` atau `Active draft`) dengan jumlah item di bawahnya (`13px`, `--color-text-muted`, `aria-live="polite" aria-atomic="true"`, contoh `4 items`). Di kanan, berjarak `4px`: tombol sekunder `Save` (ikon disket dan teks `13px SemiBold`, padding mendatar `12px`, minimal `48×48px`; nonaktif saat keranjang kosong dan saat menyimpan (`Saving...`), dan saat nonaktif tanpa isian (transparan) dengan ikon dan teks `--color-text-muted` tanpa opasitas pudar, sehingga tampilan aktifnya yang berisian lembut langsung terbaca sebagai bisa ditekan; *hold cart* draf lokal, tidak kirim KDS, tidak potong stok), tombol `Drafts` (ikon `Files`, membuka modal `Saved drafts`, satu-satunya jalan membuka lagi pesanan yang disimpan), tombol `History` (ikon `ClockCounterClockwise`, membuka `Transaction history`), dan tombol menu `Order options` (ikon `DotsThree`) berisi `Order note`, `Table QR`, dan `Clear cart` (gaya bahaya dengan ikon sampah, nonaktif saat kosong, dengan konfirmasi). `Drafts`, `History`, dan `Order options` adalah tombol ikon ghost `48×48px` (transparan, hover `--color-surface-subtle`) yang menyebut namanya di `aria-label` dan `title`. `Drafts` memakai badge angka bersama (bagian A) di pojok ikonnya selama ada draf tersimpan, dengan nama `Drafts (n)`; jumlahnya dihitung dari server saat halaman dimuat, saat kembali online, setelah draf disimpan, dihapus, atau dibayar, dan setiap kali modal draf memuat daftarnya. Angka itu hanya satu, dipegang `PosPage`: modal draf menyerahkan jumlah yang dimuatnya ke `PosPage` dan workspace tidak menyimpan salinan, jadi hitungan ulang berikutnya selalu menggantikannya (badge tidak tertinggal saat tablet lain melanjutkan draf). Panel menu popover memakai garis dekoratif `--color-border-divider` dan `--shadow-modal`.
   - **Kenapa `Drafts` dan `History` hanya ikon:** dengan teks, `Save`, `Drafts`, `History`, dan `⋯` butuh sekitar `311px` (teks `13px SemiBold` diukur: `Save` `30.7px`, `Drafts` `39.2px`, `History` `45.1px`, ditambah ikon, padding, dan badge) di samping judul (`New order` `81.6px`, `Active draft` `92.4px`), sedangkan ruang dalam keranjang di `1280` hanya `370px`. Dengan ikon saja tombolnya `78.7 + 48 + 48 + 48px` ditambah jarak (`235px`), jadi judul tetap utuh: diukur satu baris tanpa luapan di `1280` (ruang `370px`) dan `1024` (ruang `327px`).
2. **Segmented Order Type (`min-height: 48px`):** `Dine in`, `Takeaway`, `Delivery` (`role="tablist"`). Mengikuti aturan tab segmen: track `--color-surface-subtle`, tab aktif `--color-surface` dengan `--shadow-raised` dan teks `--color-text-primary Bold`, tanpa garis.
3. **Blok Pelanggan (`min-height: 48px`):** tombol yang digambar seperti kolom ketik. Ketukannya membuka modal, tetapi tampilannya sama dengan kolom ketik di sekitarnya: border `1px` `--color-border-input`, latar `--color-surface`, radius `--radius-md`, ikon di kiri, teks terpotong dengan elipsis. Teks terisi memakai `--color-text-primary Medium`; teks kosong (placeholder) memakai `--color-text-muted`. Setiap tombol seperti ini diberi atribut `data-input-field`; `expectNoBorderedControls` di `tests/client/helpers/themeGuards.ts` (dipanggil tes layar) hanya membebaskan field bertanda itu, dan hanya untuk border input (border kontrol lama, border bahaya, dan hex mentah tetap gagal).
   - `Dine in`: field `Name / queue no.` (membuka modal nama, opsional) dan field meja (membuka `TablePickerModal`) bertuliskan `Choose table` atau label meja terpilih. Dine in tanpa meja saat keranjang terisi: field meja tampil dalam gaya peringatan (latar `--color-warning-bg`, border `--color-warning-border`, teks `--color-warning-text`, ikon peringatan) sebagai penanda langkah wajib, dan tombol `Pay` berubah menjadi `Choose a table first` (pengecualian garis terdaftar di §5.3).
   - `Takeaway`: hanya field `Name / queue no.` (opsional, nomor antrean dibuat otomatis).
   - `Delivery`: pilih channel (`GoFood`, `GrabFood`, `ShopeeFood`, `Kurir Kafe`) lewat `select` + input nomor order eksternal `Order no…`, keduanya kolom ketik asli yang tampil sama dengan field lain di blok ini. `select` (`#pos-delivery-channel`) memakai ikon `Moped` di kiri dan `appearance: none` dengan ikon `CaretDown` `16px` di kanan (`pointer-events: none`); input (`#pos-external-ref`) memakai ikon `Hash` di kiri. Ikon kiri `18px`, `--color-text-secondary`, `aria-hidden`, pada jarak `11px` dari tepi (border `1px` + padding `10px`, sama dengan ikon field pelanggan dan kupon); padding kiri `34px` dan kanan `32px` pada `select` menjaga teks tidak masuk ke bawah ikon. Teks terisi `--color-text-primary Medium`; placeholder `Order no…` memakai `--color-text-muted` seperti placeholder lain.
   - Semua field keranjang (`Name / queue no.`, meja, channel, nomor order, kupon) memakai ukuran teks yang sama `14px` (`text-[0.875rem]`) dan tinggi `48px` (diukur 2026-12-25: `14px` dan `48px` di kelima field). Memilih channel ojol otomatis mengalihkan daftar harga ke harga channel terkait dan menjadikan settlement channel itu metode bayar bawaan.
   - Catatan pesanan yang terisi tampil sebagai strip `Order note: ...` (`13px`, `--color-surface-receipt`) di bawah blok ini.
4. **Daftar Baris Bill (tanpa thumbnail, tiap pilihan satu baris):** daftar menggulir sendiri. Penanda `Scroll to see more items` hanya tampil bila baris benar-benar meluap, dan tidak memakan baris sendiri (sebelumnya strip `32.5px` di bawah daftar): pil `--color-surface-subtle` (ikon caret `14px`, teks `13px Medium` `--color-text-secondary`, `--shadow-raised`) di atas pudaran pendek dari `--color-surface` ke transparan, melayang di dasar daftar (`position: absolute`, setinggi `55.5px`) dengan `pointer-events: none`, jadi ketukan menembus ke kontrol di bawahnya. Penanda hilang begitu daftar digulir sampai ujung, sehingga tidak pernah menutupi kontrol baris terakhir. Penanda tetap dekoratif (`aria-hidden`) seperti sebelumnya; pembaca layar membaca daftar barisnya langsung. Luapan diperiksa ulang saat daftar digulir, saat item berubah, saat kotak daftar berubah ukuran, dan saat tinggi isi daftar berubah walau item dan kotaknya tetap (`ResizeObserver` mengamati kotak daftar dan `ul`-nya). Kosong: ikon baki `28px` dan teks `The cart is empty. Tap a menu item to add it.` (`14px`, `--color-text-secondary`) di tengah daftar dengan padding `12px` atas dan bawah. Daftar kosong tidak menggulir (`overflow: hidden`), jadi tidak pernah menampilkan scrollbar atau strip penanda (cacat dari tangkapan layar Delivery pemilik, 2026-12-25). Diukur ulang 2026-12-28: daftar kosong `300px` di `1280×800` dan `268px` di `1024×768` (ketiga tipe pesanan), dan isi keadaan kosong (`96.5px`) tetap muat tanpa gulir sampai `1280×640` (daftar `140px`).
   - Tiap baris (`CartItemRow`) tanpa thumbnail atau ikon stasiun (keputusan pengendali 2026-12-25: gaya referensi, ruangnya untuk baris pilihan), padding atas dan bawah `12px`, antarbaris dipisah garis `--color-border-divider`.
   - Baris 1: nama item (`15px SemiBold`, `--color-text-primary`, maksimal 2 baris, nama lengkap di `title`) di kiri dan total baris (`formatRupiah`, `15px Bold tabular-nums`, `--color-text-primary`) rata kanan.
   - Lalu satu baris per grup pilihan (`<dl>`): nama grup di kiri (`13px`, `--color-text-secondary`, `6.42:1` di putih) dan nilainya rata kanan (`13px`, `--color-text-primary`); beberapa pilihan dalam satu grup digabung dengan `, ` (contoh `Tambahan  Extra Shot, Caramel`). Selisih harga tidak diulang di baris ini karena sudah masuk total baris. Nama grup diambil dari data baris; bila kosong, dari grup varian menu itu di katalog (menurut id grup atau id pilihan); bila menunya sudah keluar dari katalog, baris kembali ke ringkasan satu baris lama (`13px`, `--color-text-secondary`, maksimal 2 baris, teks lengkap di `title`).
   - Combo: satu baris per komponen, nama komponen di kiri dan pilihannya di kanan, atau `-` bila komponen itu tanpa pilihan.
   - Catatan item: baris `Note` di kiri dan teks catatan di kanan dengan gaya yang sama, terpotong dengan elipsis bila sempit dan teks lengkapnya di `title`.
   - Item custom: nama, total, catatan bila ada, dan kontrol, tanpa baris pilihan.
   - Baris kontrol: stepper pil di kiri dan tombol ubah ✎ (ghost, `48×48px`, `aria-label="Edit [Nama]"`) di ujung kanan. ✎ membuka pengubah yang sesuai: panel pilihan (bagian D2) dalam mode edit untuk menu bervarian atau combo, modal item custom, atau modal catatan untuk menu lain.
   - Kontrol qty berupa stepper pil (aturan stepper di atas): tombol kurang (`48×48px`, `aria-label="Decrease [Nama] quantity"`), angka qty (minimal `48×48px`, `aria-label="Change [Nama] quantity"` membuka numpad), dan tombol tambah (`48×48px`). Saat qty `1`, tombol kurang berubah menjadi tombol hapus (`aria-label="Remove [Nama]"`): ikon sampah crimson di atas `--color-destructive-bg`, memunculkan toast tinta `[Nama] removed from cart.` dengan tombol `Undo` selama 4 detik. Ini pengecualian terdaftar (hapus qty, §5.3) dari aturan tombol bahaya berlabel teks karena stepper tidak memuat label; yang membedakannya dari tombol uang adalah rona crimson, ikon sampah, dan `aria-label`.
   - Baris kontrol berjarak `4px` dari baris di atasnya (sebelumnya `6px`).
   - Diukur ulang 2026-12-28 di `1280×800` (keranjang `403px`), tinggi baris tanpa garis pemisah `1px`: menu polos `96.6px`, minuman dengan tiga pilihan (`Suhu`, `Ukuran`, `Pilihan Susu`) `158.3px`, combo dengan dua komponen `138.4px`; semua kontrol `48×48px` dan tanpa luapan mendatar, juga di `1024×768` (keranjang `360px`, tinggi baris sama). Daftar `300px` di Dine in, Takeaway, dan Delivery, jadi tiga baris menu polos atau dua baris berpilihan (minuman tiga pilihan dan combo) terlihat penuh tanpa gulir; baris berikutnya memunculkan penanda. Di `1024×768` daftar `268px`: dua dari tiga baris polos dan satu dari dua baris berpilihan terlihat penuh. Sebelum penanda dibuat melayang dan rincian dilipat, daftarnya `195px` (Dine in), `218.5px` (Takeaway), atau `242px` (Delivery) dan hanya baris pertama terlihat penuh.
5. **Kolom Kupon:** field bergaya kolom ketik (`data-input-field`, ikon tag), bagian pertama dari area bawah yang tidak ikut menggulir. Kosong: placeholder `Coupon code` (`--color-text-muted`). Terpasang: chip kode (pil isian lembut, teks tinta) di dalam field, dan di sebelahnya tombol ghost `48×48px` berikon X (`aria-label="Remove coupon [KODE]"`) yang melepas kupon. Tombol ini bukan tombol bahaya: melepas kupon tidak menghapus data, jadi tanpa gaya crimson atau ikon sampah. Kupon di bawah minimal belanja: field berganti ke gaya peringatan (ikon peringatan, border `--color-warning-border`) dan strip `role="status"` di bawahnya menulis `Coupon [KODE] isn't active yet (min. spend Rp...)`.
6. **Tile Metode Bayar** (`role="group"`, `aria-label="Payment method"`): satu baris dengan gap `8px`, selebar sama, tiap tile `min-height: 56px`, berisi ikon `18px` dan label pendek `12px SemiBold` (`Cash`, `QRIS`, `Card`, `In app`). Tile settlement aplikasi delivery bertuliskan `In app` dengan ikon ponsel, dan nama aksesibel serta `title`-nya `Paid in GoFood app` (atau `GrabFood`, `ShopeeFood`), karena nama channel sudah tampil di `select` di atasnya. `CheckoutModal`, struk, dan laporan tetap memakai nama metode lengkap (`GoFood settlement`). Tile berjarak `12px` dari kolom kupon di atasnya dan `12px` dari baris di bawahnya, yaitu baris `Total` saat rincian terlipat atau baris rincian pertama (area bawah bertumpuk `8px`, ditambah `4px` di atas dan bawah tile). Label terpotong dengan elipsis bila tile terlalu sempit dan teks lengkapnya ada di `title`, jadi tidak pernah keluar dari ring. Tidak ada `Transfer` di kasir.
   - Dine in dan Takeaway: tepat tiga tile, `Cash` (bawaan, terpilih), `QRIS`, `Card`. Delivery (pesanan driver) hanya dibayar `In app`, `Cash`, atau `QRIS`, tanpa `Card` (permintaan pemilik 2026-12-25): dengan channel ojol, settlement channel itu (tile `In app`, bernama `Paid in GoFood app`, `Paid in GrabFood app`, atau `Paid in ShopeeFood app`) tampil pertama dan terpilih, lalu `Cash` dan `QRIS`; settlement channel lain tidak ditampilkan karena uangnya dibayar lewat aplikasi channel yang dipilih. Delivery tanpa settlement (`Kurir Kafe` atau belum ada channel) memakai dua tile, `Cash` (bawaan, terpilih) dan `QRIS`. Daftar ini satu sumber (`listPaymentMethods`), jadi tile keranjang, `CheckoutModal`, dan kedua kaki split payment selalu sama. Tile mengisi baris dengan lebar sama (tiga atau dua tile), jadi selalu muat satu baris di keranjang `403px` dan tidak ada tile `More` maupun menu tambahan (diukur 2026-12-28 di `1280×800`: tiga tile masing-masing `118.1px`).
   - Terpilih (peran 6 di §5.1): ring `2px` `--color-accent` dengan latar `--color-surface-active`, `aria-pressed="true"`. Tidak terpilih: isian `--color-surface-subtle` dengan `border-2 border-transparent` agar tidak ada yang bergeser, tanpa garis.
   - Offline: `QRIS` nonaktif (`disabled`) dengan teks `Online only` (`--color-warning-text`) di dalam tile; `Cash`, `Card` (Dine in dan Takeaway), dan settlement channel tetap aktif. Bila pilihan yang sedang aktif ikut terblokir karena koneksi putus, pilihan kembali ke `Cash`. Daftar metode yang butuh koneksi (`OFFLINE_BLOCKED_METHODS`: QRIS, QRIS meja, dan Transfer) persis kebalikan dari `OFFLINE_ALLOWED_PAYMENT_METHODS` di antrean offline; Transfer tidak ada di daftar kasir, tetapi tetap diblokir sebagai pengaman. Banner offline di `CheckoutModal` hanya menyebut metode yang masih diterima pesanan itu tanpa koneksi, dari daftar yang sama: `Only cash and card/EDC are available.` (Dine in dan Takeaway), `Only GoFood settlement and cash are available.` (Delivery GoFood, begitu pula GrabFood dan ShopeeFood), dan `Only cash is available.` (Kurir Kafe atau tanpa channel). Sebelumnya banner menyebut card/EDC juga pada Delivery. Antrean offline di tablet (`offlineDb.ts`) menolak metode yang butuh koneksi dengan pesan netral `[Metode] can't be used offline. Use a payment method that works offline.`, karena antrean tidak tahu tipe pesanannya dan banner modal sudah menyebut metode yang berlaku.
   - Pilihan tile menjadi metode awal `CheckoutModal`: modal terbuka langsung di metode itu (Cash ke numpad, QRIS ke konfirmasi, Card ke nomor referensi) dan menawarkan daftar metode yang sama dengan tile. Metode awal yang tidak lagi ditawarkan untuk pesanan itu diganti metode bawaan. Split payment tetap tersedia di dalam modal dengan daftar yang sama di kedua kaki: kaki pertama mulai di metode bawaan, kaki kedua di `Card` bila ditawarkan, selain itu di metode pertama yang berbeda dari kaki pertama (`Cash` pada pesanan GoFood, `QRIS` pada Kurir Kafe). Bila modal dibuka saat offline, kaki kedua melewati metode yang butuh koneksi (`OFFLINE_BLOCKED_METHODS`), jadi Kurir Kafe dan Delivery tanpa channel mulai di `Cash` seperti kaki pertama, bukan di `QRIS` yang nonaktif dengan pesan galat. Koneksi yang putus setelah modal terbuka tidak mengatur ulang kaki yang sudah diisi. Refund di `VoidRefundModal` tidak berubah, karena pesanan lama yang dibayar dengan transfer masih bisa direfund.
   - Pilihan kembali ke metode bawaan saat tipe pesanan atau channel berubah, saat draf dilanjutkan (juga bila tipe pesanannya sama), setelah pembayaran selesai, dan saat `Clear cart`.
7. **Ringkasan Harga Gaya Struk (terlipat):** tanpa latar terpisah, dipisah dari daftar item oleh garis pemisah tipis (`--color-border-divider`), di bawah tile metode bayar.
   - Baris `Total` (`min-height: 32px`; label dan nominal `20px Bold`, nominal `tabular-nums`, `--color-text-primary`) memuat tombol pembuka rincian tepat di kanan label: tombol ghost `48×48px` tanpa teks tampak (ikon `CaretDown` `18px`, `--color-text-secondary`, hover `--color-surface-subtle`), bernama `Show price details` atau `Hide price details` (`aria-label` dan `title`), dengan `aria-expanded` dan `aria-controls="pos-price-details"`. Ikon caret berputar `180°` saat terbuka (transisi `150ms`, tanpa transisi saat `prefers-reduced-motion`).
   - Tombol menjorok `10px` ke jarak di atas baris dan `6px` ke jarak di bawahnya, jadi targetnya tetap `48px` tanpa membuat baris setinggi `48px`, dan tetap berjarak `2px` dari tile serta tombol Pay.
   - Rincian mulai terlipat. Pilihan kasir disimpan sebagai state panel: bertahan saat isi keranjang berubah dan tidak diatur ulang di setiap render.
   - Terbuka: `<dl id="pos-price-details">` berisi urutan `Subtotal`, `Discount` (bila aktif), `Service (%)` (bila aktif pada tipe pesanan), `PB1 tax (%)` dengan label `--color-text-secondary` (`13px`), lalu garis pemisah padat `1px solid --color-border-divider` (tampilan putih; sebelumnya putus-putus) di atas baris `Total`.
   - Terlipat: hanya baris `Total`; bila kupon berlaku, baris `Discount (KODE)` dan garis pemisahnya tetap tampil supaya kasir melihat kupon sudah terpasang.
   - `CheckoutModal` tidak menampilkan rincian: hanya panel `Total due` (ditambah uang diterima dan kembalian pada mode tunai). Rincian lengkap ada di lipatan ini dan di struk. Hitungan total dan tombol Pay tidak berubah. Diukur 2026-12-28 di `1280×800`: area bawah `257px` saat terlipat dan `336.5px` saat terbuka (Dine in, `Subtotal`, `Service (5%)`, `PB1 tax (10%)`).
8. **Tombol Pay:** area bawah (dari kolom kupon sampai Pay) memakai `padding-bottom: calc(20px + env(safe-area-inset-bottom))` dan `box-shadow: var(--shadow-sticky)`, dan tidak ikut menggulir. Satu tombol uang lebar penuh, tinggi `56px`: `Pay • Rp136.290` (`Button variant="pay" size="lg"`: latar `--color-accent`, teks `--color-on-accent Bold 18px`, saat ditekan `--color-accent-pressed`). Saat keranjang kosong, tombol berstatus `disabled` (`cursor: not-allowed`) dengan label `Add a menu item first`, tampil di isian `--color-surface-subtle` dengan teks `--color-text-secondary` (diukur `6.23:1`, tanpa opasitas pudar) dan kembali cokelat begitu ada item; untuk Dine in tanpa meja, labelnya `Choose a table first` dan mengetuknya membuka pemilih meja.

### 3.3 Ketentuan Desain Shell Admin (`/admin`) dan KDS (`/kds`)
- **Anti-Template Dasbor (`antislop-ui`):** Halaman `/admin` tidak boleh dibangun dengan pola bawaan "4 kartu statistik sama besar + grafik acak + tabel generik". Setiap layar admin disusun berdasarkan keputusan yang diambil pemilik:
  - **Ringkasan Harian:** menampilkan 3 blok nyata yang langsung bisa ditindak: (1) Omzet bersih, komisi ojol, HPP, dan Laba kotor hari ini (tanpa angka fiktif atau delta palsu jika belum ada data pembanding periode sebelumnya, R-17, R-38); (2) Daftar bahan baku menipis yang perlu dibeli hari ini; (3) Status shift kasir aktif / selisih shift terakhir.
  - **Grafik:** setiap grafik wajib menuliskan pertanyaan yang dijawabnya pada judul (contoh: `Jam ramai pesanan hari ini (per jam)`) dan memastikan kontras antar segmen minimal `3:1`. Warna segmen memakai token `--color-*`, bukan hex mentah. Jika satu kalimat atau tabel lebih jelas, tampilkan tabel.
  - **Tabel Data:** kolom diawali bidang penentu aksi (bukan generik `Nama / Status / Tanggal / Aksi`), tanpa menu titik tiga mati; setiap tombol aksi harus punya perilaku nyata (R-26).
  - **Navigation Shell `/admin`:** destinasi dikelompokkan dengan label tenang (`Operasional`, `Katalog & Resep`, `Inventory`, `Laporan`, `Pengaturan`), tombol collapse sidebar memiliki `aria-expanded`, ikon saat kolaps tetap membawa `aria-label`, dan pada layar sempit berubah menjadi drawer dengan trigger jelas, tutup via `Escape`, dan fokus kembali ke tombol pemicu. Item aktif memakai peran 4 (§5.1): latar `--color-surface-active`, ikon dan label `--color-accent`, label tebal, `aria-current="page"`.
- **Permukaan dan aksen di layar non-kasir:** `/admin`, `/kds`, `/m/:tableCode`, dan halaman login memakai aturan permukaan yang sama dengan kasir (awal §3.2): kartu putih berbayang `--shadow-card` tanpa garis, chip pil, tab segmen, dan tombol tiga tingkat. Palet tidak mengubah tata letak ketiga layar itu.
  - **Admin:** tombol simpan dan tambah memakai `variant="primary"` (tinta); filter atau tab aktif memakai tinta; hanya kolom ketik yang bergaris.
  - **KDS:** tombol aksi tiket (`Start making`, `Ready to serve`) dan tab filter stasiun yang aktif memakai tinta (tab mengikuti aturan tab segmen di §3.2); penanda tiket siap atau selesai memakai `--color-status-online-*` (hijau status), bukan cokelat aksen.
  - **Menu QR tamu:** chip kategori aktif cokelat aksen; kartu menu yang ada di keranjang bercincin cokelat aksen dengan badge jumlah; `Add to cart`, `View cart`, dan `Checkout` memakai `variant="pay"`; `Order again` memakai tinta; penanda lunas, siap, dan disajikan pada pelacak pesanan memakai `--color-status-online-*`.

---

## 4. Standar UI States dan Microcopy (R-15, R-27, R-39)

Setiap tampilan data di keempat modul wajib menyediakan 3 state yang menjelaskan **penyebab** dan **langkah berikutnya**, tidak pernah sekadar `"Tidak ada data"` atau spinner kosong.

| Layar / Komponen | Empty State (Penyebab + Aksi) | Loading State | Error State (Penyebab + Pemulihan) |
|---|---|---|---|
| **Katalog `/pos` (awal)** | `No active menus yet. Add menus in Admin to start selling.` + tombol `Open Admin` (khusus Owner). | Skeleton grid 4 kolom dengan tinggi kartu terkunci + teks `Loading menu...`. | `Couldn't load the menu from the server.` + tombol `Try again` (atau tampilkan cache lokal bila tersedia). |
| **Tile atau chip tanpa menu** | `No menus in this category yet.` dalam kartu singkat, tanpa tombol (`Custom item` sudah dihapus). | Tidak berlaku (menyaring katalog yang sudah dimuat). | Tidak berlaku. |
| **Pencarian tanpa hasil** | `No menus match "[kueri]".` dalam kartu singkat + tombol sekunder `Clear search` (tile atau chip terpilih tetap). | Tidak berlaku (menyaring katalog yang sudah dimuat). | Tidak berlaku. |
| **Keranjang `/pos` kosong** | `The cart is empty. Tap a menu item to add it.` | Tidak berlaku (state lokal). | Validasi inline di bawah kolom terkait (misal `This coupon code has expired.`). |
| **Antrean QR Masuk** | `No QR orders waiting for verification.` | `Checking incoming QR orders...` | `Lost the QR queue connection. Manual cashier sales still work.` + tombol `Reconnect`. |
| **KDS (`/kds`)** | `Every order at the [Bar/Kitchen] station is done.` | `Syncing the kitchen queue...` | `Lost the real-time connection. Check the cafe Wi-Fi or use the backup printer tickets.` + tombol `Reload`. |
| **QR Menu (`/m/:tableCode`)** | Kafe tutup: `The cafe isn't open yet. You can still browse the menu below.` | Skeleton kartu menu rasio `4:3` + teks `Loading the menu for Meja 04...`. | Stok berubah saat checkout: `Only 1 serving of Susu Oat left. Change the order or variant to continue to payment.` |
| **Laporan `/admin`** | `No transactions in this date range. Change the date filter or open a shift at the cashier.` | Skeleton baris tabel sesuai kolom + teks `Calculating sales and cost of goods...`. | `Couldn't calculate the report because of a server problem.` + tombol `Reload report`. |

### Aturan Microcopy
- Gunakan label CTA yang menjelaskan aksi spesifik: `Pay • Rp136.290`, `Confirm paid`, `Start making`, `Ready to serve`, `Record batch production`, `Close shift and print` (bukan `Next`, `Submit`, atau `OK`).
- Gunakan sentence case pada daftar, pesan, dan tombol sekunder; hindari kapital semua huruf di tengah kalimat dan hindari tanda hubung panjang em dash.
- Hindari kata klise kosong (*seamless*, *optimal*, *revolusioner*, *tanpa hambatan*); tuliskan efek konkret yang terukur.

---

## 5. Design System Tokens (Terverifikasi `theme-tokens.test.ts`)

### 5.1 Color Tokens (1 Core + 1 Aksen Terarah, R-29)

Sumber nilai adalah `src/client/styles/tokens.css`. Seluruh rasio di bawah dihitung dengan rumus kontras WCAG 2.2 AA (teks normal `≥ 4.5:1`, penanda kontrol dan status non-teks `≥ 3.0:1`), kecuali teks pucat `--color-text-muted` yang sengaja lebih rendah (lihat di bawah daftar peran warna). `tests/shared/theme-tokens.test.ts` menghitung ulang pasangan penting langsung dari `tokens.css`, sehingga nilai yang bergeser menggagalkan tes. Komponen hanya boleh memakai token ini, bukan hex mentah (§6.2). Palet ini bernama *Putih & Coklat* (keputusan pemilik 25 Desember 2026: tampilan bersih putih, tombol cokelat, untuk seluruh aplikasi) dan menggantikan palet sebelumnya. Seluruh target kontras lolos tanpa ada token yang digeser dari nilai rancangan.

**Neutral Base** (panel putih di atas kanvas abu muda; tidak dihitung ke batas 2-3 warna inti per R-29)

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-canvas` | `#F5F5F4` | Latar halaman, abu muda netral supaya panel putih terlihat menonjol | Teks utama `15.48:1`, teks sekunder `6.66:1` |
| `--color-surface` | `#FFFFFF` | Kartu produk, panel keranjang, modal | Teks utama `16.89:1`, teks sekunder `7.27:1` |
| `--color-surface-receipt` | `#FAFAF9` | Permukaan gaya struk: panel rincian di modal, strip catatan, hover kartu menu | Teks utama `16.17:1`, teks sekunder `6.96:1`, garis kolom ketik `3.61:1` di atasnya |
| `--color-surface-subtle` | `#EFEDEB` | Isian lembut: chip biasa, tile kategori tanpa foto, tombol sekunder, track segmen, latar field pembuka modal | Teks utama `14.46:1`, teks sekunder `6.23:1` |
| `--color-surface-subtle-hover` | `#E5E2DF` | Hover isian lembut | Teks utama `13.09:1`, teks sekunder `5.64:1` |
| `--color-surface-active` | `#F3ECE7` | Tint terpilih (tint cokelat): item navigasi aktif, kartu di keranjang, opsi terpilih, tombol + di kartu yang belum di keranjang | `1.17:1` dengan putih, jadi tidak pernah menjadi satu-satunya penanda; teks utama `14.45:1`, teks sekunder `6.22:1` |

**Borders & Dividers**

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-border-input` | `#8A827D` | Garis khusus `input`, `select`, `textarea`, dan field yang tampil sebagai kolom ketik | `3.77:1` di `#FFFFFF`, `3.46:1` di kanvas, `3.23:1` di isian lembut, `3.61:1` di `#FAFAF9` |
| `--color-border-divider` | `#E7E5E4` | Garis pemisah dekoratif non-interaktif antar baris dan blok | Dekoratif, tidak wajib kontras (`1.26:1` di putih) |

**Core: Teks dan Tinta Cokelat (Teks, Tombol Primer non-uang, Focus Ring, Scrim)**

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-text-primary` | `#241B16` | Teks utama | `16.89:1` di putih, `15.48:1` di kanvas, `14.46:1` di isian lembut, `14.45:1` di tint terpilih, `16.17:1` di `#FAFAF9` |
| `--color-text-secondary` | `#5E554F` | Teks sekunder dan metadata | `7.27:1` di putih, `6.66:1` di kanvas, `6.23:1` di isian lembut, `6.22:1` di tint terpilih, `6.96:1` di `#FAFAF9`, `5.64:1` di hover isian lembut |
| `--color-text-muted` | `#968D87` | Teks pucat, hanya untuk teks pelengkap di layar kasir (daftar pemakaian di bawah daftar peran warna) | `3.25:1` di putih, `2.98:1` di kanvas, `2.79:1` di isian lembut. Sengaja di bawah `4.5:1` |
| `--color-ink` | `#6F4A33` | Tinta cokelat: tombol primer non-uang, filter atau toggle aktif non-kategori, latar toast (cokelat sedang dengan teks putih, bukan toast gelap), border opsi terpilih | `7.77:1` di putih, `7.12:1` di kanvas, `6.65:1` di tint terpilih (lolos `≥ 3:1` sebagai penanda) |
| `--color-on-ink` | `#FFFFFF` | Teks di atas tinta | `7.77:1` di tinta, `10.04:1` di hover tinta |
| `--color-ink-hover` | `#5A3B28` | Hover tinta | `10.04:1` dengan putih |
| `--color-focus-ring` | `#241B16` | Ring fokus keyboard `3px`, jauh lebih gelap dari tombol cokelat dan dipisah darinya oleh jeda `2px` | `16.89:1` di putih, `15.48:1` di kanvas |
| `--color-scrim-solid` | `#241B16` | Latar solid badge `Sold out` di atas foto dan di pil opsi habis | `16.89:1` dengan putih |
| `--color-overlay` | `rgba(36, 27, 22, 0.5)` | Scrim modal dan drawer: tinta gelap pada 50% | Dekoratif |
| `--color-overlay-photo` | `rgba(36, 27, 22, 0.65)` | Lapisan gelap di atas foto tile kategori kasir | Di atas piksel foto putih murni hasilnya `#716B68`: nama putih `5.24:1` (tes); diukur di foto demo `5.38:1` sampai `5.81:1` di titik terterang kotak nama |

**Aksen Terarah (Cokelat)**

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-accent` | `#6F4A33` | Cokelat aksen, hanya untuk tujuh peran di bawah. Nilainya sama dengan `--color-ink`; pembedanya peran, bukan warna | `7.77:1` dengan putih, `7.12:1` di kanvas, `6.65:1` di tint dan di isian lembut (juga lolos `≥ 3:1` sebagai ring dan penanda) |
| `--color-accent-pressed` | `#573826` | Aksen saat ditekan | `10.51:1` dengan putih |
| `--color-on-accent` | `#FFFFFF` | Teks di atas aksen | `7.77:1` di aksen, `10.51:1` di aksen ditekan |

**Semantic Status** (fungsional saja, selalu berpasangan dengan ikon dan teks; nilai tidak berubah, kontras diukur ulang di kanvas baru)

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-status-online-bg` | `#ECFDF5` | Latar status online, lunas, siap | Latar bagi `--color-status-online-text` |
| `--color-status-online-text` | `#065F46` | Teks status online, lunas, siap | `7.29:1` di `#ECFDF5`, `7.04:1` di kanvas |
| `--color-status-online-dot` | `#047857` | Titik, border, dan ikon status hidup | `5.21:1` di `#ECFDF5`, `5.48:1` di `#FFFFFF`, `5.03:1` di kanvas (lolos `≥ 3:1`) |
| `--color-destructive` | `#BE123C` | Crimson: aksi berbahaya, dengan label teks dan ikon sampah atau peringatan (dua pengecualian ikon-saja terdaftar di §5.3) | `6.29:1` dengan putih, `5.76:1` di kanvas |
| `--color-destructive-bg` | `#FFF1F2` | Latar tombol bahaya | Latar bagi `--color-destructive-text` |
| `--color-destructive-bg-hover` | `#FFE4E6` | Hover tombol bahaya | Teks crimson `5.24:1` |
| `--color-destructive-text` | `#BE123C` | Teks bahaya | `5.72:1` di `#FFF1F2` |
| `--color-warning-bg` | `#FEF3C7` | Latar peringatan | Latar bagi `--color-warning-text` |
| `--color-warning-text` | `#92400E` | Teks peringatan | `6.37:1` di `#FEF3C7`, `6.50:1` di kanvas |
| `--color-warning-border` | `#92400E` | Garis penanda status peringatan | `7.09:1` di putih, `6.50:1` di kanvas (lolos `≥ 3:1`) |

**Cokelat aksen hanya boleh dipakai untuk peran berikut**, dan tidak untuk yang lain:
1. Chip atau tile kategori yang aktif (isian penuh, teks putih; tile aktif tanpa foto).
2. Kartu menu yang ada di keranjang: ring 2px cokelat aksen dan badge jumlah. Latar tint boleh ditambahkan, tapi yang wajib adalah ring-nya.
3. Tombol + di kartu: latar tint, ikon cokelat aksen; pada kartu yang ada di keranjang isian cokelat aksen dengan ikon putih.
4. Item navigasi aktif (sidebar admin): latar tint, ikon dan label cokelat aksen, label tebal.
5. Tombol "momen uang" (varian `pay` sekarang): Pay, konfirmasi lunas, Add to cart/Checkout di menu QR tamu.
6. Tile metode bayar yang terpilih: ring 2px cokelat aksen dan latar tint.
7. Pil opsi terpilih di panel pilihan kasir (varian, varian komponen combo, dan catatan cepat): isian penuh cokelat aksen, teks putih, dan ikon centang.

Peran 3 berlaku di penanda + pada kartu menu kasir, peran 4 di sidebar admin (kasir tidak lagi punya rail atau drawer navigasi sejak 2026-12-25), dan peran 6 di tile metode bayar di keranjang. Ketiganya dibangun di Bagian 2a redesign. Peran 7 datang bersama panel pilihan kasir (2026-12-28) dan hanya berlaku di kasir; menu QR tamu tetap menandai opsi terpilih dengan border tinta.

**Tombol primer yang bukan aksi uang** (misalnya Start di KDS, Open shift, Save di admin) memakai tinta `--color-ink`.

**Tinta dan aksen kini bernilai sama (`#6F4A33`).** Konsekuensinya, dua elemen cokelat yang bersebelahan tidak lagi dibedakan oleh warna, misalnya chip kategori aktif di samping tombol primer, atau tab aktif di samping tombol `Apply`. Pembedanya bentuk dan posisi: chip dan tab berbentuk pil dalam deret, tombol berbentuk persegi membulat `12px` di area aksi, dan label menjelaskan fungsinya. Aturan peran di atas tetap berlaku di kode (varian `pay` memakai `--color-accent`, varian `primary` memakai `--color-ink`) supaya keduanya mudah dipisah lagi bila pemilik menginginkannya.

**Crimson dan cokelat aksen luminansnya hampir sama (`1.24:1`).** Pembeda keduanya adalah rona warna, ikon, dan label. Karena itu setiap aksi berbahaya wajib berlabel teks dan memakai ikon tempat sampah atau peringatan. Hanya dua pengecualian terdaftar di §5.3 (hapus qty dan hapus-baris) yang boleh berupa ikon saja, dan keduanya tetap memakai ikon sampah, isian `--color-destructive-bg`, dan `aria-label`.

**Aturan turunan peran warna** (berlaku untuk setiap layar):
- Opsi terpilih selain pembayaran dan selain pil di panel pilihan kasir (varian di menu QR tamu, meja, opsi shift, opsi QR, pilihan refund, kupon terpasang) memakai border `2px` `--color-ink` ditambah tint `--color-surface-active`. Pil opsi di panel pilihan kasir memakai isian penuh cokelat aksen (peran 7). Keadaan tidak terpilih memakai `border-2 border-transparent` dengan isian lembut agar tidak ada yang bergeser. Ring cokelat aksen hanya untuk kartu menu di keranjang (peran 2) dan tile metode bayar terpilih (peran 6).
- Checkbox dan radio memakai tinta (`accent-color: var(--color-ink)`).
- Hanya chip atau tile kategori menu yang aktif (kasir dan menu QR tamu) yang memakai cokelat aksen; tab, filter, dan toggle aktif lainnya memakai tinta.
- Penanda lunas, siap, disajikan, dan online memakai `--color-status-online-*` (hijau status), tidak pernah cokelat aksen.
- Harga dan nominal memakai teks utama tebal, bukan cokelat aksen.
- Status terpilih tidak pernah ditandai hanya dengan tint (`1.17:1` dengan putih); selalu ada ring, border, atau perubahan warna dan bobot teks.

**Teks pucat `--color-text-muted` (pengecualian kontras yang disengaja):** nilainya `#968D87`, dengan rasio `3.25:1` di putih, `2.98:1` di kanvas, dan `2.79:1` di isian lembut, jadi sengaja di bawah `4.5:1` atas keputusan pemilik (spesifikasi redesign §9 keputusan 8 dan 12). `tests/shared/theme-tokens.test.ts` mencatatnya sebagai pengecualian dan menjaga rasionya di kanvas tetap antara `2.5:1` dan `4.5:1`: batas bawah mencegahnya memucat tanpa sengaja, batas atas mencegahnya "diperbaiki" menjadi teks isi.
- **Boleh** dipakai hanya untuk teks pelengkap:
  - jumlah item (`4 items` di kepala keranjang);
  - baris `Shift open` di bawah nama outlet (status `Shift closed` tetap `--color-warning-text`);
  - placeholder: `Coupon code`, `Search menu…`, `Order no…`, serta kolom pelanggan dan meja yang masih kosong (`Name / queue no.`, `Choose table`);
  - keterangan kecil berupa waktu dan nomor;
  - tombol `Save` di kepala keranjang saat nonaktif (ikon dan teks). Kontrol nonaktif dikecualikan dari syarat kontras WCAG 1.4.3, dan pucatnya justru penanda bahwa tombol belum bisa ditekan.
- **Dilarang** untuk nama menu, harga, total, label tombol yang aktif, tag `Iced` / `Hot`, dan baris pilihan di baris Bill. Baris pilihan adalah tempat kasir memeriksa pilihan bawaan, jadi nama grup tetap `--color-text-secondary` (`#5E554F`) dan nilainya tinta.
- **Hanya di file layar kasir** (`src/client/features/pos/`). Admin, KDS, dan menu QR tamu tidak memakainya; `tests/shared/theme-guard.test.ts` menggagalkan pemakaian di file lain.

### 5.2 Tipografi (`rem` Fluid untuk 200% Zoom Reflow)

- Font utama: `'Plus Jakarta Sans Variable', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif`.
- Font struk/SKU: `'IBM Plex Mono', ui-monospace, monospace` (hanya untuk pratinjau struk thermal, SKU bahan baku, dan kode transaksi `#OFF-001` / `#QR-042`).
- Seluruh nominal Rupiah, kuantitas, pajak, subtotal, dan timer KDS memakai `font-variant-numeric: tabular-nums`.
- Gunakan satuan `rem` (`1rem = 16px` root) tanpa wadah teks `overflow: hidden` berketinggian tetap agar lolos pembesaran **200% zoom** (WCAG 1.4.4, R-35).

| Peran | Ukuran (`rem` / `px`) | Weight | Penggunaan |
|---|---|---|---|
| Total | `1.375rem` (`22px`) | `800` | Nominal `Total due` dan kembalian di modal bayar |
| Total di Bill | `1.25rem` (`20px`) | `700` | Label dan nominal `Total` di kaki Bill |
| Judul modal | `1.125rem` (`18px`) | `700` | Judul modal |
| Tombol Pay | `1.0625rem` sampai `1.125rem` (`17px` sampai `18px`) | `700` | Tombol `Pay • Rp...` |
| Judul outlet | `1.0625rem` (`17px`) | `700` | Nama outlet di header |
| Judul bagian | `1rem` (`16px`) | `700` | Judul bagian (misalnya nomor pesanan di keranjang); jumlah di sebelahnya `0.8125rem` (`13px`) / `500` berwarna `--color-text-muted` (teks pucat, §5.1) |
| Harga di kartu | `0.9375rem` (`15px`) | `700` | Harga di kartu katalog dan subtotal baris keranjang, berwarna teks utama (bukan cokelat aksen) |
| Nama menu di kartu | `0.875rem` (`14px`) | `600` | Kartu katalog, maksimal 2 baris |
| Nama item di Bill | `0.9375rem` (`15px`) | `600` | Baris 1 baris Bill, maksimal 2 baris |
| Baris pilihan di Bill | `0.8125rem` (`13px`) | `400` | Nama grup (`--color-text-secondary`) dan nilai (`--color-text-primary`), juga baris `Note` dan komponen combo |
| Body & kontrol | `0.875rem` (`14px`) | `500` sampai `600` | Chip, tab, tombol, ringkasan |
| Teks meta | `0.8125rem` (`13px`) | `400` sampai `500` | Varian, catatan, selisih harga (`+Rp5.000`). Batas bawah semua teks meta `0.75rem` (`12px`); teks operasional kasir tetap `≥ 13px` kecuali pengecualian `12px` yang terdaftar di larangan 7 di §6.2 |

### 5.3 Spacing, Radius, dan Elevasi Terukur

```css
:root {
  --space-1: 4px;
  --space-2: 8px;   /* Jarak minimum antar target sentuh */
  --space-3: 12px;  /* Gap grid kartu dan padding kartu */
  --space-4: 16px;  /* Padding panel dan margin halaman */
  --space-5: 20px;  /* Padding aman bawah minimum */
  --space-6: 24px;  /* Padding modal dan jeda antar seksi admin */
}
```

**Radius**

| Token | Nilai | Elemen |
|---|---|---|
| `--radius-xs` | `4px` | Tag paket `[Paket]` dan label status kecil |
| `--radius-sm` | `8px` | Tag kecil, foto di dalam kartu, segmen aktif pada tab |
| `--radius-md` | `12px` | Kontrol dan kolom ketik: tombol, input, tombol bayar |
| `--radius-lg` | `16px` | Kartu, tile kategori, modal, bottom sheet, panel drawer |
| `--radius-pill` | `9999px` | Chip, stepper, badge jumlah, pill status |

Alasan: bentuk membedakan jenis elemen, sehingga tidak semuanya berupa kapsul seragam (R-11); pill hanya untuk chip, stepper, dan badge.

**Elevasi (4 level)**

| Level | Token | Nilai | Dipakai untuk | Alasan |
|---|---|---|---|---|
| Kartu | `--shadow-card` | `0 1px 2px rgba(36,27,22,.06), 0 4px 14px rgba(36,27,22,.05)` | Kartu menu, kartu admin, kartu login dan buka shift | Memisahkan kartu dari kanvas tanpa garis |
| Terangkat | `--shadow-raised` | `0 1px 3px rgba(36,27,22,.12)` | Segmen aktif, tombol stepper | Menandai elemen yang aktif atau bisa ditekan |
| Sticky | `--shadow-sticky` | `0 -2px 8px rgba(36, 27, 22, 0.08)` | Footer sticky keranjang dan menu QR | Memisahkan footer tetap dari isi yang bergulir di bawahnya |
| Modal | `--shadow-modal` | `0 12px 32px rgba(36, 27, 22, 0.18)` | Modal, laci, menu popover, toast | Memisahkan lapisan yang melayang di atas halaman dari isi di belakangnya |

**Aturan garis dan pengecualiannya**
- Garis kontrol (`--color-border-input`) hanya untuk `input`, `select`, `textarea`, dan field yang tampil sebagai kolom ketik (termasuk titik PIN dan layar angka qty di numpad). Tombol, chip, kartu, tab, stepper, dan tile tidak bergaris.
- Pemisah dekoratif (`--color-border-divider`) boleh dipakai antar baris dan blok, serta sebagai bingkai panel modal dan menu popover; ia bukan batas kontrol.
- Kotak status yang bukan kontrol (pesan galat, peringatan, sukses) boleh memakai garis berwarna status (`--color-destructive`, `--color-warning-border`, `--color-status-online-dot`).
- Tombol ikon koneksi saat offline (atau saat antrean menunggu sinkronisasi) di bar atas kasir dan tile meja `Occupied` mempertahankan border `--color-warning-border` sebagai penanda status.
- Field meja `Choose table` saat Dine in tanpa meja dan keranjang terisi: field bergaya kolom ketik (`data-input-field`) berganti ke border `1px` `--color-warning-border` di atas `--color-warning-bg`, dengan teks `--color-warning-text` dan ikon peringatan, sebagai penanda langkah wajib. Ia tetap kontrol yang membuka modal, bukan kotak status.
- Field `Coupon code` saat kupon terpasang tetapi di bawah minimal belanja: sama dengan field meja, border `1px` `--color-warning-border` di atas `--color-warning-bg` dengan teks `--color-warning-text`. Strip `role="status"` di bawahnya adalah kotak status dengan border `1px` `--color-warning-border`.
- Tag dan pill non-interaktif boleh memakai border `--color-border-divider` karena bukan kontrol: tag `Available` di tabel menu `MenuRecipePage` dan kotak logo di halaman login.
- Opsi terpilih memakai border `2px` tinta; hanya kartu menu di keranjang dan tile metode bayar terpilih yang memakai ring cokelat aksen (aturan turunan di §5.1).
- CSS khusus cetak yang berdiri sendiri (stiker QR meja di `TableQrPage.tsx` dan struk cetak peramban di `androidBridge.ts`) boleh memakai hex netral karena bukan UI bertema. Pratinjau QR di dialog `Table QR` memakai `bg-white` literal karena kode yang dapat dipindai butuh putih murni apa pun permukaan temanya.

**Pengecualian aturan tombol bahaya berlabel teks**

Aturan umum (§3.2 dan §5.1): tombol bahaya wajib berlabel teks dan berikon sampah atau peringatan. Hanya dua kelas pengecualian terdaftar yang boleh berupa ikon saja; tombol bahaya ikon-saja lain tidak boleh ditambahkan di luar daftar ini.
1. **Hapus qty:** tombol kurang pada stepper keranjang saat qty `1` (§3.2 E.4). Ikon sampah crimson di atas `--color-destructive-bg`, `aria-label="Remove [Nama]"`, dan toast `Undo` selama 4 detik. Stepper tidak memuat label.
2. **Tombol hapus-baris:** ikon sampah di dalam baris yang isinya sudah menyebut apa yang dihapus. Cakupannya: baris bahan dan baris hitung stok di `InventoryBatchPage`; bahan resep, grup varian, opsi, aturan resep, dan komponen di `MenuRecipePage`; `Remove` pada baris keranjang QR (`QrCartSheet`); dan `Remove failed print job` di `PrinterModal`. Tampilan: ikon sampah, isian `--color-destructive-bg`, ikon `--color-destructive-text`, tanpa garis, dan `aria-label="Remove [item]"` wajib. Alasannya, label tambahan akan mengubah tata letak baris, dan Bagian 1 tidak boleh mengubah tata letak. Beri tombol ini label tampak di Bagian 2 atau Bagian 3 saat tata letaknya dibangun ulang.

### 5.4 Base Layer Interaksi, Aksesibilitas & Motion (R-32, R-39, R-40)

```css
/* Wajib dipasang di base layer setelah CSS reset (R-39) */
a[href], button, summary, select, label[for],
label:has(> input[type="checkbox"], > input[type="radio"]),
[role="button"], [role="link"], [role="tab"], [role="menuitem"],
[role="option"], [role="switch"],
input[type="checkbox"], input[type="radio"], input[type="file"] {
  cursor: pointer;
}

:disabled, [aria-disabled="true"] {
  cursor: not-allowed;
}

/* Focus ring kontras tinggi, dilarang outline: none tanpa pengganti (R-32) */
:focus-visible {
  outline: 3px solid var(--color-focus-ring);
  outline-offset: 2px;
}

/* Motion fungsional mengikuti DIAL MOTION 1 (R-19, R-39) */
@media (prefers-reduced-motion: no-preference) {
  .pressable {
    transition: transform 90ms ease-out, background-color 90ms ease-out;
  }
  .pressable:active:not(:disabled) {
    transform: scale(0.97);
  }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

Warna ring fokus adalah `--color-focus-ring` (`#241B16`, `16.89:1` di putih dan `15.48:1` di kanvas) di semua layar.

Ketentuan tambahan aksesibilitas dokumen penuh (R-32, R-39):
- Setiap halaman penuh memuat `<html lang="id">`, `<title>` unik per rute, `<meta name="viewport" content="width=device-width, initial-scale=1">` (dilarang `user-scalable=no` atau `maximum-scale=1`), landmark `<header>`, `<nav>`, `<main>`, `<footer>`, satu `<h1>` tanpa melompati level heading, serta *skip link* ke `#main-content`.
- Seluruh aksi memakai `<button type="button">` dan navigasi memakai `<a href>` (dilarang `<div onClick>`).
- Seluruh input formulir memiliki `<label for>` yang terlihat, dan di mobile otomatis menggulir input aktif ke atas keyboard virtual (*scroll-into-view*) agar tidak tertutup keyboard.
- Seluruh dialog/modal mengunci fokus `Tab`/`Shift+Tab`, menutup dengan `Escape`, dan mengembalikan fokus ke tombol pembukanya saat ditutup.
- Tidak ada kontrol yang mengandalkan gestur geser saja (setiap aksi hapus/urut ulang memiliki tombol klik/keyboard setara).

---

## 6. Spesifikasi Hardware Tablet dan Larangan (*Anti-Patterns*)

### 6.1 Ketentuan Deploy Tablet Android
- **Android Lock Task Kiosk Mode:** diaktifkan melalui Android Native Wrapper di Fase 1 agar status bar dan taskbar OS tidak muncul saat kasir bekerja (`AUD-02`).
- **Safe-Area Clearance:** kombinasikan `env(safe-area-inset-bottom)` dengan padding bawah minimal `20px` agar tombol bawah tidak bertabrakan dengan jepitan stand tablet.
- **Layar Tetap Menyala:** aktifkan `KEEP_SCREEN_ON` selama shift berjalan.

### 6.2 Daftar Larangan di `POS01`
1. Memisahkan posisi `Total` dan tombol `Bayar` di sisi layar yang berbeda (`AUD-01`).
2. Menampilkan foto, thumbnail, atau gambar rusak di baris Bill (baris Bill tanpa foto sejak redesign 2026-12-25; ruangnya untuk baris pilihan). Foto besar membuat hanya sedikit item yang terlihat (`AUD-06`).
3. Memakai tombol panah `< >` untuk menggeser tab kategori di layar sentuh (`AUD-10`).
4. Membiarkan slot teks tanpa wadah seperti `Open Item` melayang di grid produk (`AUD-05`).
5. Membedakan status Online/Offline, status meja, atau error hanya dengan warna tanpa ikon dan label teks (C-4).
6. Menggunakan emoji di heading, label tombol, badge, atau ikon navigasi produksi (R-04).
7. Menggunakan target sentuh `< 48dp` di tablet kasir atau ukuran teks `< 13px` untuk teks operasional (R-03). Pengecualian `12px` yang disetujui di spesifikasi redesign (batas bawah teks meta, §5.2): badge angka, label tile metode bayar, dan tag `Iced` / `Hot` di kartu menu (baris `Note` di Bill kini `13px`). Semuanya berwarna tinta atau `--color-text-secondary` (badge angka memakai teks peringatan), tidak pernah `--color-text-muted`.
8. Menggunakan teks abu-abu tipis atau border kontrol di bawah rasio kontras WCAG AA (`4.5:1` teks, `3.0:1` non-teks) tanpa pasangan terdaftar di `tests/shared/theme-tokens.test.ts` (R-25). Satu-satunya pengecualian adalah `--color-text-muted`, dengan daftar pemakaian dan larangan di §5.1.
9. Memasang `outline: none` tanpa `:focus-visible`, atau memakai `<div onClick>` sebagai tombol (R-32, R-39).
10. Menampilkan angka statistik fiktif, aktivitas palsu, atau logo kafe karangan di antarmuka produksi (R-17, R-23, R-38).
11. Memberi garis pada tombol, chip, kartu, tab, stepper, atau tile. Garis kontrol hanya untuk `input`, `select`, `textarea`, dan field yang tampil sebagai kolom ketik; pengecualian yang diizinkan terdaftar di §5.3.
12. Memakai cokelat aksen di luar tujuh peran di §5.1, termasuk untuk harga, ikon dekoratif, link, penanda lunas atau siap, checkbox, radio, atau opsi terpilih selain kartu di keranjang, tile metode bayar, dan pil opsi di panel pilihan kasir.
13. Menulis warna mentah di komponen, baik hex (kelas Tailwind `[#...]`, atribut `style`, atau konstanta warna) maupun kelas warna bernama Tailwind (`bg-white`, `text-stone-500`). Semua warna lewat token `--color-*`; pengecualiannya hanya CSS khusus cetak yang berdiri sendiri (stiker QR meja dan struk cetak peramban) dan putih literal pada pratinjau QR (§5.3). `tests/shared/theme-guard.test.ts` menegakkannya.
14. Menandai status terpilih hanya dengan tint `--color-surface-active` (`1.17:1` dengan putih). Setiap opsi terpilih wajib membawa penanda lain: ring atau border `2px`, atau perubahan warna dan bobot teks.
15. Memakai teks pucat `--color-text-muted` untuk nama menu, harga, total, label tombol yang aktif (satu-satunya tombol pucat adalah `Save` keranjang saat nonaktif), tag `Iced` / `Hot`, atau baris pilihan di baris Bill, atau memakainya di luar layar kasir (admin, KDS, menu QR tamu). Nama grup di baris pilihan tetap `--color-text-secondary`, nilainya tinta.

---

## 7. Checklist Verifikasi Pra-Rilis

Sebelum antarmuka `POS01` dinyatakan siap dipakai di meja kasir, verifikasi seluruh poin berikut:

- [ ] **12 Poin Audit (`AUD-01` s/d `AUD-12`):** lolos uji langsung pada tablet Android fisik dalam Lock Task Kiosk Mode.
- [ ] **Uji Jam Sibuk (30 Detik):** kasir memilih meja, memasukkan 6 item (termasuk 1 menu bervarian dan catatan), memakai kupon, dan menyelesaikan pembayaran tunai dalam `< 25 detik` tanpa keyboard virtual menghalangi layar.
- [ ] **Kontras Terukur (`theme-tokens.test.ts`):** seluruh pasangan warna teks (`≥ 4.5:1`), penanda kontrol dan status (`≥ 3.0:1`), dan teks di atas foto (`scrim solid`, dan nama putih di tile kategori berfoto di atas `--color-overlay-photo`) lolos WCAG 2.2 AA; pasangan baru wajib ditambahkan ke tes.
- [ ] **Keyboard & Semantik (R-32, R-39):** seluruh layar dapat dioperasikan dengan `Tab`, `Enter`, `Space`, dan `Escape`; `cursor: pointer` aktif di seluruh kontrol; tidak ada `<div onClick>`.
- [ ] **UI States Lengkap (R-27):** empty, loading, dan error state tersedia pada katalog, keranjang, antrean QR, KDS, menu pelanggan, dan laporan admin dengan penyebab dan aksi lanjutan yang jelas.
- [ ] **Zoom & Mobile Keyboard (R-03, R-35):** halaman web QR menu dan admin lolos pembesaran 200% tanpa teks terpotong atau scroll horizontal, dan keyboard HP tidak menutupi input aktif.
- [ ] **Performa Media (R-40):** seluruh `<img>` memiliki `width`/`height` + `aspect-ratio: 4 / 3`, gambar di atas lipatan memakai `fetchpriority="high"`, banner offline tidak menggeser posisi tombol kasir, dan tidak ada metrik performa yang diklaim tanpa pengukuran nyata.
- [ ] **Bahasa & Kebersihan Copy (R-02, R-15, R-16):** 100% Bahasa Inggris konsisten pada teks UI (format tanggal/angka tetap `id-ID`), nol em dash pada teks UI, nol emoji dekoratif, dan semua CTA spesifik terhadap aksinya.
- [ ] **Token & Guard Tema:** `tests/shared/theme-tokens.test.ts` dan `tests/shared/theme-guard.test.ts` hijau: nilai token sesuai §5.1, nol nama token lama, dan nol hex mentah atau kelas warna bernama Tailwind di komponen selain CSS cetak dan pratinjau QR.
- [ ] **Screenshot Palet:** screenshot palet di lima kelompok layar (kasir `/pos` di `1280×800` dan `1920×865`, admin `/admin`, KDS `/kds`, menu QR tamu `/m/:tableCode` di `360px` dan `390px`, dan login) menunjukkan palet Putih & Coklat tanpa overflow horizontal.
- [ ] **Kartu Terlihat di Kasir (`1280×800`):** minimal 8 kartu menu terlihat penuh tanpa gulir (diukur 9: tiga baris tiga kolom di samping kolom kategori, kartu pertama di `y=68`) dengan kolom grid foto minimal `176px`, dan tag `Iced` / `Hot` terbaca penuh di `1920` (enam kolom).
- [ ] **Kolom Kategori (`xl` ke atas, `1280px`):** kolom `208px` di kiri grid dengan gulir sendiri; tile `Best Seller` dan `New Menu` di puncak, lalu grup `Drinks`, `Food`, `Bundles` (judul hanya bila ada tile); tile `64px` berfoto dengan nama putih yang lolos `4.5:1` saat diukur, tile aktif cokelat solid tanpa foto, tile tanpa foto berisi ikon stasiun; ketuk tile aktif melepas pilihan; di bawah `xl` (termasuk `1024×768`: tiga kolom, enam kartu terlihat penuh) deret chip menggantikan kolom.
- [ ] **Panel Pilihan di Kasir:** menu dengan pilihan membuka panel `role="region"` `Options for [Nama]` di atas grid (bukan dialog), paling tinggi `60%` kolom dengan gulir sendiri; di `1280×800` satu baris penuh kartu tetap terlihat di bawahnya. Pil `48px` (terpilih cokelat aksen dengan centang, selisih harga di dalam pil), grup pilihan tunggal sebagai radiogroup dengan tombol panah, `Add to cart` menambah (dengan aturan gabung) lalu menutup, X dan Escape menutup tanpa menambah, menu lain dengan pilihan mengganti isi panel, menu tanpa pilihan langsung masuk dan panel tetap terbuka, pemindai mengikuti aturan yang sama, ✎ membuka mode edit `Save changes` yang tidak pernah menggabungkan baris. Fokus pindah ke judul panel dan kembali ke kartu atau tombol ✎.
- [ ] **Target Sentuh `48px` di Kasir:** tombol bar atas, item menu profil, tombol kepala Bill (`Save`, `Drafts`, `History`, `⋯`), tile kategori (`64px`), chip kategori, kartu menu, pil opsi, stepper, dan tombol X di panel pilihan, field pelanggan dan kupon, tombol ✎, stepper keranjang, tile metode bayar (`56px`), dan item menu popover diukur `≥ 48px`.
- [ ] **Tag Suhu di Kartu Menu:** `Dingin` atau `Iced` tampil `Iced`, `Panas` atau `Hot` tampil `Hot`, opsi bawaan lain tampil apa adanya, dan menu tanpa grup `Suhu` / `Temperature` tanpa tag. Tag sebaris dengan harga (tidak menambah tinggi kartu) dan berteks tinta, bukan teks pucat.
- [ ] **Label Menu dan Katalog Tanpa Kepala:** pemilik memilih `Menu label` (`None`, `Best Seller`, `New Menu`) di form menu Admin tepat setelah `Category`; baris tabel menu hanya `[Force available?] [Edit]`. Di kasir, tile (dan chip di bawah `xl`) `Best Seller` lalu `New Menu` memimpin daftar kategori, masing-masing hanya bila ada menu berlabel itu, dan memilihnya menyaring grid; bila label atau kategori terpilih kosong atau hilang setelah katalog dimuat ulang pilihan kembali ke semua menu. Kartu tanpa badge label. Kolom pencarian di tengah bar atas (`flex: 1`, maksimal `560px`, minimal `200px`, `160px` di bawah `md`) menyaring nama, SKU, atau barcode di dalam tile atau chip terpilih; katalog tanpa judul bagian, `· N items`, `Custom item`, dan tombol ganti grid; pemindai barcode tetap menambah atau membuka menu. Kasir mendapat 403 bila mencoba mengubah menu. Di `1280×800` kolom kategori `208px`, tiga kolom grid, kartu pertama di `y=68`, minimal 8 kartu terlihat penuh, tanpa luapan mendatar.
- [ ] **Teks Petunjuk Keranjang Kosong:** keranjang kosong menampilkan persis `The cart is empty. Tap a menu item to add it.`
