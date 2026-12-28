# Desain: merek Azhariv Coffee (logo dan nama aplikasi)

Tanggal: 2026-12-28. Status: disetujui owner.

## Maksud

Aplikasi ini dipakai khusus untuk Azhariv. Owner ingin aplikasinya bernama "Azhariv Coffee" dan
memakai logo Azhariv. Nanti aplikasi ini mungkin dipakai kafe lain, jadi mengganti merek harus
mudah: cukup satu file di kode, satu folder logo, dan pengaturan outlet di admin.

## Tujuan

- Mengubah logo: tulisan "COFFEE SHOP" di bawah logo diganti "COFFEE", dan dibuat versi logo kata
  "AZHARIV" tanpa tulisan di bawahnya.
- Bar atas kasir, halaman login dan menu QR pelanggan menampilkan logo kata "AZHARIV".
- Nama aplikasi menjadi "Azhariv Coffee" di judul tab, `index.html`, nama APK, dan teks admin
  yang kini bertuliskan "POS01".
- Favicon memakai ikon kecil "A + biji kopi".

## Bukan tujuan

- Mengubah ID paket Android `com.pos01.kasir`, nama file database, atau `name` di `package.json`.
  Ketiganya tidak terlihat pengguna, dan mengganti ID paket membuat HP menganggap APK baru sebagai
  aplikasi lain sehingga data offline kasir bisa hilang.
- Ikon APK di layar HP. Repo belum punya folder proyek Android (hanya `android-native/`). File ikon
  disiapkan di `public/brand/` untuk dipasang nanti.
- Logo di struk cetak. Struk tetap teks, nama dari outlet.
- Data demo lain (alamat "Jl. Teras Rindang", email `@rindang.demo`).
- Mengubah warna aplikasi. Warna espresso logo (#2A1A14) cocok dengan cokelat aplikasi (#6F4A33).

## Anti-tujuan

- Nama "Azhariv" tersebar di banyak file kode sehingga kafe lain harus mencarinya satu per satu.
- Logo tanpa nama yang terbaca pembaca layar.
- Bar atas kosong atau rusak kalau outlet belum punya logo.

## Pendekatan

1. **Satu file merek + data outlet (dipilih).** `src/shared/brand.ts` memegang nama aplikasi dan
   jalur favicon untuk bagian yang ditetapkan saat build (judul tab, `index.html`, nama APK).
   Bagian yang sudah membaca data outlet (bar atas, login, menu QR, struk) tetap begitu; nama dan
   logo outlet diisi "Azhariv Coffee" dan logo kata.
2. **Semua dari data outlet.** Judul tab dan favicon juga diambil dari server. Nama dan ikon APK
   tetap harus ditetapkan saat build, tab sempat menampilkan nama lama sebelum data termuat, dan
   manfaatnya baru terasa kalau satu server melayani banyak kafe. Ditolak.
3. **Ganti teks langsung di semua tempat.** Paling cepat, tetapi melanggar anti-tujuan pertama.
   Ditolak.

## Keputusan owner

- Nama aplikasi dan nama outlet: "Azhariv Coffee".
- Logo: tulisan "COFFEE SHOP" diganti "COFFEE".
- Bar atas kasir: logo kata "AZHARIV" saja, tanpa tulisan COFFEE dan tanpa teks nama terpisah
  (mockup opsi B).
- Login: logo kata "AZHARIV", sama dengan bar atas, di tengah atas kartu login. Logo yang sama
  dipakai menu QR pelanggan.

## Rancangan

### Aset logo

Sumber: `Downloads/Azhariv-logo-final.zip` (SVG sudah berupa bentuk, bukan teks). Turunan dibuat
dengan skrip, file asli tidak diubah:

- `azhariv-logo-kata-<warna>.svg`: logo horizontal tanpa path tulisan, `viewBox` dipotong menjadi
  `0 -61 693.5 162`, `<title>Azhariv Coffee</title>`.
- `azhariv-logo-utama-<warna>.svg` dan `azhariv-logo-bertumpuk-<warna>.svg`: subpath huruf
  "SHOP" dibuang, "COFFEE" ditengahkan lagi pada titik tengah tulisan lama, judul
  `Azhariv Coffee`.
- Warna: espresso, hitam, kapulaga, putih.

Masuk ke repo di `public/brand/`: `azhariv-logo-kata-espresso.svg` (aplikasi),
`azhariv-ikon-kecil-espresso.svg` (favicon), serta ikon untuk APK nanti
(`azhariv-foto-profil.svg`/`.png`). Seluruh kit ubahan juga disimpan sebagai zip baru
`Downloads/Azhariv-Coffee-logo.zip` untuk keperluan cetak dan media sosial (keputusan saya).

### File merek

`src/shared/brand.ts` mengekspor nama aplikasi (`Azhariv Coffee`) dan jalur favicon. Dipakai oleh:

- semua `document.title` yang kini berakhiran `| POS01`;
- `<title>` dan `<link rel="icon">` di `index.html` (lewat Vite, tidak ditulis ulang manual);
- `appName` di `capacitor.config.ts`;
- teks "POS01 admin panel", "POS01 coffee shop point of sale", "POS01 point of sale" dan
  cadangan `'POS01'` di `AdminShell`.

Kafe lain: ubah file ini, ganti isi `public/brand/`, lalu ubah nama dan logo outlet di Settings.

### Bar atas kasir

Menampilkan logo outlet (`logoUrl` dari data outlet) setinggi sekitar 30px di tempat teks nama.
`h1` tetap ada dengan nama outlet sebagai teks yang terbaca pembaca layar (alt gambar atau teks
tersembunyi). Kalau outlet tidak punya logo atau gambar gagal dimuat, bar atas kembali
menampilkan nama sebagai teks seperti sekarang (keputusan saya). Lebar area kiri bar atas tidak
boleh membuat bar meluap di 1024px.

### Login

Logo outlet ditampilkan di tengah atas kartu, menggantikan kotak logo 56px, nama dan tulisan
"POS01 point of sale". Tanpa logo: tampilan cadangan sekarang (ikon toko + nama). Judul
"Sign in to your account" dan teks di bawahnya tetap.

### Data

- `demoSeed.ts`: nama outlet `Azhariv Coffee`, `logoUrl` `/brand/azhariv-logo-kata-espresso.svg`.
  File lama `public/demo/logo-rindang.svg` dihapus kalau tidak dipakai lagi.
- Database dev yang sedang dipakai tidak diubah oleh kode. Owner mengubahnya di Settings admin,
  atau controller mengubahnya setelah owner mengizinkan.
- Tes yang memakai "Azhariv Cafe" diperbarui.

## Diserahkan ke pembangun

- Cara `index.html` membaca nama dari `brand.ts` (plugin transform Vite atau `%VITE_...%`).
- Apakah PNG cadangan favicon perlu, dan ukurannya.
- Cara bar atas memperoleh `logoUrl` (data login branding atau pengaturan outlet yang sudah dimuat).
- Pemeriksaan di browser pada 1280×800 dan 1024×768: bar atas satu baris, logo terlihat, login
  memakai logo, favicon muncul.
