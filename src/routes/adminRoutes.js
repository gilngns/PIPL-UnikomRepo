import express from "express";
import multer from "multer";
import * as adminController from "../controllers/adminController.js";

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

router.get("/stats", adminController.getStats);
router.get("/users", adminController.getUsers);
router.patch("/users/:id/role", adminController.updateUserRole);

router.get("/theses/bulk-template", adminController.getBulkTemplate);
router.post("/theses/bulk-import", upload.single("file"), adminController.bulkImport);

router.get("/theses", adminController.getTheses);
router.get("/theses/:id", adminController.getThesisById);
router.post("/theses", adminController.createThesis);
router.put("/theses/:id", adminController.updateThesis);
router.delete("/theses/:id", adminController.deleteThesis);

export default router;
