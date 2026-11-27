import { Router } from "express";
import { predict, propose, validate } from "../controllers/accrualController";
import { requireAnyScope } from "../middleware/auth";

const router = Router();
router.post("/validate", requireAnyScope("FinanceUser", "FinanceApprover", "Admin"), validate);
router.post("/propose", requireAnyScope("FinanceUser", "Admin"), propose);
router.post("/predict", requireAnyScope("FinanceUser", "FinanceApprover", "Admin"), predict);
export default router;
