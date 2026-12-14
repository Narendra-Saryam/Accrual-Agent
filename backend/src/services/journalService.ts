import type { PoolClient } from "pg";
import { config } from "../config";
import { pool } from "../db/pool";
import { HttpError } from "../types";
import { writeAudit } from "./auditService";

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
  const client = await begin();
  try {
    const journal = await client.query(
      `INSERT INTO journals (company_code, currency, period, total_amount, status)
       VALUES ($1, $2, $3, $4, 'Draft') RETURNING *`,
      [proposal.companyCode, proposal.currency, proposal.period, proposal.total],
    );
    const journalId = journal.rows[0].id as string;
    for (const line of proposal.lines) {
      await client.query(
        `INSERT INTO journal_lines (journal_id, invoice_id, debit_account, credit_account, amount)
         VALUES ($1, $2, $3, $4, $5)`,
        [journalId, line.id, (await client.query("SELECT gl_account FROM esker_invoices WHERE id = $1", [line.id])).rows[0].gl_account, config.accrualLiabilityAccount, line.amount],
      );
    }
    await writeAudit(userFrom(body.user), "Journal created", "journal", journalId, { total: proposal.total }, client);
    await finish(client);
    return getJournal(journalId);
  } catch (error) {
    await finish(client, error);
    throw error;
  }
}

export async function listJournals() {
  const { rows } = await pool.query(
    `SELECT j.*,
       (SELECT count(*)::int FROM journal_lines jl WHERE jl.journal_id = j.id) AS line_count
     FROM journals j ORDER BY j.created_at DESC`,
  );
  return rows.map((row) => ({ ...row, total_amount: Number(row.total_amount), actual_amount: row.actual_amount === null ? null : Number(row.actual_amount) }));
}

export async function getJournal(id: string) {
  const { rows } = await pool.query(
    `SELECT j.*,
      COALESCE(json_agg(json_build_object(
        'invoiceId', i.id, 'invoiceNumber', i.invoice_number, 'vendorName', i.vendor_name,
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
  return { ...rows[0], total_amount: Number(rows[0].total_amount), actual_amount: rows[0].actual_amount === null ? null : Number(rows[0].actual_amount), variance: rows[0].actual_amount === null ? null : Number(rows[0].actual_amount) - Number(rows[0].total_amount) };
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
