import express from "express";
import cors from "cors";

import authRoutes from "./routes/authRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import publicRoutes from "./routes/publicRoutes.js";
import { authenticateToken } from "./middlewares/authMiddleware.js";
import { requireRole } from "./middlewares/roleMiddleware.js";

const app = express();

app.use(cors());
app.use(express.json());

app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ error: "Format JSON pada request body tidak valid" });
  }
  next();
});

app.use("/api/auth", authRoutes);
app.use("/api/admin", authenticateToken, requireRole('admin'), adminRoutes);
app.use("/api", publicRoutes);

export default app;
