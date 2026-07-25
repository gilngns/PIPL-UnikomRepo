/**
 * Script test otomatis untuk verifikasi semua endpoint RBAC
 * Jalankan: node src/scripts/testEndpoints.js
 */
import "dotenv/config";

const BASE = `http://localhost:${process.env.PORT || 3001}`;
let adminToken = "";
let mahasiswaToken = "";
let createdThesisId = null;

async function req(method, path, body = null, token = null) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE}${path}`, opts);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function assert(condition, label) {
  if (condition) {
    console.log(`  ✅ ${label}`);
  } else {
    console.log(`  ❌ FAIL: ${label}`);
  }
}

async function run() {
  console.log("\n========================================");
  console.log("🧪 RBAC Backend Test Suite");
  console.log("========================================\n");

  // 1. Health check
  console.log("1️⃣  Health Check");
  const health = await req("GET", "/");
  assert(health.status === 200 && health.data.status === "ok", "GET / → 200 OK");

  // 2. Register mahasiswa (role field in body should be ignored)
  console.log("\n2️⃣  Register Mahasiswa (BE-4: role harus selalu 'mahasiswa')");
  const regRes = await req("POST", "/api/auth/register", {
    name: "Test Mahasiswa",
    email: "mhs_test@unikom.ac.id",
    password: "password123",
    role: "admin"  // ini harus diabaikan!
  });
  assert(regRes.status === 200, `POST /api/auth/register → ${regRes.status}`);
  assert(regRes.data.user?.role === "mahasiswa", `Role = "${regRes.data.user?.role}" (harus mahasiswa, bukan admin)`);
  mahasiswaToken = regRes.data.token;

  // 3. Login admin
  console.log("\n3️⃣  Login Admin (BE-4: role di JWT & response)");
  const loginRes = await req("POST", "/api/auth/login", {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  });
  assert(loginRes.status === 200, `POST /api/auth/login → ${loginRes.status}`);
  assert(loginRes.data.user?.role === "admin", `Role = "${loginRes.data.user?.role}"`);
  adminToken = loginRes.data.token;

  // 4. GET /me
  console.log("\n4️⃣  GET /me (role harus ada di response)");
  const meRes = await req("GET", "/api/auth/me", null, adminToken);
  assert(meRes.status === 200, `GET /api/auth/me → ${meRes.status}`);
  assert(meRes.data.user?.role === "admin", `Role = "${meRes.data.user?.role}"`);

  // 5. Mahasiswa tidak bisa akses admin endpoint (BE-5)
  console.log("\n5️⃣  Proteksi Role (BE-5: mahasiswa → 403)");
  const forbidden = await req("GET", "/api/admin/stats", null, mahasiswaToken);
  assert(forbidden.status === 403, `GET /api/admin/stats dengan token mahasiswa → ${forbidden.status}`);

  const noToken = await req("GET", "/api/admin/stats");
  assert(noToken.status === 401, `GET /api/admin/stats tanpa token → ${noToken.status}`);

  // 6. Admin stats (BE-6)
  console.log("\n6️⃣  Admin Stats (BE-6)");
  const stats = await req("GET", "/api/admin/stats", null, adminToken);
  assert(stats.status === 200, `GET /api/admin/stats → ${stats.status}`);
  assert(stats.data.totalUsers !== undefined, `totalUsers = ${stats.data.totalUsers}`);
  assert(stats.data.totalManualEntries !== undefined, `totalManualEntries = ${stats.data.totalManualEntries}`);
  assert(stats.data.totalAdmins !== undefined, `totalAdmins = ${stats.data.totalAdmins}`);

  // 7. Create thesis (BE-9)
  console.log("\n7️⃣  Create Thesis (BE-9)");
  const createRes = await req("POST", "/api/admin/theses", {
    title: "Implementasi Machine Learning untuk Deteksi Anomali Jaringan",
    abstract: "Penelitian ini membahas penerapan ML...",
    author: "Gilang",
    advisor: "Dr. Dosen",
    year: 2024,
    keywords: "machine learning, anomaly detection, network",
  }, adminToken);
  assert(createRes.status === 201, `POST /api/admin/theses → ${createRes.status}`);
  assert(createRes.data.title?.includes("Machine Learning"), `Title OK`);
  createdThesisId = createRes.data.id;

  // 8. List theses (BE-7)
  console.log("\n8️⃣  List Theses (BE-7)");
  const listRes = await req("GET", "/api/admin/theses", null, adminToken);
  assert(listRes.status === 200, `GET /api/admin/theses → ${listRes.status}`);
  assert(listRes.data.total >= 1, `Total = ${listRes.data.total}`);
  assert(listRes.data.results?.length >= 1, `Results count = ${listRes.data.results?.length}`);

  // 9. Get single thesis (BE-8)
  console.log("\n9️⃣  Get Thesis Detail (BE-8)");
  const detailRes = await req("GET", `/api/admin/theses/${createdThesisId}`, null, adminToken);
  assert(detailRes.status === 200, `GET /api/admin/theses/${createdThesisId} → ${detailRes.status}`);
  assert(detailRes.data.id === createdThesisId, `ID match`);

  // 10. Update thesis (BE-10)
  console.log("\n🔟  Update Thesis (BE-10)");
  const updateRes = await req("PUT", `/api/admin/theses/${createdThesisId}`, {
    title: "Implementasi Deep Learning untuk Deteksi Anomali Jaringan (Updated)",
    year: 2025,
  }, adminToken);
  assert(updateRes.status === 200, `PUT /api/admin/theses/${createdThesisId} → ${updateRes.status}`);
  assert(updateRes.data.title?.includes("Updated"), `Title updated`);
  assert(updateRes.data.year === 2025, `Year = ${updateRes.data.year}`);

  // 11. Search should include manual data (BE-16)
  console.log("\n1️⃣1️⃣  Search includes manual data (BE-16)");
  const searchRes = await req("GET", "/api/search?q=Deep+Learning");
  assert(searchRes.status === 200, `GET /api/search?q=Deep+Learning → ${searchRes.status}`);
  const hasManual = searchRes.data.results?.some(r => r.source === "manual");
  assert(hasManual, `Hasil pencarian memiliki source="manual": ${hasManual}`);

  // 12. List users (BE-14)
  console.log("\n1️⃣2️⃣  List Users (BE-14)");
  const usersRes = await req("GET", "/api/admin/users", null, adminToken);
  assert(usersRes.status === 200, `GET /api/admin/users → ${usersRes.status}`);
  assert(usersRes.data.total >= 2, `Total users = ${usersRes.data.total}`);

  // 13. Proteksi 0 admin (BE-15 / NFR-5)
  console.log("\n1️⃣3️⃣  Proteksi 0 Admin (BE-15)");
  const adminUser = usersRes.data.results?.find(u => u.role === "admin");
  if (adminUser) {
    const demoteRes = await req("PATCH", `/api/admin/users/${adminUser.id}/role`, { role: "mahasiswa" }, adminToken);
    assert(demoteRes.status === 400, `Demote satu-satunya admin → ${demoteRes.status} (harus 400)`);
    assert(demoteRes.data.error?.includes("minimal 1 admin"), `Pesan error: "${demoteRes.data.error}"`);
  }

  // 14. Bulk template (BE-12)
  console.log("\n1️⃣4️⃣  Bulk Template (BE-12)");
  const templateRes = await fetch(`${BASE}/api/admin/theses/bulk-template`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert(templateRes.status === 200, `GET /api/admin/theses/bulk-template → ${templateRes.status}`);
  const ct = templateRes.headers.get("content-type");
  assert(ct?.includes("text/csv"), `Content-Type: ${ct}`);

  // 15. Delete thesis (BE-11)
  console.log("\n1️⃣5️⃣  Delete Thesis (BE-11)");
  const deleteRes = await req("DELETE", `/api/admin/theses/${createdThesisId}`, null, adminToken);
  assert(deleteRes.status === 200, `DELETE /api/admin/theses/${createdThesisId} → ${deleteRes.status}`);
  assert(deleteRes.data.message === "Berhasil dihapus", `Message: "${deleteRes.data.message}"`);

  // Verify deleted
  const verifyDel = await req("GET", `/api/admin/theses/${createdThesisId}`, null, adminToken);
  assert(verifyDel.status === 404, `GET deleted thesis → ${verifyDel.status} (harus 404)`);

  // 16. Validation: title wajib
  console.log("\n1️⃣6️⃣  Validasi Input");
  const noTitle = await req("POST", "/api/admin/theses", { author: "Test" }, adminToken);
  assert(noTitle.status === 400, `POST tanpa title → ${noTitle.status}`);
  
  const badYear = await req("POST", "/api/admin/theses", { title: "Test", year: 99 }, adminToken);
  assert(badYear.status === 400, `POST year=99 → ${badYear.status}`);

  const badRole = await req("PATCH", "/api/admin/users/1/role", { role: "superadmin" }, adminToken);
  assert(badRole.status === 400, `PATCH role='superadmin' → ${badRole.status}`);

  console.log("\n========================================");
  console.log("🏁 Test selesai!");
  console.log("========================================\n");
}

run().catch(console.error);
