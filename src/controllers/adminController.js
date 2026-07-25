import * as adminService from "../services/adminService.js";
import * as thesisService from "../services/thesisService.js";

export const getStats = (req, res) => {
  try {
    const stats = adminService.getStats();
    res.json(stats);
  } catch (e) {
    res.status(500).json({ error: "Gagal mengambil statistik", detail: e.message });
  }
};

export const getUsers = (req, res) => {
  try {
    const data = adminService.getUsers(req.query);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: "Gagal mengambil data user", detail: e.message });
  }
};

export const updateUserRole = (req, res) => {
  try {
    const user = adminService.updateUserRole(req.params.id, req.body.role);
    res.json(user);
  } catch (e) {
    if (e.message === "NOT_FOUND") {
      return res.status(404).json({ error: "User tidak ditemukan" });
    }
    if (e.message.includes("Role harus") || e.message.includes("minimal 1 admin")) {
      return res.status(400).json({ error: e.message });
    }
    return res.status(500).json({ error: "Gagal mengubah role user", detail: e.message });
  }
};

export const getTheses = (req, res) => {
  try {
    const data = thesisService.getTheses(req.query);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: "Gagal mengambil data skripsi", detail: e.message });
  }
};

export const getThesisById = (req, res) => {
  try {
    const thesis = thesisService.getThesisById(req.params.id);
    res.json(thesis);
  } catch (e) {
    if (e.message === "NOT_FOUND") {
      return res.status(404).json({ error: "Data skripsi tidak ditemukan" });
    }
    return res.status(500).json({ error: "Gagal mengambil detail skripsi", detail: e.message });
  }
};

export const createThesis = (req, res) => {
  try {
    const thesis = thesisService.createThesis(req.body, req.user.id);
    res.status(201).json(thesis);
  } catch (e) {
    if (e.message.includes("wajib diisi") || e.message.includes("4 digit")) {
      return res.status(400).json({ error: e.message });
    }
    return res.status(500).json({ error: "Gagal menambah data skripsi", detail: e.message });
  }
};

export const updateThesis = (req, res) => {
  try {
    const thesis = thesisService.updateThesis(req.params.id, req.body);
    res.json(thesis);
  } catch (e) {
    if (e.message === "NOT_FOUND") {
      return res.status(404).json({ error: "Data skripsi tidak ditemukan" });
    }
    if (e.message.includes("kosong") || e.message.includes("4 digit")) {
      return res.status(400).json({ error: e.message });
    }
    return res.status(500).json({ error: "Gagal mengupdate data skripsi", detail: e.message });
  }
};

export const deleteThesis = (req, res) => {
  try {
    const result = thesisService.deleteThesis(req.params.id);
    res.json(result);
  } catch (e) {
    if (e.message === "NOT_FOUND") {
      return res.status(404).json({ error: "Data skripsi tidak ditemukan" });
    }
    return res.status(500).json({ error: "Gagal menghapus data skripsi", detail: e.message });
  }
};

export const getBulkTemplate = (req, res) => {
  const header = "title,abstract,author,advisor,year,keywords,file_url";
  const example = '"Contoh Judul Skripsi","Abstrak singkat tentang penelitian","Nama Penulis","Nama Pembimbing",2024,"keyword1, keyword2","https://example.com/file.pdf"';
  
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="template_skripsi.csv"');
  res.send(`${header}\n${example}\n`);
};

export const bulkImport = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "File CSV wajib di-upload (field: 'file')" });
  }
  
  try {
    const result = await thesisService.processBulkImport(req.file.buffer, req.user.id);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
};
