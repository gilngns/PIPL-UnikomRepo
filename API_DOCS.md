# 📚 PIPL Unikom Repo - Dokumentasi API

Selamat datang di dokumentasi API PIPL Unikom Repo! Dokumen ini dirancang **khusus untuk Frontend Developer** agar gampang dipahami, lengkap dengan contoh *Request* & *Response*.

**Base URL:** `http://localhost:3001/api`

---

## 🔐 1. Authentication (Otentikasi)

*(Semua response token menggunakan JWT yang kedaluwarsa dalam 7 hari. Token ini digunakan di endpoint yang memiliki label 🔒)*

### 1.1 Register Mahasiswa
**POST** `/auth/register`
- **Body (JSON):**
  ```json
  {
    "name": "Budi Santoso",
    "email": "budi@mhs.unikom.ac.id",
    "password": "rahasia123"
  }
  ```
- **Response (200 OK):**
  ```json
  {
    "token": "eyJhbGciOiJIUzI1NiIsInR5...",
    "user": { "id": 1, "name": "Budi Santoso", "email": "budi@mhs.unikom.ac.id", "role": "mahasiswa" }
  }
  ```

### 1.2 Login
**POST** `/auth/login`
- **Body (JSON):**
  ```json
  {
    "email": "budi@mhs.unikom.ac.id",
    "password": "rahasia123"
  }
  ```
- **Response (200 OK):** *(Sama seperti format response register di atas)*

---

## 🌐 2. Public Endpoints (Data Skripsi & AI)

### 2.1 Cari Skripsi (Search)
**GET** `/search?q=sistem pakar&limit=50`
Mencari skripsi berdasarkan judul, abstrak, dan penulis (Bisa gabungan data EPrints & Input Manual).
- **Response (200 OK):**
  ```json
  {
    "q": "sistem pakar",
    "count": 5,
    "mode": "native",
    "results": [
      {
        "eprintid": 12345,
        "title": "Sistem Pakar Diagnosa Penyakit",
        "year": "2023",
        "source": "eprints" // source bisa "eprints" atau "manual"
      }
    ]
  }
  ```

### 2.2 Lihat Detail Skripsi
**GET** `/record/:id`
Menampilkan metadata lengkap dari EPrints atau Manual. 
- *Catatan: `:id` bisa berupa angka (`12345`) untuk eprints, atau teks `manual-1` untuk data input manual.*

### 2.3 Streaming / Download PDF (Penting untuk UI!)
**GET** `/record/:id/pdf`
Endpoint ini **TIDAK** mengembalikan JSON. Endpoint ini me-return format **binary/PDF langsung**.
- **Cara Pakai di Frontend:** Langsung masukkan ke URL iframe atau tag A.
  ```html
  <a href="http://localhost:3001/api/record/12345/pdf" target="_blank">Buka PDF</a>
  <!-- atau -->
  <iframe src="http://localhost:3001/api/record/12345/pdf"></iframe>
  ```

### 2.4 Tren Topik Penelitian (AI)
**GET** `/trends?refresh=1`
Mengelompokkan ribuan judul skripsi ke dalam kategori/klaster menggunakan sistem AI dan Keyword.
- *Tambahkan query `?refresh=1` jika ingin membypass sistem cache.*
- **Response (200 OK):** Mengembalikan array `clusters` yang berisi topik, hitungan (*count*), dan list judul di dalamnya.

### 2.5 Cek Ide Skripsi (AI) 🔒
**POST** `/check-idea` 
*Headers Wajib:* `Authorization: Bearer <token_dari_login>`
- **Body (JSON):**
  ```json
  {
    "idea": "Bikin sistem pakar deteksi penyakit lele pakai IoT"
  }
  ```
- **Response (200 OK):**
  ```json
  {
    "similarity_score": 45,
    "verdict": "Ide lu cukup unik! Belum banyak yang bahas IoT lele. Coba ambil celah ini...",
    "similar_titles": [
      { "eprintid": 123, "title": "Sistem Pakar Penyakit Ikan Mas", "year": "2021" }
    ]
  }
  ```
> ⏳ **Perhatian untuk Frontend:** Endpoint ini butuh waktu beberapa detik karena memanggil OpenAI. **Wajib pasang animasi Loading/Spinner di UI!**

### 2.6 Riwayat Cek Ide 🔒
**GET** `/history`
*Headers Wajib:* `Authorization: Bearer <token_dari_login>`
Menampilkan histori (riwayat) ide yang pernah dicek oleh mahasiswa yang sedang login.

---

## 🛠 3. Admin Endpoints (Dashboard Admin)

*(Semua endpoint di bawah ini WAJIB pakai `Authorization: Bearer <token>` dan User harus punya role `"admin"`)*

### 3.1 Statistik Dashboard 🔒
**GET** `/admin/stats`
Mengembalikan total user, admin, dan total input manual.

### 3.2 Kelola Data Skripsi Manual 🔒
Digunakan oleh admin untuk menambah/mengubah koleksi skripsi secara manual.
- **GET** `/admin/theses?q=keyword&page=1&limit=20` (List data skripsi manual)
- **POST** `/admin/theses` (Tambah data manual)
  ```json
  { "title": "Judul Skripsi", "year": "2023", "author": "Budi" }
  ```
- **PUT** `/admin/theses/:id` (Update data manual)
- **DELETE** `/admin/theses/:id` (Hapus data manual)

### 3.3 Import CSV (Bulk Upload) 🔒
**POST** `/admin/theses/import`
*Headers:* `Content-Type: multipart/form-data`
Digunakan jika admin ingin mengunggah puluhan skripsi sekaligus via Excel/CSV.
- **Form Data:** 
  - `file`: File CSV (Kolom wajib ada: `title`. Opsional: `author`, `year`, `abstract`, `keywords`).

### 3.4 Kelola User / Jadikan Admin 🔒
- **GET** `/admin/users?q=keyword&page=1` (List semua user)
- **PATCH** `/admin/users/:id/role` (Ubah role user biasa jadi admin)
  ```json
  { "role": "admin" }
  ```

---
💡 **Catatan Tambahan untuk Frontend Developer:**
1. Apabila mendapat HTTP Status `503 Service Unavailable` dengan pesan *"Sistem sedang sinkronisasi awal"*, itu artinya Backend sedang men-download data EPrints pertama kali. Tampilkan pesan *"Mohon tunggu 1-2 menit, sistem sedang sinkronisasi"* di layar.
2. Selalu gunakan block `try...catch` dan pastikan membaca respons error di `error.response.data.error` (jika menggunakan Axios).
