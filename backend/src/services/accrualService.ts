import { pool } from "../db/pool";
import { HttpError } from "../types";

export type ValidationInput = {
  period?: string;
  companyCode?: string;
  currency?: string;
};

export type ValidationLine = {
  id: string;
  invoiceNumber: string;
  vendorName: string;
  companyCode: string;
  vendorNumber: string | null;
  amount: number;
  currency: string;
  status: string;
  awaitingConfirmation: boolean;
  confirmationRequired: boolean;
  eligible: boolean;
  reason: string | null;
};

export type ValidationInvoice = {
  companyCode: string;
  vendorNumber: string | null;
  invoiceNumber: string;
  eligible: boolean;
  reason: string | null;
  lines: ValidationLine[];
};

export function groupValidationLines(lines: ValidationLine[]): ValidationInvoice[] {
  const grouped = new Map<string, ValidationInvoice>();
  for (const line of lines) {
    const key = JSON.stringify([line.companyCode, line.vendorNumber, line.invoiceNumber]);
    let invoice = grouped.get(key);
    if (!invoice) {
      invoice = {
        companyCode: line.companyCode,
        vendorNumber: line.vendorNumber,
        invoiceNumber: line.invoiceNumber,
        eligible: true,
        reason: null,
        lines: [],
      };
      grouped.set(key, invoice);
    }
    invoice.lines.push(line);
    if (!line.eligible) {
      invoice.eligible = false;
      if (invoice.reason === null && line.reason !== null) invoice.reason = line.reason;
    }
  }
  return [...grouped.values()];
}

export async function validateAccrual(input: ValidationInput) {
  const period = input.period ?? "2026-11";
  const companyCode = input.companyCode ?? "CA01";
  const currency = input.currency ?? "SGD";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new HttpError(400, "Period must use YYYY-MM format.");
  }
  if (!companyCode.trim() || !/^[A-Z]{3}$/.test(currency)) {
    throw new HttpError(400, "A company code and a three-letter currency are required.");
  }
  const { rows } = await pool.query(
    `SELECT i.*,
      CASE
        WHEN i.invoice_status = 'Already posted' THEN 'Already posted'
        WHEN to_char(i.invoice_date, 'YYYY-MM') > $1 THEN 'Future period'
        WHEN i.amount <= 0 THEN 'Needs confirmation'
        WHEN i.invoice_status = 'Needs confirmation' THEN 'Needs confirmation'
        ELSE 'Pending approval'
      END AS eligibility_status,
      EXISTS (SELECT 1 FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
              WHERE jl.invoice_id = i.id AND j.status IN ('Draft', 'Approved', 'Posted')) AS allocated,
      (SELECT count(*) FROM esker_invoices d
       WHERE d.company_code = i.company_code
         AND d.vendor_number IS NOT DISTINCT FROM i.vendor_number
         AND d.invoice_number = i.invoice_number
         AND d.line_item_number = i.line_item_number) > 1 AS is_duplicate
     FROM esker_invoices i
     WHERE i.company_code = $2 AND i.currency = $3
       AND LOWER(BTRIM(COALESCE(i.source_invoice_status, ''))) NOT IN ('paid', 'paid in full', 'fully paid')
     ORDER BY i.invoice_number, i.line_item_number`,
    [period, companyCode, currency],
  );
  const lines = rows.map((line) => {
    const missing: string[] = [];
    const mandatoryFields = ["vendor_number", "invoice_number", "gl_account", "tax_code", "currency"];
    if (!process.env.DEFAULT_COST_CENTER?.trim()) mandatoryFields.push("cost_center");
    for (const field of mandatoryFields) {
      if (!line[field]) missing.push(field);
    }
    let reason: string | null = null;
    if (missing.length) reason = `Missing mandatory fields: ${missing.join(", ")}.`;
    else if (line.is_duplicate) reason = "Duplicate invoice line detected.";
    else if (line.eligibility_status === "Already posted") reason = "Already posted.";
    else if (line.eligibility_status === "Future period") reason = "Invoice is outside the selected period.";
    else if (Number(line.amount) <= 0) reason = line.confirmation_note ?? "Credit or zero-value lines are excluded from accrual proposals.";
    else if (line.allocated) reason = "Already allocated to a journal.";
    const awaitingConfirmation = line.eligibility_status === "Needs confirmation" && Number(line.amount) > 0;
    return {
      id: line.id,
      invoiceNumber: line.invoice_number,
      vendorName: line.vendor_name,
      companyCode: line.company_code,
      vendorNumber: line.vendor_number,
      amount: Number(line.amount),
      currency: line.currency,
      status: line.eligibility_status,
      awaitingConfirmation,
      confirmationRequired: awaitingConfirmation,
      eligible: !reason && !awaitingConfirmation,
      reason: reason ?? (awaitingConfirmation ? line.confirmation_note ?? "Finance confirmation of the service period is required." : null),
    };
  });
  const invoices = groupValidationLines(lines);
  const allLineIds = invoices.flatMap((invoice) => invoice.lines.map((line) => line.id));
  const readyLineIds = invoices
    .filter((invoice) => invoice.eligible)
    .flatMap((invoice) => invoice.lines.map((line) => line.id));
  if (allLineIds.length > 0) {
    await pool.query(
      `UPDATE esker_invoices
       SET accrual_status = CASE
         WHEN id = ANY($1::uuid[]) THEN 'Ready for Approval'
         ELSE 'Needs Fix'
       END
       WHERE id = ANY($2::uuid[])`,
      [readyLineIds, allLineIds],
    );
  }
  return {
    period,
    companyCode,
    currency,
    checks: [
      { name: "Mandatory fields", status: lines.some((line) => line.reason?.startsWith("Missing")) ? "failed" : "passed" },
      { name: "Accrual period", status: "passed" },
      { name: "Currency", status: "passed" },
      { name: "Duplicate check", status: lines.some((line) => line.reason?.startsWith("Duplicate")) ? "failed" : "passed" },
    ],
    invoices,
    eligibleAmount: lines.filter((line) => line.eligible).reduce((sum, line) => sum + line.amount, 0),
  };
}

export async function proposeAccrual(input: ValidationInput & {
  lineIds?: string[];
  confirmedLineIds?: string[];
  lowConfidenceConfirmed?: boolean;
}) {
  if (!Array.isArray(input.lineIds) || input.lineIds.length === 0) {
    throw new HttpError(400, "Select at least one invoice line.");
  }
  const validation = await validateAccrual(input);
  const selected = validation.invoices.flatMap((invoice) => invoice.lines)
    .filter((line) => input.lineIds!.includes(line.id));
  if (selected.length !== new Set(input.lineIds).size) {
    throw new HttpError(400, "One or more selected lines are not available for this company, period, or currency.");
  }
  const confirmed = new Set(input.confirmedLineIds ?? []);
  const invalid = selected.find((line) =>
    (!line.eligible && !(line.awaitingConfirmation && confirmed.has(line.id))) ||
    (line.awaitingConfirmation && !confirmed.has(line.id)),
  );
  if (invalid) {
    throw new HttpError(400, `${invalid.invoiceNumber}: ${invalid.reason ?? "Finance confirmation is required."}`);
  }
  const { rows: lowConfidenceRows } = await pool.query(
    `SELECT DISTINCT ON (invoice_line_id) invoice_line_id, confidence
     FROM ai_predictions
     WHERE invoice_line_id = ANY($1::uuid[])
     ORDER BY invoice_line_id, created_at DESC`,
    [input.lineIds],
  );
  if (lowConfidenceRows.some((row) => row.confidence < 60) && !input.lowConfidenceConfirmed) {
    throw new HttpError(400, "Review and confirm the selected low-confidence AI predictions before continuing.");
  }
  return {
    period: validation.period,
    companyCode: validation.companyCode,
    currency: validation.currency,
    lines: selected,
    total: selected.reduce((sum, line) => sum + line.amount, 0),
  };
}
