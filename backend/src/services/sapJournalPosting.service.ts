import type { PoolClient } from "pg";
import { pool } from "../db/pool";
import { HttpError } from "../types";
import { writeAudit } from "./auditService";
import { getJournal } from "./journalService";
import { generateSoapXml, resolveMessageShape } from "./SapSoapMapper";
import {
  bodyToString,
  postSoap,
  singleJournalPostPath,
  singleJournalSoapAction,
} from "./sapService";
import { extractAccountingDocument, extractSapNote } from "./sapResponse";
export { extractAccountingDocument, extractSapNote };

type JournalLine = {
  invoiceId: string;
  invoiceNumber: string;
  vendorName: string;
  glAccount: string;
  glDescription: string;
  amount: number | string;
  creditAccount: string;
  costCenter: string | null;
  wbs: string | null;
  taxCode: string | null;
  invoiceDate: string | null;
  lineItemNumber: number;
};

type JournalForPosting = {
  id: string;
  company_code: string;
  currency: string;
  period: string;
  total_amount: number;
  status: string;
  document_number: string | null;
  posting_date?: string | null;
  reversal_date?: string | null;
  reversal_reason?: string | null;
  intended_reversal_period?: string | null;
  reversal_status?: string | null;
  lines?: JournalLine[];
};

export type SapPostingResult = {
  posted: true;
  documentNumber: string;
  responseXml: string;
  journal: JournalForPosting;
};

const userFrom = (user?: string) => user?.trim() || "Finance Approver";

function sapFailureMessage(responseXml: string): string {
  return extractSapNote(responseXml) ?? "SAP did not return an accounting document for this journal.";
}

async function markJournalPosted(
  client: PoolClient,
  journal: JournalForPosting,
  documentNumber: string,
  sapResponseXml: string,
  user?: string,
): Promise<void> {
  const journalId = journal.id;
  const { rowCount } = await client.query(
    `UPDATE journals
     SET status = 'Posted',
         document_number = $2,
         posted_at = now(),
         reversal_status = 'Scheduled',
         reversal_period = COALESCE(intended_reversal_period, reversal_period)
     WHERE id = $1 AND status = 'Approved'`,
    [journalId, documentNumber],
  );
  if (!rowCount) throw new HttpError(409, "The journal is no longer in Approved status and was not updated.");
  await client.query(
    `UPDATE esker_invoices SET invoice_status = 'Already posted'
     WHERE id IN (SELECT invoice_id FROM journal_lines WHERE journal_id = $1)`,
    [journalId],
  );
  await writeAudit(userFrom(user), "Journal posted to SAP", "journal", journalId, {
    documentNumber,
    originalAccrualDocument: documentNumber,
    invoiceNumber: journal.lines?.[0]?.invoiceNumber ?? null,
    companyCode: journal.company_code,
    reversalDate: journal.reversal_date ?? null,
    reversalReason: journal.reversal_reason ?? null,
    apInvoiceDocument: null,
    reversalDocument: null,
    sapMessage: extractSapNote(sapResponseXml) ?? "SAP journal posted.",
    sapResponse: sapResponseXml.slice(0, 4000),
  }, client);
}

export async function postJournalToSap(id: string, user?: string): Promise<SapPostingResult> {
  const journal = (await getJournal(id)) as JournalForPosting;
  if (journal.status !== "Approved") {
    throw new HttpError(409, "Only approved journals can be posted to SAP.");
  }
  if (!journal.lines?.length) {
    throw new HttpError(400, "The journal has no lines to post.");
  }

  const invoiceLines = journal.lines.map((line) => ({
    ...line,
    company_code: journal.company_code,
    currency: journal.currency,
    invoice_date: line.invoiceDate,
  }));
  const shape = resolveMessageShape();
  // Post into the journal's accrual period (e.g. 2026-11), not today: SAP only
  // opens the posting periods finance has released.
  const xmlPayload = generateSoapXml(id, invoiceLines, shape, {
    period: journal.period,
    reversalReason: journal.reversal_reason ?? undefined,
  });
  // The .../journalentrycreaterequestconfi/... endpoint is the working one: its
  // WSDL declares JournalEntryBulkCreateRequest as the input message, while the
  // .../journalentrybulkcreationreques/... endpoint returns a generic SOAP fault.
  const postPath = singleJournalPostPath;
  const soapAction = singleJournalSoapAction;

  let responseXml: string;
  try {
    responseXml = await postSoap(postPath, soapAction, xmlPayload);
  } catch (error) {
    const response = (error as { response?: { data?: unknown } }).response;
    const note = response?.data === undefined ? null : extractSapNote(bodyToString(response.data));
    if (note) throw new HttpError(400, note);
    throw error;
  }

  const documentNumber = extractAccountingDocument(responseXml);
  if (!documentNumber || documentNumber === "0000000000") {
    throw new HttpError(400, sapFailureMessage(responseXml));
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await markJournalPosted(client, journal, documentNumber, responseXml, user);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return {
    posted: true,
    documentNumber,
    responseXml,
    journal: (await getJournal(id)) as JournalForPosting,
  };
}
