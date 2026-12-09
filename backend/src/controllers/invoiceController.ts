import { getInvoice, listInvoices, updateInvoice } from "../services/invoiceService";
import { importInvoiceWorkbook } from "../services/invoiceImport.service";
import { latestInvoicePrediction } from "../services/prediction.service";
import { asyncHandler, HttpError, pathParam } from "../types";

export const invoices = asyncHandler(async (req, res) => {
  res.json(await listInvoices(req.query as Record<string, string>));
});

export const invoiceById = asyncHandler(async (req, res) => {
  res.json(await getInvoice(pathParam(req, "id")));
});

export const editInvoice = asyncHandler(async (req, res) => {
  res.json(await updateInvoice(pathParam(req, "id"), req.body));
});

export const invoicePrediction = asyncHandler(async (req, res) => {
  res.json(await latestInvoicePrediction(pathParam(req, "id")));
});

export const uploadInvoices = asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, "Choose an .xlsx workbook to upload.");
  res.status(201).json(await importInvoiceWorkbook(req.file.buffer, req.file.originalname));
});
