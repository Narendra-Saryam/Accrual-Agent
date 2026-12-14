import { Router } from "express";
import { approve, create, evidence, journalById, journals, post, postToSap, reverse } from "../controllers/journalController";
import { requireAnyScope } from "../middleware/auth";

const router = Router();
router.get("/", journals);
router.get("/:id", journalById);
router.post("/", requireAnyScope("FinanceUser", "Admin"), create);
router.patch("/:id/approve", requireAnyScope("FinanceApprover", "Admin"), approve);
router.post("/:id/post", requireAnyScope("FinanceApprover", "Admin"), post);
router.post("/:id/post-sap", requireAnyScope("FinanceApprover", "Admin"), postToSap);
router.post("/:id/evidence", requireAnyScope("FinanceUser", "Admin"), evidence);
router.post("/:id/reverse", requireAnyScope("FinanceApprover", "Admin"), reverse);
export default router;
