import { HttpError } from "../types";
import { AiCoreError, chatCompletion } from "./aicore.service";
import { validateAccrual } from "./accrualService";
import { listInvoices } from "./invoiceService";

type AssistantInput = { question?: unknown; invoiceId?: unknown };
type InvoiceRecord = Awaited<ReturnType<typeof listInvoices>>[number];
type RuleLine = Awaited<ReturnType<typeof validateAccrual>>["lines"][number];

const defaultPeriod = "2026-11";
const months = new Map([
  ["jan", "01"], ["feb", "02"], ["mar", "03"], ["apr", "04"],
  ["may", "05"], ["jun", "06"], ["jul", "07"], ["aug", "08"],
  ["sep", "09"], ["oct", "10"], ["nov", "11"], ["dec", "12"],
]);
const monthTerms = new Set([
  "jan", "january", "feb", "february", "mar", "march", "apr", "april",
  "may", "jun", "june", "jul", "july", "aug", "august", "sep", "sept",
  "september", "oct", "october", "nov", "november", "dec", "december",
]);
const ignoredSearchTerms = new Set([
  "a", "about", "all", "an", "and", "are", "can", "could", "do", "does", "for",
  "find", "from", "how", "i", "in", "invoice", "invoices", "is", "it", "me",
  "my", "of", "on", "or", "please", "proposal", "proposed", "record", "records",
  "show", "tell", "the", "this", "to", "what", "which", "why", "with", "would",
  "you",
]);
const maxContextRecords = 50;

function periodFromQuestion(question: string): string {
  const match = /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\b(?:[\s,-]+(20\d{2}))?/i.exec(question);
  if (!match) return defaultPeriod;
  const month = months.get(match[1].slice(0, 3).toLowerCase());
  const year = match[2] ?? defaultPeriod.slice(0, 4);
  return month ? `${year}-${month}` : defaultPeriod;
}

function searchTerms(question: string): string[] {
  return [...new Set((question.toLowerCase().match(/[a-z0-9][a-z0-9/-]*/g) ?? [])
    .filter((term) => !ignoredSearchTerms.has(term) && !monthTerms.has(term) && !/^20\d{2}$/.test(term)))];
}

function selectRelevantInvoices(
  invoices: InvoiceRecord[],
  question: string,
  invoiceId?: string,
): { records: InvoiceRecord[]; matchCount: number } {
  if (invoiceId) {
    const records = invoices.filter((invoice) => invoice.id === invoiceId);
    return { records, matchCount: records.length };
  }

  const terms = searchTerms(question);
  if (!terms.length) {
    return { records: invoices.slice(0, maxContextRecords), matchCount: invoices.length };
  }

  const matches = invoices.map((invoice, index) => {
    const numberFields = [invoice.invoice_number, invoice.vendor_number];
    const vendorFields = [invoice.vendor_name];
    const otherFields = [
      invoice.gl_account,
      invoice.gl_account_description,
      invoice.wbs,
      invoice.goods_receipt,
      invoice.invoice_status,
      invoice.eligibility_status,
      invoice.eligibility_reason,
      invoice.source_invoice_status,
    ];
    const score = terms.reduce((total, term) => {
      if (numberFields.some((field) => field?.toLowerCase().includes(term))) return total + 12;
      if (vendorFields.some((field) => field?.toLowerCase().includes(term))) return total + 8;
      if (otherFields.some((field) => field?.toLowerCase().includes(term))) return total + 2;
      return total;
    }, 0);
    return { invoice, index, score };
  }).filter((match) => match.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index);

  return {
    records: matches.slice(0, maxContextRecords).map((match) => match.invoice),
    matchCount: matches.length,
  };
}

export async function askAssistant(input: AssistantInput): Promise<{ answer: string }> {
  if (typeof input.question !== "string" || !input.question.trim() || input.question.length > 1000) {
    throw new HttpError(400, "Question is required and must be 1,000 characters or fewer.");
  }
  if (input.invoiceId !== undefined && typeof input.invoiceId !== "string") {
    throw new HttpError(400, "invoiceId must be a string.");
  }

  const question = input.question.trim();
  const invoiceId = typeof input.invoiceId === "string" ? input.invoiceId : undefined;
  const period = periodFromQuestion(question);
  const invoices = await listInvoices({ period });
  const selection = selectRelevantInvoices(invoices, question, invoiceId);
  if (invoiceId && !selection.records.length) throw new HttpError(404, "Invoice line not found.");
  if (!selection.records.length) {
    return { answer: `I couldn't find invoice records matching that question in the database for ${period}.` };
  }

  const scopes = new Map<string, { companyCode: string; currency: string }>();
  for (const invoice of selection.records) {
    const key = `${invoice.company_code}\u0000${invoice.currency}`;
    if (!scopes.has(key)) scopes.set(key, { companyCode: invoice.company_code, currency: invoice.currency });
  }
  const ruleResults = new Map<string, RuleLine>();
  for (const scope of scopes.values()) {
    const validation = await validateAccrual({ period, ...scope });
    for (const line of validation.lines) ruleResults.set(line.id, line);
  }

  const databaseContext = {
    period,
    matching_record_count: selection.matchCount,
    records_in_context: selection.records.length,
    records_truncated: selection.matchCount > selection.records.length,
    records: selection.records.map((invoice) => {
      const rule = ruleResults.get(invoice.id);
      return {
        invoice_number: invoice.invoice_number,
        line_item_number: invoice.line_item_number,
        vendor: invoice.vendor_name,
        vendor_number: invoice.vendor_number,
        company_code: invoice.company_code,
        currency: invoice.currency,
        amount: invoice.amount,
        gl_account: invoice.gl_account,
        wbs: invoice.wbs,
        goods_receipt: invoice.goods_receipt,
        source_invoice_status: invoice.source_invoice_status,
        invoice_status: invoice.invoice_status,
        eligibility_status: rule?.status ?? invoice.eligibility_status,
        eligibility_reason: rule?.reason ?? invoice.eligibility_reason,
        eligible: rule?.eligible ?? false,
        awaiting_confirmation: rule?.awaitingConfirmation ?? false,
        allocated: invoice.allocated,
      };
    }),
  };

  try {
    const answer = await chatCompletion([
      {
        role: "system",
        content: "Answer using only the supplied database records. The eligibility_status, eligibility_reason, eligible, and awaiting_confirmation fields are authoritative results from the accrual rule engine; never override them. Use exact invoice numbers and line numbers when identifying records. If the context is truncated, say that only a subset is shown. If the records do not answer the question, say so. Do not approve, allocate, or post invoices.",
      },
      {
        role: "user",
        content: `Database records:\n${JSON.stringify(databaseContext)}\n\nQuestion:\n${question}`,
      },
    ]);
    return { answer };
  } catch (error) {
    if (error instanceof AiCoreError) {
      throw new HttpError(503, `Accrual assistant is unavailable: ${error.message}`);
    }
    throw error;
  }
}
