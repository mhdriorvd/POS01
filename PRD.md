# POS01: Product Requirements Document (`PRD.md`)

> Versi: 1.2 (Final, telah diselaraskan dengan `design.md` dan standar Anti-Slop UI, Human Accessibility, serta Copywriting).
> Acuan Desain: [design.md](./design.md).
> Skala Proyek: Proyek penuh dengan 4 antarmuka terintegrasi (POS Tablet Kasir Android, Web QR Menu Pelanggan, KDS Bar/Dapur, dan Back-Office Admin dengan Inventory Bahan Baku, Sub-Resep, Combo, serta HPP).
> Pendekatan Arsitektur Terpilih: Pendekatan A (Full-Stack Web App + PWA + Android Native Wrapper wajib di Fase 1 untuk Lock Task Kiosk Mode dan cetak thermal Bluetooth otomatis tanpa dialog).

---

## 1. Latar Belakang, Tujuan, dan Batasan Lingkup

### 1.1 Masalah yang Ingin Diselesaikan
Operasional kafe harian menghadapi tiga hambatan yang saling terkait. Pertama, banyak aplikasi kasir tablet memisahkan posisi nominal total dari tombol bayar, memakai kontras rendah yang sulit dibaca di bawah lampu kafe, menyediakan tombol terlalu kecil, dan membiarkan taskbar Android muncul tepat di bawah tombol checkout (seluruh temuan audit dan perbaikannya tercatat di `design.md` sebagai `AUD-01` hingga `AUD-12`). Kedua, tamu yang duduk di meja harus kembali mengantre di meja kasir setiap kali ingin memesan atau menambah minuman saat jam sibuk. Ketiga, pemilik kafe sulit mengukur kebocoran stok bahan mentah, bahan racikan sendiri (seperti sirup gula aren), serta margin bersih pesanan ojol bila pemotongan resep dan pencatatan harga ojol tidak menyatu dengan transaksi kasir.

### 1.2 Tujuan Utama (*Goals*)
- **G1 (Kasir cepat dengan alur Pay-First):** kasir pada 1 tablet Android menyelesaikan transaksi 6 item (termasuk varian, menu paket, dan pembayaran) dalam `< 25 detik` dengan kepatuhan penuh terhadap `design.md`, berjalan di Android Kiosk Mode, dan mencetak struk Bluetooth tanpa dialog browser.
- **G2 (Pemesanan mandiri lewat QR meja, Prepaid):** tamu memindai stiker QR permanen di meja, memilih menu di browser HP tanpa memasang aplikasi, membayar lebih dulu, lalu memantau progres pesanan di layar yang sama.
- **G3 (Sinkronisasi Bar dan Dapur secara Hybrid):** setiap pesanan lunas (termasuk pemecahan Menu Paket/Combo lintas stasiun) langsung muncul di KDS stasiun `Bar Minuman` dan `Dapur Makanan` sekaligus mencetak tiket thermal Bluetooth cadangan.
- **G4 (Stok bahan baku, sub-resep, dan HPP terukur):** setiap transaksi lunas otomatis memotong stok bahan mentah dan bahan setengah jadi sesuai resep menu, varian, atau paket, menghitung HPP serta laba kotor (termasuk pemisahan harga dan komisi ojol), dan menandai menu atau varian menjadi `Habis` bila stok tidak cukup.
- **G5 (Kasir tetap jalan saat internet putus):** transaksi kasir baru (`Tunai`, `EDC`, `Settlement Ojol`) beserta cetak struk Bluetooth lokal tetap berjalan saat koneksi internet terputus, lalu tersinkronisasi otomatis tanpa duplikasi saat koneksi kembali aktif.

### 1.3 Di Luar Lingkup Fase 1 (*Non-Goals*)
- Integrasi langsung *payment gateway* otomatis (Midtrans atau Xendit). Fase 1 membangun kontrak *Payment Provider Adapter* beserta QRIS Statis (konfirmasi 1-tap kasir) dan mode simulasi, lalu integrasi *live* masuk Fase 2.
- Operasional banyak cabang aktif (*multi-outlet*). Struktur tabel sejak Fase 1 tetap menyimpan `outlet_id` untuk kesiapan Fase 2, tetapi antarmuka Fase 1 difokuskan untuk 1 outlet dengan 1 tablet kasir Android aktif.
- *Open bill* (bayar belakangan) dan pisah tagihan per item. Seluruh transaksi di kasir maupun QR meja menggunakan alur bayar di depan (*Pay-First*).
- Integrasi API langsung ke GoFood, GrabFood, dan ShopeeFood. Di Fase 1 kasir mencatat order ojol secara manual pada tab `Antar` dengan harga jual dan settlement terpisah.
- Refund parsial per item (Fase 1 memakai pembatalan satu struk penuh), pembukuan neraca/jurnal penuh, penggajian staf, dan sistem poin member bertingkat.

### 1.4 Kondisi Gagal yang Harus Dihindari (*Anti-Goals*)
- Melanggar salah satu dari 10 larangan pada `design.md` bagian 6.2 (posisi total terpisah dari tombol bayar, foto thumbnail di keranjang, target sentuh `< 48dp`, kontras di bawah WCAG 2.2 AA, emoji sebagai ikon, atau campuran bahasa Inggris dan Indonesia).
- Munculnya dialog cetak browser di layar kasir saat jam ramai, atau kasir keluar ke homescreen Android karena Kiosk Mode tidak aktif.
- Tamu terlanjur mentransfer pembayaran QRIS untuk menu yang bahannya habis tanpa pengecekan stok di server sebelum layar bayar, atau stok dan kas shift meleset setelah pembatalan transaksi maupun sinkronisasi offline.
- Pendapatan ojol dan potongan komisinya tercampur ke dalam kas laci tunai atau catatan transfer bank harian.
- Halaman admin menampilkan angka statistik fiktif, umpan aktivitas palsu, atau kontrol tombol yang tidak melakukan apa pun (R-17, R-26, R-38).

---

## 2. Pendekatan Arsitektur dan Spesifikasi Hardware

### 2.1 Perbandingan Tiga Pendekatan

| Pendekatan | Ringkasan | Trade-off Utama |
|---|---|---|
| **A: Full-Stack Web App + PWA + Android Native Wrapper (Dipilih)** | Satu proyek web melayani 4 rute (`/pos`, `/m/:tableCode`, `/kds`, `/admin`) dengan satu Design System (`design.md`), IndexedDB untuk antrean offline kasir, serta Android Wrapper (Capacitor atau Android Shell) wajib di Fase 1 untuk Lock Task Kiosk Mode dan cetak silent ESC/POS Bluetooth. | Paling cepat dibangun karena satu basis kode dan satu Design System untuk 4 antarmuka. Tetap memenuhi kebutuhan hardware Android Kiosk dan Bluetooth silent print lewat wrapper ringan tanpa menggandakan kode UI. |
| **B: Native Tablet (Flutter) + Web Terpisah** | Kasir dan KDS dibangun di Flutter, sedangkan QR menu pelanggan dan Admin di Web terpisah. | Akses hardware native kuat, tetapi tim harus membangun dan memelihara dua basis kode UI yang berbeda. |
| **C: Local-First Server di Kafe (Mini PC + Cloud Sync)** | Server lokal di kafe menangani transaksi, KDS, dan printer LAN sebelum sinkron ke cloud. | KDS tetap aktif saat internet mati total, namun menambah biaya perangkat server lokal dan kerumitan sinkronisasi untuk skala 1 outlet. |

### 2.2 Konfigurasi Perangkat Fisik Kafe (Wajib Fase 1)
- **Kasir:** 1 tablet Android landscape (10 hingga 11 inci) berjalan di dalam Android Native Wrapper dengan Android Lock Task Kiosk Mode aktif (`AUD-02`), layar tetap menyala (`KEEP_SCREEN_ON`), dan cetak langsung ESC/POS Bluetooth Classic SPP tanpa dialog browser.
- **KDS Bar dan Dapur:** tablet atau monitor di area bar minuman dan dapur makanan yang membuka `/kds` dalam mode layar penuh.
- **Printer Thermal Bluetooth (58mm atau 80mm untuk Kasir, Bar, dan Dapur):**
  - Printer kasir terpasang langsung lewat Bluetooth ke tablet kasir Android untuk cetak struk otomatis.
  - Printer cadangan Bar dan Dapur yang terhubung Bluetooth dapat menggunakan dua jalur sesuai tata ruang kafe: (1) jika jarak masih `≤ 10 meter` tanpa sekat tebal, tablet kasir Android mengirim antrean cetak berurutan ke MAC address printer Bar dan Dapur; (2) jika di luar jangkauan Bluetooth kasir, tablet KDS Android di Bar/Dapur menjalankan wrapper yang sama sebagai *local Bluetooth print relay* untuk printer di dekatnya.

### 2.3 Komponen Teknis Inti (Pendekatan A)
1. **Satu Basis Kode Web/PWA:** seluruh 4 modul memakai token warna, tipografi, aksesibilitas (`cursor: pointer`, `:focus-visible`, landmark HTML, 200% zoom reflow), dan komponen yang didefinisikan di `design.md`.
2. **Android Kiosk & Print Shell (Wajib Fase 1):** membungkus `/pos` (dan opsional `/kds`) dengan jembatan native untuk Lock Task Mode, manajemen pairing MAC address printer Bluetooth, dan pengiriman byte ESC/POS tanpa dialog.
3. **Kanal Real-Time (WebSocket atau SSE):** mengirimkan pembaruan pesanan QR masuk, tiket KDS Bar/Dapur, status pelacakan di HP tamu, dan status `Habis` dalam target `< 2 detik`.
4. **Offline Outbox Engine (Khusus `/pos`):** menyimpan katalog, harga per channel, kupon, dan antrean transaksi kasir offline di IndexedDB dengan UUID `offline_client_id` untuk sinkronisasi FIFO yang idempoten.
5. **Payment Provider Adapter:** antarmuka seragam (`createPayment`, `confirmManual`, `handleWebhook`, `getStatus`) dengan implementasi Fase 1 (`ManualQrisProvider` dan `MockPaymentProvider`) serta kesiapan colok Fase 2 (`MidtransProvider` atau `XenditProvider`).

---

## 3. Peran Pengguna dan Hak Akses (*RBAC*)

| Peran | Antarmuka | Hak Akses Utama | Batasan |
|---|---|---|---|
| **Owner / Admin** | `/admin`, `/pos`, `/kds` | Akses penuh untuk menu, varian, paket combo, bahan mentah, sub-resep dan produksi batch, resep (BOM), stok masuk, stok opname, harga channel ojol, meja dan QR, kupon, laporan omzet/komisi/HPP, pengaturan pajak/service/QRIS/printer, serta pemilik PIN Otorisasi. | Tidak ada. |
| **Kasir** | `/pos` (dan baca `/kds` opsional) | Buka/tutup shift, transaksi kasir (*Pay-First*), simpan/lanjutkan draf sementara, 1-tap konfirmasi bayar QR meja, cetak ulang struk, ubah status meja, dan override manual status `Habis`. | Tidak dapat melihat HPP/laba kotor atau mengubah resep dan opname. Aksi `Void/Refund` transaksi lunas serta diskon manual bebas memerlukan PIN Owner/Supervisor *(usulan kami)*. |
| **Barista / Dapur** | `/kds` | Melihat antrean tiket sesuai stasiun (`Bar`, `Dapur`, atau `Semua`), mengubah status tiket (`Antre`, `Diproses`, `Siap`), membatalkan klik terakhir (*Undo*), serta membaca varian, paket combo, dan catatan tamu. | Tidak memiliki akses kas, pembayaran, atau laporan keuangan. |
| **Pelanggan (Anonim)** | `/m/:tableCode` | Memindai QR meja tanpa login, melihat katalog dan status stok, memilih varian/combo/catatan, checkout *Prepaid*, memantau progres pesanan di HP, dan membuka e-struk. | Hanya dapat memesan untuk meja yang dipindai. Harga, kupon, dan kecukupan stok selalu dihitung ulang di server. |

---

## 4. Kebutuhan Fungsional Detail

### 4.1 Modul 1: Layar Kasir Tablet Android (`/pos`)

Antarmuka `/pos` wajib mematuhi seluruh ketentuan di `design.md` (`AUD-01` hingga `AUD-12`, palet Warm Paper + Espresso Ink + 1 aksen Emerald, target sentuh `≥ 48×48dp`, safe-area bawah `≥ 20px`, 3 state UI lengkap, dan 100% Bahasa Indonesia).

1. **Alur Utama Pay-First:**
   - Baik pesanan yang diinput kasir (`Makan di Tempat`, `Bungkus`, `Antar`) maupun pesanan QR meja baru memotong stok bahan baku dan mengirim tiket ke KDS Bar/Dapur setelah status transaksi mencapai `PAID`.
   - Tombol `Simpan` di kasir berfungsi khusus sebagai *Hold Cart* (menahan draf sementara di kasir bila pelanggan masih memilih menu). Draf tersebut tidak dikirim ke KDS, tidak memotong stok, dan dapat dilanjutkan atau dihapus dari daftar `Draf tersimpan`.
2. **Katalog, Harga per Channel, dan Bar Konteks Dinamis:**
   - Header kiri memuat tombol drawer (`≡`), identitas outlet (`[LOGO KAFE]` atau nama teks outlet hingga berkas logo resmi tersedia, R-23), nama kasir aktif + tombol `Ganti kasir` (PIN), pill status koneksi (`Online` atau `Offline (X antrean)`), dan tombol `QR Masuk` dengan penghitung antrean serta suara notifikasi lembut yang bisa dibisukan.
   - Bar utilitas memuat kolom pencarian permanen (mendukung ketik cepat dan scan barcode USB/Bluetooth), tombol `+ Item custom`, tombol ganti kepadatan grid (4 kolom foto vs 5 kolom ringkas), dan deretan kategori yang dapat digeser horizontal tanpa panah `< >`.
   - Pilihan tipe pesanan di panel kanan mengubah harga dan aturan layanan otomatis:
     - `Makan di Tempat`: menampilkan tombol `Pilih meja` dan opsional `Pelanggan`, memakai Harga Normal, dan mengaktifkan Service Charge (sesuai pengaturan).
     - `Bungkus`: menampilkan opsional `Nama / Antrean` (nomor antrean dibuat otomatis), memakai Harga Normal, dan menonaktifkan Service Charge secara default.
     - `Antar`: menampilkan pemilih channel (`GoFood`, `GrabFood`, `ShopeeFood`, `Kurir Kafe`) dan nomor order eksternal. Memilih salah satu channel ojol otomatis mengganti seluruh harga katalog serta keranjang ke **Harga Khusus Channel Ojol** tersebut dan menonaktifkan Service Charge secara default.
3. **Panel Pesanan QR Masuk dan Verifikasi Bayar (Fase 1 Prepaid):**
   - Dibuka lewat tombol `QR Masuk` sebagai *slide-over panel* (tutup via tombol tutup atau `Escape`) tanpa mengganggu keranjang kasir yang sedang aktif.
   - Tab `Menunggu verifikasi`: menampilkan nomor order (`#QR-042`), meja, daftar item/varian/combo, nominal pas, foto bukti bayar (bila diunggah tamu), waktu tunggu (kedaluwarsa otomatis 15 menit *(usulan kami)*), dan 2 tombol besar (`≥ 48dp`, jarak `≥ 12dp`):
     - `Konfirmasi lunas`: server memeriksa ulang kecukupan stok bahan baku. Jika stok cukup, sistem memotong stok secara atomik, memecah tiket ke KDS Bar/Dapur, mencetak struk/tiket Bluetooth, mengubah status meja menjadi `Terisi`, dan memperbarui layar pelacakan tamu. Jika stok sistem sudah `0` tepat saat kasir hendak konfirmasi, muncul dialog dengan dua pilihan jelas: `Tetap konfirmasi (izinkan stok minus)` (jika bahan fisik masih tersedia di bar) atau `Tolak dan refund manual` *(usulan kami)*.
     - `Tolak pesanan`: kasir wajib memilih alasan singkat (`Pembayaran belum masuk`, `Stok mendadak habis`, `Permintaan tamu`) yang langsung dikirim ke layar HP tamu.
   - Tab `Meja aktif`: menampilkan status progres KDS tiap meja terisi dan tombol `Kosongkan meja` saat tamu selesai.
4. **Checkout dan Pembayaran Kasir:**
   - Metode yang tersedia: `Tunai` (tombol nominal cepat otomatis: `Uang pas` + 3 pecahan di atas total + numpad `56×56dp` + tampilan Kembalian besar), `QRIS Statis`, `Kartu Debit/Kredit` (opsional 4 digit/ref EDC), `Transfer`, `Settlement Platform / Ojol` (`GoFood Payout`, `GrabFood Payout`, `ShopeeFood Payout`, terpilih otomatis saat channel ojol aktif dan tidak masuk saldo laci tunai maupun transfer bank), serta `Bayar terpisah` (gabungan maksimal 2 metode pembayaran dalam satu struk).
   - Setelah lunas, struk thermal Bluetooth langsung tercetak tanpa dialog browser; layar konfirmasi menampilkan Kembalian besar, tombol `Cetak ulang struk`, dan tombol `Pesanan baru`.
5. **Shift Kasir (1 Shift Laci Aktif per Outlet):**
   - Kasir wajib menjalankan `Buka shift` (input modal awal laci) sebelum menerima transaksi harian.
   - Karena outlet memakai 1 tablet kasir Android, hanya ada 1 shift laci aktif pada satu waktu. `Ganti kasir` (PIN) mencatat `cashier_id` aktual di tiap transaksi tanpa memaksa tutup laci, atau kasir dapat melakukan `Tutup shift` penuh saat serah terima laci *(usulan kami)*.
   - Mendukung pencatatan `Kas masuk` dan `Kas keluar` selama shift (wajib keterangan), lalu saat `Tutup shift` kasir memasukkan jumlah uang fisik di laci agar sistem menghitung ekspektasi kas (`Modal awal + Penjualan tunai + Kas masuk - Kas keluar - Refund tunai`), mencatat selisih, mengunci shift, dan mencetak ringkasan shift.
6. **Void dan Refund Transaksi (Full-Order, Mendukung Lintas Shift):**
   - Fase 1 mendukung pembatalan satu struk penuh (`Full-Order Void/Refund`) *(usulan kami)*.
   - Memerlukan PIN Owner/Supervisor, alasan pembatalan, dan pilihan wajib: `Apakah pesanan sudah dibuat?` Jika belum dibuat, stok bahan baku dan sub-resep dikembalikan ke kartu stok (`RESTOCK`). Jika sudah terlanjur dibuat, stok tidak dikembalikan dan dicatat sebagai `WASTE`.
   - Refund dicatat di tabel `refunds` terpisah (`refund_shift_id`, `refund_method`, `refunded_at`) sehingga laporan shift atau hari yang sudah tutup tetap tidak berubah (*immutable*), dan refund tunai atas transaksi QRIS mengurangi ekspektasi kas pada shift yang sedang berjalan *(usulan kami)*.
7. **Batasan Mode Offline Kasir *(usulan kami)*:**
   - Saat internet terputus di tengah shift yang sedang terbuka, `/pos` tetap melayani transaksi kasir baru (`Tunai`, `EDC`, `Settlement Ojol`) dan cetak struk Bluetooth lokal.
   - Transaksi offline memakai prefiks nomor `#OFF-001` ditambah UUID `offline_client_id` agar sinkronisasi FIFO saat online tidak pernah menduplikasi transaksi atau membenturkan nomor struk.
   - Aksi yang memerlukan verifikasi server (`Buka/Tutup shift`, `Kas masuk/keluar`, `Void/Refund`, `Verifikasi QR masuk`, dan order QR baru dari HP tamu) dinonaktifkan sementara dengan pesan status yang menjelaskan penyebabnya.

---

### 4.2 Modul 2: Web QR Code Menu Pelanggan (`/m/:tableCode`)

Antarmuka mobile-first yang ringan, mematuhi kontras WCAG 2.2 AA, target sentuh minimal `44px`, 200% zoom reflow tanpa `user-scalable=no`, scroll-into-view saat keyboard HP muncul, dan 100% Bahasa Indonesia sesuai `design.md`.

1. **Akses Tanpa Login dan Penanda Meja:**
   - Tamu memindai stiker QR permanen di meja (misal `/m/meja-04`). Header menampilkan nama kafe (atau `[LOGO KAFE]`), status buka/tutup, dan label jelas `Meja 04`.
   - Jika shift kasir belum dibuka, menu tampil dalam mode baca-saja dengan pesan: `Kafe belum buka. Anda tetap bisa melihat daftar menu di bawah.`
2. **Katalog Mobile, Menu Paket/Combo, dan Varian:**
   - Selalu memakai Harga Normal (`Makan di Tempat`) serta aturan Service Charge dan PB1 untuk `Makan di Tempat`.
   - Mendukung menu reguler (varian wajib/opsional + preset catatan cepat 1-tap seperti `Less Sugar`, `Less Ice`, `Extra Hot`) dan Menu Paket/Combo (memilih varian masing-masing komponen di dalam satu *Bottom Sheet* bertahap).
   - Menu atau varian yang stok bahannya tidak mencukupi otomatis menampilkan label `Habis` (dengan scrim solid gelap di atas foto) dan tidak dapat dipilih.
3. **Validasi Stok Real-Time dan Layar Bayar Prepaid:**
   - Saat tamu mengetuk `Lanjut bayar`, server menghitung ulang harga, kupon, pajak, dan memeriksa akumulasi stok bahan baku serta sub-resep seluruh isi keranjang (termasuk lintas item/combo yang berbagi bahan sama). Jika bahan tidak cukup, checkout ditolak dengan pesan spesifik tanpa menghapus isi keranjang.
   - Tidak ada penguncian stok sementara sebelum bayar agar scan anonim tidak menahan persediaan kafe *(usulan kami)*.
   - **Fase 1 (QRIS Statis):** menampilkan nomor order (`#QR-042`), gambar QRIS Statis kafe + tombol `Simpan gambar QR`, nominal total pas + tombol `Salin nominal`, unggah foto bukti bayar opsional, tombol `Saya sudah bayar`, serta mode simulasi bayar yang dapat diaktifkan saat pengujian.
   - **Fase 2 (Otomatis):** *Payment Adapter* menampilkan QRIS dinamis atau tautan bayar Midtrans/Xendit dan mengonfirmasi status lunas melalui *webhook*.
4. **Pelacak Status Real-Time dan Pesan Tambahan:**
   - ID pesanan aktif tersimpan di `localStorage` perangkat tamu agar tidak hilang saat halaman dimuat ulang.
   - Menampilkan tahapan: `Menunggu verifikasi bayar` (Fase 1), `Pesanan diterima (Antre)`, `Sedang dibuat` (menampilkan progres terpisah untuk stasiun `Bar Minuman` dan `Dapur Makanan` bila ada), hingga `Siap diantar / Selesai`.
   - Jika ditolak kasir, layar menampilkan alasan penolakan beserta tombol `Pesan ulang`.
   - Menyediakan tombol `Pesan tambahan` (membuat transaksi *Prepaid* baru untuk meja yang sama) dan `Lihat e-struk`.

---

### 4.3 Modul 3: Kitchen Display System (`/kds`) dan Printer Thermal Bluetooth (Hybrid)

1. **Routing Stasiun dan Pemecahan Menu Paket/Combo:**
   - Setiap produk reguler memiliki `station`: `BAR` (minuman), `KITCHEN` (makanan/camilan), atau `NONE` (produk siap saji tanpa proses dapur).
   - Saat pesanan berisi Menu Paket/Combo mencapai `PAID`, sistem otomatis memecah komponen paket ke stasiun masing-masing (misal komponen kopi ke `BAR` dan komponen roti ke `KITCHEN`) memakai nomor pesanan yang sama (`#001`) disertai tag `[Paket Hemat]` agar Barista dan Koki mengenali bagian paket tersebut.
2. **Layar KDS (`/kds`):**
   - Filter header: `Semua`, `Bar Minuman`, `Dapur Makanan`, dan `Selesai (Riwayat)`.
   - Kartu tiket menampilkan nomor pesanan besar, sumber dan lokasi (`Meja 04 • QR`, `Bungkus • Kasir`, atau `GoFood #GF-882 • Antar`), timer berjalan (`< 10 menit` normal, `10 hingga 15 menit` peringatan amber + ikon jam, `> 15 menit` peringatan merah + ikon peringatan *(default dapat diubah di Admin)*), serta daftar item stasiun tersebut (qty besar, tag `[Paket]`, varian tebal, catatan disorot latar `#FEF3C7` teks `#92400E`).
   - Tombol aksi besar (`height ≥ 56dp`): `Mulai buat` (`QUEUED` ke `PREPARING`), `Siap antar` (`PREPARING` ke `READY`), dan `Kembalikan ke antrean` (*Undo*) pada tab `Selesai`.
   - Status global pesanan berubah menjadi `READY` setelah seluruh stasiun pada pesanan tersebut selesai.
3. **Printer Thermal Bluetooth (58mm / 80mm ESC/POS):**
   - Struk kasir tercetak otomatis tanpa dialog melalui Android Wrapper setelah transaksi `PAID`.
   - Tiket cadangan Bar dan Dapur dapat diaktifkan/nonaktifkan per stasiun di `/admin`, dicetak dengan huruf besar tanpa harga (nomor order, meja/channel, tag paket, item, varian, catatan).
   - Kegagalan koneksi Bluetooth atau kertas habis tidak memblokir transaksi maupun KDS; muncul notifikasi non-blocking dengan tombol `Coba cetak ulang`.

---

### 4.4 Modul 4: Admin Back-Office, Inventory, Sub-Resep, Combo, Ojol, dan HPP (`/admin`)

Antarmuka `/admin` wajib mengikuti aturan **Anti-Template Dasbor** dan **Navigation Shell Terdesain** pada `design.md` bagian 3.3 (bukan 4 kartu statistik default dengan angka fiktif).

1. **Master Bahan Mentah (`RAW`) dan Sub-Resep Bahan Setengah Jadi (`SUB_RECIPE`):**
   - `RAW` (bahan dari supplier, misal biji kopi, susu full cream, susu oat, gula aren, cup 16oz, cup panas 12oz, es batu): menyimpan satuan dasar terkecil (`g`, `ml`, `pcs`), satuan beli + faktor konversi (misal `1 bag = 1000 g`), stok saat ini, ambang stok menipis, dan harga modal rata-rata tertimbang (*Weighted Average Cost* / WAC).
   - `SUB_RECIPE` (bahan racikan sendiri, misal `Sirup Gula Aren (ml)`, `Cold Brew Concentrate (ml)`): memiliki resep produksi per batch (misal 1 batch menghasilkan `1.000 ml` dari `500 g` gula aren, `500 ml` air, dan `10 g` daun pandan).
   - **Produksi Batch (`Batch Production`):** saat staf mencatat produksi batch (boleh mengisi hasil aktual bila terjadi penyusutan), sistem secara atomik memotong stok bahan mentah, menambah stok `SUB_RECIPE`, dan menghitung ulang WAC per `ml`/`g` sub-resep dari total biaya bahan mentah batch tersebut. Saat menu kopi terjual, sistem memotong stok sub-resep menggunakan WAC tersebut.
2. **Master Menu, Varian, Resep (BOM), dan Menu Paket/Combo:**
   - **Menu Reguler:** nama, deskripsi singkat, foto `4:3`, stasiun (`BAR`/`KITCHEN`/`NONE`), Harga Normal, dan Harga Khusus per channel ojol (`GoFood`, `GrabFood`, `ShopeeFood`, terisi otomatis dari persentase markup default channel namun bisa ditimpa nominal pas per menu).
   - **Resep Dasar dan Aturan Resep Varian:** baris resep mengikat menu ke bahan `RAW` maupun `SUB_RECIPE` dengan tag peran opsional (`MILK`, `COFFEE`, `CUP`, `ICE`). Aturan varian (`variant_recipe_rules`) mendukung 4 aksi:
     - `ADD`: menambah bahan (misal `Extra Shot` menambah `18 g` biji kopi).
     - `REPLACE`: mengganti bahan (misal `Oat Milk` mengganti bahan bertag `MILK` menjadi `Susu Oat`; `Hot` mengganti `Cup 16oz` menjadi `Cup Panas 12oz`).
     - `REMOVE`: menghapus bahan dari resep dasar (misal `Hot` menghapus `Es Batu` dan `Sedotan`).
     - `SCALE`: mengalikan takaran bahan berdasarkan tag peran (misal `Large` mengalikan bahan bertag `MILK` sebesar `1.35×` dan menambah `6 g` biji kopi, sehingga kombinasi `Large + Oat Milk` otomatis memotong `Susu Oat` sebanyak `1.35×`).
   - **Menu Paket / Combo (`product_type = COMBO`):** memiliki Harga Paket Normal dan Harga Paket Ojol, tersusun dari daftar komponen produk reguler (`combo_items`, misal `1× Es Kopi Susu [BAR]` + `1× Butter Croissant [KITCHEN]`, termasuk izin memilih varian pada tiap komponen). HPP paket adalah penjumlahan HPP komponen dan varian terpilih.
   - **Kalkulator HPP & Margin:** halaman edit menu/paket langsung menampilkan `Estimasi HPP`, `Margin Normal (%)`, dan `Estimasi Margin Bersih Ojol` (setelah potongan komisi platform).
3. **Aturan `Auto-Habis` (Termasuk Varian Alternatif dan Combo) *(usulan kami)*:**
   - Bahan wajib tanpa pengganti habis (`< takaran resep`): menu terkait otomatis berubah status menjadi `Habis` di POS dan QR Menu.
   - Bahan pada resep dasar habis (misal `Susu Full Cream = 0`), tetapi grup varian wajib pengganti masih memiliki opsi tersedia (misal `Susu Oat`): hanya varian `Susu Full Cream` yang dinonaktifkan, sedangkan menu tetap dapat dipesan dengan `Susu Oat`. Menu baru berubah `Habis` sepenuhnya bila seluruh opsi pada grup varian wajib habis.
   - Paket Combo otomatis menjadi `Habis` bila salah satu komponen wajibnya berstatus `Habis`.
   - Kasir dan Owner memiliki tombol `Override tersedia` jika stok fisik masih ada namun belum sempat diinput.
4. **Stok Masuk, Stok Opname, Waste, dan Kartu Stok:**
   - Pembelian supplier (`Stock In`): auto-konversi satuan beli ke satuan dasar dan perbarui WAC:
     $$\text{WAC Baru} = \frac{(\text{Stok Lama} \times \text{WAC Lama}) + \text{Total Harga Beli}}{\text{Stok Lama} + \text{Qty Masuk}}$$
     *(Jika stok lama `≤ 0`, WAC baru langsung memakai harga beli per satuan dari pembelian terbaru.)*
   - Stok Opname (untuk `RAW` maupun `SUB_RECIPE`) membandingkan saldo sistem vs fisik dan mencatat selisih otomatis.
   - Pencatatan `Waste` untuk tumpahan, kalibrasi espresso, kedaluwarsa, atau pemakaian internal.
   - Kartu Stok (*Stock Ledger*) bersifat *append-only* mencatat jenis mutasi (`Masuk`, `Produksi Batch`, `Penjualan`, `Void Kembali`, `Waste`, `Opname`), perubahan qty, saldo akhir, referensi order/batch, dan pengguna.
5. **Aturan Pajak, Service Charge per Tipe Pesanan, dan Channel Ojol:**
   - Tarif Service Charge (%) dan Pajak PB1 (%) dapat diatur terpisah untuk `Makan di Tempat` (default: Service aktif, PB1 aktif), `Bungkus` (default: Service `0%`, PB1 aktif), dan `Antar` (default: Service `0%`, PB1 dapat diatur), beserta toggle apakah PB1 dihitung setelah Service Charge (default: `Ya`).
   - Pengaturan channel ojol (`GoFood`, `GrabFood`, `ShopeeFood`): status aktif, persentase markup harga default (%), dan persentase komisi platform (%) untuk perhitungan pendapatan bersih (*Net Payout*).
6. **Meja, Generator Stiker QR, Kupon, dan Laporan (Ekspor CSV/Excel):**
   - CRUD Area dan Meja, generator stiker QR permanen (PNG/PDF siap cetak memuat nomor meja, nama/logo kafe, dan panduan singkat `Scan untuk pesan dan bayar`), serta tombol `Buat ulang token QR`.
   - CRUD Kupon (persen dengan batas maks `Rp` atau nominal tetap, minimum belanja, periode, kuota, target kanal `POS` / `QR` / `Keduanya`).
   - Laporan Keuangan & Operasional: Omzet Kotor, Diskon, Estimasi Komisi Ojol, Omzet Bersih, Layanan, Pajak PB1, Total HPP (*snapshot* saat transaksi), dan Laba Kotor (`Rp` & `%`); rincian per metode pembayaran (memisahkan `Tunai`, `QRIS Kasir`, `QRIS Meja`, `Kartu`, `Transfer`, dan `Settlement GoFood/GrabFood/ShopeeFood`); performa menu dan paket; riwayat shift kasir; laporan produksi batch sub-resep; serta laporan stok menipis dan waste.

---

## 5. Model Data dan Siklus Status

### 5.1 Entitas Inti (Semua Entitas Operasional Menyertakan `outlet_id`)

| Kelompok | Entitas | Atribut Kunci |
|---|---|---|
| Inti & Shift | `outlets`, `users`, `shifts`, `cash_movements` | `outlet_id`, `role`, `pin_hash`, `opening_cash`, `expected_cash`, `actual_cash`, `variance`, `status (OPEN/CLOSED)` |
| Katalog, Combo & Channel | `tables`, `categories`, `products`, `product_channel_prices`, `combo_items`, `variant_groups`, `variants`, `delivery_channels` | `product_type (REGULAR/COMBO)`, `station (BAR/KITCHEN/NONE)`, `channel_code`, `override_price`, `default_markup_pct`, `commission_pct`, `qr_token` |
| Inventory, Sub-Resep & BOM | `ingredients`, `sub_recipe_formulas`, `batch_productions`, `product_recipes`, `variant_recipe_rules`, `stock_movements`, `stock_opnames` | `ingredient_type (RAW/SUB_RECIPE)`, `base_unit`, `current_stock`, `min_stock`, `wac_cost`, `role_tag`, `rule_type (ADD/REPLACE/REMOVE/SCALE)`, `scale_factor`, `movement_type` |
| Promo & Pajak | `coupons`, `coupon_usages`, `order_type_tax_rules` | `order_type`, `service_charge_pct`, `tax_pct`, `tax_includes_service`, `channel_scope` |
| Transaksi, KDS & Refund | `orders`, `order_items`, `order_item_variants`, `payments`, `refunds`, `kds_tickets`, `print_jobs` | `order_number`, `offline_client_id`, `source (POS/QR)`, `order_type`, `delivery_channel`, `platform_commission_amount`, `unit_cogs_snapshot`, `combo_parent_item_id`, `kds_station`, `kds_status`, `refund_shift_id`, `refund_method`, `restock_decision (RESTOCK/WASTE)` |

### 5.2 Siklus Status Pesanan (*Pay-First*)

```text
[Kasir Hold] --> DRAFT (draf lokal kasir, tidak potong stok, tidak masuk KDS)
                   |
                   v (Kasir tekan Bayar)
[QR Checkout] -> AWAITING_PAYMENT -> AWAITING_VERIFICATION* -> PAID -> IN_PROGRESS -> READY -> COMPLETED
                      |                       |                 | (Atomik: potong stok BOM/sub-resep,
                      v                       v                 |  pecah tiket KDS Bar/Dapur, cetak otomatis)
                  CANCELLED               CANCELLED             v (Wajib PIN Owner + pilih Restock / Waste)
                                                           VOIDED / REFUNDED (tabel refunds terpisah)
```

*\*Fase 1 QRIS Statis: `AWAITING_VERIFICATION` menunggu konfirmasi 1-tap kasir (kedaluwarsa otomatis 15 menit). Fase 2 Payment Gateway: webhook lunas memindahkan `AWAITING_PAYMENT` langsung ke `PAID`.*

### 5.3 Rumus Perhitungan Harga per Tipe Pesanan
1. Tentukan harga unit sesuai channel (`Harga Normal` untuk `Makan di Tempat`, `Bungkus`, dan `Kurir Kafe`; `Harga Channel Ojol` untuk `GoFood`, `GrabFood`, dan `ShopeeFood`).
2. `Subtotal = Σ [(Harga Unit + Σ Harga Varian) × Qty]`
3. `Dasar Pengenaan = max(0, Subtotal - Diskon Kupon)`
4. `Layanan = round(Dasar Pengenaan × service_charge_pct[order_type])` *(default `0` untuk `Bungkus` dan `Antar`)*
5. `Pajak PB1 = round((Dasar Pengenaan + (tax_includes_service ? Layanan : 0)) × tax_pct[order_type])`
6. `Total = Dasar Pengenaan + Layanan + Pajak PB1` *(seluruh nominal disimpan sebagai integer Rupiah)*.
7. Khusus channel ojol, hitung dan simpan `platform_commission_amount = round(Subtotal × commission_pct)` untuk laporan laba bersih dan *Net Settlement*.

---

## 6. Kebutuhan Non-Fungsional (*NFR*)

| Aspek | Target dan Ketentuan |
|---|---|
| Kecepatan interaksi | Umpan balik tekan di `/pos` dan `/kds` `< 100ms`; pencarian lokal katalog `< 150ms`. |
| Sinkronisasi real-time | Pembaruan pesanan QR masuk ke kasir, pemecahan tiket KDS, dan status pelacak HP tamu `< 2 detik` di jaringan stabil. |
| Muat awal QR menu | Muat awal `/m/:tableCode` `< 2.5 detik` di jaringan 4G; seluruh gambar memakai `width`/`height` + `aspect-ratio: 4 / 3`, gambar teratas `fetchpriority="high"`, tanpa skrip pihak ketiga penghambat render (R-40). |
| Android Kiosk & cetak Bluetooth | Lock Task Mode menyembunyikan navigasi sistem (`AUD-02`); cetak struk dan tiket Bluetooth mulai mencetak `< 1.5 detik` tanpa dialog browser. |
| Integritas data & idempotensi | Potong stok, buat tiket KDS, dan ubah status `PAID` berjalan dalam 1 transaksi DB atomik. Order offline memakai `offline_client_id` (UUID) agar sinkronisasi ulang tidak pernah menggandakan transaksi. Laporan shift tertutup bersifat *immutable*. |
| Keamanan | Harga, kupon, stok, dan total checkout QR selalu dihitung ulang di server. Akses `/m/:tableCode` divalidasi dengan token QR meja dan *rate-limiting*. PIN Otorisasi disimpan dalam bentuk hash di server. |
| Aksesibilitas & UI | Kepatuhan penuh terhadap `design.md` (WCAG 2.2 AA terverifikasi `contrast-check.py`, `cursor: pointer`, `:focus-visible`, landmark HTML, 200% zoom reflow, empty/loading/error states, `prefers-reduced-motion`). |

---

## 7. Peta Jalan Fase

### Fase 1: Operasional Kafe Penuh
- Fondasi Design System (`design.md`), RBAC, dan Android Native Wrapper (Lock Task Kiosk Mode + cetak silent ESC/POS Bluetooth).
- Inventory dan BOM Engine: bahan mentah (`RAW`), sub-resep (`SUB_RECIPE`) + produksi batch (WAC otomatis), menu reguler, aturan resep varian (`ADD`, `REPLACE`, `REMOVE`, `SCALE`), menu paket/combo lintas stasiun, kalkulator HPP/margin, stok masuk, stok opname, waste, dan `Auto-Habis` termasuk varian alternatif.
- Layar Kasir Android (`/pos`): tata letak `design.md` (*Pay-First*), `Simpan` (*hold cart*), harga khusus channel ojol + `Settlement Platform`, Service Charge/PB1 per tipe pesanan, Buka/Tutup Shift (1 laci aktif), Split Payment, Full-Order Void/Refund lintas shift (PIN + Restock/Waste), dan Offline Outbox (`#OFF-xxx`).
- QR Code Menu Pelanggan (`/m/:tableCode`): generator stiker QR meja, katalog mobile + combo + validasi stok pra-bayar, checkout Prepaid QRIS Statis (+ mode simulasi), verifikasi 1-tap kasir, dan pelacak status per stasiun.
- Hybrid KDS (`/kds`) dan cetak thermal Bluetooth: filter Bar/Dapur, pemecahan tiket combo, SLA timer, Undo, serta cetak otomatis struk kasir dan tiket cadangan.
- Back-Office dan Laporan (`/admin`): ringkasan harian berbasis keputusan (tanpa data fiktif), laporan omzet/komisi/HPP/laba kotor, settlement per metode/platform, shift kasir, kartu stok, produksi sub-resep, dan ekspor CSV/Excel.

### Fase 2: Otomasi Payment Gateway dan Ekspansi
- Integrasi *payment gateway* otomatis (Midtrans atau Xendit QRIS dinamis + *webhook*) melalui `PaymentProvider` adapter.
- Aktivasi multi-outlet memanfaatkan kolom `outlet_id`.
- Pengiriman e-struk otomatis via WhatsApp/Email dan opsi refund parsial.

---

## 8. Batasan Keputusan Teknis dan Daftar Usulan

### 8.1 Diserahkan ke Builder / Tahap Planning Teknis
- Pemilihan framework web dalam Pendekatan A (misal Next.js, React, atau Vue), database relasional (misal PostgreSQL), ORM, mekanisme WebSocket/SSE, dan hosting.
- Detail implementasi plugin native Bluetooth ESC/POS pada Android Wrapper (Capacitor/Android Shell) serta konfigurasi *print relay* bila jarak printer Bar/Dapur melampaui jangkauan Bluetooth tablet kasir (`> 10m`).
- Strategi caching Service Worker dan kompresi aset gambar.

### 8.2 Daftar Usulan Minor yang Ditetapkan dalam Dokumen Ini
1. Stiker QR permanen per meja dengan fitur buat ulang token di Admin.
2. Tanpa *soft lock* stok sebelum bayar QR (timeout verifikasi QRIS statis 15 menit). Jika stok sistem sudah `0` saat kasir mengetuk `Konfirmasi lunas`, muncul pilihan eksplisit `Tetap konfirmasi (izinkan stok minus)` atau `Tolak dan refund manual`.
3. Jika bahan resep dasar habis tetapi varian pengganti wajib masih tersedia (misal `Susu Oat`), hanya varian yang habis yang dinonaktifkan, bukan seluruh menu.
4. Aturan resep varian mencakup `ADD`, `REPLACE`, `REMOVE`, dan `SCALE` untuk menangani kasus `Hot` dan `Large + Oat Milk`.
5. Perhitungan HPP memakai *Weighted Average Cost* (WAC) untuk bahan mentah (`RAW`) maupun hasil produksi batch sub-resep (`SUB_RECIPE`).
6. Berlaku 1 shift laci aktif per outlet pada 1 tablet kasir Android; `Ganti kasir` (PIN) mencatat `cashier_id` per transaksi dalam shift terbuka.
7. Saat offline, hanya transaksi kasir baru (`Tunai`, `EDC`, `Settlement Ojol`) + cetak Bluetooth lokal dalam shift terbuka yang berjalan dengan prefiks `#OFF-001`; `Buka/Tutup shift`, `Kas masuk/keluar`, `Void/Refund`, dan `Verifikasi QR` membutuhkan koneksi online.
8. Refund Fase 1 berlaku untuk satu struk penuh (`Full-Order`), wajib PIN Owner + pilihan `Kembalikan stok` vs `Waste`, dan disimpan di tabel `refunds` terpisah agar laporan shift tertutup tetap *immutable*.
9. PB1 secara default dihitung atas `(Subtotal - Diskon + Service Charge)` (dapat diubah di Pengaturan), dan batas SLA timer KDS default `10 menit` (amber) serta `15 menit` (merah).

---

## 9. Kriteria Penerimaan Utama

- [ ] Seluruh 12 poin audit `design.md` (`AUD-01` s/d `AUD-12`) dan checklist verifikasi pra-rilis terpenuhi di tablet Android fisik dalam Lock Task Kiosk Mode, dengan cetak struk Bluetooth otomatis tanpa dialog browser.
- [ ] Alur *Pay-First* berjalan konsisten: tombol `Simpan` hanya menahan draf lokal (tidak memotong stok dan tidak masuk KDS); pemotongan stok dan tiket KDS baru berjalan saat transaksi mencapai `PAID`.
- [ ] Produksi batch sub-resep (misal `Sirup Gula Aren`) memotong bahan mentah, menambah stok sub-resep, dan memperbarui WAC otomatis; penjualan kopi memotong sub-resep dan menyimpan *snapshot* HPP.
- [ ] Penjualan Menu Paket/Combo memecah tiket KDS ke stasiun `Bar` dan `Dapur` dengan tag `[Paket]` serta memotong resep seluruh komponen dan variannya secara atomik.
- [ ] Pesanan QR meja *Prepaid* tervalidasi stoknya di server sebelum bayar; setelah kasir mengetuk `Konfirmasi lunas`, stok terpotong, tiket KDS muncul dalam `< 2 detik`, tiket Bluetooth cadangan tercetak, dan pelacak di HP tamu terbarui otomatis.
- [ ] Memilih channel ojol (`GoFood`, `GrabFood`, `ShopeeFood`) pada tab `Antar` otomatis menerapkan harga jual khusus ojol, menonaktifkan Service Charge, mencatat `Settlement Platform/Ojol` terpisah dari kas laci, dan menghitung estimasi komisi serta laba bersih di laporan.
- [ ] Transaksi kasir Tunai saat offline tercetak lokal dengan prefiks `#OFF-xxx`, tersimpan di IndexedDB, dan tersinkronisasi tepat satu kali (*idempotent*) saat kembali online.
- [ ] Void/Refund lintas shift meminta PIN Owner, membedakan `Restock` vs `Waste`, tidak mengubah angka laporan shift tertutup, dan tepat pada rekonsiliasi shift aktif.
- [ ] Seluruh 4 antarmuka mematuhi checklist Anti-Slop (kontras terverifikasi `contrast-check.py`, `cursor: pointer`, navigasi keyboard lengkap, empty/loading/error state, nol data fiktif, dan nol em dash pada copy).
