# Kategori Add-on (Syrup, Topping): desain singkat

Tanggal: 2026-12-29. Disetujui pemilik lewat percakapan ("tambah kategori menu khusus syrup dan topping di admin, namun tidak tampil di kasir tapi masuk di optional syrup dan topping").

## Kenapa

Grup Syrup dan Topping sekarang dibuat manual di tiap menu (nama, harga, aturan Add ingredient, satu per satu). Pemilik menilai ini terlalu ribet: mengganti harga satu sirup berarti mengedit setiap menu.

## Apa yang dibangun

1. **Kategori menu bisa ditandai Add-on** (Menu categories → centang `Add-on category`). Kategori add-on dan isinya tidak tampil di kasir maupun menu QR.
2. **Item add-on dibuat seperti menu biasa** di Menus & recipes: nama, harga (= harga tambahan), resep (= bahan yang dipotong per porsi). Form menyembunyikan bagian yang tidak relevan (foto, station, jenis produk, label, harga delivery, standard options, option groups, combo).
3. **Di menu minuman, bagian Standard options** muncul satu kotak centang per kategori add-on aktif (misalnya Syrup, Topping). Dicentang = menu itu mendapat grup pilihan bernama kategori itu, berisi semua item add-on aktif di kategori itu.
4. **Grup add-on diisi dan diperbarui otomatis oleh server.** Ganti harga, resep, nama, atau tambah/nonaktifkan item add-on → semua menu yang mencentang kategorinya ikut berubah.

## Aturan grup add-on di menu

- Nama grup = nama kategori. Opsional, boleh pilih banyak.
- Urutan: setelah grup standar dan grup manual (sort_order `1000 + urutan kategori`), jadi di pop up kasir tiga grup buatan terakhir (misalnya Milk | Syrup | Topping) berbagi satu baris tiga kolom.
- Satu opsi per item add-on aktif: nama item, selisih harga = harga item, aturan resep `ADD` per baris resep item (bahan + takaran). Item tanpa resep tetap boleh (hanya harga).
- Opsi tidak pernah jadi bawaan (is_default 0).
- Stok bahan add-on habis → opsi tampil Sold out (logika ketersediaan varian yang sudah ada).
- Kategori add-on nonaktif atau tanpa item aktif → grupnya tidak tampil (tetap tersimpan, muncul lagi saat ada item).
- Tanda Add-on dicabut dari kategori → grup itu dihapus dari semua menu.
- Pesanan lama tidak terpengaruh: order menyimpan nama dan harga varian sebagai snapshot.

## Batasan (keputusan)

- Add-on hanya **menambah** bahan. Mengganti bahan (susu → oat milk) tetap memakai grup manual.
- Item add-on harus produk REGULAR tanpa grup pilihan sendiri (tidak ada add-on bertingkat).
- Semua item di kategori yang dicentang ikut ke menu (opsi per menu tidak bisa dimatikan satu per satu; bisa ditambah nanti bila perlu).

## Pendekatan

Dipilih: **server menyalin item add-on menjadi grup varian biasa** (penanda `variant_groups.addon_category_id`, `variants.addon_product_id`) dan menyinkronkannya setiap kali item/kategori berubah. Kasir, menu QR, harga, potong stok, HPP dan laporan tetap memakai jalur varian yang sudah ada tanpa perubahan.

Ditolak: menautkan produk add-on langsung ke order item (relasi baru di order, BOM, struk, laporan): jauh lebih besar dan berisiko untuk hasil yang sama di layar.

Ditolak: halaman Add-ons terpisah: pemilik memilih memakai Menus & recipes yang sudah dikenal.
