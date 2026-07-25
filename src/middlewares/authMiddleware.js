import jwt from "jsonwebtoken";

const SECRET = process.env.JWT_SECRET || "unikom_rahasia_super_aman_123";

export const authenticateToken = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader?.split(" ")[1];

  if (!token) {
    return res.status(401).json({ error: "Akses ditolak. Token tidak ditemukan." });
  }

  jwt.verify(token, SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: "Token tidak valid atau sudah kedaluwarsa." });
    }
    req.user = user;
    next();
  });
};
