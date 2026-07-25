import db from "../config/db.js";
import { parse } from "fast-csv";
import { Readable } from "stream";

export const getTheses = ({ q = "", page = 1, limit = 20 }) => {
  const query = q.trim();
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const offset = (pageNum - 1) * limitNum;

  const where = query ? "WHERE (t.title LIKE ? OR t.author LIKE ? OR t.keywords LIKE ?)" : "";
  const params = query ? [`%${query}%`, `%${query}%`, `%${query}%`] : [];

  const total = db.prepare(`SELECT COUNT(*) as c FROM theses t ${where}`).get(...params).c;
  const results = db.prepare(
    `SELECT t.*, u.name as created_by_name FROM theses t LEFT JOIN users u ON t.created_by = u.id ${where} ORDER BY t.created_at DESC LIMIT ? OFFSET ?`
  ).all(...params, limitNum, offset);

  return { count: results.length, total, page: pageNum, results };
};

export const getThesisById = (id) => {
  const thesis = db.prepare("SELECT t.*, u.name as created_by_name FROM theses t LEFT JOIN users u ON t.created_by = u.id WHERE t.id = ?").get(id);
  if (!thesis) throw new Error("NOT_FOUND");
  return thesis;
};

export const createThesis = (data, userId) => {
  const { title, abstract, author, advisor, year, keywords, file_url } = data;

  if (!title?.trim()) throw new Error("Kolom 'title' wajib diisi");
  if (year && !/^\d{4}$/.test(String(year))) throw new Error("Kolom 'year' harus 4 digit angka");

  const info = db.prepare(
    "INSERT INTO theses (title, abstract, author, advisor, year, keywords, file_url, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    title.trim(),
    abstract?.trim() || null,
    author?.trim() || null,
    advisor?.trim() || null,
    year ? parseInt(year, 10) : null,
    keywords?.trim() || null,
    file_url?.trim() || null,
    userId
  );

  return getThesisById(info.lastInsertRowid);
};

export const updateThesis = (id, data) => {
  const existing = db.prepare("SELECT * FROM theses WHERE id = ?").get(id);
  if (!existing) throw new Error("NOT_FOUND");

  const { title, abstract, author, advisor, year, keywords, file_url } = data;

  if (title !== undefined && !title?.trim()) throw new Error("Kolom 'title' tidak boleh kosong");
  if (year !== undefined && year !== null && !/^\d{4}$/.test(String(year))) throw new Error("Kolom 'year' harus 4 digit angka");

  db.prepare(
    `UPDATE theses SET title = ?, abstract = ?, author = ?, advisor = ?, year = ?, keywords = ?, file_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(
    title?.trim() ?? existing.title,
    abstract === undefined ? existing.abstract : (abstract?.trim() || null),
    author === undefined ? existing.author : (author?.trim() || null),
    advisor === undefined ? existing.advisor : (advisor?.trim() || null),
    year === undefined ? existing.year : (year ? parseInt(year, 10) : null),
    keywords === undefined ? existing.keywords : (keywords?.trim() || null),
    file_url === undefined ? existing.file_url : (file_url?.trim() || null),
    id
  );

  return getThesisById(id);
};

export const deleteThesis = (id) => {
  const existing = db.prepare("SELECT id FROM theses WHERE id = ?").get(id);
  if (!existing) throw new Error("NOT_FOUND");
  db.prepare("DELETE FROM theses WHERE id = ?").run(id);
  return { message: "Berhasil dihapus" };
};

export const processBulkImport = (fileBuffer, userId) => {
  return new Promise((resolve, reject) => {
    const results = [], errors = [];
    let rowNum = 0;

    Readable.from(fileBuffer.toString("utf-8"))
      .pipe(parse({ headers: true, trim: true, skipEmptyLines: true }))
      .on("data", (row) => {
        rowNum++;
        if (!row.title?.trim()) return errors.push({ row: rowNum, message: "Kolom 'title' wajib diisi" });
        if (row.year && !/^\d{4}$/.test(row.year.trim())) return errors.push({ row: rowNum, message: `Kolom 'year' harus 4 digit angka` });

        results.push({
          title: row.title.trim(),
          abstract: row.abstract?.trim() || null,
          author: row.author?.trim() || null,
          advisor: row.advisor?.trim() || null,
          year: row.year ? parseInt(row.year.trim(), 10) : null,
          keywords: row.keywords?.trim() || null,
          file_url: row.file_url?.trim() || null,
        });
      })
      .on("end", () => {
        const stmt = db.prepare("INSERT INTO theses (title, abstract, author, advisor, year, keywords, file_url, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
        let inserted = 0;
        
        db.transaction((items) => {
          for (const item of items) {
            try {
              stmt.run(item.title, item.abstract, item.author, item.advisor, item.year, item.keywords, item.file_url, userId);
              inserted++;
            } catch (e) {
              errors.push({ row: "DB", message: `Gagal insert "${item.title}": ${e.message}` });
            }
          }
        })(results);
        
        resolve({ inserted, failed: errors.length, errors });
      })
      .on("error", (e) => reject(new Error(`Gagal parsing CSV: ${e.message}`)));
  });
};
