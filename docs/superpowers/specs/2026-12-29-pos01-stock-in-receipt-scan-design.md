# Stock in: input manual, scan struk, dan foto bukti

Tanggal: 2026-12-29. Disetujui pemilik lewat percakapan (rancangan di chat + jawaban dua pertanyaan).

## Maksud

Pemilik mencatat pembelian bahan baku dengan dua cara: mengetik manual (form yang sudah ada) atau memotret struk supaya barang, jumlah, dan total terisi sendiri. Di kedua cara selalu ada tempat foto bukti (foto struk atau foto bahannya) yang ikut tersimpan bersama stok masuk, supaya pembelian bisa dicek ulang.

## Keputusan pemilik

- Dua cara input: `Manual` dan `Scan receipt`.
- Foto bukti selalu tersedia di kedua cara, untuk struk maupun foto bahan.
- Pembaca struk: **gratis di perangkat** (Tesseract, bahasa Indonesia + Inggris). Tidak memakai layanan AI, tidak mengirim foto ke luar.
- Satu struk berisi beberapa barang: hasil scan menjadi **daftar baris yang disimpan sekaligus**.

## Keputusan pembuat (bisa dikoreksi pemilik)

- File Tesseract (worker, core wasm, data bahasa `ind` dan `eng`) dibundel di aplikasi di bawah `/tesseract/`, tidak diambil dari CDN, jadi scan jalan offline dan di APK. Diunduh browser hanya saat pertama kali menekan scan.
- Baris struk yang punya harga dicocokkan ke nama atau SKU bahan. Baris yang cocok mulai tercentang; yang tidak cocok mulai tidak tercentang dengan pilihan bahan kosong, dan memilih bahan otomatis mencentangnya. Baris total, pajak, pembayaran, dan kembalian dilewati.
- Tidak ada yang tersimpan tanpa pemilik menekan tombol simpan. Semua baris tersimpan dalam satu transaksi; satu baris gagal berarti tidak ada yang tersimpan.
- Foto bukti: maksimal 3 per simpan, diperkecil di perangkat (sisi terpanjang 1600 px, JPEG kualitas 0,8) sebelum upload; server menerima JPEG, PNG, atau WebP sampai 5 MB per foto, mengecek isi file (bukan hanya nama).
- Foto disimpan di disk server, folder `UPLOADS_DIR` (bawaan `./data/uploads`, di dalam `data/` yang tidak masuk git). Hanya OWNER yang bisa membuka foto, lewat API.
- Setiap simpan membuat satu "nota pembelian" (`stock_in_receipts`). Stok masuk menunjuk ke nota itu lewat `stock_movements.reference_id` yang sudah ada (`reference_type` tetap `STOCK_IN`). Data lama tidak berubah.
- Foto tampil sebagai ikon yang bisa diklik di `Recent stock in` dan di Stock card.
- Endpoint lama `POST /api/inventory/stock-in` tetap ada dan tidak berubah.

## Pendekatan yang dipertimbangkan

1. **AI (Claude vision)**: paling akurat, tapi berbayar, butuh internet, foto keluar. Ditolak pemilik.
2. **Tesseract di perangkat**: gratis, offline, kurang akurat untuk struk thermal pudar. **Dipilih.** Kekurangan akurasi ditutup dengan layar periksa yang bisa dikoreksi.
3. **Hanya foto bukti tanpa pembaca**: paling sederhana, tapi tidak memenuhi permintaan scan.

## Bukan bagian dari pekerjaan ini

- Membaca harga satuan vs grosir secara cerdas, menyimpan supplier otomatis, mengingat nama barang struk untuk pencocokan berikutnya.
- Menghapus atau mengganti foto setelah tersimpan.
- Pembaca AI (bisa ditambah nanti di balik fungsi `readReceiptText` yang sama).

## Gagal walau "jalan" (anti-goal)

- Hasil scan tersimpan tanpa diperiksa pemilik.
- Sebagian baris tersimpan, sebagian tidak.
- Foto yatim di disk setelah simpan gagal.
- Scan tidak jalan saat offline atau di APK.
