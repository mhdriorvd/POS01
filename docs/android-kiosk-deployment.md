# POS01: Panduan Deploy Tablet Android (Kiosk Mode dan Cetak Bluetooth)

> Lingkup: membungkus web app POS01 (`dist/`) menjadi aplikasi Android dengan Capacitor, memasang plugin native `PosHardware` (Lock Task Kiosk Mode, layar tetap menyala, cetak ESC/POS lewat Bluetooth Classic SPP), memasangnya ke tablet kasir, lalu memverifikasinya dengan checklist pra-rilis `design.md` bagian 7.
> Semua perintah ditulis untuk Windows PowerShell. Memakai `npm.cmd` dan `npx.cmd` karena PowerShell dapat memblokir skrip `.ps1` bawaan `npm`/`npx`.

Komponen yang sudah ada di repo:

| Berkas | Fungsi |
|---|---|
| `capacitor.config.ts` | `appId` `com.pos01.kasir`, `appName` `POS01`, `webDir` `dist` |
| `android-native/PosHardwarePlugin.java` | Plugin Capacitor `PosHardware`: `enableKioskMode`, `disableKioskMode`, `listPairedBluetoothPrinters`, `printEscPosRaw` |
| `android-native/PosDeviceAdminReceiver.java` | Komponen admin yang diwajibkan `dpm set-device-owner` untuk Lock Task penuh |
| `src/client/lib/hardware/androidBridge.ts` | Sisi JavaScript yang memanggil plugin (`registerPlugin('PosHardware')`) |

Folder `android/` belum ada di repo. Folder itu dibuat oleh `npx.cmd cap add android` (langkah 2) dan dikerjakan di workstation yang memiliki JDK dan Android SDK.

---

## 1. Pasang JDK 21 dan Android SDK di Windows

### 1.1 JDK 21

Capacitor 9 meng-compile modul Android-nya dengan Java 21 (`JavaVersion.VERSION_21` di `node_modules/@capacitor/android/capacitor/build.gradle`), sehingga JDK 17 tidak cukup. Gunakan JDK 21 atau yang lebih baru.

```powershell
winget install EclipseAdoptium.Temurin.21.JDK
```

Tutup lalu buka ulang PowerShell, kemudian periksa:

```powershell
java -version
```

Keluaran harus menunjukkan versi `21`. Jika `JAVA_HOME` belum terisi oleh installer, isi dengan folder hasil instal (sesuaikan nomor versinya):

```powershell
[Environment]::SetEnvironmentVariable('JAVA_HOME', 'C:\Program Files\Eclipse Adoptium\jdk-21.0.x.x-hotspot', 'User')
```

### 1.2 Android SDK

1. Pasang Android Studio: `winget install Google.AndroidStudio`, lalu jalankan sekali agar wizard mengunduh SDK.
2. Buka `More Actions` > `SDK Manager` dan pastikan terpasang:
   - **SDK Platform** dengan API level yang sama dengan `compileSdkVersion` di `android/variables.gradle` (Capacitor 9.2.1 memakai `37`; periksa angkanya setelah langkah 2).
   - **Android SDK Build-Tools**.
   - **Android SDK Platform-Tools** (berisi `adb`).
   - **Android SDK Command-line Tools (latest)**.
3. Set variabel lingkungan (sesuaikan nama pengguna Windows):

```powershell
[Environment]::SetEnvironmentVariable('ANDROID_HOME', "$env:LOCALAPPDATA\Android\Sdk", 'User')
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
[Environment]::SetEnvironmentVariable('Path', "$userPath;$env:LOCALAPPDATA\Android\Sdk\platform-tools", 'User')
```

4. Tutup lalu buka ulang PowerShell, terima lisensi SDK, dan periksa `adb`:

```powershell
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat" --licenses
adb version
```

---

## 2. Build web dan buat proyek Android

Jalankan dari akar repo (`C:\RIO\POS01`).

```powershell
npm.cmd install
npm.cmd run build
npx.cmd cap add android
```

- `npm.cmd run build` menghasilkan `dist/` (nilai `webDir`).
- `npx.cmd cap add android` membuat folder `android/` dan memakai `appId` dari `capacitor.config.ts` sebagai `applicationId` serta nama package Java. Hasilnya `android\app\src\main\java\com\pos01\kasir\MainActivity.java`.
- `cap add android` hanya dijalankan sekali. Setelah itu gunakan `npm.cmd run cap:sync` (build web lalu `cap sync android`) setiap `dist/` berubah.
- Folder `android/` membawa `.gitignore` sendiri (hasil build dan aset salinan web sudah dikecualikan). Commit folder ini setelah langkah 3 selesai agar perubahan `MainActivity` dan manifest tidak hilang.

---

## 3. Pasang plugin native ke proyek Android

### 3.1 Salin berkas Java

```powershell
$dst = 'android\app\src\main\java\com\pos01\kasir'
Copy-Item android-native\PosHardwarePlugin.java $dst
Copy-Item android-native\PosDeviceAdminReceiver.java $dst
```

Kedua berkas sudah memakai `package com.pos01.kasir;`, sama dengan `appId`. Jika `appId` diganti, ganti juga baris `package` di kedua berkas dan folder tujuannya.

### 3.2 Daftarkan plugin di `MainActivity`

Plugin lokal tidak ditemukan otomatis. Ganti isi `android\app\src\main\java\com\pos01\kasir\MainActivity.java` menjadi (`registerPlugin` harus dipanggil **sebelum** `super.onCreate`):

```java
package com.pos01.kasir;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PosHardwarePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
```

### 3.3 Izin Bluetooth di `AndroidManifest.xml`

Edit `android\app\src\main\AndroidManifest.xml`. Tambahkan izin berikut di dalam `<manifest>`, di bawah `<uses-permission android:name="android.permission.INTERNET" />`:

```xml
<!-- Bluetooth Classic SPP -->
<!-- Android 11 ke bawah: izin lama, hanya berlaku sampai API 30 -->
<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />
<!-- Android 12 ke atas: izin runtime "Perangkat di sekitar" -->
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
<uses-permission
    android:name="android.permission.BLUETOOTH_SCAN"
    android:usesPermissionFlags="neverForLocation" />
```

`BLUETOOTH_CONNECT` dipakai untuk membaca daftar printer terpasang dan membuka koneksi. `BLUETOOTH_SCAN` dipakai plugin untuk `cancelDiscovery()` sebelum menyambung. Plugin tidak memindai perangkat baru, jadi `neverForLocation` menghindari kebutuhan izin lokasi. Plugin meminta izin runtime ini sebelum menampilkan daftar printer atau mencetak; jika deklarasi di manifest hilang, panggilan ditolak dengan kode `BLUETOOTH_PERMISSION_DENIED`.

### 3.4 Komponen admin untuk Lock Task penuh

Di dalam `<application>` (setelah `<provider>`), tambahkan:

```xml
<receiver
    android:name=".PosDeviceAdminReceiver"
    android:exported="true"
    android:permission="android.permission.BIND_DEVICE_ADMIN">
    <meta-data
        android:name="android.app.device_admin"
        android:resource="@xml/device_admin" />
    <intent-filter>
        <action android:name="android.app.action.DEVICE_ADMIN_ENABLED" />
    </intent-filter>
</receiver>
```

Buat `android\app\src\main\res\xml\device_admin.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<device-admin xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-policies />
</device-admin>
```

Tanpa komponen ini `dpm set-device-owner` (langkah 6) gagal, dan Lock Task hanya berjalan sebagai *screen pinning* yang meminta konfirmasi.

---

## 4. Sinkronkan dan build APK

```powershell
npm.cmd run cap:sync
cd android
.\gradlew.bat assembleDebug
cd ..
```

Build pertama mengunduh Gradle dan dependensi Android sehingga memerlukan internet dan beberapa menit. APK hasilnya: `android\app\build\outputs\apk\debug\app-debug.apk`.

| Gejala | Penyebab dan tindakan |
|---|---|
| `SDK location not found` | `ANDROID_HOME` belum terbaca. Buka ulang PowerShell, atau buat `android\local.properties` berisi `sdk.dir=C\:\\Users\\<nama>\\AppData\\Local\\Android\\Sdk`. |
| `invalid source release: 21` atau `Unsupported class file major version` | JDK di `JAVA_HOME` lebih lama dari 21. Perbaiki langkah 1.1. |
| `cannot find symbol PosDeviceAdminReceiver` atau `PosHardwarePlugin` | Berkas Java belum disalin ke folder package yang benar (langkah 3.1). |
| `Failed to find ... Platform` / lisensi belum diterima | Jalankan `sdkmanager.bat --licenses` dan pasang platform yang diminta lewat SDK Manager. |

---

## 5. Pasang APK ke tablet

1. Di tablet: aktifkan `Opsi pengembang` (ketuk `Nomor build` 7 kali di `Tentang tablet`), lalu aktifkan `Debugging USB`.
2. Sambungkan tablet ke PC dengan kabel USB, terima dialog "Izinkan debugging USB", lalu periksa:

```powershell
adb devices
```

Tablet harus tampil dengan status `device` (bukan `unauthorized`).

3. Pasang dan jalankan:

```powershell
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
adb shell am start -n com.pos01.kasir/.MainActivity
```

---

## 6. Aktifkan Lock Task Kiosk Mode (device owner)

Plugin memakai `Activity.startLockTask()` dan menyembunyikan bilah sistem lewat `WindowInsetsController` (API 30 ke atas, dengan cadangan `SYSTEM_UI_FLAG_*` untuk API di bawahnya). `FLAG_KEEP_SCREEN_ON` dipasang terpisah, sekali saat aplikasi dimuat, dan tetap berlaku selama aplikasi hidup.

- **Tanpa device owner:** Android hanya memunculkan konfirmasi *screen pinning* (dan harus diaktifkan di pengaturan Android). Kasir masih bisa keluar dengan gestur sistem, sehingga `AUD-02` tidak terpenuhi penuh. Mode kios hanya masuk lewat tombol manual (langkah 6.3).
- **Dengan device owner:** `PosHardwarePlugin` mendaftarkan paket `com.pos01.kasir` sebagai paket Lock Task (`setLockTaskPackages`) lalu memanggil `startLockTask()` tanpa dialog konfirmasi, dan masuk otomatis setiap aplikasi dimuat atau kembali ke layar depan (langkah 6.3). Ini jalur yang dipakai untuk tablet kasir.

### 6.1 Syarat tablet

`dpm set-device-owner` hanya berhasil bila tablet **tidak memiliki akun apa pun** (Google, Samsung, dan lainnya) dan hanya memiliki **satu pengguna**. Cara paling mudah: tablet baru atau hasil reset pabrik, lewati penambahan akun saat wizard awal, lalu pasang APK (langkah 5).

### 6.2 Jadikan POS01 device owner

```powershell
adb shell dpm set-device-owner com.pos01.kasir/.PosDeviceAdminReceiver
```

Hasil yang diharapkan: `Success: Device owner set to package ...`.

| Pesan galat | Tindakan |
|---|---|
| `already some accounts on the device` | Hapus semua akun di `Pengaturan` > `Akun`, atau reset pabrik. |
| `already several users` | Hapus pengguna tambahan di `Pengaturan` > `Sistem` > `Banyak pengguna`. |
| `Unable to set device owner` / `not a device admin` / `BadParcelable` | Receiver belum terdaftar benar. Periksa langkah 3.4, build ulang, pasang ulang APK. |

### 6.3 Perilaku otomatis dan tombol manual

- **Layar tetap menyala:** `FLAG_KEEP_SCREEN_ON` dipasang saat aplikasi dimuat dan berlaku selama aplikasi hidup, tidak bergantung pada mode kios. `Matikan mode kios` tidak mematikannya.
- **Dengan device owner (langkah 6.2):** setiap kali aplikasi dimuat atau kembali ke layar depan, plugin langsung masuk Lock Task dan menyembunyikan bilah sistem tanpa ketukan apa pun, jadi `Aktifkan mode kios` tidak perlu ditekan lagi setelah aplikasi dimulai ulang. Aplikasi tetap perlu dibuka; belum ada pengaturan buka-otomatis saat tablet menyala.
- **Tanpa device owner:** tidak ada masuk otomatis. Gunakan tombol manual di aplikasi: menu `Perangkat` > `Printer Bluetooth` > bagian `Mode kios tablet Android` > `Aktifkan mode kios`. Ulangi setiap aplikasi dimulai ulang.
- **Keluar yang disengaja:** `Matikan mode kios` (tempat yang sama) keluar dari Lock Task dan mengembalikan bilah sistem. Penanda keluar ini disimpan di instance plugin milik Activity yang sedang terbuka, bukan di proses aplikasi. Selama Activity itu masih hidup, kembali ke layar depan (misalnya setelah mengunci layar atau membuka `Pengaturan` Android) tidak memasukkan Lock Task lagi. Jika Activity dibuat ulang, instance plugin baru dimuat dan jalur otomatis aktif lagi, meskipun prosesnya sama: misalnya aplikasi ditutup paksa lalu dibuka lagi, atau Android menutup Activity di latar belakang lalu membukanya kembali. `Aktifkan mode kios` juga membatalkan keluar tersebut.

### 6.4 Melepas status device owner

Jalur normalnya reset pabrik. Pada tablet uji, pasang APK dengan atribut `android:testOnly="true"` pada elemen `<application>`, lalu jalankan:

```powershell
adb shell dpm remove-active-admin com.pos01.kasir/.PosDeviceAdminReceiver
```

APK dengan `android:testOnly="true"` hanya bisa dipasang atau dipasang ulang dengan flag `-t`. Perintah `adb install -r` di langkah 5 ditolak dengan `INSTALL_FAILED_TEST_ONLY`, jadi untuk APK ini gunakan:

```powershell
adb install -t -r android\app\build\outputs\apk\debug\app-debug.apk
```

---

## 7. Pairing dan uji cetak printer Bluetooth

> **Prasyarat yang memblokir: selesaikan langkah 8 lebih dulu.** Langkah 7 dan 9 membutuhkan POS01 yang sudah login ke server (`/pos` di tablet kasir, `/kds` di tablet relay). Selama keputusan di langkah 8 belum diterapkan, aplikasi di tablet tidak dapat menjangkau API sehingga tidak bisa login, dan langkah 7 serta 9 belum bisa dikerjakan. Pairing Bluetooth di `Pengaturan` Android (butir 1) boleh dikerjakan lebih awal.

1. Nyalakan printer thermal (58mm atau 80mm), lalu pasangkan di `Pengaturan` > `Bluetooth` pada tablet. Kode pairing (PIN) mengikuti buku petunjuk printer.
   - **Tablet dengan device owner (langkah 6.2):** Lock Task memblokir `Pengaturan` Android selama mode kios aktif. Untuk memasangkan printer baru atau printer pengganti: buka `Printer Bluetooth` lalu tekan `Matikan mode kios`, pasangkan printer di `Pengaturan` > `Bluetooth`, kembali ke POS01, lalu tekan `Aktifkan mode kios` (atau tutup paksa dan buka lagi aplikasinya).
2. Buka POS01 > `Perangkat` > `Printer Bluetooth` (judul modal `Pengaturan printer Bluetooth`). Pilih printer di daftar `Pilih printer terpasang` untuk struk kasir, Bar, dan Dapur, lalu tekan `Simpan pengaturan`. Daftar memuat semua perangkat Bluetooth yang sudah terpasang, bukan hanya printer.
3. Pada Android 12 ke atas, kali pertama membuka daftar atau mencetak muncul dialog `Perangkat di sekitar`. Pilih `Izinkan`. Jika sempat ditolak, ubah di `Pengaturan` > `Aplikasi` > `POS01` > `Izin`.
4. Tekan `Tes cetak kasir`. Struk harus tercetak tanpa dialog cetak browser.

**Deteksi kertas habis (upaya terbaik).** Setelah tersambung dan sebelum menulis data struk, plugin mengirim `DLE EOT 4` (byte `0x10 0x04 0x04`, status sensor kertas) dan menunggu satu byte jawaban sampai sekitar 300 ms, tanpa pernah memblokir pembacaan. Jika jawaban datang dan bit 5 dan 6 menyala (`0x60`), cetak ditolak dengan kode `PRINTER_PAPER_OUT` dan tidak ada byte struk yang dikirim. Pekerjaan itu masuk antrean gagal dengan notifikasi dan tombol `Coba cetak ulang`, dan setelah kertas diisi tidak ada struk ganda. Banyak printer tidak menjawab perintah ini. Pada printer seperti itu plugin menunggu sampai batas waktu lalu tetap mencetak, sehingga kertas habis tidak terdeteksi: data diterima printer, pekerjaan dianggap berhasil, dan tidak ada notifikasi. Uji perilaku tiap model printer yang dipakai (langkah 9).

Kode galat yang dikembalikan plugin ke aplikasi:

| Kode | Arti | Tindakan |
|---|---|---|
| `BLUETOOTH_UNAVAILABLE` | Tablet tanpa Bluetooth, Bluetooth mati, atau layanan cetak berhenti | Nyalakan Bluetooth; mulai ulang aplikasi |
| `BLUETOOTH_PERMISSION_DENIED` | Izin Android 12+ ditolak atau belum dideklarasikan di manifest | Izinkan di pengaturan aplikasi; periksa langkah 3.3 |
| `BLUETOOTH_DISCONNECTED` | Gagal menyambung atau menulis ke printer (mati, di luar jangkauan, belum terpasang) | Periksa daya, jarak, dan pairing, lalu `Coba cetak ulang` |
| `PRINTER_PAPER_OUT` | Printer menjawab status sensor dan melaporkan kertas habis (tidak ada data struk yang dikirim) | Isi kertas, lalu `Coba cetak ulang` |
| `INVALID_PRINTER_MAC` | Alamat MAC bukan format `AA:BB:CC:DD:EE:FF` | Pilih ulang printer dari daftar |
| `EMPTY_PRINT_DATA` | Data struk kosong atau bukan Base64 valid | Laporkan sebagai bug aplikasi |
| `KIOSK_UNAVAILABLE` | `startLockTask`/`stopLockTask` gagal atau tidak berjalan di Android native | Periksa langkah 6 |

### 7.1 Tablet KDS Bar/Dapur sebagai relay cetak (PRD 2.2 jalur 2)

Dipakai bila printer Bar atau Dapur berada di luar jangkauan Bluetooth tablet kasir (lebih dari sekitar 10 meter atau terhalang sekat tebal). Tablet Android di Bar/Dapur membuka `/kds` dan mencetak tiket stasiunnya ke printer di dekatnya. Bila layar KDS berupa monitor atau browser biasa (bukan aplikasi Android ini), jalur relay tidak tersedia: gunakan jalur 1 dari tablet kasir.

1. **APK sama dengan tablet kasir.** Pasang `app-debug.apk` yang sama lewat langkah 5. Tidak ada build atau `appId` terpisah.
2. **Device owner dan mode kios berlaku sama.** Untuk tablet yang dipasang permanen di Bar/Dapur, ikuti langkah 6.1 dan 6.2 agar Lock Task masuk otomatis. `KEEP_SCREEN_ON` tetap berlaku selama aplikasi terbuka, dengan atau tanpa device owner. Tanpa device owner, mode kios hanya manual lewat `Printer Bluetooth` > `Aktifkan mode kios` di header `/kds`.
3. **Pairing printer terdekat.** Pasangkan printer Bar atau Dapur yang dekat dengan tablet ini di `Pengaturan` > `Bluetooth` (butir 1 langkah 7). Bila device owner sudah aktif, tekan `Matikan mode kios` dulu.
4. **Buka `/kds`.** Langkah 8 harus sudah selesai. Catatan keterbatasan saat ini: WebView tidak memiliki bilah alamat, dan login akun Barista atau Dapur diarahkan ke `/pos` yang menolak akses tanpa tautan ke `/kds`. Sampai rute login per peran diperbaiki, masuk dengan akun Kasir, buka menu navigasi kasir, lalu pilih `KDS Bar/Dapur`. Relay cetak tidak bergantung pada peran akun.
5. **Atur relay lewat tombol `Printer Bluetooth` di header `/kds`.** Modal `Pengaturan printer Bluetooth` di sini hanya berisi printer Bar dan Dapur (tanpa printer struk kasir). Tekan `Cari printer terpasang`, lalu di bagian `Printer Bar Minuman` atau `Printer Dapur Makanan`:
   - pilih printer di `Pilih printer terpasang`,
   - pastikan `Aktif` dicentang,
   - pilih `Relay Tablet KDS` (ini mengisi `relayMode: KDS` pada konfigurasi perangkat),
   - atur `Lebar kertas thermal` sesuai printer, lalu tekan `Simpan pengaturan`.

   Pengaturan disimpan di tablet ini dan langsung dipakai tanpa memuat ulang halaman. Stasiun yang printernya tidak dekat tablet ini biarkan di `Dari Kasir (POS)` atau tanpa alamat MAC, sehingga tablet ini tidak mencetaknya.
6. **Samakan di tablet kasir.** Di tablet kasir buka `Perangkat` > `Printer Bluetooth` dan pilih `Relay Tablet KDS` untuk stasiun yang sama. Dengan begitu kasir tidak ikut mencetak tiket itu (atau mencoba menyambung ke printer di luar jangkauan).
7. **Perilaku relay.** Tablet relay mencetak tiket yang diumumkan server selama `/kds` terbuka. Tiket yang dibuat saat tablet mati, aplikasi tertutup, atau sebelum `/kds` dibuka tidak dicetak susulan; tiket itu tetap tampil di layar KDS. Cetak yang gagal (printer mati, di luar jangkauan, kertas habis) memunculkan notifikasi `Gagal mencetak` dengan `Coba cetak ulang` dan tidak menghalangi tombol status tiket.
8. **Uji.** Mode relay tidak memiliki tombol tes cetak. Buat pesanan uji dari tablet kasir yang berisi menu stasiun tersebut, lalu pastikan tiketnya tercetak satu kali di printer dekat tablet KDS dan tidak tercetak di kasir.

---

## 8. Prasyarat yang memblokir langkah 7 dan 9: alamat server API belum diatur oleh wrapper ini

> Langkah 7 (termasuk 7.1) dan 9 membutuhkan aplikasi yang sudah login ke server. Keduanya belum bisa dikerjakan sebelum keputusan di bagian ini diterapkan dan tablet berhasil login.

Client memanggil API dengan path relatif (`/api/...`, termasuk `/api/events`) dan sesi berbasis cookie (`credentials: 'include'`). Di dalam WebView Capacitor, halaman dimuat dari aset `dist/` yang dibundel pada `https://localhost`, sehingga path relatif tersebut tidak menuju server POS01. Server di `src/server` juga belum menyajikan `dist/` dan belum memiliki konfigurasi CORS.

Sebelum tablet dipakai kasir, tentukan cara tablet menjangkau server (misalnya base URL API di client beserta CORS dan cookie lintas origin di server). Keputusan ini berada di luar wrapper Capacitor dan di luar lingkup Task ini. Konfigurasi `server.url` Capacitor tidak dipakai karena dokumentasi Capacitor menyebutnya tidak ditujukan untuk produksi.

---

## 9. Checklist verifikasi pra-rilis di tablet fisik

Bagian ini disalin dari `design.md` bagian 7. Kerjakan setelah langkah 1 sampai 8 selesai dan mode kios aktif. Langkah 8 memblokir: tanpa akses ke server, aplikasi tidak bisa login, sehingga checklist ini belum bisa dikerjakan.

- [ ] **12 Poin Audit (`AUD-01` s/d `AUD-12`):** lolos uji langsung pada tablet Android fisik dalam Lock Task Kiosk Mode.
- [ ] **Uji Jam Sibuk (30 Detik):** kasir memilih meja, memasukkan 6 item (termasuk 1 menu bervarian dan catatan), memakai kupon, dan menyelesaikan pembayaran tunai dalam `< 25 detik` tanpa keyboard virtual menghalangi layar.
- [ ] **Kontras Terukur (`contrast-check.py`):** seluruh pasangan warna teks (`≥ 4.5:1`), batas kontrol interaktif (`≥ 3.0:1`), dan teks di atas foto (`scrim solid`) lolos WCAG 2.2 AA.
- [ ] **Keyboard & Semantik (R-32, R-39):** seluruh layar dapat dioperasikan dengan `Tab`, `Enter`, `Space`, dan `Escape`; `cursor: pointer` aktif di seluruh kontrol; tidak ada `<div onClick>`.
- [ ] **UI States Lengkap (R-27):** empty, loading, dan error state tersedia pada katalog, keranjang, antrean QR, KDS, menu pelanggan, dan laporan admin dengan penyebab dan aksi lanjutan yang jelas.
- [ ] **Zoom & Mobile Keyboard (R-03, R-35):** halaman web QR menu dan admin lolos pembesaran 200% tanpa teks terpotong atau scroll horizontal, dan keyboard HP tidak menutupi input aktif.
- [ ] **Performa Media (R-40):** seluruh `<img>` memiliki `width`/`height` + `aspect-ratio: 4 / 3`, gambar di atas lipatan memakai `fetchpriority="high"`, banner offline tidak menggeser posisi tombol kasir, dan tidak ada metrik performa yang diklaim tanpa pengukuran nyata.
- [ ] **Bahasa & Kebersihan Copy (R-02, R-15, R-16):** 100% Bahasa Indonesia konsisten, nol em dash pada teks UI, nol emoji dekoratif, dan semua CTA spesifik terhadap aksinya.

Pemeriksaan tambahan yang langsung menguji wrapper ini (bagian dari `design.md` bagian 6.1, bukan klaim performa):

- [ ] Pada tablet dengan device owner, bilah status dan navigasi Android tidak tampil dan kasir tidak bisa keluar ke layar utama Android. Tutup paksa aplikasi lalu buka lagi: mode kios aktif tanpa menekan `Aktifkan mode kios`.
- [ ] Setelah `Matikan mode kios`, kunci lalu buka layar tablet: Lock Task tidak masuk lagi sendiri sampai aplikasi dimulai ulang atau `Aktifkan mode kios` ditekan.
- [ ] Layar tidak mati sendiri selama aplikasi terbuka, termasuk setelah `Matikan mode kios` (`KEEP_SCREEN_ON`).
- [ ] Tombol terbawah tidak bertabrakan dengan jepitan stand tablet (`padding-bottom` minimal `20px` di atas `env(safe-area-inset-bottom)`).
- [ ] `Tes cetak kasir` mencetak struk tanpa dialog cetak browser.
- [ ] **Waktu cetak terukur (PRD bagian 6, `< 1.5 detik`):** dengan stopwatch, mulai saat kasir mengetuk `Selesaikan pembayaran` di modal `Bayar` dan berhenti saat kertas pertama keluar dari printer. Ukur terpisah untuk struk kasir, tiket Bar, dan tiket Dapur (termasuk lewat tablet relay KDS bila dipakai), masing-masing 5 kali, lalu catat nilai terlama per printer. Lolos bila setiap nilai terlama `< 1.5 detik`. Tulis hasil ukur apa adanya; jangan mengklaim angka tanpa pengukuran di tablet dan printer fisik.
- [ ] Tablet relay KDS (bila dipakai, langkah 7.1): pesanan dari kasir yang berisi menu Bar atau Dapur tercetak satu kali di printer dekat tablet KDS dan tidak tercetak di kasir. Matikan printer relay lalu buat pesanan lagi: notifikasi `Gagal mencetak` muncul di `/kds` tanpa menutupi tombol tiket, dan `Coba cetak ulang` mencetak setelah printer menyala.
- [ ] Kertas habis: kosongkan roll printer struk, lalu tekan `Tes cetak kasir`. Catat per model printer. Jika printer menjawab status sensor, muncul notifikasi `Gagal mencetak` dengan `Coba cetak ulang` dan tidak ada data tercetak; setelah kertas diisi, `Coba cetak ulang` mencetak struk satu kali. Jika printer tidak menjawab, struk hilang tanpa notifikasi, dan kasir harus memeriksa kertas secara manual.
