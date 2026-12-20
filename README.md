# Prototipe PWA perpusxu

Aplikasi baca orisinal untuk katalog perpusxu. Tugas ini terpisah dari web/Blogger: tidak ada tema, postingan, halaman, label, atau setelan Blogger yang diubah. Aplikasi membaca feed publik `https://perpusxu.blogspot.com/feeds/posts/default` melalui JSONP `alt=json-in-script` dengan pagination 150 entry per permintaan.

## Struktur

```text
00_MULAI/
  README-MULAI-DISINI.txt
app/
  index.html
  styles.css
  app.js
  manifest.webmanifest
  sw.js
  icons/
    icon-192.png
    icon-512.png
    icon-maskable-512.png
    apple-touch-icon.png
uji/
  screenshot-mobile.png
  screenshot-desktop.png
README.md
```

## Fitur prototipe

- Beranda dengan statistik seri, chapter, dan genre dari feed live.
- Katalog Semua, Novel, dan Komik.
- Genre Grid/Kolom, pencarian genre, sortir Populer/A–Z; bawaan Grid bila genre lebih dari 12 dan Kolom bila 12 atau kurang.
- Pencarian seri dan chapter.
- Detail seri, metadata, bookmark, dan daftar chapter.
- Reader dengan sanitasi HTML, Sebelumnya/Berikutnya, daftar chapter, progres scroll, dan riwayat.
- Bookmark dan Buku Saya lokal.
- Pengaturan tema Terang/Sepia/Gelap, lima warna aksen, dan ukuran teks reader.
- Tombol Instal memakai `beforeinstallprompt` bila browser menyediakannya, dengan petunjuk Android dan iOS.
- Unduh chapter ke penyimpanan lokal browser dan baca chapter itu saat feed tidak dapat dimuat.
- Ekspor dan impor cadangan JSON untuk bookmark, riwayat, unduhan, dan pengaturan.
- Navigasi bawah Beranda, Genre, Bookmark, Buku Saya; responsif mobile dan desktop.

## Menjalankan lokal

Service worker tidak berjalan dari `file://`. Jalankan server statis dari folder `app/`:

```bash
cd app
python3 -m http.server 4173
```

Buka `http://localhost:4173`. Di localhost, manifest dan service worker dapat diuji, tetapi instalasi dari HP tetap memerlukan alamat HTTPS publik.

## Deploy HTTPS

Terbitkan **isi folder `app/`** sebagai root situs HTTPS. Jangan menerbitkan folder paket induk sebagai root bila ingin `index.html`, `manifest.webmanifest`, dan `sw.js` berada di root aplikasi.

### Subdomain sendiri

Contoh alamat akhir: `https://app.domain-anda.com/`.

1. Buat subdomain `app` di panel DNS/hosting.
2. Arahkan subdomain ke hosting statis yang dipilih.
3. Unggah isi `app/` ke root subdomain.
4. Aktifkan HTTPS dan pastikan sertifikat valid.
5. Buka alamatnya di Chrome Android, lalu ketuk **Instal Aplikasi**.
6. Di iPhone, buka di Safari, ketuk **Bagikan**, lalu **Tambahkan ke Layar Utama**.

### GitHub Pages

1. Buat repositori khusus aplikasi, terpisah dari repositori web lain.
2. Salin isi `app/` ke root repositori atau folder publik yang dipilih.
3. Aktifkan GitHub Pages dari branch/folder tersebut.
4. Bila memakai domain sendiri, atur custom domain di GitHub Pages dan DNS sesuai petunjuk GitHub, lalu aktifkan Enforce HTTPS.
5. Uji manifest, service worker, tombol instal, dan mode offline pada alamat HTTPS final.

Catatan: keputusan pemutusan koneksi GitHub dan nama domain Dg belum selesai, jadi prototipe ini belum diterbitkan ke GitHub Pages.

## Batas instalasi dan data

- PWA penuh tidak dapat dipasang langsung dari `perpusxu.blogspot.com` karena Blogger tidak memberi kendali file root untuk manifest dan service worker aplikasi ini.
- Prototipe belum online, sehingga belum bisa dipasang dari HP sampai diterbitkan melalui HTTPS.
- Prompt instal otomatis ditentukan browser; tombol aplikasi memberi petunjuk manual bila prompt tidak tersedia.
- Bookmark, riwayat, pengaturan, dan chapter offline tersimpan di browser/perangkat masing-masing. Tidak ada login atau sinkronisasi lintas perangkat.
- Penyimpanan browser dapat dibersihkan oleh sistem atau pengguna; gunakan cadangan JSON di Buku Saya.
- Isi chapter disanitasi sebelum ditampilkan. Gambar eksternal tetap dimuat dari sumbernya dan dapat gagal bila sumber gambar tidak tersedia.
- Feed Blogger adalah sumber katalog. Postingan baru muncul setelah feed publik Blogger memperbaruinya dan aplikasi dimuat ulang.

## Langkah lanjutan yang disarankan

1. Pilih alamat HTTPS/subdomain final.
2. Terbitkan folder `app/`.
3. Uji instalasi di HP Android dan iPhone.
4. Tambahkan tombol/tautan Instal Aplikasi di Blogger sebagai tugas web terpisah.
5. Bila nanti ingin APK, bungkus PWA final sebagai Trusted Web Activity setelah alamat HTTPS dan Digital Asset Links siap.
