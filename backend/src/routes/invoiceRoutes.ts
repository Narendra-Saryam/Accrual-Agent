import { Router } from "express";
import { editInvoice, invoiceById, invoicePrediction, invoices, uploadInvoices } from "../controllers/invoiceController";
import { invoiceWorkbookUpload } from "../middleware/invoiceUpload";
import { requireAnyScope } from "../middleware/auth";

const router = Router();
router.get("/", invoices);
router.post("/upload", requireAnyScope("FinanceUser", "Admin"), invoiceWorkbookUpload, uploadInvoices);
router.patch("/:id", requireAnyScope("FinanceUser", "Admin"), editInvoice);
router.get("/:id/prediction", invoicePrediction);
router.get("/:id", invoiceById);
export default router;
