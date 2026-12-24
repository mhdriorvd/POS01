# POS01: Spesifikasi Desain UI/UX dan Design System (`design.md`)

> Status: Disetujui dan telah diaudit dengan standar Anti-Slop (UI, Human Accessibility, Copywriting).
> Lingkup: Panduan visual, interaksi, aksesibilitas, dan microcopy untuk aplikasi Point of Sale kafe (`POS01`) di tablet Android, web QR menu pelanggan, layar KDS, dan back-office admin.

---

## 1. Arah Desain dan Liveliness (*Design Read & Three Dials*)

**Design Read:**
> Membaca proyek ini sebagai: aplikasi operasional kasir kafe (tablet landscape) beserta QR menu pelanggan (mobile), KDS dapur/bar, dan panel admin untuk tim kafe di Indonesia, bergaya taktil kertas-struk hangat (*Warm Paper & Espresso Ink*), dial `ENERGY 2 / RHYTHM 2 / MOTION 1`.

### Deklarasi Three Dials

| Dial | Nilai | Arti di `POS01` |
|---|---|---|
| **ENERGY** | **2 (Balanced)** | Tenang dan fokus untuk operasional kasir seharian, namun tetap hangat khas kedai kopi melalui permukaan kertas-batu (`#F5F3EF`), tinta espresso (`#1C1917`), dan satu aksen hijau matcha (`#047857`) di titik bayar. |
| **RHYTHM** | **2 (Varied with Purpose)** | Grid menu seragam untuk kecepatan pemindaian mata, dipatahkan secara sengaja oleh proporsi asimetris `64% / 36%`, blok ringkasan struk bergaris putus-putus, dan tombol bayar lebar penuh. |
| **MOTION** | **1 (Tactile Feedback Only)** | Hanya respons tekan `< 100ms` dan transisi buka/tutup modal ringkas. Nol animasi berulang, nol titik berdenyut, nol animasi masuk bertumpuk. |

### Liveliness Levers (Karakter yang Membedakan `POS01`)
1. **Satu titik fokus per layar:** di `/pos` fokus tunggalnya tombol `Bayar • Rp...`; di `/m/:tableCode` tombol `Lanjut bayar`; di `/kds` kartu tiket dengan timer paling lama.
2. **Satu aksen terarah:** Matcha Emerald (`#047857`) hanya dipakai di momen transaksi inti (tombol bayar utama, badge jumlah menu terpilih di katalog, dan status lunas). Tidak disebar ke ikon navigasi, link biasa, atau latar dekoratif. Di kode, tombol hijau hanya `Button variant="pay"` (Bayar, Selesaikan pembayaran, Konfirmasi lunas, Tambah ke keranjang, Lanjut bayar/Saya sudah bayar di menu QR); tombol utama lain (simpan, tambah, masuk, terapkan) memakai Espresso `#292524` lewat `variant="primary"`. Status normal (`Aman`, `Tersedia`, `Kosong`, `Aktif`, `Terpasang`) tampil netral; warna dipakai untuk pengecualian (`Menipis`, `Habis`, `Terisi`) dan status hidup (`Online`, `Shift Aktif`, `Lunas`).
3. **Motif identitas (*Receipt & Ticket Tactile Language*):** permukaan kanvas kertas hangat (`#F5F3EF`), garis pemisah putus-putus gaya struk antara rincian dan total, angka Rupiah rata kanan (`tabular-nums`), dan kepala tiket kontras pada KDS serta pelacak pesanan tamu. Jika nama kafe diganti, antarmuka ini tetap terbaca sebagai sistem kasir kedai kopi, bukan template dasbor generik.
4. **Ruang kosong struktural:** jarak `12px` memisahkan kartu yang setara, `16px` memisahkan panel fungsional, dan `20px` mengamankan tepi bawah dari jepitan stand tablet.

### Tabel Alasan Keputusan Utama (R-31)

| Keputusan | Pilihan di `POS01` | Alasan Satu Baris |
|---|---|---|
| **Palet warna** | Netral hangat (`#F5F3EF`, `#FFFFFF`) + Espresso (`#292524`) + 1 aksen Emerald (`#047857`) | Mengurangi pantulan lampu kafe pada layar tablet glossy sekaligus membuat foto kopi dan makanan terlihat alami. |
| **Tema tetap terang (R-21)** | Light Mode tetap untuk `/pos`, `/m/:tableCode`, `/kds`, `/admin` | Kafe beroperasi di bawah cahaya siang dan lampu overhead; tema gelap di layar kaca tablet memantulkan cahaya seperti cermin dan membuat foto makanan kusam. |
| **Tata letak utama** | Katalog kiri (`64%`) + Keranjang dan Bayar menyatu di kanan (`36%`) | Mengikuti arah baca kiri ke kanan dan menempatkan tombol bayar dalam jangkauan tangan kanan kasir tepat di bawah nominal total. |
| **Tipografi** | `Plus Jakarta Sans` (`tabular-nums`) + `IBM Plex Mono` khusus kode struk/SKU | `Plus Jakarta Sans` (karya studio Indonesia Tokotype) punya bukaan huruf lebar yang terbaca dari jarak 60 cm; `IBM Plex Mono` dipakai sebatas nomor struk dan pratinjau cetak thermal 58mm/80mm. |
| **Kartu & bayangan** | Kartu produk duduk datar dengan border jelas; bayangan hanya pada footer sticky dan modal (maks 2 lapis) | Menjaga bidang dasar tetap rapi sehingga hanya overlay yang benar-benar melayang yang membawa bayangan (R-12). |
| **Radius sudut** | Bertingkat: `4px` tag, `8px` kontrol dalam, `12px` kartu & CTA, `16px` modal; pill khusus badge hitung/status | Mencegah semua komponen berbentuk kapsul seragam sehingga jenis kontrol langsung dikenali dari bentuknya (R-11). |
| **Set ikon** | `Phosphor Icons` (`regular` untuk diam, `fill` untuk aktif) | Garis geometrisnya lebih tegas daripada set garis tipis standar sehingga tetap terbaca dari jarak berdiri, dan varian `regular`/`fill` membedakan status tanpa menggeser tata letak (R-04). |

### Target Perangkat dan Breakpoint

| Perangkat | Resolusi Target | Perilaku Layout |
|---|---|---|
| Tablet Android landscape (utama) | `1024×768` hingga `1440×900` (10 hingga 11 inci) | Split-screen permanen: katalog `64%` (kiri) + pesanan dan bayar `36%` (kanan). |
| Desktop / monitor KDS & Admin | `≥ 1440px` | Katalog `66%` / keranjang `34%` (grid 5 kolom); dukungan penuh keyboard dan barcode scanner. |
| Mobile QR Menu & Tablet Portrait | `360px` hingga `768px` | Satu kolom penuh tanpa scroll horizontal, sticky bottom bar (`Lihat keranjang • Total`), modal sheet penuh untuk checkout. |

---

## 2. Matriks Audit Kompetitor dan Solusi Final (`AUD-01` s/d `AUD-12`)

Seluruh 12 temuan audit dari referensi kompetitor berikut menjadi syarat wajib antarmuka `POS01`.

### [CRITICAL] Kecepatan dan Pencegahan Salah Pencet saat Jam Sibuk

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-01** | **Split-brain checkout:** `Total` di pojok kiri bawah terpisah jauh dari tombol `Checkout` kecil di pojok kanan bawah yang tidak menampilkan nominal. | Balik komposisi ke katalog kiri (`64%`) dan keranjang + bayar kanan (`36%`). Letakkan tombol `Bayar • Rp...` selebar panel (`height: 56px`) tepat di bawah `Total`. | Kasir memeriksa total dan menekan bayar dalam satu titik pandang tanpa menyilang layar. |
| **AUD-02** | **Bentrok safe-area Android:** taskbar dan navigasi Android (`|||`, `O`, `<`) aktif persis di bawah tombol aksi dan jepitan stand tablet. | Aktifkan Android Lock Task Kiosk Mode melalui Android Native Wrapper di Fase 1, plus `padding-bottom` minimal `20px` di atas `env(safe-area-inset-bottom)`. | Nol tombol interaktif berada dalam jarak `< 20px` dari tepi bawah layar atau tertutup bilah OS. |
| **AUD-03** | **Touch target terlalu kecil dan rapat:** stepper `- 1 +`, panah kategori `< >`, dan ikon pojok kanan atas di bawah `48×48dp`. | Tetapkan semua area sentuh minimal `48×48dp` (`44px` minimum di mobile web) dengan jarak antar kontrol minimal `8px`. Ketuk angka qty membuka numpad cepat. | Seluruh tombol interaktif lolos pengukuran `≥ 48×48dp` di tablet Android dan jarak `≥ 8px`. |
| **AUD-04** | **Alur Dine In tidak cocok untuk kasir cepat:** kolom utama `Customer Name` memicu keyboard virtual menutupi separuh layar, tanpa pemilih meja cepat. | Saat `Makan di Tempat` aktif, tampilkan tombol 1-tap `Pilih meja` (membuka grid meja) + tombol opsional `Pelanggan`. Pisahkan tombol `Simpan` (*hold cart* sementara sebelum bayar) dari `Bayar` (*Pay-First*). | Memilih meja dan menyimpan draf selesai dalam `≤ 2` ketukan tanpa memunculkan keyboard virtual. |

### [HIGH] Kecepatan Pemindaian dan Pencegahan Salah Input

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-05** | **Tile `Open Item` tampak seperti gambar rusak:** teks melayang di pojok grid tanpa wadah, border, atau ikon. | Pindahkan tombol `+ Item custom` ke bilah utilitas tetap di samping kolom pencarian. Grid katalog 100% berisi produk dengan bentuk kartu seragam. | Tidak ada sel grid kosong atau teks melayang di dalam katalog produk. |
| **AUD-06** | **Duplikasi foto di cart dan katalog polos:** foto besar di cart membuat hanya 3 dari 6 item terlihat tanpa penanda scroll; kartu menu yang sudah masuk cart tidak punya tanda jumlah. | Hapus foto thumbnail dari daftar keranjang agar 6 sampai 8 item terlihat langsung, ditambah bayangan indikator scroll saat meluap. Tampilkan badge angka jumlah (`1`, `2`) + border hijau pada kartu produk aktif di katalog. | Saat 6 item masuk cart, minimal 5 sampai 6 item terlihat tanpa scroll dan kartu produknya menampilkan badge sinkron. |
| **AUD-07** | **Kontras warna gagal di bawah lampu kafe:** badge hijau di header biru, teks varian, `SERVICE CHARGE`, dan tab non-aktif terlalu pudar. | Terapkan palet Warm Paper + Espresso Ink yang seluruh pasangan teks (`≥ 4.5:1`) dan border kontrolnya (`≥ 3.0:1`) telah dihitung dengan skrip `contrast-check.py`. | 100% pasangan warna teks dan non-teks lolos rasio WCAG 2.2 AA tanpa menebak dengan mata. |
| **AUD-08** | **Ruang mati dan hirarki footer terpecah:** `Generate QR` terisolasi di kiri bawah dengan ruang kosong lebar menuju `Coupon` dan `Checkout`. | Satukan seluruh aksi di footer panel kanan: satu baris 3 tombol sekunder (`Kupon`, `Simpan`, `QR`), diikuti satu tombol primer lebar penuh (`Bayar • Rp...`). | Nol ruang kosong tak terpakai di footer dan tepat satu CTA primer di seluruh layar. |

### [MEDIUM] Kerapian Visual, Konsistensi, dan Kepercayaan Struk

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-09** | **Kartu tanpa batas jelas dan hirarki harga lemah:** foto mengambang di latar, bobot nama dan harga mirip, kapitalisasi acak (`Pepes ikan kembung` vs `Ayam Bakar`). | Bungkus tiap produk dalam kartu putih (`#FFFFFF`) dengan border terukur dan sudut `12px`. Gunakan `SemiBold 15px` untuk nama produk (sentence/title case konsisten) dan `Bold 15px tabular-nums` warna Emerald untuk harga. | Batas klik tiap kartu jelas dan harga langsung tertangkap mata saat memindai grid. |
| **AUD-10** | **Navigasi kategori pakai panah `< >` dan pencarian tersembunyi:** panah mikro tidak ramah sentuh, ikon cari terlalu kecil di pojok. | Pasang kolom pencarian permanen (`height: 48px`, siap scan barcode) di atas katalog. Ubah kategori menjadi deretan pill horizontal yang bisa digeser dengan efek pudar di tepi kanan. | Pencarian dapat langsung diakses dalam 1 ketukan dan kategori dapat digeser tanpa tombol panah. |
| **AUD-11** | **Bahasa campur aduk:** label Inggris (`Dine In`, `New Order`, `Coupon`, `Checkout`) bercampur Indonesia (`Varian`, `Lainnya`). | Seluruh teks antarmuka memakai Bahasa Inggris yang singkat dan konsisten (diputuskan 2026-12-24), sedangkan format tanggal, jam, dan angka tetap `id-ID` (`23 Des`, `07.00`, `Rp184.800`). Data demo (nama menu, bahan, kafe) tetap Bahasa Indonesia. | Nol pencampuran bahasa pada tombol, label, maupun pesan status. |
| **AUD-12** | **Ringkasan harga tidak transparan:** potongan `SERVICE CHARGE` langsung ke `Total` tanpa `Subtotal` dan `PB1` jelas; selisih harga varian tidak terbaca. | Tampilkan urutan lengkap rata kanan (`tabular-nums`): `Subtotal`, `Diskon` (bila aktif), `Layanan (%)` (sesuai tipe pesanan), `Pajak PB1 (%)`, garis putus-putus, dan `Total`. Tampilkan selisih varian (`+Rp3.000`) dengan kontras penuh. | Kasir dan tamu dapat memeriksa hitungan struk langsung tanpa kalkulator. |

---

## 3. Arsitektur Layar Utama Kasir (`/pos`)

### 3.1 Sketsa Tata Letak Tablet Landscape (`64%` Katalog | `36%` Pesanan & Bayar)

> Catatan (R-23, R-38): Nama outlet, kasir, menu, dan angka di bawah adalah **`[CONTOH WIREFRAME / DATA PLACEHOLDER]`** untuk menunjukkan proporsi layar, bukan data produksi. Logo kafe menggunakan teks nama outlet atau penanda `[LOGO KAFE]` hingga pemilik menyediakan berkas logo resmi.

```text
+----------------------------------------------------------------+------------------------------------+
| [Menu] [LOGO KAFE]  Kasir: [Nama]  [o Online]  [QR Masuk (2)]  | [Makan di Tempat] [Bungkus][Antar] |
+----------------------------------------------------------------+------------------------------------+
| [Cari menu / scan barcode...        ] [+ Item custom] [Grid]   | [Pilih meja: 04] [Pelanggan (ops.)]|
+----------------------------------------------------------------+------------------------------------+
| [Semua] [Paket Hemat] [Kopi] [Non-Kopi] [Makanan] [Cemilan...  | Pesanan #001         6 item   [...] |
+----------------------------------------------------------------+------------------------------------+
| +------------+ +------------+ +------------+ +------------+    | [Nama Menu 1]             Rp15.000 |
| | [Foto 4:3] | | [Foto 4:3] | | [Foto] (1) | | [Foto 4:3] |    | Varian: Reguler, Less Ice          |
| |            | |            | |            | |            |    | [ - ]  1  [ + ]  [Ubah]    [Hapus] |
| | [Menu A]   | | [Menu B]   | | [Menu C]   | | [Menu D]   |    +------------------------------------+
| | Rp25.000   | | Rp32.000   | | Rp20.000   | | Rp28.000   |    | [Nama Menu 2]             Rp33.000 |
| +------------+ +------------+ +------------+ +------------+    | Varian: Oat Milk (+Rp5.000)        |
| +------------+ +------------+ +------------+ +------------+    | [ - ]  1  [ + ]  [Ubah]    [Hapus] |
| | [Foto 4:3] | | [Foto 4:3] | | [Foto 4:3] | | [Foto] (1) |    +------------------------------------+
| | [HABIS]    | |            | |            | |            |    | [Nama Menu 3]             Rp23.000 |
| | [Menu E]   | | [Menu F]   | | [Menu G]   | | [Menu H]   |    | Catatan: Pisah saus                |
| | Rp23.000   | | Rp30.000   | | Rp18.000   | | Rp33.000   |    | [ - ]  1  [ + ]  [Ubah]    [Hapus] |
| +------------+ +------------+ +------------+ +------------+    +------------------------------------+
|                                                                | v 3 item lainnya (scroll cue)      |
|                                                                +------------------------------------+
|                                                                | Subtotal                 Rp118.000 |
|                                                                | Layanan (5%)               Rp5.900 |
|                                                                | Pajak PB1 (10%)           Rp12.390 |
|                                                                | - - - - - - - - - - - - - - - - -  |
|                                                                | Total                    Rp136.290 |
|                                                                +------------------------------------+
|                                                                | [Kupon]    [Simpan]    [QR Meja]   |
|                                                                | +--------------------------------+ |
|                                                                | |      Bayar  •  Rp136.290       | |
|                                                                | +--------------------------------+ |
+----------------------------------------------------------------+------------------------------------+
  Safe-area bottom >= 20px + Android Lock Task Kiosk Mode (bilah navigasi sistem disembunyikan)
```

### 3.2 Spesifikasi Komponen Utama

#### A. Header Bar Kiri (`height: 56px`)
- Tombol menu drawer (`48×48px`, `aria-label="Open navigation menu"`): membuka navigasi terkelompok (`Operations`: Cashier, Saved drafts, Transaction history, Cashier shift; `Other screens`: KDS bar/kitchen, Admin back office; `Device`: Bluetooth printer). Tujuan yang aktif ditandai dengan bentuk latar dan teks tebal, bukan warna saja (R-24, R-25).
- Identitas outlet (`SemiBold 16px`, atau `[LOGO KAFE]` jika belum ada aset) + nama kasir aktif (`14px`, `#57534E`) + tombol `Ganti kasir` (PIN).
- Pill status koneksi (`role="status"`):
  - Online: latar `#ECFDF5`, teks `#065F46`, titik solid `#047857` (tanpa glow dan tanpa animasi berdenyut, R-19) bertuliskan `Online`.
  - Offline: latar `#FEF3C7`, teks `#92400E`, ikon peringatan bertuliskan `Offline (3 antrean)`.
- Tombol `QR Masuk` (`height: 44px`, hit area `48px`): tampil dengan angka jumlah pesanan menunggu verifikasi saat `> 0`, membuka *slide-over panel* tanpa menghapus keranjang kasir.

#### B. Bar Pencarian, Item Custom, dan Kepadatan Grid (`height: 56px`)
- Input pencarian (`flex: 1`, `height: 48px`) memiliki `<label for="pos-search" class="sr-only">Cari menu atau pindai barcode</label>`, border `#78716C` (`4.80:1` di atas putih), placeholder `Cari menu atau pindai barcode...`, dan tombol bersihkan (`44×44px`, `aria-label="Hapus pencarian"`) saat terisi.
- Tombol `+ Item custom` (`height: 48px`, border `#78716C`, teks `#1C1917`): membuka modal input item manual (nama, harga via numpad, stasiun, catatan).
- Tombol ganti tampilan (`48×48px`, `aria-pressed` dan `aria-label`): berpindah antara **Grid Foto (4 kolom)** dan **Grid Ringkas (5 kolom tanpa foto)** untuk jam puncak.

#### C. Bar Kategori (*Swipeable Pills*, `height: 52px`)
- Menggunakan `role="tablist"` dengan tombol `role="tab"`, tinggi visual `44px` (area sentuh `48px`), `white-space: nowrap`, jarak `8px`.
- Aktif: latar `#292524`, teks `#FFFFFF SemiBold`.
- Non-aktif: latar `#FFFFFF`, border `1px solid #78716C` (`4.80:1`), teks `#1C1917 Medium`.
- Tepi kanan menampilkan gradasi pudar `24px` sebagai penanda geser bila jumlah kategori melebihi lebar layar.

#### D. Kartu Produk (*Product Card*)
- Elemen semantik `<button type="button">` (bukan `<div onClick>`, R-39), duduk datar di atas kanvas `#F5F3EF` dengan latar `#FFFFFF`, border `1px solid #78716C` (atau `#D6D1C7` untuk bingkai non-aktif bila seluruh kartu memiliki kontras permukaan putih jelas dan border fokus/aktif `2px solid #047857`). Untuk memastikan batas kontrol tetap `≥ 3:1`, gunakan `border: 1px solid #78716C` pada kartu interaktif dan tombol kontrol.
- State aktif (ada di keranjang): `border: 2px solid #047857`, latar `#ECFDF5`, dan badge lingkaran `28×28px` (`#047857` dengan angka `#FFFFFF Bold`) di pojok kanan atas foto.
- Foto: elemen `<img>` eksplisit dengan `width`, `height`, dan `aspect-ratio: 4 / 3`, `object-fit: cover`, `border-radius: 8px`, `alt="[Nama menu]"`. Baris pertama (above-the-fold) memuat eager (`fetchpriority="high"` untuk gambar utama), baris di bawah lipatan memakai `loading="lazy"` (R-40).
- Overlay status `Habis` di atas foto: **wajib memakai latar scrim solid gelap** (`#1C1917` dengan teks `#FFFFFF Bold`, rasio `17.49:1` terjamin walau foto di belakangnya putih terang, R-25), disertai `disabled` atau `aria-disabled="true"` (dengan opsi tombol `Override tersedia` terpisah di menu kasir).

#### E. Panel Keranjang & Pembayaran Kanan (`width: 36%`, `min-width: 360px`, `max-width: 440px`)
1. **Segmented Order Type (`height: 48px`):** `Makan di Tempat`, `Bungkus`, `Antar` (`role="tablist"`). Track `#EAE6DF`, tab aktif `#FFFFFF` dengan border `1px solid #78716C` dan teks `#1C1917 Bold`.
2. **Context Strip Dinamis (`height: 48px`):**
   - `Makan di Tempat`: tombol `Pilih meja` (saat terpilih: `Meja 04`) + tombol opsional `Pelanggan`.
   - `Bungkus`: tombol `Nama / Antrean` (opsional, nomor antrean dibuat otomatis).
   - `Antar`: pilih channel (`GoFood`, `GrabFood`, `ShopeeFood`, `Kurir Kafe`) + input nomor order eksternal. Memilih channel ojol otomatis mengalihkan daftar harga ke harga channel terkait.
3. **Sub-header Pesanan:** nomor pesanan, jumlah item (`aria-live="polite" aria-atomic="true"` mengumumkan frasa lengkap seperti `"6 item di keranjang"`), dan tombol menu `Lainnya` (`48×48px`, `aria-label="Opsi pesanan"` berisi: `Catatan pesanan`, `Draf tersimpan`, `Kosongkan keranjang` dengan konfirmasi).
4. **Daftar Item Keranjang (Tanpa Foto):**
   - Nama item (`15px SemiBold`, `#1C1917`) di kiri, subtotal item (`15px Bold tabular-nums`, `#1C1917`) di kanan.
   - Rincian varian, komponen paket, dan catatan (`13px`, `#57534E`, kontras `7.63:1`) beserta selisih harga (`+Rp5.000`).
   - Baris kontrol: tombol kurang (`48×44px`, `aria-label="Kurangi jumlah [Nama]"`), tombol angka qty (`44×44px`, `aria-label="Ubah jumlah [Nama]"` membuka numpad), tombol tambah (`48×44px`), tombol ubah varian/catatan (`44×44px`), dan tombol hapus (`44×44px`, warna `#B91C1C`, latar `#FEF2F2`, memunculkan toast `Urungkan` selama 4 detik).
5. **Ringkasan Harga Gaya Struk:** latar `#FAF9F6`, urutan `Subtotal`, `Diskon` (bila aktif), `Layanan (%)` (tampil saat aktif pada tipe pesanan), `Pajak PB1 (%)`, pemisah garis putus-putus `1px dashed #78716C`, lalu `Total` (`22px ExtraBold tabular-nums`, `#1C1917`).
6. **Footer Aksi Terpadu (`padding-bottom: max(20px, env(safe-area-inset-bottom))`, `box-shadow: var(--shadow-sticky)`):**
   - Baris sekunder (3 tombol tinggi `48px`, gap `8px`, border `#78716C`): `Kupon`, `Simpan` (*hold cart* draf lokal, tidak kirim KDS, tidak potong stok), dan `QR Meja`.
   - Baris primer (1 tombol lebar penuh, tinggi `56px`): `Bayar • Rp136.290` (latar `#047857`, teks `#FFFFFF Bold 18px`, saat ditekan `#065F46`). Saat keranjang kosong, tombol berstatus `disabled` (`cursor: not-allowed`) dengan label `Pilih menu dulu`.

### 3.3 Ketentuan Desain Shell Admin (`/admin`) dan KDS (`/kds`)
- **Anti-Template Dasbor (`antislop-ui`):** Halaman `/admin` tidak boleh dibangun dengan pola bawaan "4 kartu statistik sama besar + grafik acak + tabel generik". Setiap layar admin disusun berdasarkan keputusan yang diambil pemilik:
  - **Ringkasan Harian:** menampilkan 3 blok nyata yang langsung bisa ditindak: (1) Omzet bersih, komisi ojol, HPP, dan Laba kotor hari ini (tanpa angka fiktif atau delta palsu jika belum ada data pembanding periode sebelumnya, R-17, R-38); (2) Daftar bahan baku menipis yang perlu dibeli hari ini; (3) Status shift kasir aktif / selisih shift terakhir.
  - **Grafik:** setiap grafik wajib menuliskan pertanyaan yang dijawabnya pada judul (contoh: `Jam ramai pesanan hari ini (per jam)`) dan memastikan kontras antar segmen minimal `3:1`. Jika satu kalimat atau tabel lebih jelas, tampilkan tabel.
  - **Tabel Data:** kolom diawali bidang penentu aksi (bukan generik `Nama / Status / Tanggal / Aksi`), tanpa menu titik tiga mati; setiap tombol aksi harus punya perilaku nyata (R-26).
  - **Navigation Shell `/admin`:** destinasi dikelompokkan dengan label tenang (`Operasional`, `Katalog & Resep`, `Inventory`, `Laporan`, `Pengaturan`), tombol collapse sidebar memiliki `aria-expanded`, ikon saat kolaps tetap membawa `aria-label`, dan pada layar sempit berubah menjadi drawer dengan trigger jelas, tutup via `Escape`, dan fokus kembali ke tombol pemicu.

---

## 4. Standar UI States dan Microcopy (R-15, R-27, R-39)

Setiap tampilan data di keempat modul wajib menyediakan 3 state yang menjelaskan **penyebab** dan **langkah berikutnya**, tidak pernah sekadar `"Tidak ada data"` atau spinner kosong.

| Layar / Komponen | Empty State (Penyebab + Aksi) | Loading State | Error State (Penyebab + Pemulihan) |
|---|---|---|---|
| **Katalog `/pos` (awal)** | `No active menus yet. Add menus in Admin to start selling.` + tombol `Open Admin` (khusus Owner). | Skeleton grid 4 kolom dengan tinggi kartu terkunci + teks `Loading menu...`. | `Couldn't load the menu from the server.` + tombol `Try again` (atau tampilkan cache lokal bila tersedia). |
| **Hasil pencarian kosong** | `No menu matches "[keyword]".` + tombol `Reset search` dan `+ Custom item`. | Indikator teks ringkas `Searching menu...` tanpa menggeser daftar. | `Search isn't working right now.` + tombol `Reload catalog`. |
| **Keranjang `/pos` kosong** | `The cart is empty. Tap a menu item on the left to start an order.` | Tidak berlaku (state lokal). | Validasi inline di bawah kolom terkait (misal `This coupon code has expired.`). |
| **Antrean QR Masuk** | `No QR orders waiting for verification.` | `Checking incoming QR orders...` | `Lost the QR queue connection. Manual cashier sales still work.` + tombol `Reconnect`. |
| **KDS (`/kds`)** | `Every order at the [Bar/Kitchen] station is done.` | `Syncing the kitchen queue...` | `Lost the real-time connection. Check the cafe Wi-Fi or use the backup printer tickets.` + tombol `Reload`. |
| **QR Menu (`/m/:tableCode`)** | Kafe tutup: `The cafe isn't open yet. You can still browse the menu below.` | Skeleton kartu menu rasio `4:3` + teks `Loading the menu for Meja 04...`. | Stok berubah saat checkout: `Only 1 serving of Susu Oat left. Change the order or variant to continue to payment.` |
| **Laporan `/admin`** | `No transactions in this date range. Change the date filter or open a shift at the cashier.` | Skeleton baris tabel sesuai kolom + teks `Calculating sales and cost of goods...`. | `Couldn't calculate the report because of a server problem.` + tombol `Reload report`. |

### Aturan Microcopy
- Gunakan label CTA yang menjelaskan aksi spesifik: `Pay • Rp136.290`, `Confirm paid`, `Start making`, `Ready to serve`, `Record batch production`, `Close shift and print` (bukan `Next`, `Submit`, atau `OK`).
- Gunakan sentence case pada daftar, pesan, dan tombol sekunder; hindari kapital semua huruf di tengah kalimat dan hindari tanda hubung panjang em dash.
- Hindari kata klise kosong (*seamless*, *optimal*, *revolusioner*, *tanpa hambatan*); tuliskan efek konkret yang terukur.

---

## 5. Design System Tokens (Terverifikasi `contrast-check.py`)

### 5.1 Color Tokens (2 Core + 1 Aksen Terarah, R-29)

Seluruh pasangan di bawah telah diverifikasi menggunakan skrip `contrast-check.py` (WCAG 2.2 AA: teks normal `≥ 4.5:1`, batas komponen/non-teks `≥ 3.0:1`).

```css
:root {
  /* Neutral Warm Base (tidak dihitung ke batas 2-3 warna inti per R-29) */
  --color-canvas: #F5F3EF;             /* Kertas hangat anti-silau */
  --color-surface: #FFFFFF;            /* Kartu produk, panel cart, modal */
  --color-surface-receipt: #FAF9F6;    /* Blok ringkasan harga gaya struk */
  --color-surface-subtle: #EAE6DF;     /* Track segmented control & latar chip */
  --color-surface-active: #ECFDF5;     /* Kartu produk aktif di keranjang */

  /* Borders & Dividers */
  --color-border-control: #78716C;     /* Batas kontrol interaktif: 4.80:1 di #FFF, 4.33:1 di #F5F3EF, 3.86:1 di #EAE6DF (PASS >= 3:1) */
  --color-border-divider: #D6D1C7;     /* Khusus garis pemisah dekoratif non-interaktif antar baris */

  /* Core 1: Espresso Ink (Teks, Navigasi Aktif, Focus Ring) */
  --color-text-primary: #1C1917;       /* 17.49:1 di #FFF, 15.78:1 di #F5F3EF, 16.60:1 di #ECFDF5 (PASS) */
  --color-text-secondary: #57534E;     /* 7.63:1 di #FFF, 6.88:1 di #F5F3EF, 7.25:1 di #FAF9F6, 6.13:1 di #EAE6DF (PASS) */
  --color-nav-active: #292524;         /* Tab kategori & navigasi aktif: 15.17:1 dgn #FFF (PASS) */
  --color-on-nav-active: #FFFFFF;
  --color-focus-ring: #1C1917;         /* Ring fokus keyboard 3px: 17.49:1 di #FFF, 15.78:1 di #F5F3EF (PASS) */
  --color-scrim-solid: #1C1917;        /* Latar solid badge "Habis" di atas foto: 17.49:1 dgn #FFF (PASS) */

  /* 1 Deliberate Accent: Matcha Emerald (Khusus Bayar, Badge Aktif, Status Lunas/Online) */
  --color-accent-pay: #047857;         /* 5.48:1 dgn #FFF, 5.21:1 di #ECFDF5 (PASS) */
  --color-accent-pay-pressed: #065F46; /* 7.68:1 dgn #FFF (PASS) */
  --color-on-accent-pay: #FFFFFF;

  /* Semantic Status (Fungsional saja, selalu berpasangan dengan ikon & teks) */
  --color-status-online-bg: #ECFDF5;
  --color-status-online-text: #065F46; /* 7.29:1 di #ECFDF5 (PASS) */
  --color-status-online-dot: #047857;  /* 5.21:1 di #ECFDF5 (PASS >= 3:1) */

  --color-destructive: #B91C1C;        /* 6.47:1 dgn #FFF (PASS) */
  --color-destructive-bg: #FEF2F2;
  --color-destructive-text: #B91C1C;   /* 5.91:1 di #FEF2F2 (PASS) */

  --color-warning-bg: #FEF3C7;
  --color-warning-text: #92400E;       /* 6.37:1 di #FEF3C7, 6.40:1 di #F5F3EF (PASS) */
  --color-warning-border: #92400E;     /* 7.09:1 di #FFF (PASS >= 3:1) */
}
```

### 5.2 Tipografi (`rem` Fluid untuk 200% Zoom Reflow)

- Font utama: `'Plus Jakarta Sans', system-ui, -apple-system, sans-serif`.
- Font struk/SKU: `'IBM Plex Mono', ui-monospace, monospace` (hanya untuk pratinjau struk thermal, SKU bahan baku, dan kode transaksi `#OFF-001` / `#QR-042`).
- Seluruh nominal Rupiah, kuantitas, pajak, subtotal, dan timer KDS memakai `font-variant-numeric: tabular-nums`.
- Gunakan satuan `rem` (`1rem = 16px` root) tanpa wadah teks `overflow: hidden` berketinggian tetap agar lolos pembesaran **200% zoom** (WCAG 1.4.4, R-35).

| Peran | Ukuran (`rem` / `px`) | Weight | Line Height | Penggunaan |
|---|---|---|---|---|
| Display Total | `1.375rem` (`22px`) | `800` | `1.2` | Nominal `Total` di cart dan kembalian |
| CTA & Judul Modal | `1.125rem` (`18px`) | `700` | `1.25` | Tombol `Bayar • Rp...`, judul modal |
| Header & Order ID | `1rem` (`16px`) | `600` | `1.35` | Nama outlet, nomor pesanan, input cari |
| Nama Menu & Harga | `0.9375rem` (`15px`) | `600 / 700` | `1.35` | Kartu katalog dan baris keranjang |
| Body & Kontrol | `0.875rem` (`14px`) | `500` | `1.4` | Tab kategori, tombol sekunder, ringkasan |
| Metadata & Varian | `0.8125rem` (`13px`) | `400` | `1.45` | Varian, catatan, selisih harga (`+Rp5.000`) |

### 5.3 Spacing, Radius, dan Elevasi Terukur

```css
:root {
  --space-1: 4px;
  --space-2: 8px;   /* Jarak minimum antar target sentuh */
  --space-3: 12px;  /* Gap grid kartu dan padding kartu */
  --space-4: 16px;  /* Padding panel dan margin halaman */
  --space-5: 20px;  /* Padding aman bawah minimum */
  --space-6: 24px;  /* Padding modal dan jeda antar seksi admin */

  --radius-xs: 4px;   /* Tag paket [Paket] dan label status kecil */
  --radius-sm: 8px;   /* Foto dalam kartu, stepper, chip */
  --radius-md: 12px;  /* Kartu produk, input pencarian, tombol bayar */
  --radius-lg: 16px;  /* Modal, bottom sheet, panel drawer */
  --radius-pill: 9999px; /* Khusus badge jumlah dan pill status */

  /* Elevasi dibatasi 2 lapis saja (R-12): kartu duduk datar dengan border */
  --shadow-sticky: 0 -2px 8px rgba(28, 25, 23, 0.08);
  --shadow-modal: 0 12px 32px rgba(28, 25, 23, 0.18);
}
```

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

Ketentuan tambahan aksesibilitas dokumen penuh (R-32, R-39):
- Setiap halaman penuh memuat `<html lang="id">`, `<title>` unik per rute, `<meta name="viewport" content="width=device-width, initial-scale=1">` (dilarang `user-scalable=no` atau `maximum-scale=1`), landmark `<header>`, `<nav>`, `<main>`, `<footer>`, satu `<h1>` tanpa melompati level heading, serta *skip link* ke `#main-content`.
- Seluruh aksi memakai `<button type="button">` dan navigasi memakai `<a href>` (dilarang `<div onClick>`).
- Seluruh input formulir memiliki `<label for>` yang terlihat (atau `.sr-only` khusus bilah pencarian kasir), dan di mobile otomatis menggulir input aktif ke atas keyboard virtual (*scroll-into-view*) agar tidak tertutup keyboard.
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
2. Menampilkan foto thumbnail produk di dalam daftar item keranjang (`AUD-06`).
3. Memakai tombol panah `< >` untuk menggeser tab kategori di layar sentuh (`AUD-10`).
4. Membiarkan slot teks tanpa wadah seperti `Open Item` melayang di grid produk (`AUD-05`).
5. Membedakan status Online/Offline, status meja, atau error hanya dengan warna tanpa ikon dan label teks (C-4).
6. Menggunakan emoji di heading, label tombol, badge, atau ikon navigasi produksi (R-04).
7. Menggunakan target sentuh `< 48dp` di tablet kasir atau ukuran teks `< 13px` untuk teks operasional (R-03).
8. Menggunakan teks abu-abu tipis atau border kontrol di bawah rasio kontras WCAG AA (`4.5:1` teks, `3.0:1` non-teks) tanpa verifikasi `contrast-check.py` (R-25).
9. Memasang `outline: none` tanpa `:focus-visible`, atau memakai `<div onClick>` sebagai tombol (R-32, R-39).
10. Menampilkan angka statistik fiktif, aktivitas palsu, atau logo kafe karangan di antarmuka produksi (R-17, R-23, R-38).

---

## 7. Checklist Verifikasi Pra-Rilis

Sebelum antarmuka `POS01` dinyatakan siap dipakai di meja kasir, verifikasi seluruh poin berikut:

- [ ] **12 Poin Audit (`AUD-01` s/d `AUD-12`):** lolos uji langsung pada tablet Android fisik dalam Lock Task Kiosk Mode.
- [ ] **Uji Jam Sibuk (30 Detik):** kasir memilih meja, memasukkan 6 item (termasuk 1 menu bervarian dan catatan), memakai kupon, dan menyelesaikan pembayaran tunai dalam `< 25 detik` tanpa keyboard virtual menghalangi layar.
- [ ] **Kontras Terukur (`contrast-check.py`):** seluruh pasangan warna teks (`≥ 4.5:1`), batas kontrol interaktif (`≥ 3.0:1`), dan teks di atas foto (`scrim solid`) lolos WCAG 2.2 AA.
- [ ] **Keyboard & Semantik (R-32, R-39):** seluruh layar dapat dioperasikan dengan `Tab`, `Enter`, `Space`, dan `Escape`; `cursor: pointer` aktif di seluruh kontrol; tidak ada `<div onClick>`.
- [ ] **UI States Lengkap (R-27):** empty, loading, dan error state tersedia pada katalog, keranjang, antrean QR, KDS, menu pelanggan, dan laporan admin dengan penyebab dan aksi lanjutan yang jelas.
- [ ] **Zoom & Mobile Keyboard (R-03, R-35):** halaman web QR menu dan admin lolos pembesaran 200% tanpa teks terpotong atau scroll horizontal, dan keyboard HP tidak menutupi input aktif.
- [ ] **Performa Media (R-40):** seluruh `<img>` memiliki `width`/`height` + `aspect-ratio: 4 / 3`, gambar di atas lipatan memakai `fetchpriority="high"`, banner offline tidak menggeser posisi tombol kasir, dan tidak ada metrik performa yang diklaim tanpa pengukuran nyata.
- [ ] **Bahasa & Kebersihan Copy (R-02, R-15, R-16):** 100% Bahasa Inggris konsisten pada teks UI (format tanggal/angka tetap `id-ID`), nol em dash pada teks UI, nol emoji dekoratif, dan semua CTA spesifik terhadap aksinya.
