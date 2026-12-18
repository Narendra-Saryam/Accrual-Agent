import { Router } from "express";
import { due, execute, pollNow } from "../controllers/reversalController";
import { requireAnyScope } from "../middleware/auth";

const router = Router();
router.get("/due", due);
router.post("/poll-now", requireAnyScope("Admin"), pollNow);
router.post("/:journalId/execute", requireAnyScope("FinanceApprover", "Admin"), execute);
export default router;
