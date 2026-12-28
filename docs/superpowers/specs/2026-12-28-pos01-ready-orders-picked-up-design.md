# POS01 Part 3: pesanan siap dan Picked up

Tanggal: 2026-12-28. Menggantikan §6.5 di `2026-12-24-pos01-redesign-terracotta-design.md`
(penghitung teks "QR 2 · Draft 3 · Ready 1" dan laci gabungan tidak dibangun).

## Maksud

Setelah dapur atau bar menyelesaikan semua tiket sebuah pesanan, pesanan itu berstatus `READY`
dan tetap begitu selamanya: belum ada yang bisa menutupnya, dan kasir tidak melihat pesanan mana
yang sudah bisa diserahkan. Di Azhariv yang memanggil pelanggan dan menyerahkan pesanan bisa
kasir, bisa juga barista (pemilik, 2026-12-28). Part 3 memberi keduanya daftar pesanan siap dan
satu tombol untuk menandainya selesai.

## Tujuan

- Kasir melihat berapa pesanan siap dari bar atas, mendapat toast singkat saat ada yang baru siap,
  dan bisa membuka daftar pesanan siap serta pesanan yang masih dibuat.
- Kasir (di kasir) dan barista atau dapur (di tab Done KDS) bisa menandai pesanan siap sebagai
  selesai: `Picked up` untuk Takeaway dan Delivery, `Served` untuk Dine in.
- Pelacak pesanan tamu QR dan kedua layar ikut berubah tanpa dimuat ulang.

## Bukan tujuan

- Mengubah antrean QR (ikon QR dan lacinya tetap) atau Drafts dan History di kepala Bill.
- Bunyi atau getar (keputusan pemilik: angka dan toast saja).
- Mencatat siapa yang menandai selesai (tidak ada perubahan skema).
- Menandai selesai per item atau per tiket. Selesai selalu per pesanan.
- Mengubah laporan.

## Anti-tujuan

- Kasir memanggil pelanggan padahal sebagian pesanannya belum siap. Karena itu "siap" hanya
  ditentukan server (semua tiket `READY`, sama dengan `recomputeParentOrderStatus` di `kdsService` sekarang).
- Angka laporan harian berubah setelah pesanan ditandai selesai.
- Toast menumpuk atau muncul lagi untuk pesanan yang sudah pernah diumumkan.

## Keputusan pemilik (2026-12-28)

1. Tombol selesai ada **di kasir dan di KDS**.
2. Di kasir, daftar dibuka dari **ikon baru di bar atas, di sebelah ikon QR**, dengan angka seperti
   ikon QR.
3. Pesanan yang baru siap memberi tanda **angka dan toast singkat, tanpa bunyi**, hanya di kasir.
4. Pendekatan: **server menyediakan daftar pesanan aktif per pesanan** (di bawah).

## Pendekatan

1. **Daftar pesanan aktif per pesanan dari server (dipilih).** Endpoint baru untuk daftar dan untuk
   menandai selesai; laci kasir dan KDS memakai endpoint selesai yang sama. Aturan "siap" tetap di
   satu tempat.
2. Kasir membaca antrean tiket KDS dan mengelompokkannya sendiri. Kerja server lebih sedikit, tapi
   aturan "semua tiket selesai" tertulis dua kali dan data tiket tidak membawa nama, meja, dan tipe
   pesanan dengan lengkap. Ditolak karena bisa membuat kasir memanggil pelanggan terlalu cepat.
3. Penghitung teks dan laci gabungan dari spesifikasi lama. Ditolak karena membongkar ikon QR dan
   Drafts di Bill yang ditetapkan pemilik di Part 2a.

## Server

### `GET /api/orders/active` (OWNER, CASHIER)

Pesanan outlet pengguna yang **dibuat hari ini (WIB)** dan punya sedikitnya satu tiket KDS, dalam dua
daftar:

- `ready`: status `READY`, diurutkan dari yang paling lama siap.
- `inKitchen`: status `PAID` atau `IN_PROGRESS`, diurutkan dari yang paling lama dibuat.

Tiap pesanan berisi ringkasan, bukan pesanan lengkap: `id`, `orderNumber`, `orderType`,
`customerName`, `queueNumber`, meja (`tableCode` dan `tableLabel`, atau null), `deliveryChannel` dan
`externalOrderRef` untuk Delivery, `source` (`POS` atau `QR`), `createdAt`, `readyAt` (`ready_at` terbaru
di antara tiketnya, untuk `ready`), dan `stations`: satu entri per tiket berisi stasiun dan
status tiketnya. Tanpa harga, item, atau HPP, jadi tidak perlu `redactOrderForRole`.

Batas "hari ini" memakai hari WIB yang sama dengan laporan. Pesanan `READY` dari hari sebelumnya
tidak tampil, supaya pesanan lama yang tak pernah ditutup tidak membanjiri daftar (keputusan saya).

### `POST /api/orders/:id/complete` (OWNER, CASHIER, BARISTA, KITCHEN)

Semua peran yang bisa membuka KDS boleh memakainya, karena barista juga menyerahkan pesanan
(rencana lama hanya OWNER dan CASHIER).

- Hanya mengubah `READY` menjadi `COMPLETED` dan mengisi `updated_at`. Mengembalikan ringkasan
  pesanan yang sama dengan daftar di atas.
- Pesanan outlet lain atau yang tidak ada: 404.
- Status lain: 409. `COMPLETED`: `This order was already picked up.` Status sebelum siap:
  `This order isn't ready yet.` Status batal atau refund: `This order can't be completed.`
- Setelah commit, mempublikasikan `order.updated` (payload yang sama dengan `kdsService`) ke kanal
  `pos`, `kds`, dan `order:<id>`, jadi pelacak tamu QR berubah menjadi selesai.
- Tidak ada perubahan skema: `COMPLETED` sudah ada. `reportService` dan `REFUNDABLE_STATUSES`
  sudah memperlakukan `READY` dan `COMPLETED` sama. Undo tiket KDS sudah menolak pesanan
  `COMPLETED` (`UNDO_ALLOWED_ORDER_STATUSES`).

## Kasir

### Ikon di bar atas

- Tombol ikon bulat `48×48px` di kanan ikon QR, bentuk dan angkanya sama dengan ikon QR
  (`countBadge`). Angka = jumlah pesanan di `ready`; tanpa angka bila nol.
- `aria-label="Ready orders (n)"` (tanpa `(n)` bila nol), `title` yang sama, `aria-expanded`.
- Ikonnya pilihan builder dari Phosphor, selama bisa dibedakan dari ikon QR dan koneksi.

### Laci `Ready orders`

Laci kanan yang sama dengan laci QR (`PosDrawer`), dua bagian:

1. **Ready.** Per pesanan: nomor, nama pelanggan atau nomor antrean atau meja (yang terisi lebih
   dulu, Delivery menampilkan kanal dan nomor order), tipe pesanan, dan "Ready 4 min" yang
   diperbarui tiap menit. Tombol `48px`: `Picked up` untuk Takeaway dan Delivery, `Served` untuk
   Dine in. Sekali ketuk, tanpa konfirmasi.
   - Berhasil: baris hilang dan angka ikon turun.
   - 409: baris hilang juga (sudah diselesaikan orang lain atau statusnya berubah) dan daftar diambil
     ulang, tanpa pesan galat.
   - Galat lain: `Couldn't mark order [nomor] as picked up. Try again.` (atau `served`), baris tetap.
   - Kosong: `No orders are ready. They show up here when the kitchen and bar finish them.`
2. **In the kitchen.** Baca-saja: nomor, nama atau antrean atau meja, lalu per stasiun (`Bar`,
   `Kitchen`) statusnya (`QUEUED` tampil `Waiting`, `PREPARING` tampil `Making`, `READY` tampil `Ready`). Kosong: `Nothing is being made right now.`

### Toast pesanan baru siap

- Muncul saat sebuah id pesanan masuk `ready` yang belum ada di pengambilan sebelumnya. Tidak muncul
  pada pengambilan pertama setelah halaman dibuka, jadi membuka kasir tidak memunculkan toast untuk
  pesanan yang sudah lama siap.
- Isi: `Order [nomor] ([nama]) is ready` (tanpa kurung bila tidak ada nama, antrean, atau meja).
  Beberapa sekaligus: `3 orders are ready`. Ada tombol `View` yang membuka laci.
- Memakai toast pemberitahuan yang sudah ada di kasir. Bila toast itu belum bisa membawa tombol,
  builder menambahkannya tanpa mengubah toast lain.
- Tidak muncul selama laci `Ready orders` sedang terbuka.

### Data dan realtime

- Diambil saat kasir dibuka, lalu diambil ulang saat menerima `order.updated` atau
  `kds.ticket.updated` di kanal `pos` (keduanya sudah dipublikasikan), dengan debounce pendek supaya
  satu perubahan tiket tidak memicu beberapa permintaan.
- Offline: angka dan laci menampilkan data terakhir dengan keterangan
  `Offline. Showing the last update.`, dan tombol selesai nonaktif.

## KDS

- Tab `Done` tetap menampilkan tiket per stasiun. Tiket yang pesanannya `READY` mendapat tombol
  `Picked up` atau `Served` (`48px`) yang memanggil endpoint selesai. Pesanan dengan dua tiket
  menampilkan tombol di kedua kartunya; menekan salah satunya menutup pesanan.
- Tiket yang pesanannya `COMPLETED` tetap di tab Done (perilaku tab tidak diubah) dengan label
  `Picked up` atau `Served` di tempat tombol, dan tanpa tombol undo. Ini keputusan saya: barista
  bisa melihat bahwa pesanan sudah diserahkan.
- 409 dan galat lain diperlakukan seperti di kasir.

## Selesai bila

- Tes server:
  - `GET /api/orders/active`: peran (BARISTA dan KITCHEN ditolak), batas hari WIB, pembagian
    `ready` dan `inKitchen`, urutan, pesanan tanpa tiket KDS tidak tampil, tanpa harga atau HPP.
  - `POST /api/orders/:id/complete`: keempat peran boleh, 404 outlet lain, 409 per status,
    `order.updated` terkirim ke ketiga kanal.
  - Laporan harian memberi angka yang sama sebelum dan sesudah pesanan ditandai selesai.
- Tes client:
  - Ikon dengan dan tanpa angka, laci dengan dan tanpa isi, label `Picked up` dan `Served`.
  - Selesai berhasil, 409, dan galat lain.
  - Toast tidak muncul pada pengambilan pertama, muncul sekali untuk pesanan baru, dan memakai
    bentuk jamak untuk beberapa pesanan.
  - Keadaan offline.
  - KDS: tombol di tab Done, label setelah selesai, tanpa undo.
- Diperiksa di browser `1280×800`: ikon tidak membuat bar atas meluap, laci terbuka, toast tidak
  menutupi tombol `Pay`.

## Diserahkan ke builder

Ikon Phosphor untuk tombol, lama debounce, lama toast tampil, letak pasti label "Ready 4 min", dan
struktur komponen, selama keputusan di atas dipenuhi.
