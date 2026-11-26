import { Router } from "express";
import { invoiceById, invoicePrediction, invoices, uploadInvoices } from "../controllers/invoiceController";
import { invoiceWorkbookUpload } from "../middleware/invoiceUpload";

const router = Router();
router.get("/", invoices);
router.post("/upload", invoiceWorkbookUpload, uploadInvoices);
router.get("/:id/prediction", invoicePrediction);
router.get("/:id", invoiceById);
export default router;
