import "dotenv/config";
import bcrypt from "bcrypt";
import db from "../config/db.js";

const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_NAME = process.env.ADMIN_NAME || "Administrator";

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error("ADMIN_EMAIL dan ADMIN_PASSWORD wajib diisi di file .env");
  process.exit(1);
}

async function seedAdmin() {
  try {
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(ADMIN_EMAIL);

    if (existing) {
      db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(ADMIN_EMAIL);
      console.log(`User "${ADMIN_EMAIL}" sudah ada, role di-update ke admin.`);
    } else {
      const hashedPassword = await bcrypt.hash(ADMIN_PASSWORD, 10);
      db.prepare("INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, 'admin')")
        .run(ADMIN_NAME, ADMIN_EMAIL, hashedPassword);
      console.log(`Admin baru berhasil dibuat: ${ADMIN_EMAIL}`);
    }
  } catch (e) {
    console.error("Gagal seed admin:", e.message);
    process.exit(1);
  }
}

seedAdmin();
