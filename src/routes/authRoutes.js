import express from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import db from "../config/db.js";
import { authenticateToken } from "../middlewares/authMiddleware.js";

const router = express.Router();
const SECRET = process.env.JWT_SECRET || "unikom_rahasia_super_aman_123";

router.post("/register", async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: "Semua field wajib diisi." });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const stmt = db.prepare(`INSERT INTO users (name, email, password) VALUES (?, ?, ?)`);
    const info = stmt.run(name, email, hashedPassword);
    
    const token = jwt.sign({ id: info.lastInsertRowid, name, email }, SECRET, { expiresIn: '7d' });
    res.json({ message: "Registrasi berhasil", token, user: { id: info.lastInsertRowid, name, email } });
  } catch (e) {
    if (e.message.includes("UNIQUE")) {
      return res.status(400).json({ error: "Email sudah terdaftar." });
    }
    res.status(500).json({ error: "Gagal registrasi", detail: e.message });
  }
});

router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Email dan password wajib diisi." });
  }

  try {
    const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email);
    if (!user) {
      return res.status(401).json({ error: "Email atau password salah." });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(401).json({ error: "Email atau password salah." });
    }

    const token = jwt.sign({ id: user.id, name: user.name, email: user.email }, SECRET, { expiresIn: '7d' });
    res.json({ message: "Login berhasil", token, user: { id: user.id, name: user.name, email: user.email } });
  } catch (e) {
    res.status(500).json({ error: "Terjadi kesalahan sistem", detail: e.message });
  }
});

router.get("/me", authenticateToken, (req, res) => {
  res.json({ user: req.user });
});

export default router;
