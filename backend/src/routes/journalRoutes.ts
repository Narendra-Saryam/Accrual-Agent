import { Router } from "express";
import { approve, create, evidence, exportZfiu6010, journalById, journals, linkedDocuments, post, postToSap, reverse, updateReversal } from "../controllers/journalController";
import { requireAnyScope } from "../middleware/auth";

const router = Router();
router.get("/", journals);
router.get("/:id/export-zfiu6010", exportZfiu6010);
router.get("/:id/linked-documents", linkedDocuments);
router.get("/:id", journalById);
router.post("/", requireAnyScope("FinanceUser", "Admin"), create);
router.patch("/:id/approve", requireAnyScope("FinanceApprover", "Admin"), approve);
router.patch("/:id/reversal", requireAnyScope("FinanceUser", "FinanceApprover", "Admin"), updateReversal);
router.post("/:id/post", requireAnyScope("FinanceApprover", "Admin"), post);
router.post("/:id/post-sap", requireAnyScope("FinanceApprover", "Admin"), postToSap);
router.post("/:id/evidence", requireAnyScope("FinanceUser", "Admin"), evidence);
router.post("/:id/reverse", requireAnyScope("FinanceApprover", "Admin"), reverse);
export default router;
