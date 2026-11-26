import { HttpError } from "../types";
import { chatCompletion } from "./aicore.service";
import { validateAccrual } from "./accrualService";
import { listInvoices } from "./invoiceService";

type AssistantInput = { question?: unknown; invoiceId?: unknown };

export async function askAssistant(input: AssistantInput): Promise<{ answer: string }> {
  if (typeof input.question !== "string" || !input.question.trim() || input.question.length > 1000) {
    throw new HttpError(400, "Question is required and must be 1,000 characters or fewer.");
  }

  const period = "2026-11";
  const [invoices, validation] = await Promise.all([
    listInvoices({ companyCode: "CA01", period }),
    validateAccrual({ period, companyCode: "CA01", currency: "SGD" }),
  ]);
  if (input.invoiceId !== undefined && typeof input.invoiceId !== "string") {
    throw new HttpError(400, "invoiceId must be a string.");
  }
  const invoiceId = input.invoiceId;
  const matchedInvoices = invoiceId ? invoices.filter((invoice) => invoice.id === invoiceId) : invoices;
  if (invoiceId && !matchedInvoices.length) throw new HttpError(404, "Invoice line not found.");

  const ruleResults = new Map(validation.lines.map((line) => [line.id, line]));
  const databaseContext = matchedInvoices.map((invoice) => {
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
      invoice_status: invoice.invoice_status,
      eligibility_status: rule?.status ?? invoice.eligibility_status,
      eligibility_reason: rule?.reason ?? invoice.eligibility_reason,
      period,
    };
  });

  const answer = await chatCompletion([
    {
      role: "system",
      content: "Answer the user's question using only the supplied database records. The eligibility_status and eligibility_reason fields are authoritative results from the accrual rule engine; never override them. If the records do not answer the question, say so. Do not approve, allocate, or post invoices.",
    },
    {
      role: "user",
      content: `Database records:\n${JSON.stringify(databaseContext)}\n\nQuestion:\n${input.question.trim()}`,
    },
  ]);
  return { answer };
}
