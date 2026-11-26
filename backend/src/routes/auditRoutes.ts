import { Router } from "express";
import { auditLogs } from "../controllers/auditController";

const router = Router();
router.get("/", auditLogs);
export default router;
