# Desain ulang kasir: tiga kolom, Putih & Coklat

Tanggal: 2026-12-25. Status: disetujui pemilik. Menggantikan tata letak kasir Part 2a (rail kiri,
deretan chip, modal pilihan) dan palet Terracotta & Cream.

## Asal dan alasan

Pemilik memberi tangkapan layar referensi POS kafe tiga kolom (kategori berfoto di kiri, menu di
tengah, Bill di kanan) dan meminta "perubahan total di UI Cashier". Referensi adalah desain pihak
lain: yang diambil hanya pola tata letaknya. Nama, logo, foto, dan detail visualnya tidak disalin.

Jawaban pemilik:
- Warna: tampilan putih bersih, tombol coklat, untuk seluruh aplikasi (kasir, admin, menu QR, KDS).
- Kartu menu: daftar ringkas, dan pilihan menu tampil di panel bergaya referensi, bukan di kartu.
- Branch: kerjakan di branch yang sama (`pos01-redesign-2a`), menimpa kasir yang ada.
- Isi rail kiri: "History letak di bagian bill, shift letak di bagian profil, sisanya hapus saja";
  Drafts tetap ada di Bill karena satu-satunya jalan membuka pesanan yang disimpan.

## Tata letak (1280×800, landscape tablet)

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ Azhariv Cafe           [ Search menu or scan…            ]    wifi  QR2  Sari ▾ │
├───────────────┬──────────────────────────────────────────────┬──────────────────┤
│ Best Seller   │  [kartu][kartu][kartu]                       │ New order        │
│ New Menu      │  [kartu][kartu][kartu]                       │ Save Drafts Hist⋯│
│ Drinks      ┌───────── Pop up pilihan (di tengah layar) ─────────┐e in|Take|Del │
│ ▓ Kopi ▓▓▓▓▓│ [foto] Caffe Latte  Rp30.000                     ✕ │e  │ Table    │
│ [ft] Non-Kop│ Amount (−) 1 (+)                                   │──────────────│
│ Food        │ Suhu (●Dingin)( Panas)  Ukuran (●Regular)          │fe Latte 30k  │
│ [ft] Makanan│ Pilihan Susu (●Susu Sapi)  Tambahan [Extra Shot]   │hu    Dingin  │
│ [ft] Camilan│ Quick notes …  Extra note (optional) [     ]       │uran Regular  │
│ [ft] Pastry │                                                    │) 1 (+)    ✎  │
│ Bundles     │                         [ Add to cart • Rp30.000 ] │total, Tax    │
│ [ft] Paket  └────────────────────────────────────────────────────┘al            │
│               │                                              │(Cash)(QRIS)(Card)│
│               │                                              │[ Pay • Rp30.000 ]│
└───────────────┴──────────────────────────────────────────────┴──────────────────┘
```

Sketsa ini menunjukkan panel pilihan yang terbuka sebagai pop up (permintaan pemilik 2026-12-28): kategori, daftar menu, dan Bill tetap di tempatnya, redup di bawah scrim. Tile pembayaran di sketsa ini untuk Dine in; Delivery memakai `In app`, `Cash`, `QRIS` (keputusan 6).

## Keputusan

1. **Palet Putih & Coklat (seluruh aplikasi).** Kanvas `#F5F5F4`, panel `#FFFFFF`, semua tombol
   primer dan tombol uang serta penanda terpilih coklat `#6F4A33`, teks `#241B16`. Nilai lengkap dan
   rasio kontras ada di `design.md` (Task 16).
2. **Bar atas.** Logo + nama outlet di kiri; kolom pencarian di tengah (mengisi ruang, batas lebar
   wajar); ikon koneksi (ketuk untuk antrean offline), ikon pesanan QR dengan angka, dan tombol
   profil (nama kasir) di kanan. Menu profil: Switch cashier, Shift, Printer, Sign out. Rail kiri
   dan drawer ☰ dihapus; Cashier, Offline, KDS dan Admin di rail dihapus dari kasir (Printer dan
   Sign out ikut ke menu profil supaya tetap terjangkau, keputusan pengembang).
3. **Kolom kategori kiri.** Tile berfoto setinggi 64px: foto diambil otomatis dari menu pertama
   berfoto di kategori itu, dengan lapisan gelap dan nama putih. Tile aktif coklat solid tanpa foto.
   Best Seller dan New Menu di paling atas. Grup Drinks, Food, Bundles diturunkan dari stasiun KDS
   menu (keputusan pengembang: data kategori belum punya grup). Tidak ada pilihan = semua menu;
   ketuk tile aktif untuk melepas. Kolom ini tampil dari `xl` (`1280px`); di bawahnya, termasuk
   `1024` sampai `1279`, kolom ini kembali menjadi deretan chip mendatar (keputusan pengendali
   2026-12-28: di `1024` kolom `208px` menyisakan dua kolom menu dan empat kartu, deretan chip memberi
   tiga kolom dan enam kartu).
4. **Daftar menu tengah.** Kartu foto ringkas (minimal 176px), 3 kolom di 1280. Ketuk menu tanpa
   pilihan: langsung masuk Bill. Ketuk menu dengan pilihan: panel pilihan.
5. **Panel pilihan** menggantikan modal pilihan lama di kasir: pop up di tengah layar di atas
   halaman yang diredupkan (dialog modal; permintaan pemilik 2026-12-28, menggantikan panel di atas
   daftar menu), grup pilihan berdampingan dua kolom; foto, nama, harga, tombol tutup; Amount; tiap grup varian sebagai tombol pil
   (wajib/opsional, satu/banyak, selisih harga); pilihan komponen combo; tombol `Add to cart • Rp…`.
   ✎ di Bill membuka panel yang sama dalam mode edit (`Save changes`).
6. **Bill kanan.** Header `New order` dengan jumlah item di bawahnya, tombol Save, Drafts (angka
   draft), History dan ⋯; tipe
   pesanan; isian nama/meja atau kanal/nomor order; baris pesanan menampilkan nama dan harga, lalu
   tiap pilihan sebagai baris `Grup  Nilai`, catatan, stepper dan ✎ (tanpa foto kecil); kupon; tile
   pembayaran menurut tipe pesanan (permintaan pemilik 2026-12-25): Dine in dan Takeaway `Cash`,
   `QRIS`, `Card`; Delivery `In app`, `Cash`, `QRIS`; Delivery tanpa penyelesaian aplikasi `Cash`,
   `QRIS`; ringkasan; tombol `Pay` coklat.

## Bukan tujuan

Ikon kategori pilihan admin (rencana 2b, dibatalkan pemilik 2026-12-28), penghitung pesanan aktif (Part 3), perubahan server
selain yang sudah ada, perubahan tata letak admin/menu QR/KDS (hanya warnanya yang ikut berubah).
