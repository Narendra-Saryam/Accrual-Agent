import { Router } from "express";
import { ask } from "../controllers/assistantController";
import { requireAnyScope } from "../middleware/auth";

const router = Router();
router.post("/ask", requireAnyScope("FinanceUser", "FinanceApprover", "Admin"), ask);
export default router;
