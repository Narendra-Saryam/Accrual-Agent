import {
  checkPostedApInvoices,
  listDueReversals,
  reverseAccrualInSap,
} from "../services/apInvoiceMonitor.service";
import { asyncHandler, HttpError, pathParam } from "../types";

export const due = asyncHandler(async (req, res) => {
  const raw = typeof req.query.period === "string" ? req.query.period.trim() : "";
  if (raw && raw !== "all" && !/^\d{4}-\d{2}$/.test(raw)) {
    throw new HttpError(400, "period must be YYYY-MM, all, or omitted.");
  }
  res.json(await listDueReversals(raw || undefined));
});

export const pollNow = asyncHandler(async (_req, res) => {
  res.json(await checkPostedApInvoices());
});

export const execute = asyncHandler(async (req, res) => {
  res.json(await reverseAccrualInSap(pathParam(req, "journalId")));
});
