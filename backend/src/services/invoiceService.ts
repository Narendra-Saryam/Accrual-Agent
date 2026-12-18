import { pool } from "../db/pool";
import { HttpError } from "../types";
import type { PoolClient } from "pg";
import { writeAudit } from "./auditService";
import { normalizeStatus } from "./invoiceImport.service";

const editableColumns = {
  invoice_type: "invoice_type",
  transaction_type: "transaction_type",
  vendor_number: "vendor_number",
  vendor_name: "vendor_name",
  company_code: "company_code",
  invoice_number: "invoice_number",
  invoice_date: "invoice_date",
  currency: "currency",
  amount: "amount",
  gl_account: "gl_account",
  gl_account_description: "gl_account_description",
  tax_code: "tax_code",
  goods_receipt: "goods_receipt",
  wbs: "wbs",
  cost_center: "cost_center",
  line_item_number: "line_item_number",
  source_invoice_status: "source_invoice_status",
  verification_date: "verification_date",
  erp_integration_date: "erp_integration_date",
  submitted_at: "submitted_at",
  service_period_start: "service_period_start",
  service_period_end: "service_period_end",
  confirmation_note: "confirmation_note",
} as const;

const requiredTextFields = new Set([
  "invoice_type",
  "transaction_type",
  "vendor_number",
  "vendor_name",
  "company_code",
  "invoice_number",
  "gl_account",
  "cost_center",
]);
const nullableTextFields = new Set([
  "goods_receipt",
  "wbs",
  "source_invoice_status",
  "confirmation_note",
]);
const dateFields = new Set([
  "invoice_date",
  "verification_date",
  "erp_integration_date",
  "service_period_start",
  "service_period_end",
]);
const nullableDateFields = new Set([
  "verification_date",
  "erp_integration_date",
  "service_period_start",
  "service_period_end",
]);

function normalizeInvoiceUpdate(body: unknown): { values: [string, unknown][]; sourceStatus?: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Invoice updates must be a JSON object.");
  }
  const entries = Object.entries(body);
  if (entries.length === 0) throw new HttpError(400, "Provide at least one invoice field to update.");

  const values: [string, unknown][] = [];
  let sourceStatus: string | undefined;
  for (const [field, rawValue] of entries) {
    if (!Object.prototype.hasOwnProperty.call(editableColumns, field)) {
      throw new HttpError(400, `The ${field} field cannot be edited.`);
    }
    const column = editableColumns[field as keyof typeof editableColumns];
    let value: unknown;

    if (field === "amount") {
      const amount = typeof rawValue === "number"
        ? rawValue
        : typeof rawValue === "string" && rawValue.trim()
          ? Number(rawValue)
          : Number.NaN;
      if (!Number.isFinite(amount) || Math.abs(amount) > 999_999_999_999.99) {
        throw new HttpError(400, "Amount must be a valid number.");
      }
      value = Math.round(amount * 100) / 100;
    } else if (field === "line_item_number") {
      const lineNumber = typeof rawValue === "number"
        ? rawValue
        : typeof rawValue === "string" && rawValue.trim()
          ? Number(rawValue)
          : Number.NaN;
      if (!Number.isSafeInteger(lineNumber) || lineNumber < 1) {
        throw new HttpError(400, "Line item number must be a positive whole number.");
      }
      value = lineNumber;
    } else if (field === "currency") {
      const currency = typeof rawValue === "string" ? rawValue.trim().toUpperCase() : "";
      if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, "Currency must be a three-letter code.");
      value = currency;
    } else if (field === "submitted_at") {
      if (rawValue === "" || rawValue === null) {
        value = null;
      } else if (typeof rawValue === "string" && Number.isFinite(Date.parse(rawValue))) {
        value = new Date(rawValue).toISOString();
      } else {
        throw new HttpError(400, "Submitted at must be a valid date and time.");
      }
    } else if (dateFields.has(field)) {
      if ((rawValue === "" || rawValue === null) && nullableDateFields.has(field)) {
        value = null;
      } else if (
        typeof rawValue === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(rawValue) &&
        Number.isFinite(Date.parse(`${rawValue}T00:00:00Z`)) &&
        new Date(`${rawValue}T00:00:00Z`).toISOString().slice(0, 10) === rawValue
      ) {
        value = rawValue;
      } else {
        throw new HttpError(400, `${field.replace(/_/g, " ")} must be a valid date.`);
      }
    } else if (typeof rawValue === "string") {
      value = rawValue.trim();
      if (requiredTextFields.has(field) && !value) {
        throw new HttpError(400, `${field.replace(/_/g, " ")} is required.`);
      }
      if (nullableTextFields.has(field) && !value) value = null;
    } else {
      throw new HttpError(400, `${field.replace(/_/g, " ")} must be text.`);
    }

    values.push([column, value]);
    if (field === "source_invoice_status") sourceStatus = typeof value === "string" ? value : "";
  }
  return { values, sourceStatus };
}

export async function updateInvoice(id: string, body: unknown) {
  const { values, sourceStatus } = normalizeInvoiceUpdate(body);
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT i.invoice_status,
        EXISTS (SELECT 1 FROM journal_lines jl WHERE jl.invoice_id = i.id) AS journal_linked
       FROM esker_invoices i WHERE i.id = $1 FOR UPDATE`,
      [id],
    );
    if (!rows[0]) throw new HttpError(404, "Invoice line not found.");
    if (rows[0].invoice_status === "Already posted" || rows[0].journal_linked) {
      throw new HttpError(409, "Posted or journal-linked invoice lines cannot be edited.");
    }

    const updates = [...values];
    if (sourceStatus !== undefined) {
      updates.push(["invoice_status", normalizeStatus(sourceStatus).status]);
    }
    const assignments = updates.map(([column], index) => `${column} = $${index + 2}`).join(", ");
    await client.query(`UPDATE esker_invoices SET ${assignments} WHERE id = $1`, [
      id,
      ...updates.map(([, value]) => value),
    ]);
    await writeAudit(
      "Finance User",
      "Esker invoice line edited",
      "esker_invoice",
      id,
      { changedFields: [...values.map(([column]) => column), ...(sourceStatus !== undefined ? ["invoice_status"] : [])] },
      client,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      throw new HttpError(409, "Another invoice line already uses that invoice and line number.");
    }
    throw error;
  } finally {
    client.release();
  }
  return getInvoice(id);
}

export async function listInvoices(filters: Record<string, string>) {
  const conditions: string[] = [
    "LOWER(BTRIM(COALESCE(source_invoice_status, ''))) NOT IN ('paid', 'paid in full', 'fully paid')",
  ];
  const values: string[] = [];
  const addFilter = (column: string, value?: string) => {
    if (value) {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    }
  };
  addFilter("company_code", filters.companyCode);
  addFilter("currency", filters.currency);
  addFilter("vendor_name", filters.vendor);
  addFilter("invoice_status", filters.status);
  addFilter("accrual_status", filters.accrualStatus);
  if (filters.search) {
    values.push(`%${filters.search}%`);
    conditions.push(`(invoice_number ILIKE $${values.length} OR vendor_name ILIKE $${values.length} OR vendor_number ILIKE $${values.length})`);
  }
  const where = `WHERE ${conditions.join(" AND ")}`;
  const { rows } = await pool.query(
    `SELECT i.*,
      CASE
        WHEN i.invoice_status = 'Already posted' THEN 'Already posted'
        WHEN to_char(i.invoice_date, 'YYYY-MM') > $${values.length + 1} THEN 'Future period'
        WHEN i.amount <= 0 THEN 'Needs confirmation'
        WHEN i.invoice_status = 'Needs confirmation' THEN 'Needs confirmation'
        ELSE 'Pending approval'
      END AS eligibility_status,
      CASE
        WHEN i.invoice_status = 'Already posted' THEN 'This invoice line has already been posted.'
        WHEN to_char(i.invoice_date, 'YYYY-MM') > $${values.length + 1} THEN 'This invoice belongs to a future accrual period.'
        WHEN i.amount <= 0 THEN COALESCE(NULLIF(i.confirmation_note, ''), 'Credit or zero-value lines are excluded from accrual proposals.')
        WHEN i.invoice_status = 'Needs confirmation' THEN COALESCE(NULLIF(i.confirmation_note, ''), 'Confirm the service period with Finance before allocating this line.')
        ELSE 'Eligible for the selected accrual period.'
      END AS eligibility_reason,
      EXISTS (SELECT 1 FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
              WHERE jl.invoice_id = i.id AND j.status IN ('Draft', 'Approved', 'Posted')) AS allocated,
      EXISTS (SELECT 1 FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
              WHERE jl.invoice_id = i.id AND j.status = 'Posted') AS posted,
      (SELECT j.document_number FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
       WHERE jl.invoice_id = i.id AND j.status = 'Posted' AND j.document_number IS NOT NULL
       ORDER BY j.posted_at DESC NULLS LAST LIMIT 1) AS posted_document_number
     FROM esker_invoices i ${where}
     ORDER BY invoice_date DESC, invoice_number, line_item_number`,
    [...values, filters.period ?? "2026-11"],
  );
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

export async function getInvoice(id: string) {
  const { rows } = await pool.query(
    `SELECT i.*,
      CASE
        WHEN i.invoice_status = 'Already posted' THEN 'Already posted'
        WHEN to_char(i.invoice_date, 'YYYY-MM') > '2026-11' THEN 'Future period'
        WHEN i.amount <= 0 THEN 'Needs confirmation'
        WHEN i.invoice_status = 'Needs confirmation' THEN 'Needs confirmation'
        ELSE 'Pending approval'
      END AS eligibility_status,
      CASE
        WHEN i.invoice_status = 'Already posted' THEN 'This invoice line has already been posted.'
        WHEN to_char(i.invoice_date, 'YYYY-MM') > '2026-11' THEN 'This invoice belongs to a future accrual period.'
        WHEN i.amount <= 0 THEN COALESCE(NULLIF(i.confirmation_note, ''), 'Credit or zero-value lines are excluded from accrual proposals.')
        WHEN i.invoice_status = 'Needs confirmation' THEN COALESCE(NULLIF(i.confirmation_note, ''), 'Confirm the service period with Finance before allocating this line.')
        ELSE 'Eligible for the selected accrual period.'
      END AS eligibility_reason,
      EXISTS (SELECT 1 FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
              WHERE jl.invoice_id = i.id AND j.status = 'Posted') AS posted,
      (SELECT j.document_number FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
       WHERE jl.invoice_id = i.id AND j.status = 'Posted' AND j.document_number IS NOT NULL
       ORDER BY j.posted_at DESC NULLS LAST LIMIT 1) AS posted_document_number
     FROM esker_invoices i WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, "Invoice line not found.");
  return { ...rows[0], amount: Number(rows[0].amount) };
}
