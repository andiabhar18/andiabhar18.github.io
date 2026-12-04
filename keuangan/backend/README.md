# Mengaktifkan login dan Gmail

1. Buka [Apps Script](https://script.google.com/home) dengan akun Gmail penerima struk BRImo. Buat proyek pribadi, lalu salin isi Code.gs ke editor.
2. Di Project Settings, aktifkan tampilan manifest appsscript.json. Salin manifest dari folder ini. Manifest menggunakan Gmail API dengan akses baca saja. Jika memakai proyek Google Cloud sendiri, aktifkan Gmail API di proyek tersebut.
3. Di Project Settings → Script Properties, isi APP_USER dengan nama pengguna yang dipilih dan APP_PASSWORD dengan kata sandi login website. Simpan di proyek Google pribadi. Jangan masukkan nilai ini ke GitHub. Batasi editor proyek pada pemilik.
4. Pilih Deploy → New deployment → Web app. Jalankan sebagai pemilik (Me). Pilih akses Anyone agar halaman GitHub dapat menghubungi endpoint. Endpoint memeriksa sandi dan sesi sebelum membaca Gmail. Tinjau dan izinkan akses Gmail, lalu salin URL deployment yang berakhir /exec.
5. Isi endpoint di ../config.js dengan URL /exec itu dan commit. Buka /keuangan/ dari GitHub Pages dan masuk. Pada perangkat baru masukkan kredensial yang sama. Sesi berlaku maksimal enam jam dan dapat berakhir lebih awal. Ketika tab dimuat ulang dengan sesi aktif, dashboard membaca Gmail lagi.
6. Untuk memperbarui Code.gs, buat versi baru melalui Manage deployments. Untuk memutus seluruh akses, arsipkan deployment.

Dashboard mengenali QRIS bayar dan tampil, transfer sesama BRI dan antarbank, serta pembelian pulsa. Nominal transfer dan pulsa mencakup biaya yang tercantum pada struk. Setiap referensi dihitung sekali. Tanggal memakai waktu Makassar. Email BRI yang belum dikenali dilaporkan terpisah. Gunakan mutasi BRI untuk mencocokkan pengeluaran lain.

Sebelum aktivasi Gmail, impor file arsip pribadi yang diberikan terpisah sekali pada setiap perangkat. Arsip disimpan terenkripsi di browser. Refresh menghitung ulang dari arsip lokal. Setelah endpoint aktif, muat ulang dan masuk untuk membaca Gmail.

Database pribadi dibuat di Google Sheets saat sinkronisasi pertama. Manifest memerlukan Gmail baca saja dan drive.file untuk spreadsheet yang dibuat aplikasi. Biarkan database di Drive pemilik dan jangan bagikan. Script Properties menyimpan ID database dan posisi sinkronisasi. Refresh memeriksa pesan baru dengan tumpang tindih satu hari dan hanya mengambil isi pesan yang belum tersimpan. Permintaan periode lebih lama mengisi bagian riwayat yang belum dipindai. Dashboard dapat menampilkan hingga 366 hari per permintaan. Pemasukan bergantung pada adanya notifikasi kredit yang memiliki referensi, waktu, dan nominal yang dapat dikenali.
