import * as authService from "../services/authService.js";

export const register = async (req, res) => {
  try {
    const result = await authService.registerUser(req.body);
    res.json({ message: "Registrasi berhasil", ...result });
  } catch (e) {
    if (e.message.includes("wajib diisi") || e.message.includes("terdaftar")) {
      return res.status(400).json({ error: e.message });
    }
    return res.status(500).json({ error: "Gagal registrasi", detail: e.message });
  }
};

export const login = async (req, res) => {
  try {
    const result = await authService.loginUser(req.body);
    res.json({ message: "Login berhasil", ...result });
  } catch (e) {
    if (e.message.includes("wajib diisi")) {
      return res.status(400).json({ error: e.message });
    }
    if (e.message.includes("salah")) {
      return res.status(401).json({ error: e.message });
    }
    return res.status(500).json({ error: "Terjadi kesalahan sistem", detail: e.message });
  }
};

export const me = (req, res) => {
  res.json({ user: req.user });
};
