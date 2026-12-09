# St Stefanus

Backend autentikasi dan manajemen pengguna dengan **Node.js 24 + Express 5 + PostgreSQL 17 + Swagger UI standar**.

Fitur tersedia mencakup registrasi MEMBER, login memakai email/telepon/Biduk, profil, daftar user, pembuatan akun dengan role, dan pengaktifan/nonaktif akun oleh ADMIN. Daftar organisasi tersedia untuk memilih penempatan user. Schema lengkap mencakup organizations, users, rooms, bookings, dan audit_logs. Migration `002_registration_identifiers.sql` menambahkan identitas login dan mengisi identitas email akun lama.

## Menjalankan dengan Docker

Folder ini sudah dilengkapi `.env` lokal dengan JWT secret baru untuk demo. File itu diabaikan Git. Untuk checkout baru, copy `.env.example` ke `.env` lalu ganti `JWT_SECRET` dengan secret acak minimal 32 karakter.

```powershell
cd D:\PersonalProject\Stefanus
docker compose up -d --build --wait
docker compose exec api node scripts/seed.js
```

Buka **<http://localhost:3001/docs/>**.

| Kebutuhan | Alamat |
| --- | --- |
| API | `http://localhost:3001` |
| Swagger UI | `http://localhost:3001/docs/` |
| PostgreSQL dari komputer | `localhost:5434`, database `booking`, user `booking` |
| PostgreSQL khusus test | `localhost:5435`, database `booking_test` |

Project Compose bernama `stefanus-login`; volume datanya terpisah dari project awal. PostgreSQL di dalam jaringan Docker tetap memakai port 5432. Password database lokal ada pada `.env.example`/Compose; default `booking_local_only`.

## Akun dummy

| Email | Role |
| --- | --- |
| `admin@ststefanus.test` | ADMIN |
| `secretariat@ststefanus.test` | SECRETARIAT |
| `member@ststefanus.test` | MEMBER |

Password mengikuti `SEED_PASSWORD`; default demo **`DemoOnly!Stefanus2026`**. Password disimpan sebagai hash scrypt dengan salt acak, bukan plaintext. Seed aman diulang dan tidak menimpa password user yang sudah ada. Seed lengkap tetap menyertakan organisasi dan contoh ruangan agar data desain database tetap tersedia; tidak ada endpoint pengelolaan ruangan/booking pada tahap ini.

## Urutan demo presentasi

1. Buka Swagger, expand **Auth → POST /auth/login**.
2. Klik **Try it out**, isi email/password dummy, lalu **Execute**.
3. Jelaskan bahwa server mengambil user aktif berdasarkan email, memverifikasi password hash, lalu mengeluarkan JWT dengan masa berlaku satu jam.
4. Salin `accessToken`. Klik **Authorize**, tempel token tanpa awalan `Bearer`, lalu authorize.
5. Jalankan **GET /auth/me**. Server memverifikasi JWT dan mengecek kembali bahwa user masih aktif. Response menampilkan profil tanpa password hash.
6. Coba password salah atau hapus token untuk menunjukkan response **401**. Format body/email salah menghasilkan **400**.
7. Tampilkan `migrations/001_initial.sql` dan diagram di `docs/database.md` untuk menjelaskan desain database keseluruhan.
8. Login sebagai ADMIN, ambil ID organisasi melalui **GET /organizations**, lalu coba endpoint **Users** untuk membuat dan mengatur status akun.

Token kedaluwarsa setelah satu jam. Tombol Logout di dialog Swagger menghapus token dari Swagger. Penonaktifan user langsung menolak request berikutnya. Password reset dan refresh token dapat dikembangkan pada tahap selanjutnya.

## Registrasi dan login user

User mendaftar melalui `POST /auth/register` dengan lima field wajib berikut.

```json
{
  "name": "Maria",
  "email": "maria@example.com",
  "phoneNumber": "081234567890",
  "bidukNumber": "BD-000123",
  "password": "PasswordSaya!2026"
}
```

Response 201 berisi profil akun aktif dengan role MEMBER. User melanjutkan ke `POST /auth/login` menggunakan salah satu identitas yang didaftarkan dan password yang sama.

```json
{
  "identifier": "081234567890",
  "password": "PasswordSaya!2026"
}
```

`identifier` juga dapat diisi `maria@example.com` atau `BD-000123`. Login menghasilkan `accessToken` JWT dengan masa berlaku satu jam. Format sebelumnya, `{"email":"admin@ststefanus.test","password":"..."}`, tetap didukung. Kirim salah satu dari `identifier` atau `email` pada setiap request login.

Nomor lokal Indonesia dengan awalan `0`/`62` dinormalisasi ke `+62`. Nomor internasional dapat memakai awalan `+` atau `00`. Spasi, tanda kurung, titik, dan tanda hubung pada nomor telepon diabaikan. Nomor Biduk dicatat sebagai string agar nol di awal tetap tersimpan; pencocokan login mengabaikan huruf besar/kecil. Identitas login yang setelah normalisasi sudah dimiliki akun lain ditolak dengan 409, termasuk bentrok telepon dengan Biduk yang menyerupai nomor telepon.

Registrasi membuat akun langsung aktif sebagai MEMBER dengan organisasi belum ditentukan. Field `role`, `active`, dan `organizationId` tidak diterima pada registrasi publik. Nomor Biduk berasal dari input user. API saat ini tidak melakukan pencocokan dengan sistem Biduk eksternal atau verifikasi OTP/email.

Akun lama tetap dapat memakai email/password. Kolom `phone_number` dan `biduk_number` akun lama bernilai null sampai diisi melalui pengembangan pengelolaan identitas berikutnya. ADMIN dapat menyertakan `phoneNumber` dan `bidukNumber` saat membuat akun melalui `POST /users`; kedua field bersifat opsional pada endpoint ADMIN.

Jalankan `pnpm db:migrate` sebelum memulai aplikasi lokal setelah update. Docker Compose menerapkan migration melalui service `migrate` saat `docker compose up -d --build --wait` dijalankan. Migration awal tetap tersedia bersama migration tambahan. Endpoint registrasi dibatasi 20 request/menit/IP; login 10 request/menit/IP.

## Manajemen akun dan user

| Endpoint | Fungsi | Akses |
| --- | --- | --- |
| `POST /auth/register` | Daftar akun MEMBER dengan nama, email, telepon, Biduk, password | Publik |
| `POST /auth/login` | Login memakai salah satu identitas dan password | Publik |
| `GET /auth/me` | Profil akun yang sedang login | Semua user aktif |
| `GET /users?limit=50&offset=0` | Daftar user, maksimal 100 per halaman | ADMIN |
| `POST /users` | Buat akun dengan role ADMIN, SECRETARIAT, atau MEMBER | ADMIN |
| `PATCH /users/{id}/active` | Aktifkan/nonaktifkan akun | ADMIN |
| `GET /organizations?limit=50&offset=0` | Ambil ID/nama organisasi untuk penempatan akun | Semua user aktif |

Contoh body `POST /users` berikut menggunakan password minimal 12 karakter. `organizationId` bersifat opsional, dan dapat diisi UUID dari daftar organisasi jika dibutuhkan.

```json
{
  "name": "Anggota Baru",
  "email": "anggota.baru@ststefanus.test",
  "password": "PasswordAwal!2026",
  "role": "MEMBER"
}
```

Server mengembalikan 201 beserta profil akun. Email disimpan lowercase dan harus unik. Password di-hash menggunakan scrypt. Response tidak menyertakan password atau hash-nya.

Untuk mengubah status, kirim `{"active":false}` atau `{"active":true}` ke `PATCH /users/{id}/active`. ADMIN tidak dapat menonaktifkan dirinya sendiri. Akun nonaktif ditolak saat login maupun saat memakai token pada endpoint terproteksi. Pengaktifan kembali memungkinkan akun login kembali. Pembuatan akun dan perubahan status dicatat pada `audit_logs` dalam transaksi database yang sama.

Pengelolaan akun mencakup pembuatan dan status aktif. Role ditentukan saat akun dibuat. Gunakan akun ADMIN untuk mencoba fitur Users melalui Swagger.

Pemeriksaan unit dan integration tersedia melalui `pnpm test` dan `pnpm test:integration`. Jalankan `docker compose --profile test up -d --wait test-db` sebelum integration test. Integration test memakai `TEST_DATABASE_URL` dan mengosongkan tabel pada database khusus bernama akhiran `_test`.


## Import cURL ke Postman

Login:

```bash
curl --request POST 'http://localhost:3001/auth/login' \
  --header 'Content-Type: application/json' \
  --data-raw '{"email":"admin@ststefanus.test","password":"DemoOnly!Stefanus2026"}'
```

Profil (buat variable Environment `token` dari response login):

```bash
curl 'http://localhost:3001/auth/me' \
  --header 'Authorization: Bearer {{token}}'
```

## Menghentikan aplikasi

```powershell
docker compose down
```

Volume database tetap disimpan. Hindari `down -v` jika data masih dibutuhkan. Jangan gunakan akun/password demo untuk deployment produksi.
