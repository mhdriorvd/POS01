# POS01: Spesifikasi Desain UI/UX dan Design System (`design.md`)

> Status: Disetujui dan telah diaudit dengan standar Anti-Slop (UI, Human Accessibility, Copywriting).
> Lingkup: Panduan visual, interaksi, aksesibilitas, dan microcopy untuk aplikasi Point of Sale kafe (`POS01`) di tablet Android, web QR menu pelanggan, layar KDS, dan back-office admin.

---

## 1. Arah Desain dan Liveliness (*Design Read & Three Dials*)

**Design Read:**
> Membaca proyek ini sebagai: aplikasi operasional kasir kafe (tablet landscape) beserta QR menu pelanggan (mobile), KDS dapur/bar, dan panel admin untuk tim kafe di Indonesia, bergaya kedai kopi modern yang hangat dan minimalis (*Terracotta & Cream*), dial `ENERGY 2 / RHYTHM 2 / MOTION 1`.

**Alasan arah:** layar kasir yang dipenuhi tombol dan input bergaris 1px dengan ukuran seragam terbaca seperti formulir dan terasa jadul. Arah *Terracotta & Cream* membuatnya terasa seperti kedai kopi yang modern: permukaan tanpa garis dengan kedalaman dari bayangan tipis, tinta cokelat tua untuk teks dan aksi utama, serta terakota yang dicadangkan hanya untuk momen uang dan penanda terpilih.

### Deklarasi Three Dials

| Dial | Nilai | Arti di `POS01` |
|---|---|---|
| **ENERGY** | **2 (Balanced)** | Tenang dan fokus untuk operasional kasir seharian, namun tetap hangat khas kedai kopi melalui kanvas krem (`--color-canvas`), tinta cokelat tua (`--color-ink`), dan satu aksen terakota (`--color-accent`) yang hanya muncul di momen uang dan penanda terpilih. |
| **RHYTHM** | **2 (Varied with Purpose)** | Grid menu seragam untuk kecepatan pemindaian mata, dipatahkan secara sengaja oleh proporsi asimetris rail ramping `76px`, katalog lebar, dan keranjang `31.5%`, ringkasan harga gaya struk (di keranjang tanpa latar terpisah, di modal bayar di atas `--color-surface-receipt` dengan garis pemisah tipis, tanpa border putus-putus; satu garis putus-putus hanya memisahkan baris sebelum `Total`), dan tombol bayar lebar penuh. |
| **MOTION** | **1 (Tactile Feedback Only)** | Hanya respons tekan `< 100ms` dan transisi buka/tutup modal ringkas. Nol animasi berulang, nol titik berdenyut, nol animasi masuk bertumpuk. |

### Liveliness Levers (Karakter yang Membedakan `POS01`)
1. **Satu titik fokus per layar:** di `/pos` fokus tunggalnya tombol `Pay • Rp...`; di `/m/:tableCode` tombol `Checkout • Rp...`; di `/kds` kartu tiket dengan timer paling lama.
2. **Satu aksen terarah:** terakota (`--color-accent`) hanya dipakai untuk enam peran (daftar lengkap di §5.1): chip kategori menu yang aktif, kartu menu yang ada di keranjang, tombol + di kartu, item navigasi aktif, tombol momen uang, dan tile metode bayar yang terpilih. Tidak disebar ke ikon dekoratif, link biasa, harga, atau latar dekoratif. Di kode, tombol terakota hanya `Button variant="pay"` (Pay, Confirm paid, Add to cart, serta View cart dan Checkout di menu QR); tombol utama lain (simpan, tambah, masuk, terapkan, aksi tiket di KDS) memakai tinta lewat `variant="primary"`, dan aksi pendukung memakai `variant="secondary"` (isian lembut tanpa garis). Status normal tampil netral; warna dipakai untuk pengecualian (stok menipis, menu habis, meja terisi) dan status hidup (online, shift aktif, lunas, siap) yang selalu hijau status (`--color-status-online-*`), tidak pernah terakota.
3. **Motif identitas (*Receipt & Ticket Tactile Language*):** permukaan kanvas krem hangat (`--color-canvas`), garis pemisah putus-putus gaya struk antara rincian dan total, angka Rupiah rata kanan (`tabular-nums`), dan kepala tiket kontras pada KDS serta pelacak pesanan tamu. Jika nama kafe diganti, antarmuka ini tetap terbaca sebagai sistem kasir kedai kopi, bukan template dasbor generik.
4. **Ruang kosong struktural:** jarak `12px` memisahkan kartu yang setara, `16px` memisahkan panel fungsional, dan `20px` mengamankan tepi bawah dari jepitan stand tablet.

### Tabel Alasan Keputusan Utama (R-31)

| Keputusan | Pilihan di `POS01` | Alasan Satu Baris |
|---|---|---|
| **Palet warna** | Krem hangat (`#F6F1EB`, `#FFFFFF`) + tinta cokelat tua (`#2B201B`) + 1 aksen terakota (`#A94A28`) | Mengurangi pantulan lampu kafe pada layar tablet glossy, membuat foto kopi dan makanan terlihat alami, dan menjaga mata kasir tertuju ke satu warna yang berarti uang atau terpilih. |
| **Garis** | Tanpa garis, kecuali kolom ketik (`input`, `select`, `textarea`, dan field yang tampil seperti kolom ketik) | Garis wajib hanya bila garis adalah satu-satunya penanda kontrol (WCAG 1.4.11), jadi kolom ketik tetap bergaris (`3.96:1` di putih) sedangkan tombol, chip, kartu, tab, stepper, dan tile terbaca dari isian, permukaan, dan bayangan. |
| **Elevasi** | Empat level: kartu, terangkat, sticky, modal (tabel di §5.3) | Kartu terpisah dari kanvas oleh bayangan tipis, bukan garis; setiap level punya satu alasan tertulis sehingga tidak ada bayangan dekoratif. |
| **Peran terakota** | Terakota hanya untuk enam peran: chip kategori aktif, kartu menu di keranjang, tombol + di kartu, navigasi aktif, tombol uang, tile bayar terpilih | Aksen yang jarang muncul tetap terbaca sebagai sinyal: kasir mengenalinya sebagai uang atau terpilih. Selain itu tinta atau warna status, tidak pernah terakota. |
| **Tema tetap terang (R-21)** | Light Mode tetap untuk `/pos`, `/m/:tableCode`, `/kds`, `/admin` | Kafe beroperasi di bawah cahaya siang dan lampu overhead; tema gelap di layar kaca tablet memantulkan cahaya seperti cermin dan membuat foto makanan kusam. |
| **Tata letak utama** | Rail `76px` + katalog di tengah + Keranjang dan Bayar menyatu di kanan (`31.5%`, minimal `360px`, maksimal `440px`) | Mengikuti arah baca kiri ke kanan dan menempatkan tombol bayar dalam jangkauan tangan kanan kasir tepat di bawah nominal total. |
| **Tipografi** | `Plus Jakarta Sans` (`tabular-nums`) + `IBM Plex Mono` khusus kode struk/SKU | `Plus Jakarta Sans` (karya studio Indonesia Tokotype) punya bukaan huruf lebar yang terbaca dari jarak 60 cm; `IBM Plex Mono` dipakai sebatas nomor struk dan pratinjau cetak thermal 58mm/80mm. |
| **Radius sudut** | Bertingkat: `4px` tag, `8px` foto dalam kartu dan segmen, `10px` thumbnail keranjang, `12px` kontrol dan kolom ketik, `16px` kartu, modal, dan laci; pill untuk chip, stepper, dan badge | Mencegah semua komponen berbentuk kapsul seragam sehingga jenis kontrol langsung dikenali dari bentuknya (R-11). |
| **Set ikon** | `Phosphor Icons` (`regular` untuk diam, `fill` untuk aktif) | Garis geometrisnya lebih tegas daripada set garis tipis standar sehingga tetap terbaca dari jarak berdiri, dan varian `regular`/`fill` membedakan status tanpa menggeser tata letak (R-04). |

### Target Perangkat dan Breakpoint

| Perangkat | Resolusi Target | Perilaku Layout |
|---|---|---|
| Tablet Android landscape (utama) | `1024×768` hingga `1440×900` (10 hingga 11 inci) | Rail `76px`, katalog, dan keranjang `31.5%` (minimal `360px`, maksimal `440px`, sekitar `403px` di `1280`) berdampingan permanen. |
| Desktop / monitor KDS & Admin | `≥ 1440px` | Rail `76px`, keranjang tertahan `440px`, katalog menyerap sisanya (grid foto kolom otomatis, sekitar tujuh kolom di `1920`); dukungan penuh keyboard dan barcode scanner. |
| Mobile QR Menu & Tablet Portrait | `360px` hingga `768px` | Satu kolom penuh tanpa scroll horizontal, sticky bottom bar (`Lihat keranjang • Total`), modal sheet penuh untuk checkout. |

---

## 2. Matriks Audit Kompetitor dan Solusi Final (`AUD-01` s/d `AUD-12`)

Seluruh 12 temuan audit dari referensi kompetitor berikut menjadi syarat wajib antarmuka `POS01`.

### [CRITICAL] Kecepatan dan Pencegahan Salah Pencet saat Jam Sibuk

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-01** | **Split-brain checkout:** `Total` di pojok kiri bawah terpisah jauh dari tombol `Checkout` kecil di pojok kanan bawah yang tidak menampilkan nominal. | Balik komposisi ke katalog di kiri (setelah rail `76px`) dan keranjang + bayar di kanan (`31.5%`, minimal `360px`, maksimal `440px`). Letakkan tombol `Bayar • Rp...` selebar panel (`height: 56px`) tepat di bawah `Total`. | Kasir memeriksa total dan menekan bayar dalam satu titik pandang tanpa menyilang layar. |
| **AUD-02** | **Bentrok safe-area Android:** taskbar dan navigasi Android (`|||`, `O`, `<`) aktif persis di bawah tombol aksi dan jepitan stand tablet. | Aktifkan Android Lock Task Kiosk Mode melalui Android Native Wrapper di Fase 1, plus `padding-bottom` minimal `20px` di atas `env(safe-area-inset-bottom)`. | Nol tombol interaktif berada dalam jarak `< 20px` dari tepi bawah layar atau tertutup bilah OS. |
| **AUD-03** | **Touch target terlalu kecil dan rapat:** stepper `- 1 +`, panah kategori `< >`, dan ikon pojok kanan atas di bawah `48×48dp`. | Tetapkan semua area sentuh minimal `48×48dp` (`44px` minimum di mobile web) dengan jarak antar kontrol minimal `8px`. Ketuk angka qty membuka numpad cepat. | Seluruh tombol interaktif lolos pengukuran `≥ 48×48dp` di tablet Android dan jarak `≥ 8px`. |
| **AUD-04** | **Alur Dine In tidak cocok untuk kasir cepat:** kolom utama `Customer Name` memicu keyboard virtual menutupi separuh layar, tanpa pemilih meja cepat. | Saat `Makan di Tempat` aktif, tampilkan tombol 1-tap `Pilih meja` (membuka grid meja) + tombol opsional `Pelanggan`. Pisahkan tombol `Simpan` (*hold cart* sementara sebelum bayar) dari `Bayar` (*Pay-First*). | Memilih meja dan menyimpan draf selesai dalam `≤ 2` ketukan tanpa memunculkan keyboard virtual. |

### [HIGH] Kecepatan Pemindaian dan Pencegahan Salah Input

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-05** | **Tile `Open Item` tampak seperti gambar rusak:** teks melayang di pojok grid tanpa wadah, border, atau ikon. | Pindahkan tombol `+ Item custom` ke bilah utilitas tetap di samping kolom pencarian. Grid katalog 100% berisi produk dengan bentuk kartu seragam. | Tidak ada sel grid kosong atau teks melayang di dalam katalog produk. |
| **AUD-06** | **Duplikasi foto di cart dan katalog polos:** foto besar di cart membuat hanya 3 dari 6 item terlihat tanpa penanda scroll; kartu menu yang sudah masuk cart tidak punya tanda jumlah. | Ganti foto besar dengan thumbnail kecil `48×48px` (keputusan Bagian 2a redesign) pada baris keranjang yang ringkas (sekitar `82px`), ditambah penanda `Scroll to see more items` saat meluap. Tampilkan badge angka jumlah (`1`, `2`) + ring terakota `2px` pada kartu produk aktif di katalog. | Di `1280×800`, minimal 3 baris item penuh terlihat tanpa scroll bersama kupon, tile metode bayar, rincian, dan Pay, dan kartu produknya menampilkan badge sinkron. |
| **AUD-07** | **Kontras warna gagal di bawah lampu kafe:** badge hijau di header biru, teks varian, `SERVICE CHARGE`, dan tab non-aktif terlalu pudar. | Terapkan palet Terracotta & Cream yang seluruh pasangan teks (`≥ 4.5:1`) dan penanda kontrolnya (`≥ 3.0:1`) dihitung otomatis oleh `tests/shared/theme-tokens.test.ts`. | 100% pasangan warna teks dan non-teks lolos rasio WCAG 2.2 AA tanpa menebak dengan mata. |
| **AUD-08** | **Ruang mati dan hirarki footer terpecah:** `Generate QR` terisolasi di kiri bawah dengan ruang kosong lebar menuju `Coupon` dan `Checkout`. | Satukan aksi pembayaran di area bawah panel kanan yang tidak ikut menggulir: kolom `Coupon code`, tile metode bayar, rincian harga, lalu satu tombol uang lebar penuh (`Pay • Rp...`). `Save` pindah ke kepala keranjang dan `Table QR` ke menu ⋯ (`Order options`). | Nol ruang kosong tak terpakai di footer dan tepat satu CTA primer di seluruh layar. |

### [MEDIUM] Kerapian Visual, Konsistensi, dan Kepercayaan Struk

| ID | Masalah pada Referensi | Solusi Final di `POS01` | Kriteria Verifikasi |
|---|---|---|---|
| **AUD-09** | **Kartu tanpa batas jelas dan hirarki harga lemah:** foto mengambang di latar, bobot nama dan harga mirip, kapitalisasi acak (`Pepes ikan kembung` vs `Ayam Bakar`). | Bungkus tiap produk dalam kartu putih (`--color-surface`) tanpa garis, dengan `--shadow-card` dan sudut `16px`. Gunakan `SemiBold 14px` (maksimal 2 baris) untuk nama produk (sentence/title case konsisten) dan `Bold 15px tabular-nums` berwarna tinta untuk harga. | Batas klik tiap kartu jelas dan harga langsung tertangkap mata saat memindai grid. |
| **AUD-10** | **Navigasi kategori pakai panah `< >` dan pencarian tersembunyi:** panah mikro tidak ramah sentuh, ikon cari terlalu kecil di pojok. | Pasang kolom pencarian permanen (`height: 48px`, siap scan barcode) di ujung kanan deret kategori. Ubah kategori menjadi deretan pill horizontal yang bisa digeser dengan efek pudar di tepi kanan. | Pencarian dapat langsung diakses dalam 1 ketukan dan kategori dapat digeser tanpa tombol panah. |
| **AUD-11** | **Bahasa campur aduk:** label Inggris (`Dine In`, `New Order`, `Coupon`, `Checkout`) bercampur Indonesia (`Varian`, `Lainnya`). | Seluruh teks antarmuka memakai Bahasa Inggris yang singkat dan konsisten (diputuskan 2026-12-24), sedangkan format tanggal, jam, dan angka tetap `id-ID` (`23 Des`, `07.00`, `Rp184.800`). Data demo (nama menu, bahan, kafe) tetap Bahasa Indonesia. | Nol pencampuran bahasa pada tombol, label, maupun pesan status. |
| **AUD-12** | **Ringkasan harga tidak transparan:** potongan `SERVICE CHARGE` langsung ke `Total` tanpa `Subtotal` dan `PB1` jelas; selisih harga varian tidak terbaca. | Tampilkan urutan lengkap rata kanan (`tabular-nums`): `Subtotal`, `Diskon` (bila aktif), `Layanan (%)` (sesuai tipe pesanan), `Pajak PB1 (%)`, garis putus-putus, dan `Total`. Tampilkan selisih varian (`+Rp3.000`) dengan kontras penuh. | Kasir dan tamu dapat memeriksa hitungan struk langsung tanpa kalkulator. |

---

## 3. Arsitektur Layar Utama Kasir (`/pos`)

### 3.1 Sketsa Tata Letak Rail (Rail `76px` | Katalog | Keranjang dan Bayar)

> Catatan (R-23, R-38): Nama outlet, kasir, menu, dan angka di bawah adalah **`[CONTOH WIREFRAME / DATA PLACEHOLDER]`** untuk menunjukkan proporsi layar, bukan data produksi. Bar atas memakai teks nama outlet sampai pemilik menyediakan berkas logo resmi.
> Sketsa ini menggantikan sketsa `64% / 36%` yang lama (Bagian 2a redesign). Lebar di `1280×800`: rail `76px`, katalog sekitar `801px`, keranjang sekitar `403px`.

```text
+---------+-----------------------------------------------------------------------------+---------------------------------+
|[Cashier]| Azhariv Cafe                                  [QR (2)] [wifi] (Sari Dewi)   | New order  4 items  [Save][...] |
| Drafts  | Shift open                                                                  | [Dine in][Takeaway][Delivery]   |
| History |                                                                             | [Name / queue no.] [Table 04]   |
| Shift   | (Kopi) (Non-Kopi) (Makanan) (Camilan) ...  [Search menu...             ]    |---------------------------------|
| Offline | Kopi · 8 items                              [+ Custom item] [grid]          | [img] Es Kopi Susu     Rp50.000 |
| KDS     | +----------------+ +----------------+ +----------------+ +----------------+ |       Less ice       [/][- 2 +] |
| Admin   | |  [foto 4:3]    | |  [foto 4:3]    | |  [foto]  (1)   | |  [foto 4:3]    | | [img] Nasi Goreng      Rp35.000 |
|         | | Menu A         | | Menu B         | | Menu C         | | Menu D         | |       Pedas          [/][x 1 +] |
|         | | Rp25.000 Iced +| | Rp32.000 Hot + | | Rp20.000 Iced +| | Rp28.000 +     | | [img] Americano        Rp18.000 |
|         | +----------------+ +----------------+ +----------------+ +----------------+ |       Hot            [/][x 1 +] |
|         | +----------------+ +----------------+ +----------------+ +----------------+ |---------------------------------|
|         | |  [HABIS]       | |  [foto 4:3]    | |  [foto 4:3]    | |  [foto 4:3]    | | [Coupon code]                   |
|         | | Menu E         | | Menu F         | | Menu G         | | Menu H         | | [Cash][QRIS][Card][Transfer]    |
|         | | Rp23.000       | | Rp30.000 Hot + | | Rp18.000 +     | | Rp33.000 Iced +| | Subtotal              Rp103.000 |
|         | +----------------+ +----------------+ +----------------+ +----------------+ | PB1 tax (10%)          Rp10.300 |
|         |                                                                             | - - - - - - - - - - - - - - - - |
| Printer |                                                                             | Total                 Rp113.300 |
| Sign out|                                                                             | [       Pay • Rp113.300       ] |
+---------+-----------------------------------------------------------------------------+---------------------------------+
  Safe-area bottom >= 20px + Android Lock Task Kiosk Mode (bilah navigasi sistem disembunyikan)
```

Keterangan sketsa: `[QR (2)]` adalah tombol ikon antrean QR dengan badge jumlah, `[wifi]` adalah tombol ikon status koneksi, dan `(Sari Dewi)` adalah tombol nama pengguna yang membuka `Switch cashier`; kolom `[Search menu...]` mengisi sisa lebar baris chip kategori sampai tepi kanan; `+` di kartu hanya penanda visual, bukan tombol; `(1)` adalah badge jumlah di keranjang; `[/]` adalah tombol ubah (ikon pensil); `[x 1 +]` adalah stepper, dan pada qty `1` tombol kurang berubah menjadi tombol hapus. Nilai `Iced` dan `Hot` di kartu adalah tag suhu bawaan. Setiap kartu juga punya bintang favorit di pojok kanan atas fotonya (tidak digambar di sketsa; lihat bagian D), dan badge jumlah di keranjang `(1)` berada di pojok kiri atas foto.

**Angka tata letak** (hanya butir `Mengikat` yang wajib; sisanya hasil ukur di `1280×800`):
- **Lebar keranjang `31.5%` dari lebar layar, minimal `360px`, maksimal `440px`** (sekitar `403px` di `1280`). Angka `36%` yang lama tidak dipakai lagi karena rail `76px` mengambil lebar yang sama: dengan `36%` (tertahan `440px`) katalog hanya muat tiga kolom dan enam kartu di `1280×800`.
- **Grid foto memakai kolom otomatis `minmax(176px, 1fr)` dengan gap `12px`; grid ringkas `minmax(136px, 1fr)`.** Hasilnya empat kolom di `1280` dan sekitar tujuh kolom di `1920` (keranjang `440px`). Spesifikasi membolehkan minimal `160px` sampai `180px`; `176px` dipilih karena tetap empat kolom di `1280` dan menampilkan tag `Iced` / `Hot` secara penuh di `1920`.
- **Mengikat:** di `1280×800` minimal 8 kartu menu terlihat penuh tanpa gulir (dua baris empat kolom), dan semua target sentuh `≥ 48px`.
- **Tinggi katalog:** bar atas `56px`, padding atas `12px`, deret chip kategori dengan kolom pencarian di ujung kanannya `52px`, jarak `12px`, baris judul bagian `48px`, jarak `12px`, sehingga kartu pertama mulai di sekitar `y=192`. Itu sedikit di bawah batas yang diterima (`y≈185`); yang mengikat adalah delapan kartu terlihat, dan itu terpenuhi.
- **Tinggi keranjang:** kepala dan blok pelanggan di atas; kupon, tile metode bayar, rincian, dan Pay di bawah tidak ikut menggulir. Sisanya muat sekitar tiga baris item penuh (sekitar `82px` per baris) sebelum daftar menggulir.
- **Breakpoint `lg` mulai `1024px`:** dari lebar itu rail tampil. Di `1023px` ke bawah rail disembunyikan dan tombol ☰ membuka drawer.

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
| Uang | `pay` | Isian `--color-accent`, teks `--color-on-accent`, ditekan `--color-accent-pressed` | Pay, Confirm paid, serta Add to cart, View cart, dan Checkout di menu QR tamu (peran 5 di §5.1) |
| Primer | `primary` | Isian `--color-ink`, teks `--color-on-ink`, hover `--color-ink-hover` | Aksi utama yang bukan uang: Save di admin, Start making di KDS, Open shift, serta Add to cart dan Save changes di modal varian kasir |
| Sekunder | `secondary` | Isian `--color-surface-subtle`, teks `--color-text-primary`, hover `--color-surface-subtle-hover` | Aksi pendukung: Save (draf), Custom item |
| Bahaya | `danger` | Isian `--color-destructive-bg`, teks `--color-destructive-text`, hover `--color-destructive-bg-hover`; wajib berlabel teks dan berikon sampah atau peringatan, kecuali dua pengecualian terdaftar di §5.3 (hapus qty dan hapus-baris) | Void, refund, hapus, kosongkan |
| Ikon (ghost) | `ghost` | Transparan, hover `--color-surface-subtle`; wajib `aria-label` | Tutup, menu, bersihkan pencarian |

#### A. Bar Atas (`height: 56px` dari `lg`)
- Satu baris di atas kolom katalog, berlatar kanvas tanpa garis. Keranjang berdiri setinggi layar di sebelah kanannya, jadi bar atas tidak melintasinya. Di bawah `lg` bar boleh membungkus: kontrol yang tidak muat turun ke baris berikutnya.
- Tombol menu ☰ (ghost, `48×48px`, `aria-label="Open navigation menu"`, `aria-expanded`): hanya tampil di bawah `lg`. Dari `lg` ke atas fungsinya diambil rail (bagian B).
- Identitas outlet: nama outlet (`17px Bold`, satu baris, terpotong dengan elipsis) dan di bawahnya `Shift open` (`13px`, `--color-text-muted`). Shift tutup tampil sebagai `Shift closed` dengan warna `--color-warning-text`, tidak pernah pucat. Nama kasir tidak ada di sini karena sudah tampil di tombol nama pengguna di kanan.
- Tombol ikon `Incoming QR` (`48×48px`, bulat, isian `--color-surface-subtle`, hover `--color-surface-subtle-hover`, ikon `QrCode`, tanpa teks tampak): `aria-label="Incoming QR orders (n)"` (tanpa `(n)` bila kosong), `title` yang sama, dan `aria-expanded`. Ia membuka laci antrean QR tanpa menghapus keranjang kasir dan mengembalikan fokus ke tombol ini saat laci ditutup. Bila ada pesanan menunggu verifikasi, badge angka tampil di pojok kanan atas ikon; tanpa pesanan, tanpa badge. Di Bagian 3 slot ini diganti penghitung pesanan aktif.
  - Badge angka (dipakai bersama oleh ikon QR, ikon koneksi, dan item `Offline` di rail): pil `--radius-pill`, latar `--color-warning-bg`, teks `--color-warning-text`, `12px` tebal, lebar minimal `18px`. Badge bersifat dekoratif (`aria-hidden`) karena jumlahnya sudah ada di `aria-label` tombol.
- Tombol ikon koneksi (`48×48px`, bulat, tombol `aria-live="polite"` yang membuka antrean offline, tanpa teks tampak):
  - Online: ikon `WifiHigh` berwarna `--color-status-online-dot` di atas latar `--color-status-online-bg`, tanpa garis, tanpa glow dan tanpa animasi berdenyut (R-19). `aria-label="Online. View offline queue"`.
  - Offline: ikon `WifiSlash` berwarna `--color-warning-text` di atas latar `--color-warning-bg`, dan **tetap memakai border `1px` `--color-warning-border`**. Ini satu-satunya tombol bar atas yang bergaris: karena semua tombol lain tanpa garis, border inilah yang menjaga status offline tetap menonjol. `aria-label="Offline (3 queued). View offline queue"`.
  - Online dengan antrean tertunda: gaya peringatan yang sama dengan ikon `ArrowsClockwise`, yang berputar selama sinkronisasi berjalan (hanya bila pengguna tidak meminta gerakan dikurangi). `aria-label="Offline queue (3 waiting to sync)"`, ditambah `. Syncing now` saat sinkronisasi berjalan.
  - Saat ada pesanan menunggu sinkronisasi, badge angka tampil di pojok kanan atas ikon. Status tidak dibedakan hanya dengan warna: bentuk ikon berganti (`WifiHigh`, `WifiSlash`, `ArrowsClockwise`) dan teks lengkapnya ada di `aria-label` dan `title` (C-4).
- Tombol nama pengguna (tinggi minimal `48px`, pil, isian `--color-surface-subtle`, hover `--color-surface-subtle-hover`): berisi nama pengguna yang sedang masuk, yaitu kasir atau pemilik (`14px SemiBold`, `--color-text-primary`), lebar maksimal `12rem` dan terpotong dengan elipsis; `title` berisi nama lengkap. Tombol ini membuka `Switch cashier` (PIN). `aria-label="Switch cashier (Nama pengguna)"` tetap dipakai karena nama saja tidak menyebut tujuan tombol.

#### B. Rail Navigasi (`width: 76px`, dari `lg`)
- Elemen `<nav aria-label="Cashier rail">` berlatar `--color-surface`, tanpa garis, tersembunyi di bawah `lg`. Isinya membuka modal dan halaman yang sama dengan drawer ☰.
- Tiap item: ikon `22px` di atas satu kata label `12px`, `min-height: 56px`, selebar rail, radius `--radius-md`. Dari atas ke bawah: `Cashier` (aktif), `Drafts` (modal draf tersimpan), `History` (riwayat transaksi), `Shift` (modal shift kasir), `Offline` (antrean offline; badge jumlah gaya peringatan bila `> 0`, dengan `aria-label="Offline orders (n)"`), `KDS` (`/kds`), dan `Admin` (`/admin/inventory`, hanya OWNER). Di dasar rail: `Printer` (modal printer) dan `Sign out` (gaya bahaya: isian `--color-destructive-bg`, ikon dan label `--color-destructive-text`, bukan ikon saja).
- Item aktif (peran 4 di §5.1): latar `--color-surface-active`, ikon `fill` dan label `--color-accent`, label tebal, `aria-current="page"`. Penandanya bukan warna saja karena ikon berganti ke `fill` dan labelnya tebal (R-24, R-25). Item `Cashier` hanya menandai halaman yang sedang dibuka dan tidak melakukan apa pun saat ditekan. Item lain: ikon `regular`, teks `--color-text-secondary` `Medium`, hover `--color-surface-subtle`.
- Draf tersimpan tinggal di rail (`Drafts`) dan di drawer (`Saved drafts`); keduanya tidak lagi ada di menu keranjang. Di Bagian 3 daftarnya pindah ke laci pesanan aktif.
- Di bawah `lg` (`1023px` ke bawah) rail tidak ada dan tombol ☰ di bar atas membuka `PosDrawer`: navigasi terkelompok (`Operations`: Cashier, Saved drafts, Transaction history, Cashier shift, Offline queue; `Other screens`: KDS bar/kitchen, Admin back office; `Device`: Bluetooth printer) dengan nama outlet dan kasir di kepalanya dan `Sign out` di dasarnya. Tujuan aktif memakai penanda yang sama dengan rail, `Escape` menutup drawer, dan fokus kembali ke tombol ☰ (R-24, R-25).

#### C. Bar Kategori (*Swipeable Pills*) dan Judul Bagian
- Satu baris berisi dua bagian: chip kategori di kiri hanya selebar isinya (sebanyak kategori yang ada), kolom pencarian mengisi seluruh sisa lebar sampai tepi kanan. Dari `md` (`768px`) ke atas keduanya sebaris; di bawah `md` kolom pencarian turun ke baris sendiri selebar penuh.
- Chip berada di jalur yang bisa digeser mendatar tanpa membungkus (`overflow-x: auto`), berupa `role="group"` dengan `aria-label="Menu categories"` berisi tombol `aria-pressed` (bukan `role="tab"`, karena pilihan boleh dilepas). Chip pil dengan `min-height: 48px`, `white-space: nowrap`, jarak `8px`. Tidak ada chip `All`: tanpa kategori terpilih semua menu tampil dan judul bagian berbunyi `All menus`; mengetuk chip yang sedang aktif sekali lagi melepas pilihan, dan mengetuk chip lain memindahkan pilihan.
- **Chip `Favorites`:** chip pertama di deret (ikon `Star` terisi `16px` dan label `Favorites`), bentuk, warna, tinggi, dan perilaku ketuknya sama dengan chip kategori (terpilih berlatar `--color-accent`, ketuk lagi melepas pilihan). Chip ini hanya tampil selama sedikitnya satu menu di katalog berstatus favorit. Bila terpilih, grid hanya berisi menu favorit dan judul bagian berbunyi `Favorites · N items`. Bila favorit terakhir dilepas saat `Favorites` terpilih, pilihan otomatis kembali ke `All menus` dan chip hilang; memberi bintang lagi nanti tidak memilih chip itu kembali. Pencarian saat `Favorites` terpilih hanya mencari di dalam favorit, sama seperti kategori lain.
- Aktif: latar `--color-accent`, teks `--color-on-accent SemiBold` (peran 1 di §5.1).
- Non-aktif: latar `--color-surface-subtle`, teks `--color-text-primary Medium`, hover `--color-surface-subtle-hover`, tanpa garis.
- Tepi kanan jalur chip menampilkan gradasi pudar `24px` dari warna kanvas sebagai penanda geser bila jumlah kategori melebihi lebar jalur. Tidak ada tombol panah `< >` (`AUD-10`).
- Kolom pencarian (`flex: 1`, `min-height: 48px`, lebar minimal `200px`): bila kategori sedikit kolom ini lebar, bila banyak jalur chip yang menggulir dan kolom ini bertahan di `200px`. Ia adalah kolom ketik: `<label for="pos-search" class="sr-only">Search menu or scan a barcode</label>`, ikon kaca pembesar, latar putih, border `1px` `--color-border-input` (`3.96:1` di atas putih), radius `--radius-md`, placeholder `Search menu…` berwarna `--color-text-muted`, dan tombol bersihkan (ghost, `48×48px`, `aria-label="Clear search"`) saat terisi. Mengetik mengganti judul bagian menjadi `Search results` dan tidak melepas kategori yang terpilih. Pemindai barcode bekerja seperti sebelumnya dan mengikuti aturan ketuk kartu (bagian D).
- Baris judul bagian di bawah chip: judul (`h2`, `16px Bold`) berisi nama kategori terpilih, `Favorites`, `All menus`, atau `Search results` saat ada kata kunci, disusul `· 8 items` (`13px`, `--color-text-muted`, format `countLabel`; disembunyikan saat memuat atau galat). Di kanan baris: tombol `Custom item` (sekunder, ikon plus, `min-height: 48px`, membuka modal item manual: nama, harga via numpad, stasiun, catatan) dan tombol ganti tampilan (`48×48px`, `aria-pressed` dan `aria-label`).
- Tombol ganti tampilan berpindah antara **Grid Foto** (kolom `minmax(176px, 1fr)`) dan **Grid Ringkas** tanpa foto (kolom `minmax(136px, 1fr)`) untuk jam puncak. Aktif berisi tinta (`--color-ink`), tidak aktif berisi isian lembut. Jumlah kolom mengikuti lebar panel katalog, bukan lebar layar.

#### D. Kartu Produk (*Product Card*)
- Elemen semantik `<button type="button">` dan satu-satunya kontrol di dalam kartu (bukan `<div onClick>`, R-39; bintang favorit berada di sampingnya, lihat butir bintang di bawah), mengikuti aturan kartu di atas: latar `--color-surface` di atas kanvas, radius `16px`, padding `12px`, `--shadow-card`, tanpa garis. Hover memakai `--color-surface-receipt`. Teks dan menu konteks dicegah (`select-none`, `onContextMenu`) supaya tekan lama tidak memilih teks atau membuka menu bawaan WebView.
- State aktif (ada di keranjang): ring `2px` `--color-accent` (wajib), latar `--color-surface-active` (penguat, tidak pernah satu-satunya penanda karena hanya `1.23:1` dengan putih), dan badge lingkaran `28×28px` (`--color-accent` dengan angka `--color-on-accent Bold`, `aria-label="N in cart"`) di pojok kiri atas foto (pojok kanan atas milik bintang favorit; di kartu ringkas: di baris harga, sebelum penanda `+`).
- **Bintang favorit:** tombol `<button type="button">` yang menjadi saudara tombol kartu di pembungkus yang sama, tidak pernah di dalamnya, sehingga mengetuk atau menahannya tidak menambah menu dan tidak membuka modal pilihan. Area sentuh `48×48px` di pojok kanan atas kartu (kartu foto: dimulai di sudut foto, sehingga lingkarannya masuk `8px` dari tepi foto; kartu ringkas: di sudut kartu, dan nama diberi ruang kosong di kanannya). Tampilannya lingkaran `32px` berisi ikon `Star` `18px` berwarna tinta (`--color-text-primary`) di atas `--color-surface` dengan `--shadow-raised`: kontur (`regular`) saat bukan favorit dan terisi (`fill`) saat favorit. Tanpa terakota, tanpa garis. `aria-pressed`, nama dan `title` `Add [menu] to favorites` atau `Remove [menu] from favorites`. Bintang tampil juga pada menu habis (menu habis boleh difavoritkan).
  - **Disimpan per outlet di server:** satu daftar favorit untuk seluruh tablet dan akun di outlet yang sama (tabel `product_favorites`, kunci `outlet_id` dan `product_id`), sehingga daftar bertahan saat tablet diganti. Katalog kasir (`GET /api/catalog`) membawa `isFavorite` per menu, dan perubahan dikirim lewat `PUT /api/pos/favorites/:productId` dengan `{ "favorite": true | false }`.
  - **Ketuk bersifat optimistis:** bintang berubah seketika, lalu disimpan. Bila gagal, bintang dikembalikan dan muncul toast `Could not update favorites. Try again.` Ketukan beruntun pada menu yang sama disimpan berurutan.
  - **Offline:** daftar ada di server dan tidak pernah masuk antrean offline, jadi bintang `disabled` dengan `title` `Favorites need a connection`. Bintang dan chip `Favorites` tetap tampil dari katalog yang tersimpan di tablet, yang menyimpan `isFavorite` apa adanya dan ikut diperbarui setiap kali sebuah bintang berhasil disimpan.
- Foto: elemen `<img>` eksplisit dengan `width`, `height`, dan `aspect-ratio: 4 / 3`, `object-fit: cover`, `border-radius: 8px` (`--radius-sm`), `alt="[Nama menu]"`. Empat kartu pertama memuat eager (`fetchpriority="high"` hanya untuk kartu pertama), kartu berikutnya `loading="lazy"` (R-40). Menu tanpa foto menampilkan ikon stasiun (cangkir untuk bar, garpu dan pisau untuk dapur, paket untuk `COMBO`) berwarna `--color-text-secondary` di atas `--color-surface-subtle`, tidak pernah gambar rusak.
- Teks kartu: nama menu `14px SemiBold` maksimal 2 baris; badge `Combo` untuk `COMBO` (`--radius-xs`, isian lembut). Di bawahnya satu baris harga: harga `15px Bold tabular-nums` berwarna tinta (`--color-text-primary`), bukan terakota; tag suhu; dan di tepi kanan penanda `+` (lingkaran `32×32px`, latar `--color-surface-active`, ikon `--color-accent`, peran 3 di §5.1). Penanda `+` hanya hiasan (`aria-hidden`), tidak boleh menjadi tombol bersarang, dan tidak tampil pada menu habis.
  - Pada kartu foto baris harga satu baris (`flex-nowrap`) sehingga tag tidak menambah tinggi kartu. Harga dan `+` tidak pernah menyusut; tag yang menyusut (`min-w-0 truncate`, teks lengkap di `title`) bila ruang sempit. Kartu ringkas (kolom minimal `136px`) boleh membungkus baris harga ke baris kedua.
- **Tag suhu bawaan:** bila menu punya grup varian bernama `Suhu` atau `Temperature` (huruf besar-kecil diabaikan), kartu menampilkan opsi bawaan yang masih tersedia. `Dingin` atau `Iced` tampil sebagai **Iced**; `Panas` atau `Hot` tampil sebagai **Hot**; nama lain tampil apa adanya. Menu tanpa grup suhu tidak diberi tag. Tag berupa pil kecil (`12px SemiBold`) berisi isian `--color-surface-subtle` dengan teks `--color-text-primary`: bukan terakota, bukan teks pucat, tanpa emoji.
- **Ketuk langsung masuk:** satu ketukan pada kartu menambahkan menu dengan pilihan varian bawaan (`pickDefaultVariants`) tanpa membuka modal. Pemindai barcode mengikuti aturan yang sama.
  - Pengaman: bila ada grup wajib yang tidak punya pilihan bawaan aktif (tidak ada bawaan, atau bawaannya nonaktif atau habis lewat `unavailableVariantIds` / `isAvailable: false`), ketukan membuka `VariantComboModal`, tidak menambah opsi pertama secara diam-diam. Menu `COMBO` yang punya komponen dengan pilihan varian juga membuka modal; combo tanpa pilihan varian komponen langsung masuk.
  - Ketukan kedua pada kartu yang sama menambah qty pada baris yang sama bila `productId` sama, himpunan `variantId` sama persis, catatan kosong, dan tanpa pilihan varian pada komponen combo. Baris yang diubah lewat ✎ ke pilihan lain tidak menyerap ketukan berikutnya: ketukan itu membuat baris baru dengan pilihan bawaan.
  - Mengubah varian dilakukan lewat tombol ✎ di baris keranjang (E.4). Di modal kasir, `Add to cart` dan `Save changes` memakai tingkat primer (tinta), bukan `pay`.
- **Tekan lama (`500 ms`) membuka `VariantComboModal` untuk menambah item baru**, sehingga pilihan selain bawaan tetap tiga ketukan (tahan, pilih opsi, `Add to cart`):
  - Berlaku untuk menu yang punya grup varian atau berupa `COMBO`. Pada menu tanpa varian, tahan tidak melakukan apa-apa dan tidak menambah item.
  - Setelah tahan memicu modal, lepasnya jari tidak dihitung sebagai ketukan, jadi item tidak ikut masuk. Ketukan biasa berikutnya pada kartu mana pun menambah seperti biasa.
  - Geser lebih dari `10px` sebelum `500 ms` membatalkan tahan, begitu juga `pointerup`, `pointercancel` (peramban mengambil alih untuk menggulir), dan `pointerleave`. Menggulir grid di layar sentuh tidak membuka modal dan tidak menambah item.
  - Dibangun dengan pointer events, jadi bekerja untuk sentuh dan mouse (tombol utama saja). Kartu menu habis tidak bereaksi.
  - Tanpa animasi progres (`MOTION 1`): kartu hanya memakai keadaan tertekan yang sama dengan ketukan.
  - Keyboard dan pembaca layar tidak bergantung pada tekan lama: jalurnya tombol ✎ di baris keranjang. Tekan lama hanya jalan pintas.
- Overlay status `Sold out` di atas foto: **wajib memakai latar scrim solid gelap** (`--color-scrim-solid` dengan teks `--color-on-ink Bold`, rasio `15.85:1` terjamin walau foto di belakangnya putih terang, R-25), disertai `disabled` (dengan opsi tombol `Force available` terpisah di admin menu). Pada kartu ringkas, `Sold out` tampil sebagai badge scrim di baris harga.

#### E. Panel Keranjang & Pembayaran Kanan (`width: 31.5%`, `min-width: 360px`, `max-width: 440px`)
Elemen `<aside aria-label="Order cart">` berlatar `--color-surface`, setinggi layar, dipisah dari katalog oleh garis pemisah dekoratif `--color-border-divider`.
1. **Kepala:** nomor pesanan (`16px Bold`, `New order` atau `Active draft`), jumlah item di sebelahnya (`13px`, `--color-text-muted`, `aria-live="polite" aria-atomic="true"`, contoh `4 items`), tombol sekunder `Save` (ikon disket, `min-height: 48px`; nonaktif saat keranjang kosong, `Saving...` saat menyimpan; *hold cart* draf lokal, tidak kirim KDS, tidak potong stok), dan tombol menu `Order options` (ghost, `48×48px`, `aria-label="Order options"`) berisi `Order note`, `Table QR`, dan `Clear cart` (gaya bahaya dengan ikon sampah, nonaktif saat kosong, dengan konfirmasi). Panel menu popover memakai garis dekoratif `--color-border-divider` dan `--shadow-modal`. `Saved drafts` tidak ada di menu ini: ia pindah ke rail dan drawer (bagian B).
2. **Segmented Order Type (`min-height: 48px`):** `Dine in`, `Takeaway`, `Delivery` (`role="tablist"`). Mengikuti aturan tab segmen: track `--color-surface-subtle`, tab aktif `--color-surface` dengan `--shadow-raised` dan teks `--color-text-primary Bold`, tanpa garis.
3. **Blok Pelanggan (`min-height: 48px`):** tombol yang digambar seperti kolom ketik. Ketukannya membuka modal, tetapi tampilannya sama dengan kolom ketik di sekitarnya: border `1px` `--color-border-input`, latar `--color-surface`, radius `--radius-md`, ikon di kiri, teks terpotong dengan elipsis. Teks terisi memakai `--color-text-primary Medium`; teks kosong (placeholder) memakai `--color-text-muted`. Setiap tombol seperti ini diberi atribut `data-input-field`; `expectNoBorderedControls` di `tests/client/helpers/themeGuards.ts` (dipanggil tes layar) hanya membebaskan field bertanda itu, dan hanya untuk border input (border kontrol lama, border bahaya, dan hex mentah tetap gagal).
   - `Dine in`: field `Name / queue no.` (membuka modal nama, opsional) dan field meja (membuka `TablePickerModal`) bertuliskan `Choose table` atau label meja terpilih. Dine in tanpa meja saat keranjang terisi: field meja tampil dalam gaya peringatan (latar `--color-warning-bg`, border `--color-warning-border`, teks `--color-warning-text`, ikon peringatan) sebagai penanda langkah wajib, dan tombol `Pay` berubah menjadi `Choose a table first` (pengecualian garis terdaftar di §5.3).
   - `Takeaway`: hanya field `Name / queue no.` (opsional, nomor antrean dibuat otomatis).
   - `Delivery`: pilih channel (`GoFood`, `GrabFood`, `ShopeeFood`, `Kurir Kafe`) lewat `select` + input nomor order eksternal `Order no...`, keduanya kolom ketik asli. Memilih channel ojol otomatis mengalihkan daftar harga ke harga channel terkait dan menjadikan settlement channel itu metode bayar bawaan.
   - Catatan pesanan yang terisi tampil sebagai strip `Order note: ...` (`13px`, `--color-surface-receipt`) di bawah blok ini.
4. **Daftar Item Keranjang (dengan thumbnail kecil):** daftar menggulir sendiri; bila meluap, strip penanda `Scroll to see more items` muncul di bawahnya. Kosong: ikon baki dan teks `The cart is empty. Tap a menu item to add it, or press and hold to choose options.`
   - Tiap baris (`CartItemRow`, sekitar `82px`): thumbnail `48×48px` di kiri (`--radius-thumb`, `alt=""`). Foto menu bila ada; bila tidak (item custom, menu tanpa foto, atau menu yang sudah keluar dari katalog) ikon stasiun di atas `--color-surface-subtle`, dan produk `COMBO` memakai ikon paket. Thumbnail tidak pernah gambar rusak.
   - Baris 1: nama item (`14px SemiBold`, `--color-text-primary`, maksimal 2 baris) di kiri dan harga baris (`15px Bold tabular-nums`, `--color-text-primary`) di kanan.
   - Baris 2: di kiri ringkasan varian atau isi paket (`13px`, `--color-text-secondary`, `6.42:1` di putih, beserta selisih harga seperti `+Rp5.000`; tidak pernah teks pucat) dan chip catatan `Note: ...` (`12px`, pil isian lembut). Keduanya terpotong dengan elipsis bila sempit, teks lengkapnya ada di `title`. Di kanan: tombol ubah ✎ (ghost, `48×48px`, `aria-label="Edit [Nama]"`, membuka modal ubah yang sesuai: `VariantComboModal` untuk menu bervarian atau combo, modal item custom, atau modal catatan untuk menu lain) lalu stepper.
   - Kontrol qty berupa stepper pil (aturan stepper di atas): tombol kurang (`48×48px`, `aria-label="Decrease [Nama] quantity"`), angka qty (`min-height: 48px`, `aria-label="Change [Nama] quantity"` membuka numpad), dan tombol tambah (`48×48px`). Saat qty `1`, tombol kurang berubah menjadi tombol hapus (`aria-label="Remove [Nama]"`): ikon sampah crimson di atas `--color-destructive-bg`, memunculkan toast tinta `[Nama] removed from cart.` dengan tombol `Undo` selama 4 detik. Ini pengecualian terdaftar (hapus qty, §5.3) dari aturan tombol bahaya berlabel teks karena stepper tidak memuat label; yang membedakannya dari tombol uang adalah rona crimson, ikon sampah, dan `aria-label`.
5. **Kolom Kupon:** field bergaya kolom ketik (`data-input-field`, ikon tag), bagian pertama dari area bawah yang tidak ikut menggulir. Kosong: placeholder `Coupon code` (`--color-text-muted`). Terpasang: chip kode (pil isian lembut, teks tinta) di dalam field, dan di sebelahnya tombol ghost `48×48px` berikon X (`aria-label="Remove coupon [KODE]"`) yang melepas kupon. Tombol ini bukan tombol bahaya: melepas kupon tidak menghapus data, jadi tanpa gaya crimson atau ikon sampah. Kupon di bawah minimal belanja: field berganti ke gaya peringatan (ikon peringatan, border `--color-warning-border`) dan strip `role="status"` di bawahnya menulis `Coupon [KODE] isn't active yet (min. spend Rp...)`.
6. **Tile Metode Bayar** (`role="group"`, `aria-label="Payment method"`): satu baris empat kolom dengan gap `8px`, tiap tile `min-height: 56px`, berisi ikon `18px` dan label pendek `12px SemiBold` (`Cash`, `QRIS`, `Card`, `Transfer`, `GoFood`, `GrabFood`, `ShopeeFood`).
   - Metode bawaan tampil pertama: `Cash`, atau settlement channel pada Delivery ojol. Paling banyak 4 tile terlihat. Bila metode lebih dari 4, tampil 3 tile ditambah tile `More` yang membuka menu ke atas (`role="menu"`, item `menuitemradio` dengan `aria-checked`, tinggi item `48px`, `Escape` menutup dan fokus kembali ke tile `More`). Metode terpilih dari menu itu menggantikan ikon dan label tile `More`.
   - Terpilih (peran 6 di §5.1): ring `2px` `--color-accent` dengan latar `--color-surface-active`, `aria-pressed="true"`. Tidak terpilih: isian `--color-surface-subtle` dengan `border-2 border-transparent` agar tidak ada yang bergeser, tanpa garis.
   - Offline: `QRIS` dan `Transfer` nonaktif (`disabled`) dengan teks `Online only` (`--color-warning-text`) di dalam tile. Bila pilihan yang sedang aktif ikut terblokir karena koneksi putus, pilihan kembali ke `Cash`.
   - Pilihan tile menjadi metode awal `CheckoutModal`: modal terbuka langsung di metode itu (Cash ke numpad, QRIS ke konfirmasi, Card dan Transfer ke nomor referensi). Split payment tetap tersedia di dalam modal.
   - Pilihan kembali ke metode bawaan saat tipe pesanan atau channel berubah, setelah pembayaran selesai, dan saat `Clear cart`.
7. **Ringkasan Harga Gaya Struk:** tanpa latar terpisah, dipisah dari daftar item oleh garis pemisah tipis (`--color-border-divider`); urutan `Subtotal`, `Discount` (bila aktif), `Service (%)` (tampil saat aktif pada tipe pesanan), `PB1 tax (%)`, pemisah garis putus-putus `1px dashed --color-border-divider`, lalu `Total` (`22px ExtraBold tabular-nums`, `--color-text-primary`).
8. **Tombol Pay:** area bawah (dari kolom kupon sampai Pay) memakai `padding-bottom: calc(20px + env(safe-area-inset-bottom))` dan `box-shadow: var(--shadow-sticky)`, dan tidak ikut menggulir. Satu tombol uang lebar penuh, tinggi `56px`: `Pay • Rp136.290` (`Button variant="pay" size="lg"`: latar `--color-accent`, teks `--color-on-accent Bold 18px`, saat ditekan `--color-accent-pressed`). Saat keranjang kosong, tombol berstatus `disabled` (`cursor: not-allowed`) dengan label `Add a menu item first`; untuk Dine in tanpa meja, labelnya `Choose a table first` dan mengetuknya membuka pemilih meja.

### 3.3 Ketentuan Desain Shell Admin (`/admin`) dan KDS (`/kds`)
- **Anti-Template Dasbor (`antislop-ui`):** Halaman `/admin` tidak boleh dibangun dengan pola bawaan "4 kartu statistik sama besar + grafik acak + tabel generik". Setiap layar admin disusun berdasarkan keputusan yang diambil pemilik:
  - **Ringkasan Harian:** menampilkan 3 blok nyata yang langsung bisa ditindak: (1) Omzet bersih, komisi ojol, HPP, dan Laba kotor hari ini (tanpa angka fiktif atau delta palsu jika belum ada data pembanding periode sebelumnya, R-17, R-38); (2) Daftar bahan baku menipis yang perlu dibeli hari ini; (3) Status shift kasir aktif / selisih shift terakhir.
  - **Grafik:** setiap grafik wajib menuliskan pertanyaan yang dijawabnya pada judul (contoh: `Jam ramai pesanan hari ini (per jam)`) dan memastikan kontras antar segmen minimal `3:1`. Warna segmen memakai token `--color-*`, bukan hex mentah. Jika satu kalimat atau tabel lebih jelas, tampilkan tabel.
  - **Tabel Data:** kolom diawali bidang penentu aksi (bukan generik `Nama / Status / Tanggal / Aksi`), tanpa menu titik tiga mati; setiap tombol aksi harus punya perilaku nyata (R-26).
  - **Navigation Shell `/admin`:** destinasi dikelompokkan dengan label tenang (`Operasional`, `Katalog & Resep`, `Inventory`, `Laporan`, `Pengaturan`), tombol collapse sidebar memiliki `aria-expanded`, ikon saat kolaps tetap membawa `aria-label`, dan pada layar sempit berubah menjadi drawer dengan trigger jelas, tutup via `Escape`, dan fokus kembali ke tombol pemicu. Item aktif memakai peran 4 (§5.1): latar `--color-surface-active`, ikon dan label `--color-accent`, label tebal, `aria-current="page"`.
- **Permukaan dan aksen di layar non-kasir:** `/admin`, `/kds`, `/m/:tableCode`, dan halaman login memakai aturan permukaan yang sama dengan kasir (awal §3.2): kartu putih berbayang `--shadow-card` tanpa garis, chip pil, tab segmen, dan tombol tiga tingkat. Palet tidak mengubah tata letak ketiga layar itu.
  - **Admin:** tombol simpan dan tambah memakai `variant="primary"` (tinta); filter atau tab aktif memakai tinta; hanya kolom ketik yang bergaris.
  - **KDS:** tombol aksi tiket (`Start making`, `Ready to serve`) dan tab filter stasiun yang aktif memakai tinta (tab mengikuti aturan tab segmen di §3.2); penanda tiket siap atau selesai memakai `--color-status-online-*` (hijau status), bukan terakota.
  - **Menu QR tamu:** chip kategori aktif terakota; kartu menu yang ada di keranjang bercincin terakota dengan badge jumlah; `Add to cart`, `View cart`, dan `Checkout` memakai `variant="pay"`; `Order again` memakai tinta; penanda lunas, siap, dan disajikan pada pelacak pesanan memakai `--color-status-online-*`.

---

## 4. Standar UI States dan Microcopy (R-15, R-27, R-39)

Setiap tampilan data di keempat modul wajib menyediakan 3 state yang menjelaskan **penyebab** dan **langkah berikutnya**, tidak pernah sekadar `"Tidak ada data"` atau spinner kosong.

| Layar / Komponen | Empty State (Penyebab + Aksi) | Loading State | Error State (Penyebab + Pemulihan) |
|---|---|---|---|
| **Katalog `/pos` (awal)** | `No active menus yet. Add menus in Admin to start selling.` + tombol `Open Admin` (khusus Owner). | Skeleton grid 4 kolom dengan tinggi kartu terkunci + teks `Loading menu...`. | `Couldn't load the menu from the server.` + tombol `Try again` (atau tampilkan cache lokal bila tersedia). |
| **Hasil pencarian kosong** | `No menu matches "[keyword]".` + tombol `Reset search` dan `+ Custom item`. | Indikator teks ringkas `Searching menu...` tanpa menggeser daftar. | `Search isn't working right now.` + tombol `Reload catalog`. |
| **Keranjang `/pos` kosong** | `The cart is empty. Tap a menu item to add it, or press and hold to choose options.` | Tidak berlaku (state lokal). | Validasi inline di bawah kolom terkait (misal `This coupon code has expired.`). |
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

Sumber nilai adalah `src/client/styles/tokens.css`. Seluruh rasio di bawah dihitung dengan rumus kontras WCAG 2.2 AA (teks normal `≥ 4.5:1`, penanda kontrol dan status non-teks `≥ 3.0:1`), kecuali teks pucat `--color-text-muted` yang sengaja lebih rendah (lihat di bawah daftar peran warna). `tests/shared/theme-tokens.test.ts` menghitung ulang pasangan penting langsung dari `tokens.css`, sehingga nilai yang bergeser menggagalkan tes. Komponen hanya boleh memakai token ini, bukan hex mentah (§6.2).

**Neutral Warm Base** (tidak dihitung ke batas 2-3 warna inti per R-29)

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-canvas` | `#F6F1EB` | Latar halaman, krem hangat anti-silau | Teks utama `14.11:1` |
| `--color-surface` | `#FFFFFF` | Kartu produk, panel keranjang, modal | Teks utama `15.85:1` |
| `--color-surface-receipt` | `#FBF8F4` | Permukaan gaya struk: panel rincian di modal, strip catatan, hover kartu menu | Garis kolom ketik `3.74:1` di atasnya |
| `--color-surface-subtle` | `#EDE5DC` | Isian lembut: chip biasa, tombol sekunder, track segmen, latar field pembuka modal | Teks sekunder `5.15:1` |
| `--color-surface-subtle-hover` | `#E3D8CC` | Hover isian lembut | Teks utama `11.29:1`, teks sekunder `4.57:1` |
| `--color-surface-active` | `#F7E4DA` | Tint terpilih: item navigasi aktif, kartu di keranjang, opsi terpilih, tombol + di kartu | `1.23:1` dengan putih, jadi tidak pernah menjadi satu-satunya penanda; teks utama `12.88:1`, teks sekunder `5.22:1` |

**Borders & Dividers**

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-border-input` | `#8C7D74` | Garis khusus `input`, `select`, `textarea`, dan field yang tampil sebagai kolom ketik | `3.96:1` di `#FFFFFF`, `3.53:1` di kanvas, `3.18:1` di isian lembut, `3.74:1` di `#FBF8F4` |
| `--color-border-divider` | `#E6DDD3` | Garis pemisah dekoratif non-interaktif antar baris dan blok | Dekoratif, tidak wajib kontras |

**Core: Tinta Cokelat Tua (Teks, Tombol Primer non-uang, Focus Ring, Scrim)**

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-text-primary` | `#2B201B` | Teks utama | `15.85:1` di putih, `14.11:1` di kanvas, `12.88:1` di tint terpilih |
| `--color-text-secondary` | `#6A5C54` | Teks sekunder dan metadata | `6.42:1` di putih, `5.72:1` di kanvas, `5.15:1` di isian lembut, `5.22:1` di tint terpilih |
| `--color-text-muted` | `#9A8B81` | Teks pucat, hanya untuk teks pelengkap di layar kasir (daftar pemakaian di bawah daftar peran warna) | `3.29:1` di putih, `2.93:1` di kanvas, `2.64:1` di isian lembut. Sengaja di bawah `4.5:1` |
| `--color-ink` | `#2B201B` | Tombol primer non-uang, filter atau toggle aktif non-kategori, toast gelap, border opsi terpilih | `12.88:1` di tint terpilih (lolos `≥ 3:1` sebagai penanda) |
| `--color-on-ink` | `#FFFFFF` | Teks di atas tinta | `15.85:1` |
| `--color-ink-hover` | `#47382F` | Hover tinta | `11.20:1` dengan putih |
| `--color-focus-ring` | `#2B201B` | Ring fokus keyboard `3px` | `15.85:1` di putih, `14.11:1` di kanvas |
| `--color-scrim-solid` | `#2B201B` | Latar solid badge `Sold out` di atas foto | `15.85:1` dengan putih |
| `--color-overlay` | `rgba(43, 32, 27, 0.5)` | Scrim modal dan drawer: tinta pada 50% | Dekoratif |

**Aksen Terarah (Terakota)**

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-accent` | `#A94A28` | Terakota, hanya untuk enam peran di bawah | `5.68:1` dengan putih, `5.06:1` di kanvas, `4.62:1` di tint, `4.56:1` di isian lembut |
| `--color-accent-pressed` | `#8C3B1F` | Aksen saat ditekan | `7.61:1` dengan putih |
| `--color-on-accent` | `#FFFFFF` | Teks di atas aksen | `5.68:1` |

**Semantic Status** (fungsional saja, selalu berpasangan dengan ikon dan teks)

| Token | Nilai | Peran | Kontras terukur |
|---|---|---|---|
| `--color-status-online-bg` | `#ECFDF5` | Latar status online, lunas, siap | Latar bagi `--color-status-online-text` |
| `--color-status-online-text` | `#065F46` | Teks status online, lunas, siap | `7.29:1` di `#ECFDF5` |
| `--color-status-online-dot` | `#047857` | Titik, border, dan ikon status hidup | `5.21:1` di `#ECFDF5`, `5.48:1` di `#FFFFFF` (lolos `≥ 3:1`) |
| `--color-destructive` | `#BE123C` | Crimson: aksi berbahaya, dengan label teks dan ikon sampah atau peringatan (dua pengecualian ikon-saja terdaftar di §5.3) | `6.29:1` dengan putih |
| `--color-destructive-bg` | `#FFF1F2` | Latar tombol bahaya | Latar bagi `--color-destructive-text` |
| `--color-destructive-bg-hover` | `#FFE4E6` | Hover tombol bahaya | Teks crimson `5.24:1` |
| `--color-destructive-text` | `#BE123C` | Teks bahaya | `5.72:1` di `#FFF1F2` |
| `--color-warning-bg` | `#FEF3C7` | Latar peringatan | Latar bagi `--color-warning-text` |
| `--color-warning-text` | `#92400E` | Teks peringatan | `6.37:1` di `#FEF3C7`, `6.31:1` di kanvas |
| `--color-warning-border` | `#92400E` | Garis penanda status peringatan | `7.09:1` di putih (lolos `≥ 3:1`) |

**Terakota hanya boleh dipakai untuk peran berikut**, dan tidak untuk yang lain:
1. Chip kategori yang aktif (isian penuh, teks putih).
2. Kartu menu yang ada di keranjang: ring 2px terakota dan badge jumlah. Latar tint boleh ditambahkan, tapi yang wajib adalah ring-nya.
3. Tombol + di kartu: latar tint, ikon terakota.
4. Item navigasi aktif (rail kasir, sidebar admin): latar tint, ikon dan label terakota, label tebal.
5. Tombol "momen uang" (varian `pay` sekarang): Pay, konfirmasi lunas, Add to cart/Checkout di menu QR tamu.
6. Tile metode bayar yang terpilih: ring 2px terakota dan latar tint.

Peran 3 berlaku di penanda + pada kartu menu kasir, peran 4 di rail kasir (dan `PosDrawer` di bawah `lg`) serta sidebar admin, dan peran 6 di tile metode bayar di keranjang. Ketiganya dibangun di Bagian 2a redesign.

**Tombol primer yang bukan aksi uang** (misalnya Start di KDS, Open shift, Save di admin) memakai tinta `--color-ink`.

**Crimson dan terakota luminansnya hampir sama (`1.11:1`).** Pembeda keduanya adalah rona warna, ikon, dan label. Karena itu setiap aksi berbahaya wajib berlabel teks dan memakai ikon tempat sampah atau peringatan. Hanya dua pengecualian terdaftar di §5.3 (hapus qty dan hapus-baris) yang boleh berupa ikon saja, dan keduanya tetap memakai ikon sampah, isian `--color-destructive-bg`, dan `aria-label`.

**Aturan turunan peran warna** (berlaku untuk setiap layar):
- Opsi terpilih selain pembayaran (varian, meja, opsi shift, opsi QR, pilihan refund, kupon terpasang) memakai border `2px` `--color-ink` ditambah tint `--color-surface-active`. Keadaan tidak terpilih memakai `border-2 border-transparent` dengan isian lembut agar tidak ada yang bergeser. Ring terakota hanya untuk kartu menu di keranjang (peran 2) dan tile metode bayar terpilih (peran 6).
- Checkbox dan radio memakai tinta (`accent-color: var(--color-ink)`).
- Hanya chip kategori menu yang aktif (kasir dan menu QR tamu) yang terakota; tab, filter, dan toggle aktif lainnya memakai tinta.
- Penanda lunas, siap, disajikan, dan online memakai `--color-status-online-*` (hijau status), tidak pernah terakota.
- Harga dan nominal memakai tinta tebal, bukan terakota.
- Status terpilih tidak pernah ditandai hanya dengan tint (`1.23:1` dengan putih); selalu ada ring, border, atau perubahan warna dan bobot teks.

**Teks pucat `--color-text-muted` (pengecualian kontras yang disengaja):** nilainya `#9A8B81`, dengan rasio `3.29:1` di putih, `2.93:1` di kanvas, dan `2.64:1` di isian lembut, jadi sengaja di bawah `4.5:1` atas keputusan pemilik (spesifikasi redesign §9 keputusan 8 dan 12). `tests/shared/theme-tokens.test.ts` mencatatnya sebagai pengecualian dan menjaga rasionya di kanvas tetap antara `2.5:1` dan `4.5:1`: batas bawah mencegahnya memucat tanpa sengaja, batas atas mencegahnya "diperbaiki" menjadi teks isi.
- **Boleh** dipakai hanya untuk teks pelengkap:
  - jumlah item (`4 items` di kepala keranjang, `· 8 items` di judul bagian katalog);
  - baris `Shift open` di bawah nama outlet (status `Shift closed` tetap `--color-warning-text`);
  - placeholder: `Search menu…`, `Coupon code`, serta kolom pelanggan dan meja yang masih kosong (`Name / queue no.`, `Choose table`);
  - keterangan kecil berupa waktu dan nomor.
- **Dilarang** untuk nama menu, harga, total, label tombol, tag `Iced` / `Hot`, dan ringkasan varian di baris keranjang. Ringkasan varian adalah tempat kasir memeriksa pilihan bawaan, jadi tetap `--color-text-secondary` (`#6A5C54`).
- **Hanya di file layar kasir** (`src/client/features/pos/`). Admin, KDS, dan menu QR tamu tidak memakainya; `tests/shared/theme-guard.test.ts` menggagalkan pemakaian di file lain.

### 5.2 Tipografi (`rem` Fluid untuk 200% Zoom Reflow)

- Font utama: `'Plus Jakarta Sans Variable', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif`.
- Font struk/SKU: `'IBM Plex Mono', ui-monospace, monospace` (hanya untuk pratinjau struk thermal, SKU bahan baku, dan kode transaksi `#OFF-001` / `#QR-042`).
- Seluruh nominal Rupiah, kuantitas, pajak, subtotal, dan timer KDS memakai `font-variant-numeric: tabular-nums`.
- Gunakan satuan `rem` (`1rem = 16px` root) tanpa wadah teks `overflow: hidden` berketinggian tetap agar lolos pembesaran **200% zoom** (WCAG 1.4.4, R-35).

| Peran | Ukuran (`rem` / `px`) | Weight | Penggunaan |
|---|---|---|---|
| Total | `1.375rem` (`22px`) | `800` | Nominal `Total` di keranjang dan kembalian |
| Judul modal | `1.125rem` (`18px`) | `700` | Judul modal |
| Tombol Pay | `1.0625rem` sampai `1.125rem` (`17px` sampai `18px`) | `700` | Tombol `Pay • Rp...` |
| Judul outlet | `1.0625rem` (`17px`) | `700` | Nama outlet di header |
| Judul bagian | `1rem` (`16px`) | `700` | Judul bagian dan nomor pesanan; jumlah di sebelahnya `0.8125rem` (`13px`) / `500` berwarna `--color-text-muted` (teks pucat, §5.1) |
| Harga di kartu | `0.9375rem` (`15px`) | `700` | Harga di kartu katalog dan subtotal baris keranjang, berwarna tinta (bukan terakota) |
| Nama menu di kartu | `0.875rem` (`14px`) | `600` | Kartu katalog, maksimal 2 baris |
| Nama item di keranjang | `0.875rem` (`14px`) | `600` | Baris keranjang |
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
| `--radius-thumb` | `10px` | Thumbnail item di keranjang |
| `--radius-md` | `12px` | Kontrol dan kolom ketik: tombol, input pencarian, tombol bayar |
| `--radius-lg` | `16px` | Kartu, modal, bottom sheet, panel drawer |
| `--radius-pill` | `9999px` | Chip, stepper, badge jumlah, pill status |

Alasan: bentuk membedakan jenis elemen, sehingga tidak semuanya berupa kapsul seragam (R-11); pill hanya untuk chip, stepper, dan badge.

**Elevasi (4 level)**

| Level | Token | Nilai | Dipakai untuk | Alasan |
|---|---|---|---|---|
| Kartu | `--shadow-card` | `0 1px 2px rgba(43,32,27,.06), 0 4px 14px rgba(43,32,27,.05)` | Kartu menu, kartu admin, kartu login dan buka shift | Memisahkan kartu dari kanvas tanpa garis |
| Terangkat | `--shadow-raised` | `0 1px 3px rgba(43,32,27,.12)` | Segmen aktif, tombol stepper | Menandai elemen yang aktif atau bisa ditekan |
| Sticky | `--shadow-sticky` | `0 -2px 8px rgba(43, 32, 27, 0.08)` | Footer sticky keranjang dan menu QR | Memisahkan footer tetap dari isi yang bergulir di bawahnya |
| Modal | `--shadow-modal` | `0 12px 32px rgba(43, 32, 27, 0.18)` | Modal, laci, menu popover, toast | Memisahkan lapisan yang melayang di atas halaman dari isi di belakangnya |

**Aturan garis dan pengecualiannya**
- Garis kontrol (`--color-border-input`) hanya untuk `input`, `select`, `textarea`, dan field yang tampil sebagai kolom ketik (termasuk titik PIN dan layar angka qty di numpad). Tombol, chip, kartu, tab, stepper, dan tile tidak bergaris.
- Pemisah dekoratif (`--color-border-divider`) boleh dipakai antar baris dan blok, serta sebagai bingkai panel modal dan menu popover; ia bukan batas kontrol.
- Kotak status yang bukan kontrol (pesan galat, peringatan, sukses) boleh memakai garis berwarna status (`--color-destructive`, `--color-warning-border`, `--color-status-online-dot`).
- Tombol ikon koneksi saat offline (atau saat antrean menunggu sinkronisasi) di bar atas kasir dan tile meja `Occupied` mempertahankan border `--color-warning-border` sebagai penanda status.
- Field meja `Choose table` saat Dine in tanpa meja dan keranjang terisi: field bergaya kolom ketik (`data-input-field`) berganti ke border `1px` `--color-warning-border` di atas `--color-warning-bg`, dengan teks `--color-warning-text` dan ikon peringatan, sebagai penanda langkah wajib. Ia tetap kontrol yang membuka modal, bukan kotak status.
- Field `Coupon code` saat kupon terpasang tetapi di bawah minimal belanja: sama dengan field meja, border `1px` `--color-warning-border` di atas `--color-warning-bg` dengan teks `--color-warning-text`. Strip `role="status"` di bawahnya adalah kotak status dengan border `1px` `--color-warning-border`.
- Tag dan pill non-interaktif boleh memakai border `--color-border-divider` karena bukan kontrol: tag `Available` di tabel menu `MenuRecipePage` dan kotak logo di halaman login.
- Opsi terpilih memakai border `2px` tinta; hanya kartu menu di keranjang dan tile metode bayar terpilih yang memakai ring terakota (aturan turunan di §5.1).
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

Warna ring fokus adalah `--color-focus-ring` (`#2B201B`, `15.85:1` di putih dan `14.11:1` di kanvas) di semua layar.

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
2. Menampilkan foto di baris keranjang yang lebih besar dari thumbnail `48×48px`, atau membiarkan slot thumbnail kosong atau berisi gambar rusak saat foto tidak ada (wajib ikon stasiun). Foto besar membuat hanya sedikit item yang terlihat (`AUD-06`).
3. Memakai tombol panah `< >` untuk menggeser tab kategori di layar sentuh (`AUD-10`).
4. Membiarkan slot teks tanpa wadah seperti `Open Item` melayang di grid produk (`AUD-05`).
5. Membedakan status Online/Offline, status meja, atau error hanya dengan warna tanpa ikon dan label teks (C-4).
6. Menggunakan emoji di heading, label tombol, badge, atau ikon navigasi produksi (R-04).
7. Menggunakan target sentuh `< 48dp` di tablet kasir atau ukuran teks `< 13px` untuk teks operasional (R-03). Pengecualian `12px` yang disetujui di spesifikasi redesign (batas bawah teks meta, §5.2): label item rail, label tile metode bayar, tag `Iced` / `Hot` di kartu menu, dan chip catatan `Note: ...` di baris keranjang. Semuanya berwarna tinta atau `--color-text-secondary` (item rail aktif terakota, `Sign out` crimson), tidak pernah `--color-text-muted`.
8. Menggunakan teks abu-abu tipis atau border kontrol di bawah rasio kontras WCAG AA (`4.5:1` teks, `3.0:1` non-teks) tanpa pasangan terdaftar di `tests/shared/theme-tokens.test.ts` (R-25). Satu-satunya pengecualian adalah `--color-text-muted`, dengan daftar pemakaian dan larangan di §5.1.
9. Memasang `outline: none` tanpa `:focus-visible`, atau memakai `<div onClick>` sebagai tombol (R-32, R-39).
10. Menampilkan angka statistik fiktif, aktivitas palsu, atau logo kafe karangan di antarmuka produksi (R-17, R-23, R-38).
11. Memberi garis pada tombol, chip, kartu, tab, stepper, atau tile. Garis kontrol hanya untuk `input`, `select`, `textarea`, dan field yang tampil sebagai kolom ketik; pengecualian yang diizinkan terdaftar di §5.3.
12. Memakai terakota di luar enam peran di §5.1, termasuk untuk harga, ikon dekoratif, link, penanda lunas atau siap, checkbox, radio, atau opsi terpilih selain kartu di keranjang dan tile metode bayar.
13. Menulis warna mentah di komponen, baik hex (kelas Tailwind `[#...]`, atribut `style`, atau konstanta warna) maupun kelas warna bernama Tailwind (`bg-white`, `text-stone-500`). Semua warna lewat token `--color-*`; pengecualiannya hanya CSS khusus cetak yang berdiri sendiri (stiker QR meja dan struk cetak peramban) dan putih literal pada pratinjau QR (§5.3). `tests/shared/theme-guard.test.ts` menegakkannya.
14. Menandai status terpilih hanya dengan tint `--color-surface-active` (`1.23:1` dengan putih). Setiap opsi terpilih wajib membawa penanda lain: ring atau border `2px`, atau perubahan warna dan bobot teks.
15. Memakai teks pucat `--color-text-muted` untuk nama menu, harga, total, label tombol, tag `Iced` / `Hot`, atau ringkasan varian di baris keranjang, atau memakainya di luar layar kasir (admin, KDS, menu QR tamu). Ringkasan varian tetap `--color-text-secondary`.

---

## 7. Checklist Verifikasi Pra-Rilis

Sebelum antarmuka `POS01` dinyatakan siap dipakai di meja kasir, verifikasi seluruh poin berikut:

- [ ] **12 Poin Audit (`AUD-01` s/d `AUD-12`):** lolos uji langsung pada tablet Android fisik dalam Lock Task Kiosk Mode.
- [ ] **Uji Jam Sibuk (30 Detik):** kasir memilih meja, memasukkan 6 item (termasuk 1 menu bervarian dan catatan), memakai kupon, dan menyelesaikan pembayaran tunai dalam `< 25 detik` tanpa keyboard virtual menghalangi layar.
- [ ] **Kontras Terukur (`theme-tokens.test.ts`):** seluruh pasangan warna teks (`≥ 4.5:1`), penanda kontrol dan status (`≥ 3.0:1`), dan teks di atas foto (`scrim solid`) lolos WCAG 2.2 AA; pasangan baru wajib ditambahkan ke tes.
- [ ] **Keyboard & Semantik (R-32, R-39):** seluruh layar dapat dioperasikan dengan `Tab`, `Enter`, `Space`, dan `Escape`; `cursor: pointer` aktif di seluruh kontrol; tidak ada `<div onClick>`.
- [ ] **UI States Lengkap (R-27):** empty, loading, dan error state tersedia pada katalog, keranjang, antrean QR, KDS, menu pelanggan, dan laporan admin dengan penyebab dan aksi lanjutan yang jelas.
- [ ] **Zoom & Mobile Keyboard (R-03, R-35):** halaman web QR menu dan admin lolos pembesaran 200% tanpa teks terpotong atau scroll horizontal, dan keyboard HP tidak menutupi input aktif.
- [ ] **Performa Media (R-40):** seluruh `<img>` memiliki `width`/`height` + `aspect-ratio: 4 / 3`, gambar di atas lipatan memakai `fetchpriority="high"`, banner offline tidak menggeser posisi tombol kasir, dan tidak ada metrik performa yang diklaim tanpa pengukuran nyata.
- [ ] **Bahasa & Kebersihan Copy (R-02, R-15, R-16):** 100% Bahasa Inggris konsisten pada teks UI (format tanggal/angka tetap `id-ID`), nol em dash pada teks UI, nol emoji dekoratif, dan semua CTA spesifik terhadap aksinya.
- [ ] **Token & Guard Tema:** `tests/shared/theme-tokens.test.ts` dan `tests/shared/theme-guard.test.ts` hijau: nilai token sesuai §5.1, nol nama token lama, dan nol hex mentah atau kelas warna bernama Tailwind di komponen selain CSS cetak dan pratinjau QR.
- [ ] **Screenshot Palet:** screenshot palet di lima kelompok layar (kasir `/pos` di `1280×800` dan `1920×865`, admin `/admin`, KDS `/kds`, menu QR tamu `/m/:tableCode` di `360px` dan `390px`, dan login) menunjukkan palet Terracotta & Cream tanpa overflow horizontal.
- [ ] **Kartu Terlihat di Kasir (`1280×800`):** minimal 8 kartu menu terlihat penuh tanpa gulir (dua baris empat kolom, kartu pertama sekitar `y=192`) dengan kolom grid foto minimal `176px`, dan tag `Iced` / `Hot` terbaca penuh di `1920×865` (sekitar tujuh kolom).
- [ ] **Target Sentuh `48px` di Kasir:** item rail (`56px`), tombol bar atas, chip kategori, kartu menu, field pelanggan dan kupon, tombol ✎, stepper keranjang, tile metode bayar (`56px`), dan item menu popover diukur `≥ 48px`.
- [ ] **Tag Suhu di Kartu Menu:** `Dingin` atau `Iced` tampil `Iced`, `Panas` atau `Hot` tampil `Hot`, opsi bawaan lain tampil apa adanya, dan menu tanpa grup `Suhu` / `Temperature` tanpa tag. Tag sebaris dengan harga (tidak menambah tinggi kartu) dan berteks tinta, bukan teks pucat.
- [ ] **Menu Favorit di Kasir:** setiap kartu (juga menu habis, grid foto dan ringkas) punya bintang saudara tombol kartu dengan area `48×48px` dan nama `Add [menu] to favorites` / `Remove [menu] from favorites`; mengetuk atau menahan bintang tidak menambah menu dan tidak membuka modal. Chip `Favorites` pertama di deret dan hanya tampil bila ada favorit; memilihnya menampilkan favorit saja dengan judul `Favorites · N items`, melepas favorit terakhir mengembalikan ke `All menus`. Daftar tersimpan per outlet di server (tablet lain melihat daftar yang sama), gagal simpan mengembalikan bintang dengan toast `Could not update favorites. Try again.`, dan offline bintang `disabled` dengan `title` `Favorites need a connection`. Di `1280×800` tetap empat kolom dan minimal 8 kartu terlihat penuh.
- [ ] **Teks Petunjuk Keranjang Kosong:** keranjang kosong menampilkan persis `The cart is empty. Tap a menu item to add it, or press and hold to choose options.`, karena tekan lama tidak terlihat dan hanya teks ini yang memberitahunya.
