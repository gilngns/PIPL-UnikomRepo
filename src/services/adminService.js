import db from "../config/db.js";

export const getStats = () => {
  const totalUsers = db.prepare("SELECT COUNT(*) as c FROM users").get().c;
  const totalAdmins = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get().c;
  const totalManualEntries = db.prepare("SELECT COUNT(*) as c FROM theses").get().c;

  return { totalManualEntries, totalUsers, totalAdmins };
};

export const getUsers = ({ q = "", page = 1, limit = 20 }) => {
  const query = q.trim();
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const offset = (pageNum - 1) * limitNum;

  const where = query ? "WHERE (name LIKE ? OR email LIKE ?)" : "";
  const params = query ? [`%${query}%`, `%${query}%`] : [];

  const total = db.prepare(`SELECT COUNT(*) as c FROM users ${where}`).get(...params).c;
  const results = db.prepare(
    `SELECT id, name, email, role, created_at FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).all(...params, limitNum, offset);

  return { count: results.length, total, page: pageNum, results };
};

export const updateUserRole = (userId, role) => {
  if (!['mahasiswa', 'admin'].includes(role)) throw new Error("Role harus 'mahasiswa' atau 'admin'");

  const targetUser = db.prepare("SELECT role FROM users WHERE id = ?").get(userId);
  if (!targetUser) throw new Error("NOT_FOUND");

  if (targetUser.role === 'admin' && role === 'mahasiswa') {
    const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get().c;
    if (adminCount <= 1) throw new Error("Sistem harus memiliki minimal 1 admin.");
  }

  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
  return db.prepare("SELECT id, name, email, role, created_at FROM users WHERE id = ?").get(userId);
};
