# 📚 UNIKOM Repository Backend API Documentation

Sistem ini berjalan 100% sebagai RESTful API (*Headless Backend*). Anda bebas menggunakan data-data ini untuk diolah dan ditampilkan di *frontend* (React, Next.js, Vue, dll).

**Base URL**: `http://localhost:3000`

---

## 🔐 1. Autentikasi (User Login & Register)

### A. Registrasi User
Mendaftarkan akun baru.
- **URL**: `/api/auth/register`
- **Method**: `POST`
- **Body** (JSON):
  ```json
  {
    "name": "Gilang",
    "email": "gilang@unikom.id",
    "password": "rahasia123"
  }
  ```
- **Response Sukses**: `200 OK` (mengembalikan JSON data user beserta `token` JWT).

### B. Login User
Masuk ke dalam sistem untuk mendapatkan akses token JWT.
- **URL**: `/api/auth/login`
- **Method**: `POST`
- **Body** (JSON):
  ```json
  {
    "email": "gilang@unikom.id",
    "password": "rahasia123"
  }
  ```
- **Response Sukses**: `200 OK` (mengembalikan JWT pada parameter `token`).

### C. Cek Profil / Token (Proteksi)
Mengecek apakah token masih valid dan memuat data user login.
- **URL**: `/api/auth/me`
- **Method**: `GET`
- **Headers**: 
  - `Authorization`: `Bearer <token_jwt_anda>`
- **Response Sukses**: Mengembalikan data user yang login.

---

## 🤖 2. Kecerdasan Buatan (AI) & Skripsi

### A. Semantic Search Ide Skripsi (Protected)
Membandingkan ide skripsi dari *user* dengan data ribuan skripsi terdahulu menggunakan AI dan algoritma *Retrieval-Augmented Generation* (RAG). **Wajib Login.**
- **URL**: `/api/check-idea`
- **Method**: `POST`
- **Headers**: 
  - `Authorization`: `Bearer <token_jwt_anda>`
- **Body** (JSON):
  ```json
  {
    "idea": "bikin robot untuk penyiraman padi otomatis"
  }
  ```
- **Response Sukses**: 
  ```json
  {
    "similarity_score": 30,
    "similar_titles": [...],
    "verdict": "Saran santai dari AI..."
  }
  ```
- *Catatan: Proses ini otomatis menyimpan history ke database.*

### B. History Pencarian User (Protected)
Melihat riwayat ide skripsi apa saja yang pernah dikonsultasikan oleh user yang bersangkutan beserta skor dan komentar AI.
- **URL**: `/api/history`
- **Method**: `GET`
- **Headers**: 
  - `Authorization`: `Bearer <token_jwt_anda>`
- **Response Sukses**: Array berisi riwayat konsultasi skripsi.

### C. Trend Topik Penelitian 
Menarik tren penelitian kampus berdasarkan pengelompokan kata kunci / klasterisasi dari seluruh dataset repositori lokal.
- **URL**: `/api/trends`
- **Method**: `GET`
- **Response Sukses**: Mengembalikan *clusters* / tren topik terhangat.

---

## 🏛 3. Konektor Repository UNIKOM (EPrints OAI-PMH)
Endpoint ini menarik data secara *live* dari Repository kampus.

### A. Pencarian Skripsi Native
Mencari judul, penulis, dan subjek secara langsung ke mesin eprints kampus.
- **URL**: `/api/search?q=keyword&limit=50`
- **Method**: `GET`
- **Response**: List dari item skripsi yang cocok.

### B. Ambil Detail 1 Skripsi
Membaca metadata dari satu skripsi/jurnal berdasarkan OAI ID atau eprint ID.
- **URL**: `/api/record/:id` (Contoh: `/api/record/70962`)
- **Method**: `GET`

### C. Daftar File Dokumen (PDF)
Mengambil daftar link file (seperti PDF Bab 1, Bab 2, dst.) milik sebuah skripsi.
- **URL**: `/api/record/:id/files` (Contoh: `/api/record/70962/files`)
- **Method**: `GET`

### D. Buka/Stream File PDF
Secara ajaib menarik dokumen PDF dari server kampus dan menampilkannya (*bypass CORS* / *Proxy*).
- **URL**: `/api/record/:id/pdf`
- **Method**: `GET`
- **Hasil**: Langsung stream file PDF ke browser.

### E. Ambil Semua Data / Harvest
Menarik semua judul skripsi per halaman. Cocok digunakan jika ingin membangun UI tabel data skripsi lengkap.
- **URL**: `/api/records?set=&from=&until=&token=`
- **Method**: `GET`

---

> **Catatan Developer**: Backend menggunakan SQLite (`data/database.sqlite`) untuk manajemen user & history. Sementara data repository akan di-cache secara otomatis pertama kali menyala ke dalam file `data/all_titles.json` untuk kecepatan AI Search.
