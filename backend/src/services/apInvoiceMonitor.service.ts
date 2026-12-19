/**
 * FR-55 A / B2: poll SAP for the AP invoice that matches a posted accrual, then
 * reverse the accrual in SAP at event time (instead of SAP auto-reversing it).
 *
 * All SAP access uses the existing S4-API destination via executeHttpRequest
 * (see sapService.ts), the same path used by /api/settings/read/journal-items.
 */
import { pool } from "../db/pool";
import { HttpError } from "../types";
import { writeAudit } from "./auditService";
import { getJournal } from "./journalService";
import {
  REVERSAL_STATUSES,
  currentPeriod,
  daysSince,
  defaultReversalReason,
  isReversalPeriodDue,
  journalReference,
  padDocumentNumber,
  periodOf,
  selectApInvoiceCandidate,
  todayIso,
} from "./reversalSchedule";
import {
  alignPlannedReversalDate,
  bodyToString,
  errorMessage,
  fetchRecentJournalEntries,
  postSoap,
  singleJournalPostPath,
  singleJournalSoapAction,
} from "./sapService";
import {
  extractAccountingDocument,
  extractSapNote,
  extractSapNotes,
  extractSeverityCode,
} from "./sapResponse";

export type MonitorJournal = {
  id: string;
  reference?: string | null;
  company_code: string;
  currency: string;
  period: string;
  total_amount?: number | string;
  status?: string;
  posting_date: string | null;
  reversal_date: string | null;
  reversal_reason: string | null;
  intended_reversal_period: string | null;
  reversal_period: string | null;
  reversal_status: string | null;
  reversal_document_number: string | null;
  reversal_error?: string | null;
  document_number: string | null;
  sap_document_number?: string | null;
  invoice_number?: string | null;
  vendor_name?: string | null;
  ap_invoice_document_number: string | null;
  ap_invoice_posted_at: string | null;
  ap_invoice_company_code?: string | null;
  ap_invoice_fiscal_year?: string | null;
  lines?: Array<{
    invoiceNumber?: string;
    glAccount: string;
    glDescription?: string;
    amount: number | string;
    costCenter?: string | null;
  }>;
};

export type ReversalResult =
  | { success: true; reversalDocumentNumber: string; sapMessage: string }
  | { success: false; errors: string[] };

export type PollResult = {
  checked: number;
  detected: number;
  stillScheduled: number;
  errors: number;
  reversed: number;
  reversalFailed: number;
};

export type DueReversal = {
  journalId: string;
  invoiceNumber: string | null;
  companyCode: string;
  vendorName: string | null;
  sapDocumentNumber: string | null;
  apInvoiceDocumentNumber: string | null;
  reversalDocumentNumber: string | null;
  intendedReversalPeriod: string | null;
  reversalStatus: string;
  reversalReason: string;
  apInvoicePostedAt: string | null;
  daysSincePosting: number | null;
  canReverseNow: boolean;
  blockReason: string | null;
  currency: string;
  totalAmount: number;
  postingDate: string | null;
  reversalDate: string | null;
  reversalError: string | null;
};

const selectJournalWithReferences = `
  SELECT j.*,
         j.document_number AS sap_document_number,
         (SELECT i.invoice_number
            FROM journal_lines jl
            JOIN esker_invoices i ON i.id = jl.invoice_id
           WHERE jl.journal_id = j.id
           ORDER BY i.invoice_number
           LIMIT 1) AS invoice_number,
         (SELECT i.vendor_name
            FROM journal_lines jl
            JOIN esker_invoices i ON i.id = jl.invoice_id
           WHERE jl.journal_id = j.id
           ORDER BY i.invoice_number
           LIMIT 1) AS vendor_name
    FROM journals j
`;

function auditLinkage(journal: MonitorJournal, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    originalAccrualDocument: journal.document_number ?? journal.sap_document_number ?? null,
    apInvoiceDocument: journal.ap_invoice_document_number ?? null,
    reversalDocument: journal.reversal_document_number ?? null,
    invoiceNumber: journal.invoice_number ?? null,
    companyCode: journal.company_code,
    ...extra,
  };
}

function fiscalYearFor(journal: MonitorJournal): string {
  return String(journal.posting_date ?? `${journal.period}-01`).slice(0, 4);
}

// ---------------------------------------------------------------------------
// FR-55 Part A - detect posted AP invoices
// ---------------------------------------------------------------------------

export async function checkPostedApInvoices(): Promise<PollResult> {
  const result: PollResult = {
    checked: 0,
    detected: 0,
    stillScheduled: 0,
    errors: 0,
    reversed: 0,
    reversalFailed: 0,
  };

  const { rows } = await pool.query(
    `${selectJournalWithReferences}
      WHERE j.document_number IS NOT NULL
        AND j.reversal_status = 'Scheduled'
        AND j.ap_invoice_posted_at IS NULL
        AND j.posting_date <= CURRENT_DATE
      ORDER BY j.posting_date ASC
      LIMIT 100`,
  );

  const recentEntriesByCompany = new Map<string, Record<string, unknown>[]>();
  const loadRecentEntries = async (companyCode: string): Promise<Record<string, unknown>[]> => {
    const cached = recentEntriesByCompany.get(companyCode);
    if (cached) return cached;
    const entries = await fetchRecentJournalEntries(companyCode, 90);
    recentEntriesByCompany.set(companyCode, entries);
    return entries;
  };

  for (const rawJournal of rows as MonitorJournal[]) {
    const journal = rawJournal;
    result.checked += 1;
    const invoiceNumber = journal.invoice_number?.trim() || null;
    const reference = journalReference(journal);
    if (!reference && !invoiceNumber) {
      result.errors += 1;
      await pool.query(
        `UPDATE journals SET sap_poll_error = $2, last_sap_poll_at = NOW() WHERE id = $1`,
        [journal.id, "Journal has no invoice reference to match an AP invoice."],
      ).catch(() => undefined);
      continue;
    }

    try {
      const rows = await loadRecentEntries(journal.company_code);
      const match = selectApInvoiceCandidate(
        rows,
        { reference, invoiceNumber },
        journal.sap_document_number ?? journal.document_number,
      );
      if (!match) {
        await pool.query(
          `UPDATE journals
              SET last_sap_poll_at = NOW(),
                  sap_poll_attempt_count = COALESCE(sap_poll_attempt_count, 0) + 1,
                  sap_poll_error = NULL
            WHERE id = $1`,
          [journal.id],
        );
        result.stillScheduled += 1;
        continue;
      }

      const apDocumentNumber = padDocumentNumber(String(match.AccountingDocument).trim());
      const apCompanyCode = String(match.CompanyCode ?? journal.company_code).trim() || journal.company_code;
      const apFiscalYear = String(match.FiscalYear ?? fiscalYearFor(journal)).trim();
      const { rowCount } = await pool.query(
        `UPDATE journals
            SET ap_invoice_document_number = $2,
                ap_invoice_posted_at = NOW(),
                ap_invoice_company_code = $3,
                ap_invoice_fiscal_year = $4,
                reversal_status = 'Ready to Reverse',
                last_sap_poll_at = NOW(),
                sap_poll_error = NULL
          WHERE id = $1 AND ap_invoice_document_number IS NULL`,
        [journal.id, apDocumentNumber, apCompanyCode, apFiscalYear],
      );
      if (!rowCount) continue;

      journal.ap_invoice_document_number = apDocumentNumber;
      journal.ap_invoice_posted_at = new Date().toISOString();
      journal.ap_invoice_company_code = apCompanyCode;
      journal.ap_invoice_fiscal_year = apFiscalYear;
      journal.reversal_status = "Ready to Reverse";

      const reversalDate = journal.reversal_date ?? null;
      const reversalReason = journal.reversal_reason ?? defaultReversalReason();
      const details = auditLinkage(journal, {
        apInvoiceDocumentNumber: apDocumentNumber,
        apInvoiceDocument: apDocumentNumber,
        reversalDate,
        reversalReason,
      });
      await writeAudit("AP Invoice Monitor", "AP invoice detected", "journal", journal.id, details);
      // FR-55 C: keep an explicit link audit entry when the AP doc is first set.
      await writeAudit("AP Invoice Monitor", "AP invoice linked", "journal", journal.id, details);
      result.detected += 1;

      if (isReversalPeriodDue(journal.intended_reversal_period)) {
        const reversal = await reverseAccrualInSap(journal);
        if (reversal.success) result.reversed += 1;
        else result.reversalFailed += 1;
      }
    } catch (error) {
      result.errors += 1;
      const message = errorMessage(error);
      await pool.query(
        `UPDATE journals SET sap_poll_error = $2, last_sap_poll_at = NOW() WHERE id = $1`,
        [journal.id, message],
      ).catch(() => undefined);
    }
  }

  // Retry/execute reversals whose intended period has now arrived.
  const { rows: readyRows } = await pool.query(
    `${selectJournalWithReferences}
      WHERE j.document_number IS NOT NULL
        AND j.reversal_status = 'Ready to Reverse'
        AND j.ap_invoice_posted_at IS NOT NULL
        AND j.intended_reversal_period IS NOT NULL
        AND j.intended_reversal_period <= $1
      ORDER BY j.posting_date ASC
      LIMIT 50`,
    [currentPeriod()],
  );
  for (const journal of readyRows as MonitorJournal[]) {
    try {
      const reversal = await reverseAccrualInSap(journal);
      if (reversal.success) result.reversed += 1;
      else result.reversalFailed += 1;
    } catch {
      result.reversalFailed += 1;
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// FS-53 - due reversals for the Reversal Center
// ---------------------------------------------------------------------------

export async function listDueReversals(period?: string): Promise<DueReversal[]> {
  const targetPeriod = !period || period === "all" ? null : period;
  const { rows } = await pool.query(
    `${selectJournalWithReferences}
      WHERE ($1::text IS NULL OR j.intended_reversal_period = $1)
        AND j.reversal_status IN ('Scheduled', 'Ready to Reverse', 'Exception')
      ORDER BY CASE j.reversal_status
                 WHEN 'Ready to Reverse' THEN 0
                 WHEN 'Scheduled' THEN 1
                 ELSE 2
               END,
               j.posting_date ASC`,
    [targetPeriod],
  );

  return (rows as MonitorJournal[]).map((journal) => {
    const reversalStatus = journal.reversal_status ?? "Scheduled";
    const intended = journal.intended_reversal_period ?? null;
    const apPosted = Boolean(journal.ap_invoice_posted_at);
    // Manual Reverse Now bypasses the reversal-period gate for testing; the
    // reversal is posted in the current open period when the intended period
    // has not arrived yet.
    const canReverseNow = apPosted && reversalStatus === "Ready to Reverse";
    let blockReason: string | null = null;
    if (reversalStatus === "Exception") blockReason = "Exception";
    else if (reversalStatus === "Reversed") blockReason = "Already reversed";
    else if (!apPosted) blockReason = "Awaiting AP invoice";
    else if (reversalStatus !== "Ready to Reverse") blockReason = "Not ready to reverse";
    return {
      journalId: journal.id,
      invoiceNumber: journal.invoice_number ?? null,
      companyCode: journal.company_code,
      vendorName: journal.vendor_name ?? null,
      sapDocumentNumber: journal.sap_document_number ?? journal.document_number ?? null,
      apInvoiceDocumentNumber: journal.ap_invoice_document_number ?? null,
      reversalDocumentNumber: journal.reversal_document_number ?? null,
      intendedReversalPeriod: intended,
      reversalStatus,
      reversalReason: journal.reversal_reason ?? defaultReversalReason(),
      apInvoicePostedAt: journal.ap_invoice_posted_at ?? null,
      daysSincePosting: daysSince(journal.ap_invoice_posted_at),
      canReverseNow,
      blockReason,
      currency: journal.currency,
      totalAmount: Number(journal.total_amount ?? 0),
      postingDate: journal.posting_date ?? null,
      reversalDate: journal.reversal_date ?? null,
      reversalError: journal.reversal_error ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// FR-55 B2 - SOAP reversal
// ---------------------------------------------------------------------------

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function itemXml(
  glAccount: string,
  amount: number,
  currency: string,
  itemText: string,
  costCenter: string,
): string {
  const debitCreditCode = amount > 0 ? "S" : "H";
  return `<Item>
              <GLAccount>${esc(glAccount)}</GLAccount>
              <AmountInTransactionCurrency currencyCode="${esc(currency)}">${amount.toFixed(2)}</AmountInTransactionCurrency>
              <DebitCreditCode>${debitCreditCode}</DebitCreditCode>
              <DocumentItemText>${esc(itemText.slice(0, 50))}</DocumentItemText>
              <AccountAssignment>
                <CostCenter>${esc(costCenter)}</CostCenter>
              </AccountAssignment>
            </Item>`;
}

function reversalItemsXml(journal: MonitorJournal, mode: "placeholder" | "flipped"): string {
  const fallbackCostCenter = process.env.DEFAULT_COST_CENTER?.trim() || "";
  const lines = journal.lines ?? [];
  if (lines.length === 0) {
    throw new HttpError(400, "The journal has no lines to use for the reversal document.");
  }
  const currency = journal.currency || "SGD";

  if (mode === "placeholder") {
    const first = lines[0];
    const costCenter = first.costCenter?.trim() || fallbackCostCenter || " ";
    const amount = Number(first.amount) || 0;
    return itemXml(
      first.glAccount,
      amount,
      currency,
      first.glDescription || `Reversal ${first.invoiceNumber ?? ""}`.trim(),
      costCenter,
    );
  }

  // Fallback: mirror the original accrual lines with signs flipped.
  const items: string[] = [];
  let total = 0;
  for (const line of lines) {
    const amount = Number(line.amount) || 0;
    total += amount;
    const costCenter = line.costCenter?.trim() || fallbackCostCenter || " ";
    items.push(
      itemXml(
        line.glAccount,
        -amount,
        currency,
        `Reversal ${line.invoiceNumber ?? ""}`.trim(),
        costCenter,
      ),
    );
  }
  items.push(
    itemXml(
      "31104100",
      total,
      currency,
      `Reversal accrual ${journal.invoice_number ?? ""}`.trim(),
      fallbackCostCenter || lines[0].costCenter?.trim() || " ",
    ),
  );
  return items.join("\n            ");
}

function reversalPostingDate(journal: MonitorJournal, now: Date = new Date()): string {
  const today = todayIso(now);
  return journal.reversal_date && journal.reversal_date <= today ? journal.reversal_date : today;
}

function buildReversalSoapXml(journal: MonitorJournal, mode: "reference" | "placeholder" | "flipped"): string {
  const originalDocument = padDocumentNumber(String(journal.document_number ?? journal.sap_document_number ?? "").trim());
  if (!originalDocument) throw new HttpError(400, "The journal has no SAP accrual document to reverse.");
  const invoiceNumber = journal.invoice_number ?? "";
  const originalHeader = `AP Accruals ${invoiceNumber}`.slice(0, 25);
  const headerText = `REVERSAL ${originalHeader}`.slice(0, 25);
  const postingUser = (process.env.SAP_POSTING_USER ?? "MARK9-BATCH").trim().slice(0, 12) || "MARK9-BATCH";
  const now = new Date();
  const creationDateTime = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const messageId = `REV-${originalDocument}-${now.getTime()}`.slice(0, 35);
  // Never post into a future period; a manual reversal whose intended period
  // has not arrived yet posts today (the current open period).
  const postingDate = reversalPostingDate(journal, now);
  const documentDate = journal.posting_date ?? `${journal.period}-01`;
  const reversalReason = journal.reversal_reason?.trim() || defaultReversalReason();
  const fiscalYear = String(documentDate).slice(0, 4);
  // SAP identifies the document to reverse by AccountingDocument + CompanyCode
  // + FiscalYear (e.g. 0100000013EA412026), not just the document number.
  const reversalReference = `${originalDocument}${journal.company_code}${fiscalYear}`;
  const items = mode === "reference" ? "" : reversalItemsXml(journal, mode);

  const journalEntry = `<JournalEntry>
          <OriginalReferenceDocumentType>BKPFF</OriginalReferenceDocumentType>
          <BusinessTransactionType>RFBU</BusinessTransactionType>
          <AccountingDocumentType>SA</AccountingDocumentType>
          <DocumentReferenceID>${esc(invoiceNumber)}</DocumentReferenceID>
          <DocumentHeaderText>${esc(headerText)}</DocumentHeaderText>
          <ReversalReason>${esc(reversalReason)}</ReversalReason>
          <ReversalReferenceDocument>${esc(reversalReference)}</ReversalReferenceDocument>
          <CreatedByUser>${esc(postingUser)}</CreatedByUser>
          <CompanyCode>${esc(journal.company_code)}</CompanyCode>
          <DocumentDate>${esc(documentDate)}</DocumentDate>
          <PostingDate>${esc(postingDate)}</PostingDate>
          ${items}
        </JournalEntry>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
                  xmlns:sfin="http://sap.com/xi/SAPSCORE/SFIN">
  <soapenv:Header/>
  <soapenv:Body>
    <sfin:JournalEntryBulkCreateRequest>
      <MessageHeader>
        <ID>${esc(messageId)}</ID>
        <CreationDateTime>${esc(creationDateTime)}</CreationDateTime>
      </MessageHeader>
      <JournalEntryCreateRequest>
        <MessageHeader>
          <ID>${esc(`${messageId}-1`.slice(0, 35))}</ID>
          <CreationDateTime>${esc(creationDateTime)}</CreationDateTime>
        </MessageHeader>
        ${journalEntry}
      </JournalEntryCreateRequest>
    </sfin:JournalEntryBulkCreateRequest>
  </soapenv:Body>
</soapenv:Envelope>`;
}

function interpretReversalResponse(responseXml: string):
  | { success: true; documentNumber: string; severity: number | null }
  | { success: false; errors: string[] } {
  const severity = extractSeverityCode(responseXml);
  const documentNumber = extractAccountingDocument(responseXml);
  const notes = extractSapNotes(responseXml);
  const validDocument = Boolean(documentNumber && documentNumber !== "0000000000");
  if ((severity === null || severity === 0 || severity === 1) && validDocument && documentNumber) {
    return { success: true, documentNumber, severity };
  }
  const errors = notes.length > 0
    ? notes
    : [extractSapNote(responseXml) ?? "SAP rejected the reversal document."];
  return { success: false, errors };
}

function transportErrors(error: unknown): string[] {
  const response = (error as { response?: { data?: unknown } }).response;
  if (response?.data !== undefined) {
    const xml = bodyToString(response.data);
    const notes = extractSapNotes(xml);
    if (notes.length > 0) return notes;
    const note = extractSapNote(xml);
    if (note) return [note];
    return [xml.slice(0, 500) || errorMessage(error)];
  }
  return [errorMessage(error)];
}

async function sendReversalRequest(xml: string):
  Promise<{ success: true; documentNumber: string; severity: number | null } | { success: false; errors: string[] }> {
  let responseXml: string;
  try {
    responseXml = await postSoap(singleJournalPostPath, singleJournalSoapAction, xml);
  } catch (error) {
    return { success: false, errors: transportErrors(error) };
  }
  return interpretReversalResponse(responseXml);
}

function looksLikeItemsRequired(errors: string[]): boolean {
  return errors.some((note) => /item|required|debit|credit|balance/i.test(note));
}

function firstNote(errors: string[]): string {
  return errors[0] || "SAP rejected the reversal document.";
}

/**
 * FR-55 B2: reverse an accrual in SAP using the Journal Entry SOAP service.
 *
 * Confirm with Basis whether SAP accepts reversal with only ReversalReferenceDocument
 * in the header, or whether items must be included. Test via Postman first.
 */
export async function reverseAccrualInSap(journalOrId: MonitorJournal | string): Promise<ReversalResult> {
  const journal = typeof journalOrId === "string"
    ? (await getJournalForReversal(journalOrId))
    : await getJournalForReversal(journalOrId.id, journalOrId);

  if (!journal.document_number) {
    throw new HttpError(400, "The journal has no SAP accrual document to reverse.");
  }
  if (journal.reversal_status === "Reversed" || journal.reversal_document_number) {
    throw new HttpError(409, "This journal has already been reversed in SAP.");
  }

  // Documents posted by 1.0.9 carry a far-future planned reversal date which
  // makes SAP reject manual reversals (F5 603). Move that placeholder to the
  // manual reversal posting date before sending the reversal request.
  const postingDate = reversalPostingDate(journal);
  const fiscalYear = String(journal.posting_date ?? `${journal.period}-01`).slice(0, 4);
  try {
    const aligned = await alignPlannedReversalDate(
      journal.company_code,
      fiscalYear,
      journal.document_number,
      postingDate,
    );
    if (aligned.aligned) {
      console.log(`[reversal] moved planned reversal date ${aligned.previous} -> ${postingDate} on ${journal.document_number} before manual reversal`);
    }
  } catch (error) {
    console.warn(`[reversal] could not align planned reversal date for ${journal.document_number}: ${errorMessage(error)}`);
  }

  // SAP reverses the referenced accrual from the header alone; items are only
  // a fallback for SAP variants that require an explicit balanced entry.
  let outcome = await sendReversalRequest(buildReversalSoapXml(journal, "reference"));
  if (!outcome.success && looksLikeItemsRequired(outcome.errors)) {
    outcome = await sendReversalRequest(buildReversalSoapXml(journal, "flipped"));
  }

  if (outcome.success) {
    const reversalDocumentNumber = outcome.documentNumber;
    const sapMessage = outcome.severity === 1
      ? "SAP posted the reversal with warnings."
      : "SAP reversal document posted.";
    const reversalPeriod = periodOf(postingDate);
    await pool.query(
      `UPDATE journals
          SET reversal_document_number = $2,
              reversed_at = NOW(),
              reversed_by = $3,
              reversal_period = $4,
              reversal_status = 'Reversed',
              reversal_error = NULL,
              status = 'Reversed'
        WHERE id = $1`,
      [journal.id, reversalDocumentNumber, process.env.SAP_POSTING_USER || "MARK9-BATCH", reversalPeriod],
    );
    journal.reversal_document_number = reversalDocumentNumber;
    journal.reversal_status = "Reversed";
    await writeAudit("AP Invoice Monitor", "Journal reversed in SAP", "journal", journal.id, auditLinkage(journal, {
      reversalDocumentNumber,
      sapMessage,
      originalDocument: journal.document_number,
      reversalDate: journal.reversal_date,
      reversalReason: journal.reversal_reason ?? defaultReversalReason(),
    }));
    await writeAudit("AP Invoice Monitor", "Reversal document linked", "journal", journal.id, auditLinkage(journal, {
      reversalDocumentNumber,
      reversalDate: journal.reversal_date,
      reversalReason: journal.reversal_reason ?? defaultReversalReason(),
    }));
    return { success: true, reversalDocumentNumber, sapMessage };
  }

  const errors = outcome.errors;
  await pool.query(
    `UPDATE journals
        SET reversal_status = 'Exception',
            reversal_error = $2
      WHERE id = $1`,
    [journal.id, firstNote(errors)],
  );
  await writeAudit("AP Invoice Monitor", "Reversal failed", "journal", journal.id, auditLinkage(journal, {
    errors,
    reversalDate: journal.reversal_date,
    reversalReason: journal.reversal_reason ?? defaultReversalReason(),
  }));
  return { success: false, errors };
}

async function getJournalForReversal(id: string, seed?: MonitorJournal): Promise<MonitorJournal> {
  const full = (await getJournal(id)) as unknown as MonitorJournal;
  const invoiceNumber = seed?.invoice_number ?? full.lines?.[0]?.invoiceNumber ?? null;
  return {
    ...full,
    invoice_number: invoiceNumber,
    sap_document_number: full.sap_document_number ?? full.document_number,
    reversal_reason: full.reversal_reason ?? defaultReversalReason(),
    reversal_status: full.reversal_status ?? "Scheduled",
    ap_invoice_document_number: full.ap_invoice_document_number ?? null,
    ap_invoice_posted_at: full.ap_invoice_posted_at ?? null,
    posting_date: full.posting_date ?? null,
    reversal_date: full.reversal_date ?? null,
    intended_reversal_period: full.intended_reversal_period ?? null,
    reversal_period: full.reversal_period ?? null,
    reversal_document_number: full.reversal_document_number ?? null,
  };
}

// ---------------------------------------------------------------------------
// Scheduler: poll every 30 min at month-end, otherwise every 2 hours.
// Daily 06:00 FS-53 due-list check (logs Ready to Reverse count + overdue audit).
// ---------------------------------------------------------------------------

let schedulerStarted = false;
let lastPollAt = 0;
let lastDueCheckDate = "";

function isMonthEnd(now: Date): boolean {
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return now.getDate() > daysInMonth - 5;
}

export async function runReversalDueCheck(): Promise<{ period: string; due: number; ready: number; overdue: number }> {
  const period = currentPeriod();
  const due = await listDueReversals(period);
  const ready = due.filter((item) => item.reversalStatus === "Ready to Reverse");
  console.log(`[reversal] FS-53 due check for ${period}: ${ready.length} Ready to Reverse item(s) of ${due.length}`);
  let overdue = 0;
  for (const item of ready) {
    if (item.daysSincePosting === null || item.daysSincePosting <= 2) continue;
    const existing = await pool.query(
      `SELECT 1 FROM audit_logs
        WHERE action = 'Reversal overdue' AND record_id = $1
          AND created_at > NOW() - INTERVAL '1 day'
        LIMIT 1`,
      [item.journalId],
    );
    if (existing.rowCount) continue;
    overdue += 1;
    await writeAudit("Reversal Scheduler", "Reversal overdue", "journal", item.journalId, {
      originalAccrualDocument: item.sapDocumentNumber,
      apInvoiceDocument: item.apInvoiceDocumentNumber,
      reversalDocument: item.reversalDocumentNumber,
      invoiceNumber: item.invoiceNumber,
      companyCode: item.companyCode,
      reversalDate: item.reversalDate,
      reversalReason: item.reversalReason,
      daysSincePosting: item.daysSincePosting,
    });
  }
  return { period, due: due.length, ready: ready.length, overdue };
}

export function startReversalScheduler(): void {
  if (schedulerStarted) return;
  if (process.env.ENABLE_SAP_POLL !== "true") {
    console.log("[reversal] Scheduler disabled (set ENABLE_SAP_POLL=true to enable).");
    return;
  }
  schedulerStarted = true;
  console.log("[reversal] Scheduler enabled: poll every 30m at month-end, otherwise every 2h; daily due check at 06:00.");

  const tick = () => {
    const now = new Date();
    const intervalMs = isMonthEnd(now) ? 30 * 60 * 1000 : 2 * 60 * 60 * 1000;
    if (Date.now() - lastPollAt >= intervalMs) {
      lastPollAt = Date.now();
      void checkPostedApInvoices()
        .then((summary) => console.log(`[reversal] AP invoice poll: ${JSON.stringify(summary)}`))
        .catch((error) => console.error("[reversal] AP invoice poll failed:", error));
    }
    const today = now.toISOString().slice(0, 10);
    if (now.getHours() >= 6 && lastDueCheckDate !== today) {
      lastDueCheckDate = today;
      void runReversalDueCheck()
        .then((summary) => console.log(`[reversal] Daily due check: ${JSON.stringify(summary)}`))
        .catch((error) => console.error("[reversal] Daily due check failed:", error));
    }
  };

  const timer = setInterval(tick, 60 * 1000);
  timer.unref?.();
}

export { REVERSAL_STATUSES };
