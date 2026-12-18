import { defaultReversalReason } from "./reversalSchedule";

type InvoiceLine = Record<string, unknown>;

/**
 * ReversalDate is a placeholder. Real reversal is fired by apInvoiceMonitor when
 * the AP invoice is detected (FR-55 B2). A far-future date stops SAP from
 * auto-reversing the accrual on the first day of the next period.
 */
export const PLACEHOLDER_REVERSAL_DATE = "2099-12-31";

function value(line: InvoiceLine, ...keys: string[]): string {
  for (const key of keys) {
    const candidate = line[key];
    if (candidate !== null && candidate !== undefined && String(candidate).trim() !== "") {
      return String(candidate).trim();
    }
  }
  return "";
}

function numberValue(line: InvoiceLine, ...keys: string[]): number {
  const raw = value(line, ...keys);
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invoice line has an invalid amount: ${raw || "(missing)"}.`);
  }
  return parsed;
}

function xml(valueToEscape: string): string {
  return valueToEscape
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function dateOnly(valueToParse: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(valueToParse);
  if (match) return match[1];
  const parsed = new Date(valueToParse);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toISOString().slice(0, 10);
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Returns the last calendar day of an accrual period such as `2026-11`.
 * Accruals are posted into the period they accrue, not into today's period,
 * because SAP only opens the posting periods finance has released.
 */
function lastDayOfMonth(period: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(period);
  if (!match) throw new Error(`Journal period "${period}" must be in YYYY-MM format.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0));
  return `${lastDay.getUTCFullYear()}-${String(lastDay.getUTCMonth() + 1).padStart(2, "0")}-${String(lastDay.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Tax codes are omitted from accrual reclassification lines by default. SAP's
 * FINS_FI_POSTING_IF rejects them with "Tax statement item missing for tax code
 * <code>" because the balancing line carries no tax. Set
 * `SAP_INCLUDE_TAX_CODE=true` only for interfaces that post a real tax line.
 */
function includeTaxCodes(): boolean {
  return /^(1|true|yes|on)$/i.test((process.env.SAP_INCLUDE_TAX_CODE ?? "").trim());
}

/**
 * Builds one JournalEntry `Item` following the WSDL sequence exactly:
 * GLAccount, AmountInTransactionCurrency, DebitCreditCode, DocumentItemText,
 * Tax, AccountAssignment. SAP rejects out-of-order elements inside xsd:sequence.
 */
function itemXml(line: InvoiceLine, currency: string, costCenter: string, includeTax: boolean): string {
  const signedAmount = numberValue(line, "amount");
  const glAccount = value(line, "gl_account", "glAccount");
  if (!glAccount) throw new Error("Invoice line is missing a G/L account.");
  const taxCode = value(line, "tax_code", "taxCode");
  const description = value(line, "gl_account_description", "glDescription") || value(line, "invoice_number", "invoiceNumber");
  // SAP validates the sign against DebitCreditCode: S needs a positive amount,
  // H needs a negative amount. This is what the FINS_FI_POSTING_IF note
  // "D/C-Code does not fit to sign of amount in some items" refers to.
  const debitCreditCode = signedAmount > 0 ? "S" : "H";
  // `TaxCode` is not an element of Item; it lives inside the `Tax` structure.
  const tax = includeTax && taxCode ? `<Tax><TaxCode>${xml(taxCode)}</TaxCode></Tax>` : "";
  return `<Item>
              <GLAccount>${xml(glAccount)}</GLAccount>
              <AmountInTransactionCurrency currencyCode="${xml(currency)}">${signedAmount.toFixed(2)}</AmountInTransactionCurrency>
              <DebitCreditCode>${debitCreditCode}</DebitCreditCode>
              <DocumentItemText>${xml(description.slice(0, 50))}</DocumentItemText>
              ${tax}
              <AccountAssignment>
                <CostCenter>${xml(costCenter)}</CostCenter>
              </AccountAssignment>
            </Item>`;
}

export type SapMessageShape = "single" | "bulk";

/**
 * The request element must match the service endpoint contract:
 *  - "bulk" (default) -> JournalEntryBulkCreateRequest, which the service WSDL
 *    declares as the input for both the .../journalentrycreaterequestconfi/...
 *    and .../journalentrybulkcreationreques/... endpoints.
 *  - "single" -> bare JournalEntryCreateRequest, kept only as a rollback switch.
 */
export function resolveMessageShape(): SapMessageShape {
  return (process.env.SAP_JOURNAL_MESSAGE_SHAPE ?? "bulk").trim().toLowerCase() === "single"
    ? "single"
    : "bulk";
}

/**
 * Builds the SAP SOAP envelope for a set of invoice lines belonging to one
 * accrual journal. The root element follows the shape of the target service.
 * `options.period` (YYYY-MM) sets the posting date to the last day of that
 * period so the entry lands in the period finance has opened.
 */
export function generateSoapXml(
  invoiceId: string,
  invoiceLines: any[],
  shape: SapMessageShape = resolveMessageShape(),
  options: { period?: string; reversalReason?: string } = {},
): string {
  if (!Array.isArray(invoiceLines) || invoiceLines.length === 0) {
    throw new Error("At least one invoice line is required to generate the SAP payload.");
  }

  const fallbackCostCenter = process.env.DEFAULT_COST_CENTER?.trim() || "";
  const costCenters = invoiceLines.map((line, index) => {
    const fromRow = value(line as InvoiceLine, "costCenter", "cost_center");
    const resolved = fromRow || fallbackCostCenter;
    if (!resolved) {
      const invoiceNumber = value(line as InvoiceLine, "invoiceNumber", "invoice_number") || invoiceId;
      throw new Error(
        `Invoice line ${invoiceNumber} (row ${index + 1}) has no cost center. Add a value in the uploaded sheet's Cost center column or set DEFAULT_COST_CENTER.`,
      );
    }
    return resolved;
  });

  const first = invoiceLines[0] as InvoiceLine;
  const companyCode = value(first, "company_code", "companyCode");
  if (!companyCode) throw new Error("Invoice line is missing the SAP company code.");
  const invoiceDate = dateOnly(value(first, "invoice_date", "invoiceDate"));
  if (!invoiceDate) throw new Error("Invoice line is missing the invoice date required for the SAP document date.");
  const invoiceNumber = value(first, "invoice_number", "invoiceNumber") || invoiceId;
  const currency = value(first, "currency") || "SGD";
  const period = options.period?.trim();
  const postingDate = period ? lastDayOfMonth(period) : today();
  // ReversalDate is a placeholder. Real reversal is fired by apInvoiceMonitor when
  // the AP invoice is detected (FR-55 B2).
  const reversalDate = PLACEHOLDER_REVERSAL_DATE;
  const reversalReason = options.reversalReason?.trim() || defaultReversalReason();
  const creationDateTime = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const postingUser = (process.env.SAP_POSTING_USER ?? "MARK9-BATCH").trim().slice(0, 12) || "MARK9-BATCH";
  const messageId = `ACCR-${invoiceNumber}`.slice(0, 35);
  const headerText = `AP Accruals ${invoiceNumber}`.slice(0, 25);

  const includeTax = includeTaxCodes();
  const items = invoiceLines.map((line, index) => itemXml(line as InvoiceLine, currency, costCenters[index], includeTax));
  const total = invoiceLines.reduce((sum, line) => sum + numberValue(line as InvoiceLine, "amount"), 0);
  // The balancing line carries the opposite sign of the invoice total.
  const balancingCode = total > 0 ? "H" : "S";
  const balancingCostCenter = fallbackCostCenter || costCenters[0];
  items.push(`<Item>
              <GLAccount>31104100</GLAccount>
              <AmountInTransactionCurrency currencyCode="${xml(currency)}">${(-total).toFixed(2)}</AmountInTransactionCurrency>
              <DebitCreditCode>${balancingCode}</DebitCreditCode>
              <DocumentItemText>${xml(`Accrual ${invoiceNumber}`.slice(0, 50))}</DocumentItemText>
              <AccountAssignment>
                <CostCenter>${xml(balancingCostCenter)}</CostCenter>
              </AccountAssignment>
            </Item>`);

  // Order matters: this mirrors the WSDL `JournalEntry` xsd:sequence.
  const journalEntry = `<JournalEntry>
          <OriginalReferenceDocumentType>BKPFF</OriginalReferenceDocumentType>
          <BusinessTransactionType>RFBU</BusinessTransactionType>
          <AccountingDocumentType>SA</AccountingDocumentType>
          <DocumentReferenceID>${xml(invoiceNumber)}</DocumentReferenceID>
          <DocumentHeaderText>${xml(headerText)}</DocumentHeaderText>
          <ReversalReason>${xml(reversalReason)}</ReversalReason>
          <ReversalDate>${xml(reversalDate)}</ReversalDate>
          <CreatedByUser>${xml(postingUser)}</CreatedByUser>
          <CompanyCode>${xml(companyCode)}</CompanyCode>
          <DocumentDate>${xml(invoiceDate)}</DocumentDate>
          <PostingDate>${xml(postingDate)}</PostingDate>
          ${items.join("\n          ")}
        </JournalEntry>`;

  const messageBody = shape === "bulk"
    ? `<sfin:JournalEntryBulkCreateRequest>
      <MessageHeader>
        <ID>${xml(messageId)}</ID>
        <CreationDateTime>${xml(creationDateTime)}</CreationDateTime>
      </MessageHeader>
      <JournalEntryCreateRequest>
        <MessageHeader>
          <ID>${xml(`${messageId}-1`)}</ID>
          <CreationDateTime>${xml(creationDateTime)}</CreationDateTime>
        </MessageHeader>
        ${journalEntry}
      </JournalEntryCreateRequest>
    </sfin:JournalEntryBulkCreateRequest>`
    : `<sfin:JournalEntryCreateRequest>
      <MessageHeader>
        <ID>${xml(messageId)}</ID>
        <CreationDateTime>${xml(creationDateTime)}</CreationDateTime>
      </MessageHeader>
      ${journalEntry}
    </sfin:JournalEntryCreateRequest>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
                  xmlns:sfin="http://sap.com/xi/SAPSCORE/SFIN">
  <soapenv:Header/>
  <soapenv:Body>
    ${messageBody}
  </soapenv:Body>
</soapenv:Envelope>`;
}
