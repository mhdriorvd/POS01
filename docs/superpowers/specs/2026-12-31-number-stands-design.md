# Nomor penanda (Number stands) dan meja tanpa status: desain singkat

Tanggal: 2026-12-31. Disetujui pemilik lewat percakapan (audit halaman Tables & QR).

## Kenapa

Alur kafe: QR ditempel di meja supaya customer bisa langsung pesan tanpa antre di kasir. Customer yang pesan di kasir mendapat penanda nomor yang dibawa ke mejanya sendiri. Fitur meja kosong/terpakai tidak dipakai.

Sistem sekarang tidak cocok dengan alur itu:
- Kasir wajib memilih meja QR untuk pesanan dine-in, padahal customer belum duduk dan yang ia bawa adalah penanda nomor.
- Setiap pembayaran dine-in menandai meja `OCCUPIED`, dan tidak ada yang mengosongkannya kecuali kasir menekan `Release table` satu per satu.
- Halaman Tables & QR menampilkan kolom yang tidak berguna untuk alur ini (Status, Capacity, QR token).

## Keputusan pemilik

1. Pesanan dine-in di kasir **wajib** memakai nomor penanda.
2. Nomor penanda punya urutan sendiri dan **tidak terkait** nomor meja QR.
3. Semua dikerjakan sekaligus: server, kasir, admin.

## Apa yang dibangun

1. **Nomor penanda di kasir.** Untuk dine-in, field `Choose table` diganti `Stand no.`. Kasir memilih nomor dari grid 1 sampai jumlah penanda outlet. Nomor yang masih dipakai pesanan aktif (belum selesai) diberi tanda `On an open order`, tetapi tetap boleh dipilih. Takeaway dan delivery tidak memakai penanda.
2. **Label "Stand 12"** muncul di struk, tiket dapur/bar, kartu KDS, dan Ready orders. Pesanan QR tetap menampilkan label meja (misalnya `Meja 5`).
3. **Jumlah penanda diatur pemilik** di Settings → Outlet profile & QRIS (`Number stands`, 1 sampai 99, bawaan 30).
4. **Status meja dimatikan.** Pembayaran tidak lagi menandai meja `OCCUPIED`. Tab `Occupied tables` dan tombol `Release table` di panel QR kasir dihapus. Pilihan `Table status` di form meja dihapus. Kolom `tables.status` dibiarkan di database (tidak dibaca lagi).
5. **Halaman Tables & QR lebih ringkas.** Tabel tinggal `Table` (nama + kode), `Area`, dan aksi `View QR` / `Edit`. Kolom Status, Capacity, dan QR token dihapus (isian Capacity di form tetap ada). Chip area memakai `FilterChips` ukuran `compact`. Ada tombol `Print all stickers` yang mencetak stiker QR semua meja aktif di area yang sedang dipilih, dalam satu lembar.

## Bukan bagian dari pekerjaan ini

- Melacak penanda yang sudah dikembalikan customer.
- Menempatkan customer kasir ke meja tertentu.
- Mengubah alur pesanan QR.

## Batasan

- Pesanan offline yang antre sebelum pembaruan (masih membawa `tableId`, tanpa nomor penanda) harus tetap tersinkron tanpa error.
- Token QR meja tidak diregenerasi. Tidak ada `seed:demo --reset`.
