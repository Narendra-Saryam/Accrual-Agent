import type { PoolClient } from "pg";
import { config } from "../config";
import { pool } from "../db/pool";
import { HttpError } from "../types";
import { writeAudit } from "./auditService";
import {
  REVERSAL_REASON_CODES,
  defaultReversalReason,
  firstDayOfNextMonth,
  lastDayOfMonth,
  periodOf,
} from "./reversalSchedule";
import { fetchJournalEntryItemBasic, parseODataRows } from "./sapService";

const userFrom = (user?: string) => user?.trim() || "Finance User";
const begin = async () => {
  const client = await pool.connect();
  await client.query("BEGIN");
  return client;
};
const finish = async (client: PoolClient, error?: unknown) => {
  try {
    await client.query(error ? "ROLLBACK" : "COMMIT");
  } finally {
    client.release();
  }
};

export async function createJournal(body: {
  period?: string; companyCode?: string; currency?: string;
  lineIds?: string[]; confirmedLineIds?: string[]; lowConfidenceConfirmed?: boolean; user?: string;
}) {
  const { proposeAccrual } = await import("./accrualService");
  const proposal = await proposeAccrual(body);
  // FR-51: accruals post on the last day of the journal period and are scheduled
  // to reverse on the first day of the following month. SAP posts them as normal
  // documents behind a SAP reversal; the real reversal is driven by AP invoice detection.
  const postingDate = lastDayOfMonth(proposal.period);
  const reversalDate = firstDayOfNextMonth(postingDate);
  const reversalReason = defaultReversalReason();
  const intendedReversalPeriod = periodOf(reversalDate);
  const client = await begin();
  try {
    const journal = await client.query(
      `INSERT INTO journals (
         company_code, currency, period, total_amount, status,
         posting_date, reversal_date, reversal_reason, intended_reversal_period, reversal_status
       )
       VALUES ($1, $2, $3, $4, 'Draft', $5, $6, $7, $8, 'Scheduled') RETURNING *`,
      [proposal.companyCode, proposal.currency, proposal.period, proposal.total, postingDate, reversalDate, reversalReason, intendedReversalPeriod],
    );
    const journalId = journal.rows[0].id as string;
    for (const line of proposal.lines) {
      await client.query(
        `INSERT INTO journal_lines (journal_id, invoice_id, debit_account, credit_account, amount)
         VALUES ($1, $2, $3, $4, $5)`,
        [journalId, line.id, (await client.query("SELECT gl_account FROM esker_invoices WHERE id = $1", [line.id])).rows[0].gl_account, config.accrualLiabilityAccount, line.amount],
      );
    }
    await writeAudit(userFrom(body.user), "Journal created", "journal", journalId, {
      total: proposal.total,
      reversalDate,
      reversalReason,
      intendedReversalPeriod,
      companyCode: proposal.companyCode,
      invoiceNumber: await journalInvoiceNumber(client, journalId),
    }, client);
    await finish(client);
    return getJournal(journalId);
  } catch (error) {
    await finish(client, error);
    throw error;
  }
}

type Queryable = { query(text: string, values?: any[]): Promise<{ rows: any[] }> };

async function journalInvoiceNumber(db: Queryable, journalId: string): Promise<string | null> {
  const { rows } = await db.query(
    `SELECT i.invoice_number
     FROM journal_lines jl
     JOIN esker_invoices i ON i.id = jl.invoice_id
     WHERE jl.journal_id = $1
     ORDER BY i.invoice_number
     LIMIT 1`,
    [journalId],
  );
  return (rows[0]?.invoice_number as string | undefined) ?? null;
}

export async function listJournals() {
  const { rows } = await pool.query(
    `SELECT j.*,
       (SELECT count(*)::int FROM journal_lines jl WHERE jl.journal_id = j.id) AS line_count,
       (SELECT i.invoice_number
          FROM journal_lines jl JOIN esker_invoices i ON i.id = jl.invoice_id
         WHERE jl.journal_id = j.id
         ORDER BY i.invoice_number LIMIT 1) AS invoice_number,
       (SELECT i.vendor_name
          FROM journal_lines jl JOIN esker_invoices i ON i.id = jl.invoice_id
         WHERE jl.journal_id = j.id
         ORDER BY i.invoice_number LIMIT 1) AS vendor_name
     FROM journals j ORDER BY j.created_at DESC`,
  );
  return rows.map((row) => ({ ...row, total_amount: Number(row.total_amount), actual_amount: row.actual_amount === null ? null : Number(row.actual_amount) }));
}

export async function getJournal(id: string) {
  const { rows } = await pool.query(
    `SELECT j.*,
      COALESCE(json_agg(json_build_object(
        'invoiceId', i.id, 'invoiceNumber', i.invoice_number, 'vendorName', i.vendor_name, 'vendorNumber', i.vendor_number,
        'glAccount', jl.debit_account, 'glDescription', i.gl_account_description,
        'amount', jl.amount, 'creditAccount', jl.credit_account,
        'costCenter', i.cost_center, 'wbs', i.wbs, 'taxCode', i.tax_code,
        'invoiceDate', i.invoice_date, 'lineItemNumber', i.line_item_number
      ) ORDER BY i.invoice_date, i.invoice_number, i.line_item_number) FILTER (WHERE jl.id IS NOT NULL), '[]'::json) AS lines
     FROM journals j
     LEFT JOIN journal_lines jl ON jl.journal_id = j.id
     LEFT JOIN esker_invoices i ON i.id = jl.invoice_id
     WHERE j.id = $1 GROUP BY j.id`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, "Journal not found.");
  const row = rows[0];
  const lines = (row.lines ?? []) as Array<{ invoiceNumber?: string }>;
  const linkedDocuments = {
    invoiceNumber: lines[0]?.invoiceNumber ?? null,
    accrualDocument: row.document_number ?? null,
    apInvoiceDocument: row.ap_invoice_document_number ?? null,
    reversalDocument: row.reversal_document_number ?? null,
    reversalDate: row.reversal_date ?? null,
    reversalReason: row.reversal_reason ?? defaultReversalReason(),
    reversalStatus: row.reversal_status ?? "Scheduled",
  };
  return {
    ...row,
    total_amount: Number(row.total_amount),
    actual_amount: row.actual_amount === null ? null : Number(row.actual_amount),
    variance: row.actual_amount === null ? null : Number(row.actual_amount) - Number(row.total_amount),
    linkedDocuments,
  };
}

export async function approveJournal(id: string, body: { user?: string; decision?: string; comment?: string }) {
  const client = await begin();
  try {
    const { rows } = await client.query("SELECT * FROM journals WHERE id = $1 FOR UPDATE", [id]);
    if (!rows[0]) throw new HttpError(404, "Journal not found.");
    if (rows[0].status !== "Draft") throw new HttpError(409, "Only draft journals can be approved or returned.");
    if (body.decision === "return") {
      await client.query("UPDATE journals SET status = 'Returned', approval_comment = $2 WHERE id = $1", [id, body.comment ?? "Returned for correction"]);
      await writeAudit(userFrom(body.user), "Journal returned for correction", "journal", id, { comment: body.comment ?? "" }, client);
    } else {
      await client.query("UPDATE journals SET status = 'Approved', approved_at = now() WHERE id = $1", [id]);
      await writeAudit(userFrom(body.user), "Journal approved", "journal", id, {}, client);
    }
    await finish(client);
    return getJournal(id);
  } catch (error) {
    await finish(client, error);
    throw error;
  }
}

export async function postJournal(id: string, body: { user?: string; documentNumber?: string }) {
  const documentNumber = body.documentNumber?.trim();
  if (!documentNumber) throw new HttpError(400, "A SAP document number is required to record a posting.");
  const client = await begin();
  try {
    const { rows } = await client.query("SELECT * FROM journals WHERE id = $1 FOR UPDATE", [id]);
    if (!rows[0]) throw new HttpError(404, "Journal not found.");
    if (rows[0].status !== "Approved") throw new HttpError(409, "Only approved journals can be posted.");
    await client.query("UPDATE journals SET status = 'Posted', document_number = $2, posted_at = now() WHERE id = $1", [id, documentNumber]);
    await client.query(
      `UPDATE esker_invoices SET invoice_status = 'Already posted'
       WHERE id IN (SELECT invoice_id FROM journal_lines WHERE journal_id = $1)`,
      [id],
    );
    await writeAudit(userFrom(body.user), "Journal posted", "journal", id, { documentNumber }, client);
    await finish(client);
    return getJournal(id);
  } catch (error) {
    await finish(client, error);
    throw error;
  }
}

export async function addEvidence(id: string, body: { user?: string; reference?: string; actualAmount?: number; verified?: boolean }) {
  if (!body.reference?.trim() || !Number.isFinite(body.actualAmount) || body.actualAmount! < 0) {
    throw new HttpError(400, "Evidence reference and a non-negative actual amount are required.");
  }
  const client = await begin();
  try {
    const { rows } = await client.query("SELECT * FROM journals WHERE id = $1 FOR UPDATE", [id]);
    if (!rows[0]) throw new HttpError(404, "Journal not found.");
    if (!["Posted", "Reversed"].includes(rows[0].status)) throw new HttpError(409, "Evidence can only be recorded for posted journals.");
    await client.query(
      `UPDATE journals SET evidence_reference = $2, actual_amount = $3, evidence_verified = $4
       WHERE id = $1`,
      [id, body.reference.trim(), body.actualAmount, body.verified === true],
    );
    await writeAudit(userFrom(body.user), body.verified ? "Evidence verified" : "Evidence recorded", "journal", id, { reference: body.reference, actualAmount: body.actualAmount }, client);
    await finish(client);
    return getJournal(id);
  } catch (error) {
    await finish(client, error);
    throw error;
  }
}

export async function updateReversalConfig(id: string, body: {
  user?: string;
  reversal_date?: unknown;
  reversal_reason?: unknown;
}) {
  const reversalDate = typeof body.reversal_date === "string" ? body.reversal_date.trim() : "";
  const reversalReason = typeof body.reversal_reason === "string" ? body.reversal_reason.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reversalDate)) {
    throw new HttpError(400, "A valid reversal_date (YYYY-MM-DD) is required.");
  }
  const client = await begin();
  try {
    const { rows } = await client.query("SELECT * FROM journals WHERE id = $1 FOR UPDATE", [id]);
    if (!rows[0]) throw new HttpError(404, "Journal not found.");
    const journal = rows[0];
    // "Pending Approval" in the requirement maps to Draft/Returned in this
    // schema; approved and posted journals are locked.
    if (!["Draft", "Returned"].includes(journal.status)) {
      throw new HttpError(400, "Reversal configuration is locked after approval.");
    }
    const reason = reversalReason || journal.reversal_reason || defaultReversalReason();
    if (!REVERSAL_REASON_CODES.includes(reason as (typeof REVERSAL_REASON_CODES)[number])) {
      throw new HttpError(400, "reversal_reason must be one of 01, 02, 03, 04 or 05.");
    }
    const postingDate = (journal.posting_date as string | null) ?? lastDayOfMonth(journal.period);
    if (reversalDate <= postingDate) {
      throw new HttpError(400, "Reversal date must be after the posting date.");
    }
    const intendedReversalPeriod = periodOf(reversalDate);
    await client.query(
      `UPDATE journals
       SET reversal_date = $2,
           reversal_reason = $3,
           intended_reversal_period = $4,
           posting_date = COALESCE(posting_date, $5)
       WHERE id = $1`,
      [id, reversalDate, reason, intendedReversalPeriod, postingDate],
    );
    await writeAudit(userFrom(body.user), "Reversal configuration updated", "journal", id, {
      reversalDate,
      reversalReason: reason,
      intendedReversalPeriod,
      originalAccrualDocument: journal.document_number,
      invoiceNumber: await journalInvoiceNumber(client, id),
      companyCode: journal.company_code,
    }, client);
    await finish(client);
    return getJournal(id);
  } catch (error) {
    await finish(client, error);
    throw error;
  }
}

const linkedItemFields = [
  "AccountingDocument",
  "AccountingDocumentItem",
  "CompanyCode",
  "FiscalYear",
  "GLAccount",
  "AmountInTransactionCurrency",
  "TransactionCurrency",
  "DebitCreditCode",
  "DocumentItemText",
  "PostingDate",
  "CostCenter",
  "DocumentReferenceID",
  "ReferenceDocument",
  "AccountingDocumentType",
  "DocumentHeaderText",
];

function curateLinkedItem(row: Record<string, unknown>): Record<string, unknown> {
  const curated: Record<string, unknown> = {};
  for (const field of linkedItemFields) {
    if (row[field] !== undefined && row[field] !== null) curated[field] = row[field];
  }
  if (Object.keys(curated).length === 0) {
    for (const [key, value] of Object.entries(row)) {
      if (key === "__metadata") continue;
      if (value !== null && ["string", "number", "boolean"].includes(typeof value)) curated[key] = value;
    }
  }
  return curated;
}

/**
 * FR-55 C: full accrual -> AP invoice -> reversal chain for one journal, with
 * the SAP line items of the AP invoice and reversal documents when present.
 */
export async function getLinkedDocuments(id: string) {
  const journal = await getJournal(id);
  const baseFiscalYear = String(journal.posting_date ?? `${journal.period}-01`).slice(0, 4);
  const apCompany = (journal.ap_invoice_company_code as string | null) ?? journal.company_code;
  const apFiscalYear = (journal.ap_invoice_fiscal_year as string | null) ?? baseFiscalYear;
  const reversalFiscalYear = String(
    journal.reversal_period
      ?? journal.reversal_date
      ?? `${journal.intended_reversal_period ?? journal.period}-01`,
  ).slice(0, 4);

  const loadItems = async (documentNumber: string | null, companyCode: string, fiscalYear: string) => {
    if (!documentNumber) return { items: [], error: null as string | null };
    try {
      const raw = await fetchJournalEntryItemBasic(documentNumber, companyCode, fiscalYear);
      return { items: parseODataRows(raw).slice(0, 50).map(curateLinkedItem), error: null as string | null };
    } catch (error) {
      return { items: [], error: error instanceof Error ? error.message : "SAP line items could not be read." };
    }
  };

  const [apItems, reversalItems] = await Promise.all([
    loadItems(journal.ap_invoice_document_number as string | null, apCompany, apFiscalYear),
    loadItems(journal.reversal_document_number as string | null, journal.company_code, reversalFiscalYear),
  ]);

  return {
    journalId: journal.id,
    companyCode: journal.company_code,
    invoiceNumber: journal.linkedDocuments.invoiceNumber,
    accrualDocument: journal.document_number,
    apInvoiceDocument: journal.ap_invoice_document_number,
    reversalDocument: journal.reversal_document_number,
    reversalDate: journal.reversal_date,
    reversalReason: journal.reversal_reason,
    reversalStatus: journal.reversal_status,
    intendedReversalPeriod: journal.intended_reversal_period,
    reversalPeriod: journal.reversal_period,
    reversalFiscalYear,
    reversalError: journal.reversal_error,
    apInvoicePostedAt: journal.ap_invoice_posted_at,
    apInvoiceCompanyCode: apCompany,
    apInvoiceFiscalYear: apFiscalYear,
    postingDate: journal.posting_date,
    sapDocumentNumber: journal.document_number,
    apInvoiceItems: apItems.items,
    apInvoiceItemsError: apItems.error,
    reversalItems: reversalItems.items,
    reversalItemsError: reversalItems.error,
    linkedDocuments: journal.linkedDocuments,
  };
}

export async function reverseJournal(id: string, user?: string) {
  const client = await begin();
  try {
    const { rows } = await client.query("SELECT * FROM journals WHERE id = $1 FOR UPDATE", [id]);
    if (!rows[0]) throw new HttpError(404, "Journal not found.");
    if (rows[0].status !== "Posted") throw new HttpError(409, "Only posted journals can be reversed.");
    if (!rows[0].evidence_verified) throw new HttpError(409, "Verify reconciliation evidence before reversal.");
    const nextPeriodDate = new Date(`${rows[0].period}-01T00:00:00.000Z`);
    nextPeriodDate.setUTCMonth(nextPeriodDate.getUTCMonth() + 1);
    const reversalPeriod = `${nextPeriodDate.getUTCFullYear()}-${String(nextPeriodDate.getUTCMonth() + 1).padStart(2, "0")}`;
    await client.query(
      "UPDATE journals SET status = 'Reversed', reversal_period = $2, reversed_at = now() WHERE id = $1",
      [id, reversalPeriod],
    );
    await writeAudit(userFrom(user), "Journal reversed", "journal", id, { reversalPeriod }, client);
    await finish(client);
    return getJournal(id);
  } catch (error) {
    await finish(client, error);
    throw error;
  }
}
