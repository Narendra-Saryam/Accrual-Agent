import { Router } from "express";
import { auditLogs } from "../controllers/auditController";
import { requireAnyScope } from "../middleware/auth";

const router = Router();
router.get("/", requireAnyScope("Auditor", "Admin"), auditLogs);
export default router;
