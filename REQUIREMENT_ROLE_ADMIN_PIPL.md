# Requirement: Role-Based Access (Admin & Mahasiswa) — PIPL UNIKOM

**Repo backend:** `PIPL-UnikomRepo` (Express + better-sqlite3)
**Repo frontend:** `pipl` (Vue 3 + Pinia + Vue Router + Tailwind)
**Disusun berdasarkan:** audit langsung kode di kedua repo (lihat lampiran "Temuan Audit" di bagian akhir)

Dokumen ini ditulis sebagai brief untuk agent coding (Antigravity). Setiap requirement diberi ID
supaya bisa direferensikan saat implementasi/PR/review.

---

## 0. Ringkasan Masalah Saat Ini

- Tidak ada kolom `role` di tabel `users`. Semua user yang register/login statusnya setara.
- Tidak ada satupun endpoint `/api/admin/*` di backend.
- Halaman admin di frontend (`/admin`, `/admin/add`, `/admin/bulk`) hanya dilindungi `meta: { requiresAuth: true }` — **siapapun yang login bisa mengakses**, tidak dicek role.
- `AddThesis.vue` → tombol simpan cuma `setTimeout` (mock), tidak pernah memanggil API.
- `BulkImport.vue` → sudah eksplisit ditandai "Coming Soon" di kode, belum ada logic sama sekali.
- `Dashboard.vue` (admin) sebenarnya sudah connect ke endpoint publik (`/api/trends`,  `/api/search`, `/api/records`), tapi itu data hasil harvest EPrints — bukan data yang ditambahkan admin lewat CMS, karena tidak ada tempat penyimpanan untuk itu.
- Layout (`App.vue`) dipilih murni berdasarkan prefix URL (`/admin/*`), bukan berdasarkan role.  Ini bug potensial begitu ada endpoint tulis: mahasiswa yang iseng ke `/admin` akan melihat UI  admin penuh.

## 1. Tujuan

1. Ada konsep **role** yang nyata di database, JWT, dan otorisasi backend (`mahasiswa` | `admin`).
2. Backend punya endpoint admin yang lengkap untuk CRUD data skripsi, bulk import, dan statistik
   dashboard — dilindungi middleware role, bukan sekadar `authenticateToken`.
3. Frontend melakukan route-guard berbasis role (bukan berbasis path saja), dan halaman admin
   (`Dashboard`, `AddThesis`, `BulkImport`) benar-benar terhubung ke API, bukan mock.
4. Data yang ditambahkan admin (manual entry / bulk import) ikut muncul di pencarian & tren yang
   dilihat mahasiswa — bukan silo terpisah dari cache hasil harvest EPrints.

## 2. Keputusan Desain (Baseline — boleh dikonfirmasi ulang ke product owner, lihat §8)

- **D1 — Registrasi publik selalu `mahasiswa`.** `/api/auth/register` tidak boleh menerima field
  `role` dari client. Ini untuk mencegah privilege escalation (user tidak bisa daftar sebagai admin
  hanya dengan mengubah body request).
- **D2 — Akun admin pertama dibuat lewat seed script**, dijalankan manual di server
  (`ADMIN_EMAIL`/`ADMIN_PASSWORD` dari env), idempotent (tidak duplikat kalau dijalankan ulang).
  Admin berikutnya dibuat oleh admin yang sudah ada, lewat endpoint `PATCH /api/admin/users/:id/role`.
- **D3 — Data skripsi manual (input admin) disimpan di tabel baru `theses`**, terpisah dari
  `data/all_titles.json` (cache hasil harvest OAI-PMH EPrints, read-only, auto-refresh). Endpoint
  publik (`/api/search`, `/api/trends`, `/api/records`) di-merge supaya mahasiswa melihat gabungan
  keduanya, dengan penanda `source: "eprints" | "manual"`.
- **D4 — Otorisasi ditegakkan di server, bukan cuma di client.** Route guard di Vue Router itu UX
  saja; keamanan sesungguhnya ada di middleware `requireRole('admin')` pada tiap endpoint
  `/api/admin/*`. Ini prinsip wajib, bukan opsional.

---

## 3. Backend Requirements (`PIPL-UnikomRepo`)

### 3.1 Skema Database & Migrasi — `src/config/db.js`

**BE-1.** Tambah kolom `role` ke tabel `users`, migrasi idempotent (karena DB lama sudah ada data):

```js
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'mahasiswa' CHECK(role IN ('mahasiswa','admin')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// migrasi untuk DB yang sudah exist sebelum kolom role ditambahkan
const cols = db.prepare(`PRAGMA table_info(users)`).all().map(c => c.name);
if (!cols.includes('role')) {
  db.exec(`ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'mahasiswa'`);
}
```

**BE-2.** Tabel baru `theses` untuk data yang dikelola admin (bukan hasil harvest):

```sql
CREATE TABLE IF NOT EXISTS theses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  abstract TEXT,
  author TEXT,
  advisor TEXT,
  year INTEGER,
  keywords TEXT,          -- comma-separated
  file_url TEXT,          -- link eksternal ke file (bukan upload biner)
  created_by INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(created_by) REFERENCES users(id)
);
```

**BE-3.** Script seed admin pertama: `src/scripts/seedAdmin.js`
- Baca `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` dari `.env`.
- Cek dulu apakah email sudah ada di `users`; kalau belum, insert dengan `role='admin'` dan
  password di-hash `bcrypt`. Kalau sudah ada, `UPDATE role='admin'` (idempotent, tidak duplikat).
- Tambahkan script di `package.json`: `"seed:admin": "node src/scripts/seedAdmin.js"`.

### 3.2 Auth & Middleware

**BE-4.** `src/routes/authRoutes.js`
- `POST /register`: tolak field `role` dari body kalau dikirim (abaikan, selalu paksa
  `'mahasiswa'`). Sertakan `role` di payload JWT dan di response `user`.
- `POST /login`: sertakan `role` di payload JWT (`jwt.sign({ id, name, email, role }, ...)`) dan
  di response `user`.
- `GET /me`: tidak berubah secara struktur, tapi otomatis akan membawa `role` karena sudah ada
  di JWT payload (`req.user`).

**BE-5.** Middleware baru `src/middlewares/roleMiddleware.js`:

```js
export const requireRole = (...allowedRoles) => (req, res, next) => {
  if (!req.user || !allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: "Akses ditolak. Anda tidak memiliki izin." });
  }
  next();
};
```
Dipakai berpasangan: `authenticateToken` dulu (mengisi `req.user`), lalu `requireRole('admin')`.

### 3.3 Endpoint Admin Baru — file baru `src/routes/adminRoutes.js`, di-mount di `server.js`
via `app.use("/api/admin", authenticateToken, requireRole('admin'), adminRoutes)`.

| ID | Method & Path | Deskripsi | Body / Query | Response |
|----|---------------|-----------|---------------|----------|
| BE-6 | `GET /api/admin/stats` | Ringkasan dashboard | – | `{ totalTheses, totalManualEntries, totalHarvested, totalClusters, saturatedClusters, totalUsers, totalAdmins }` |
| BE-7 | `GET /api/admin/theses` | List data manual (paginated, searchable) | `?q=&page=&limit=` | `{ count, total, page, results: [...] }` |
| BE-8 | `GET /api/admin/theses/:id` | Detail satu entri | – | object thesis |
| BE-9 | `POST /api/admin/theses` | Tambah skripsi manual | `{ title, abstract, author, advisor, year, keywords, file_url }` | object thesis yang dibuat |
| BE-10 | `PUT /api/admin/theses/:id` | Update entri manual | field sama seperti create | object thesis ter-update |
| BE-11 | `DELETE /api/admin/theses/:id` | Hapus entri manual | – | `{ message: "Berhasil dihapus" }` |
| BE-12 | `GET /api/admin/theses/bulk-template` | Download template CSV | – | file CSV (`title,abstract,author,advisor,year,keywords,file_url`) |
| BE-13 | `POST /api/admin/theses/bulk-import` | Upload CSV/XLSX untuk import massal | multipart file (field `file`) | `{ inserted, failed, errors: [{row, message}] }` |
| BE-14 | `GET /api/admin/users` | List user + role (paginated) | `?q=&page=&limit=` | `{ count, total, results: [{id,name,email,role,created_at}] }` |
| BE-15 | `PATCH /api/admin/users/:id/role` | Ubah role user | `{ role: "admin" \| "mahasiswa" }` | user ter-update |

Catatan implementasi:
- BE-13 pakai `multer` (perlu ditambah ke `dependencies`) untuk terima file, lalu parse CSV
  (`fast-csv`/manual split) atau XLSX (`xlsx` / `exceljs`) — pilih salah satu, tambahkan ke deps.
  Validasi tiap baris (`title` wajib, `year` harus angka 4 digit kalau diisi); baris gagal masuk
  `errors[]`, tidak menggagalkan keseluruhan import (partial success).
- BE-15 harus mencegah admin men-demote dirinya sendiri kalau dia satu-satunya admin tersisa
  (cek `COUNT(*) WHERE role='admin'` sebelum update) — kembalikan 400 kalau itu akan membuat
  0 admin di sistem.
- Semua response error pakai format existing di codebase: `{ error: "pesan dalam Bahasa Indonesia" }`.

### 3.4 Perubahan Endpoint Existing (merge data manual + harvest)

**BE-16.** `/api/trends`, `/api/search`, `/api/records` di `server.js` harus menggabungkan
`ALL_TITLES` (in-memory, hasil harvest) dengan isi tabel `theses` (in-memory refresh tiap request
atau cache pendek), masing-masing entri diberi field `source: "eprints" | "manual"`. Tujuannya:
begitu admin menambah data lewat `AddThesis`/`BulkImport`, data itu langsung muncul juga di
pencarian dan tren yang dilihat mahasiswa — bukan cuma nampil di tabel admin.

---

## 4. Frontend Requirements (`pipl`)

### 4.1 Auth Store & API Service

**FE-1.** `src/stores/auth.js` — tidak perlu perubahan struktur besar (objek `user` sudah generic
dan akan otomatis membawa `role` begitu backend mengirimkannya). Tambahkan computed:
```js
const isAdmin = computed(() => user.value?.role === 'admin')
```
dan export `isAdmin`.

**FE-2.** `src/services/api.js` — tambah helper untuk method yang belum ada:
```js
export async function patch(path, body = {}) { /* sama seperti post tapi method PATCH */ }
export async function del(path) { /* method DELETE */ }
export async function postForm(path, formData) {
  // tanpa Content-Type manual (biar browser set multipart boundary), tetap kirim Authorization
}
```

### 4.2 Router Guard Berbasis Role — `src/router/index.js`

**FE-3.** Tambahkan `meta: { requiresAuth: true, requiresRole: ['admin'] }` ke tiga route:
`/admin`, `/admin/add`, `/admin/bulk` (dan route baru `/admin/users`, lihat FE-7).

**FE-4.** Update `router.beforeEach`:
```js
router.beforeEach((to, _from, next) => {
  const auth = useAuthStore()
  if (to.meta.requiresAuth && !auth.isLoggedIn) {
    return next({ name: 'login', query: { redirect: to.fullPath } })
  }
  if (to.meta.requiresRole && !to.meta.requiresRole.includes(auth.user?.role)) {
    return next({ name: 'mahasiswa-dashboard' }) // atau halaman 403 dedicated
  }
  if (to.name === 'login' && auth.isLoggedIn) {
    return next(auth.isAdmin ? { name: 'admin-dashboard' } : { name: 'mahasiswa-dashboard' })
  }
  next()
})
```
Ini memperbaiki bug existing: login sebelumnya selalu redirect ke `mahasiswa-dashboard` walau
yang login admin.

**FE-5.** Ingat: ini hanya lapisan UX. Jangan anggap ini sebagai keamanan — keamanan sesungguhnya
ada di `requireRole` backend (BE-5).

### 4.3 Perubahan Per Halaman

**FE-6 — `src/views/admin/Dashboard.vue`:** tambah `await get('/api/admin/stats')`, tampilkan
`totalUsers`, `totalManualEntries` di samping metrik existing (`totalSkripsi`, `totalKlaster`,
`jenuhCount` yang sudah ada dari `/api/trends`).

**FE-7 — Halaman baru `src/views/admin/Users.vue`** + route `/admin/users`:
- Tabel list user (`GET /api/admin/users`), search box, badge role.
- Tombol ubah role per baris → `PATCH /api/admin/users/:id/role`, dengan modal konfirmasi.
- Tambahkan link "Manajemen User" di `src/components/admin/sidebar.vue`.

**FE-8 — `src/views/admin/AddThesis.vue`:** ganti `submitForm` (mock `setTimeout`) dengan:
```js
const submitForm = async () => {
  isSaving.value = true
  try {
    await post('/api/admin/theses', formData) // formData: title, abstract, author, advisor, year, keywords, file_url
    isSaved.value = true
    setTimeout(() => { isSaved.value = false; router.back() }, 2000)
  } catch (e) {
    errorMessage.value = e.message // tampilkan di UI, jangan silent fail
  } finally {
    isSaving.value = false
  }
}
```
Tambahkan validasi client-side minimal (title wajib) sebelum submit, dan state `errorMessage`
untuk menampilkan pesan error dari backend.

**FE-9 — `src/views/admin/BulkImport.vue`:** hapus overlay "Coming Soon". Implementasi:
1. Tombol "Unduh Template" → `GET /api/admin/theses/bulk-template` (trigger download).
2. Drop zone file → simpan `File` object di state, tampilkan nama file.
3. Tombol submit → `postForm('/api/admin/theses/bulk-import', formData)` dengan `FormData` berisi
   file di key `file`.
4. Tampilkan hasil: jumlah berhasil, jumlah gagal, dan daftar error per baris (`errors[]`) dalam
   tabel kecil supaya admin tahu baris mana yang perlu diperbaiki.

**FE-10 — `src/router/index.js` & `src/views/Login.vue`:** setelah login sukses, redirect
mengikuti role (lihat FE-4), bukan hardcode ke mahasiswa dashboard.

---

## 5. Non-Functional Requirements

- **NFR-1 (Keamanan):** setiap endpoint `/api/admin/*` wajib melalui `authenticateToken` +
  `requireRole('admin')`. Tidak ada endpoint admin yang hanya dilindungi di frontend.
- **NFR-2 (Konsistensi bahasa):** semua pesan error/sukses baru mengikuti konvensi existing —
  Bahasa Indonesia, format `{ error: "..." }` untuk gagal.
- **NFR-3 (Idempotent migration):** migrasi kolom `role` dan seed admin harus aman dijalankan
  berkali-kali tanpa merusak data atau duplikasi.
- **NFR-4 (Tidak breaking mahasiswa):** perubahan di `/api/trends`, `/api/search`, `/api/records`
  (BE-16) harus backward-compatible — response shape lama tetap ada, hanya ditambah field
  `source` dan gabungan data, jangan sampai field yang sudah dipakai mahasiswa dashboard
  (`totalSkripsi`, dst.) berubah makna.
- **NFR-5 (Least privilege):** endpoint `PATCH /api/admin/users/:id/role` tidak boleh membiarkan
  sistem berakhir dengan 0 admin (lihat catatan BE-15).

---

## 6. Urutan Implementasi (untuk agent)

1. BE-1, BE-2 — migrasi skema (`db.js`).
2. BE-3 — seed script admin pertama, jalankan sekali di environment dev.
3. BE-4, BE-5 — role masuk ke JWT + middleware `requireRole`.
4. BE-6 s/d BE-15 — `adminRoutes.js` lengkap, mount di `server.js`.
5. BE-16 — merge data manual ke endpoint publik.
6. FE-1, FE-2 — auth store `isAdmin` + api helper `patch/del/postForm`.
7. FE-3, FE-4, FE-10 — route guard by role + fix redirect login.
8. FE-6 — Dashboard admin pakai `/api/admin/stats`.
9. FE-8 — AddThesis nyambung ke API asli.
10. FE-9 — BulkImport implementasi penuh.
11. FE-7 — halaman Users + sidebar link.
12. Uji end-to-end: register mahasiswa → coba akses `/admin` (harus ditolak/redirect) →
    login admin → tambah skripsi → cek muncul di pencarian mahasiswa → bulk import → cek
    laporan error → ubah role user → cek proteksi "tidak boleh 0 admin".

## 7. Definition of Done

- [ ] User baru yang register via publik selalu berrole `mahasiswa`, tidak bisa diubah dari client.
- [ ] Mahasiswa yang mencoba akses `/admin*` di-redirect, dan kalau memanggil `/api/admin/*`
      langsung dari luar (Postman dsb.) dapat `403`.
- [ ] Admin bisa tambah, edit, hapus, dan bulk-import data skripsi, dan datanya langsung muncul
      di pencarian/tren mahasiswa dengan label sumber yang jelas.
- [ ] Dashboard admin menampilkan angka nyata (bukan kosong) untuk total user & entri manual.
- [ ] Tidak ada jalan untuk sistem berakhir tanpa admin sama sekali.

## 8. Hal yang Perlu Dikonfirmasi ke Product Owner

- **Q1:** Apakah skripsi manual butuh upload file PDF asli (disimpan di server) atau cukup
  `file_url` eksternal (link ke Repository UNIKOM / Google Drive)? Requirement di atas berasumsi
  cukup link eksternal (lebih sederhana, tidak perlu storage tambahan).
- **Q2:** Kolom apa saja yang wajib vs opsional di form tambah skripsi (mis. apakah `advisor`
  wajib)? Saat ini semua opsional kecuali `title`.
- **Q3:** Apakah dibutuhkan role ketiga di masa depan (mis. `dosen`/`editor`) — kalau ya, sebaiknya
  `role` di-desain sebagai string bebas dengan whitelist yang bisa ditambah, bukan `CHECK` hardcode
  2 nilai seperti di BE-1.
- **Q4:** Format kolom CSV/XLSX untuk bulk import — apakah urutan/nama kolom di atas
  (`title,abstract,author,advisor,year,keywords,file_url`) sudah sesuai kebutuhan, atau ada
  kolom lain yang wajib (mis. NIM, program studi)?

---

## Lampiran: Temuan Audit (dasar penyusunan requirement ini)

- `grep -rni "admin" src/` di backend → 0 hasil. Tidak ada route, tidak ada kolom role.
- `server.js` hanya mendaftarkan: `/api/auth/*`, `/api/identify`, `/api/sets`, `/api/record/:id[/files|/pdf]`,
  `/api/pdf`, `/api/records`, `/api/harvest`, `/api/search`, `/api/trends`, `/api/check-idea`, `/api/history`.
- `users` table (`db.js`) hanya punya `name, email, password` — tidak ada role.
- `AddThesis.vue` `submitForm()` murni `setTimeout`, tidak ada `fetch`/`axios`.
- `BulkImport.vue` punya overlay eksplisit "Coming Soon... sedang dalam pengembangan".
- `Dashboard.vue` (admin) memanggil `/api/trends`, `/api/search`, `/api/records` — endpoint publik
  yang memang ada, bukan endpoint admin.
- `router/index.js`: route `/admin*` hanya `meta: { requiresAuth: true }`, tanpa role check.
- `App.vue`: pemilihan layout (`AdminLayout` vs `MahasiswaLayout`) murni berdasarkan prefix path
  `/admin`, bukan berdasarkan role user.
- Login `router.beforeEach`: user yang sudah login selalu di-redirect ke `mahasiswa-dashboard`,
  terlepas dari role — ini akan jadi bug begitu role check aktif kalau tidak diperbaiki (FE-10).
