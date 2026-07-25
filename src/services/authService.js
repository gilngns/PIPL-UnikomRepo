import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import db from "../config/db.js";

const SECRET = process.env.JWT_SECRET || "unikom_rahasia_super_aman_123";
const SALT_ROUNDS = 10;
const TOKEN_EXPIRY = "7d";

export const registerUser = async ({ name, email, password }) => {
  if (!name || !email || !password) throw new Error("Semua field wajib diisi.");

  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) throw new Error("Email sudah terdaftar.");

  const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
  const role = "mahasiswa";

  const info = db.prepare("INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)").run(name, email, hashedPassword, role);
  const payload = { id: info.lastInsertRowid, name, email, role };
  const token = jwt.sign(payload, SECRET, { expiresIn: TOKEN_EXPIRY });
  
  return { token, user: payload };
};

export const loginUser = async ({ email, password }) => {
  if (!email || !password) throw new Error("Email dan password wajib diisi.");

  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  if (!user) throw new Error("Email atau password salah.");

  const isPasswordMatch = await bcrypt.compare(password, user.password);
  if (!isPasswordMatch) throw new Error("Email atau password salah.");

  const payload = { id: user.id, name: user.name, email: user.email, role: user.role };
  const token = jwt.sign(payload, SECRET, { expiresIn: TOKEN_EXPIRY });
  
  return { token, user: payload };
};
