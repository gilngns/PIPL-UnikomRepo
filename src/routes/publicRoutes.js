import express from "express";
import * as publicController from "../controllers/publicController.js";
import { authenticateToken } from "../middlewares/authMiddleware.js";

const router = express.Router();

router.get("/identify", publicController.identify);
router.get("/sets", publicController.getSets);
router.get("/record/:id", publicController.getRecord);
router.get("/records", publicController.getRecords);
router.get("/harvest", publicController.harvest);

router.get("/record/:id/files", publicController.getRecordFiles);
router.get("/record/:id/pdf", publicController.getRecordPdf);
router.get("/pdf", publicController.streamPdf);

router.get("/search", publicController.search);
router.get("/trends", publicController.getTrends);
router.post("/check-idea", authenticateToken, publicController.checkIdea);
router.get("/history", authenticateToken, publicController.getHistory);

router.get("/debug/:id", publicController.debugRecord);
router.get("/debug-harvest", publicController.debugHarvest);

export default router;
