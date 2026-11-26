import { pool } from "../db/pool";
import { HttpError } from "../types";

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
  addFilter("vendor_name", filters.vendor);
  addFilter("invoice_status", filters.status);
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
              WHERE jl.invoice_id = i.id AND j.status IN ('Draft', 'Approved', 'Posted')) AS allocated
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
      END AS eligibility_reason
     FROM esker_invoices i WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, "Invoice line not found.");
  return { ...rows[0], amount: Number(rows[0].amount) };
}
