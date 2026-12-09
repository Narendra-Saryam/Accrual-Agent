import { Router } from "express";
import {
  evaluateTermContractPeriod,
  importTermContractSources,
  postTermContract,
  reviewTermContract,
  termContractRecommendations,
} from "../controllers/termContractController";
import { requireAnyScope } from "../middleware/auth";
import { invoiceWorkbookUpload } from "../middleware/invoiceUpload";

const router = Router();
router.get("/", termContractRecommendations);
router.post("/upload", requireAnyScope("FinanceUser", "Admin"), invoiceWorkbookUpload, importTermContractSources);
router.post("/evaluate", requireAnyScope("FinanceUser", "Admin"), evaluateTermContractPeriod);
router.patch("/:id/review", requireAnyScope("FinanceApprover", "Admin"), reviewTermContract);
router.post("/:id/post", requireAnyScope("FinanceApprover", "Admin"), postTermContract);
export default router;
