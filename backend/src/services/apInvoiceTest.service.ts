import { executeHttpRequest } from "@sap-cloud-sdk/http-client";
import { pool } from "../db/pool";
import { HttpError } from "../types";
import { writeAudit } from "./auditService";
import {
  bodyToString,
  errorMessage,
  fetchRecentJournalEntries,
  parseODataRows,
  postSoap,
  requestOData,
  sapDestination,
  singleJournalPostPath,
  singleJournalSoapAction,
} from "./sapService";
import { padDocumentNumber, selectApInvoiceCandidate } from "./reversalSchedule";
import { extractAccountingDocument, extractSapNotes } from "./sapResponse";

const supplierPath = "/sap/opu/odata/sap/API_BUSINESS_PARTNER/A_Supplier";
const glAccountPath = "/sap/opu/odata/sap/API_GLACCOUNTINCHARTOFACCOUNTS_SRV/A_GLAccountInChartOfAccounts";
const supplierInvoicePath = "/sap/opu/odata/sap/API_SUPPLIERINVOICE_PROCESS_SRV/A_SupplierInvoice";

export type ApVendor = {
  supplierId: string;
  name: string;
  country: string;
};

export type ApTaxCode = {
  code: string;
  description: string;
  rate: number;
  country: "SG" | "UAE";
  baseFactor: number;
  reverseCharge: boolean;
  disallowed: boolean;
};

export const AP_TAX_CODES: ApTaxCode[] = [
  { code: "I0", description: "Input tax 0%", rate: 0, country: "SG", baseFactor: 1, reverseCharge: false, disallowed: false },
  { code: "ID", description: "Input tax 8%", rate: 0.08, country: "SG", baseFactor: 1, reverseCharge: false, disallowed: false },
  { code: "IJ", description: "Input tax 9%", rate: 0.09, country: "SG", baseFactor: 1, reverseCharge: false, disallowed: false },
  { code: "IK", description: "Input tax 9% (50% taxable base)", rate: 0.09, country: "SG", baseFactor: 0.5, reverseCharge: false, disallowed: false },
  { code: "IN", description: "Input tax 9% reverse charge", rate: 0.09, country: "SG", baseFactor: 1, reverseCharge: true, disallowed: false },
  { code: "IS", description: "Input tax 9% disallowed", rate: 0.09, country: "SG", baseFactor: 1, reverseCharge: false, disallowed: true },
  { code: "P0", description: "Input tax 0% (UAE)", rate: 0, country: "UAE", baseFactor: 1, reverseCharge: false, disallowed: false },
  { code: "P1", description: "Input tax 5% (UAE)", rate: 0.05, country: "UAE", baseFactor: 1, reverseCharge: false, disallowed: false },
];

const FALLBACK_VENDORS: ApVendor[] = [
  { supplierId: "ZA01", name: "One-time vendor", country: "SG" },
  { supplierId: "21000281", name: "J.O.L. Environmental Pte Ltd", country: "SG" },
  { supplierId: "21024432", name: "Demo vendor 21024432", country: "SG" },
];

export type VendorLookupResult = {
  vendors: ApVendor[];
  fallback: boolean;
  warning: string | null;
};

export type GlAccountLookupResult = {
  glAccount: string;
  description: string;
  accountType: string;
  costCenterRequired: boolean;
  warning: string | null;
};

export type TestApInvoiceLineInput = {
  glAccount: string;
  amount: number | string;
  costCenter?: string | null;
  taxCode?: string | null;
  text?: string | null;
};

export type TestApInvoicePayload = {
  journalId: string;
  companyCode: string;
  supplier: string;
  reference: string;
  documentDate: string;
  postingDate: string;
  currency: string;
  grossAmount: number | string;
  headerText?: string | null;
  taxHandling?: "gross" | "net";
  lines: TestApInvoiceLineInput[];
  user?: string;
};

export type TestApInvoiceSuccess = {
  success: true;
  apInvoiceDocumentNumber: string;
  supplierInvoiceDocumentNumber?: string;
  sapMessage: string;
  methodUsed: "odata" | "soap";
  rawResponse: string;
};

export type TestApInvoiceJournal = {
  id: string;
  company_code: string;
  document_number: string | null;
  posting_date: string | null;
  status?: string | null;
  reversal_status: string | null;
  ap_invoice_document_number: string | null;
  ap_invoice_posted_at: string | null;
  invoice_number?: string | null;
};

export type ApInvoiceLinkPlan = {
  apInvoiceDocumentNumber: string;
  companyCode: string;
  fiscalYear: string;
  reversalStatus: string;
  details: Record<string, unknown>;
};

export type TestApInvoiceFailure = {
  success: false;
  errors: string[];
  rawResponse?: string;
};

export type TestApInvoiceResult = TestApInvoiceSuccess | TestApInvoiceFailure;

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

function responseBody(error: unknown): string {
  const response = (error as { response?: { data?: unknown } })?.response;
  return response?.data === undefined ? "" : bodyToString(response.data);
}

function odataLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : value === null || value === undefined ? "" : String(value).trim();
}

function firstValue(row: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = clean(row[key]);
    if (value) return value;
  }
  return "";
}

function asBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return /^(x|true|yes|y|1)$/i.test(clean(value));
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function taxCodeFor(code: string | null | undefined): ApTaxCode {
  const normalized = clean(code).toUpperCase();
  return AP_TAX_CODES.find((item) => item.code === normalized)
    ?? AP_TAX_CODES.find((item) => item.code === "I0")!;
}

function chartOfAccountsFor(companyCode: string): string {
  const configured = clean(process.env.SAP_CHART_OF_ACCOUNTS);
  if (configured) return configured;
  const company = companyCode.trim().toUpperCase();
  if (company === "EA01" || company === "EA41") return "KS00";
  return process.env.SAP_DEFAULT_CHART_OF_ACCOUNTS?.trim() || "KS00";
}

function taxCountryFor(companyCode: string): "SG" | "UAE" {
  return /^(EA|SG)/i.test(companyCode.trim()) ? "SG" : "UAE";
}

function xml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function dateOnly(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match?.[1] ?? "";
}

/**
 * SAP Gateway exposes DocumentDate/PostingDate as Edm.DateTime, which in
 * OData V2 JSON must be `/Date(<utc-midnight-ms>)/`, not an ISO date string.
 */
function odataDate(value: string): string {
  const day = dateOnly(value);
  if (!day) return value;
  const [year, month, date] = day.split("-").map(Number);
  return `/Date(${Date.UTC(year, month - 1, date)})/`;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * SAP returns errors in several shapes: SOAP Log Notes, SOAP Fault strings, or
 * OData V2 JSON (`error.message.value` and `innererror.errordetails[]`). The
 * Test AP Invoice utility must surface the exact SAP reason, so parse all of
 * them instead of returning just "Request failed with status code N".
 */
export function extractSapErrorNotes(raw: string): string[] {
  const notes: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string") {
      const text = decodeXmlEntities(value.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
      if (text) notes.push(text);
    }
  };
  for (const note of extractSapNotes(raw)) add(note);
  for (const tag of ["faultstring", "message"]) {
    for (const match of raw.matchAll(new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}>`, "gi"))) {
      add(match[1]);
    }
  }
  if (raw.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: {
          message?: unknown;
          innererror?: {
            message?: unknown;
            errordetails?: Array<{ message?: unknown; Message?: unknown }>;
          };
        };
      };
      const error = parsed.error;
      if (error) {
        if (error.message && typeof error.message === "object" && "value" in error.message) {
          add((error.message as { value?: unknown }).value);
        } else {
          add(error.message);
        }
        const inner = error.innererror;
        if (inner) {
          add(inner.message);
          if (Array.isArray(inner.errordetails)) {
            for (const detail of inner.errordetails) add(detail.message ?? detail.Message);
          }
        }
      }
    } catch {
      // Not valid JSON; keep whatever the XML extractors found.
    }
  }
  return [...new Set(notes)];
}

/**
 * Looks up suppliers for the AP invoice demo utility. DEV may not have the
 * Business Partner OData service activated, so a local demo list is returned
 * with a warning instead of blocking the screen.
 */
export async function lookupVendors(companyCode?: string): Promise<VendorLookupResult> {
  const company = clean(companyCode);
  const query = [
    "$select=Supplier,SupplierName,Country",
    "$top=200",
    "$format=json",
  ];
  if (company) {
    query.push("$expand=to_SupplierCompany");
    query.push(`$filter=${encodeURIComponent(`to_SupplierCompany/CompanyCode eq ${odataLiteral(company)}`)}`);
  }
  try {
    const raw = await requestOData(`${supplierPath}?${query.join("&")}`);
    const vendors = parseODataRows(raw)
      .map((row) => ({
        supplierId: firstValue(row, "Supplier", "SupplierID", "BusinessPartner"),
        name: firstValue(row, "SupplierName", "BusinessPartnerName", "Name"),
        country: firstValue(row, "Country", "CountryCode"),
      }))
      .filter((vendor) => vendor.supplierId);
    if (vendors.length > 0) return { vendors, fallback: false, warning: null };
    return {
      vendors: FALLBACK_VENDORS,
      fallback: true,
      warning: "SAP returned no suppliers for this company; showing the local demo list.",
    };
  } catch (error) {
    const status = statusOf(error);
    if (status === 403 || status === 404) {
      return {
        vendors: FALLBACK_VENDORS,
        fallback: true,
        warning: `The Business Partner supplier service is not available in this SAP client (HTTP ${status}). Showing the local demo list.`,
      };
    }
    throw new HttpError(502, `Supplier lookup failed: ${errorMessage(error)}`);
  }
}

/** Looks up a G/L account in the company's chart of accounts. */
export async function lookupGlAccount(companyCode: string, glAccount: string): Promise<GlAccountLookupResult> {
  const company = clean(companyCode);
  const account = clean(glAccount);
  if (!company || !account) throw new HttpError(400, "companyCode and glAccount are required.");
  const coa = chartOfAccountsFor(company);
  const filter = encodeURIComponent(`ChartOfAccounts eq ${odataLiteral(coa)} and GLAccount eq ${odataLiteral(account)}`);
  try {
    const raw = await requestOData(`${glAccountPath}?$filter=${filter}&$top=1&$format=json`);
    const row = parseODataRows(raw)[0];
    if (!row) {
      return {
        glAccount: account,
        description: "",
        accountType: "",
        costCenterRequired: false,
        warning: `G/L account ${account} was not found in chart of accounts ${coa}.`,
      };
    }
    return {
      glAccount: firstValue(row, "GLAccount") || account,
      description: firstValue(row, "GLAccountName", "GLAccountDescription", "Description", "GLAccountLongName"),
      accountType: firstValue(row, "AccountType", "GLAccountType", "AccountTypeName"),
      costCenterRequired: asBoolean(row.CostCenterRequired ?? row.CostCenterIsRequired ?? row.IsCostCenterRequired),
      warning: null,
    };
  } catch (error) {
    const status = statusOf(error);
    if (status === 403 || status === 404) {
      return {
        glAccount: account,
        description: "",
        accountType: "",
        costCenterRequired: false,
        warning: `The G/L account OData service is not available in this SAP client (HTTP ${status}). Enter the description manually.`,
      };
    }
    throw new HttpError(502, `G/L account lookup failed: ${errorMessage(error)}`);
  }
}

type CalculatedLine = {
  glAccount: string;
  netAmount: number;
  grossAmount: number;
  taxAmount: number;
  costCenter: string;
  taxCode: string;
  text: string;
};

export type Calculation = {
  lines: CalculatedLine[];
  netAmount: number;
  taxAmount: number;
  grossAmount: number;
  taxCode: ApTaxCode;
};

export function calculateLines(payload: TestApInvoicePayload): Calculation {
  const grossAmount = Number(payload.grossAmount);
  const taxHandling = payload.taxHandling === "net" ? "net" : "gross";
  const primaryTaxCode = taxCodeFor(payload.lines.find((line) => clean(line.taxCode))?.taxCode);
  const effectiveRate = primaryTaxCode.rate * primaryTaxCode.baseFactor;
  const rawAmounts = payload.lines.map((line) => Number(line.amount));
  if (rawAmounts.some((amount) => !Number.isFinite(amount) || amount < 0)) {
    throw new HttpError(400, "Every line amount must be a non-negative number.");
  }
  const lineTotal = round2(rawAmounts.reduce((sum, amount) => sum + amount, 0));

  let netTotal: number;
  let taxTotal: number;
  let grossTotal: number;
  if (taxHandling === "gross") {
    if (lineTotal > 0 && Math.abs(lineTotal - grossAmount) > 0.05) {
      throw new HttpError(
        400,
        `The line amounts total ${lineTotal.toFixed(2)} but the invoice gross amount is ${grossAmount.toFixed(2)}.`,
      );
    }
    grossTotal = round2(grossAmount);
    if (primaryTaxCode.reverseCharge) {
      netTotal = grossTotal;
      taxTotal = round2(netTotal * effectiveRate);
    } else {
      netTotal = round2(grossTotal / (1 + effectiveRate));
      taxTotal = round2(grossTotal - netTotal);
    }
  } else {
    netTotal = lineTotal;
    taxTotal = round2(netTotal * effectiveRate);
    grossTotal = round2(primaryTaxCode.reverseCharge ? netTotal : netTotal + taxTotal);
  }

  const proportionBase = lineTotal > 0 ? lineTotal : payload.lines.length;
  let assignedNet = 0;
  let assignedGross = 0;
  const lines = payload.lines.map((line, index) => {
    const lineAmount = rawAmounts[index];
    const share = lineTotal > 0 ? lineAmount / proportionBase : 1 / proportionBase;
    const isLast = index === payload.lines.length - 1;
    const netAmount = isLast ? round2(netTotal - assignedNet) : round2(netTotal * share);
    const lineGross = isLast ? round2(grossTotal - assignedGross) : round2(grossTotal * share);
    assignedNet = round2(assignedNet + netAmount);
    assignedGross = round2(assignedGross + lineGross);
    return {
      glAccount: clean(line.glAccount),
      netAmount,
      grossAmount: lineGross,
      taxAmount: round2(lineGross - netAmount),
      costCenter: clean(line.costCenter),
      taxCode: clean(line.taxCode) || primaryTaxCode.code,
      text: clean(line.text),
    };
  });

  return {
    lines,
    netAmount: netTotal,
    taxAmount: taxTotal,
    grossAmount: grossTotal,
    taxCode: primaryTaxCode,
  };
}

function validate(payload: TestApInvoicePayload): void {
  const missing: string[] = [];
  if (!clean(payload.companyCode)) missing.push("companyCode");
  if (!clean(payload.supplier)) missing.push("supplier");
  if (!clean(payload.reference)) missing.push("reference");
  if (!dateOnly(clean(payload.postingDate))) missing.push("postingDate");
  if (!dateOnly(clean(payload.documentDate))) missing.push("documentDate");
  if (!clean(payload.currency)) missing.push("currency");
  if (!Number.isFinite(Number(payload.grossAmount)) || Number(payload.grossAmount) <= 0) missing.push("grossAmount");
  if (!Array.isArray(payload.lines) || payload.lines.length === 0) missing.push("lines");
  if (missing.length > 0) throw new HttpError(400, `Missing or invalid AP invoice fields: ${missing.join(", ")}.`);
  if (payload.lines.some((line) => !clean(line.glAccount))) {
    throw new HttpError(400, "Every AP invoice line needs a G/L account.");
  }
}

export function supplierInvoicePayload(payload: TestApInvoicePayload, calculation: Calculation) {
  const currency = clean(payload.currency);
  const headerText = (clean(payload.headerText) || `AP INV TEST ${clean(payload.reference)}`).slice(0, 25);
  // Field names follow the actual API_SUPPLIERINVOICE_PROCESS_SRV metadata
  // (A_SupplierInvoiceItemGLAcctType): SupplierInvoiceItemAmount,
  // SupplierInvoiceItemText and DocumentCurrency. The request also asks SAP to
  // calculate tax from each item's TaxCode so the G/L net amounts plus tax
  // reconcile to InvoiceGrossAmount.
  return {
    CompanyCode: clean(payload.companyCode),
    AccountingDocumentType: "KR",
    InvoicingParty: clean(payload.supplier),
    SupplierInvoiceIDByInvcgParty: clean(payload.reference).slice(0, 16),
    DocumentDate: odataDate(payload.documentDate),
    PostingDate: odataDate(payload.postingDate),
    DocumentCurrency: currency,
    InvoiceGrossAmount: calculation.grossAmount.toFixed(2),
    DocumentHeaderText: headerText,
    TaxIsCalculatedAutomatically: true,
    to_SupplierInvoiceItemGLAcct: calculation.lines.map((line, index) => ({
      SupplierInvoiceItem: String(index + 1),
      GLAccount: line.glAccount,
      DocumentCurrency: currency,
      SupplierInvoiceItemAmount: line.netAmount.toFixed(2),
      DebitCreditCode: "S",
      CostCenter: line.costCenter || undefined,
      TaxCode: line.taxCode || undefined,
      SupplierInvoiceItemText: (line.text || headerText || `AP INV TEST ${clean(payload.reference)}`).slice(0, 50),
    })),
  };
}

export function buildApInvoiceSoapXml(payload: TestApInvoicePayload, calculation: Calculation): string {
  const currency = clean(payload.currency);
  const companyCode = clean(payload.companyCode);
  const supplier = clean(payload.supplier);
  const reference = clean(payload.reference);
  const headerText = (clean(payload.headerText) || `AP INV TEST ${reference}`).slice(0, 25);
  const postingUser = (process.env.SAP_POSTING_USER ?? "MARK9-BATCH").trim().slice(0, 12) || "MARK9-BATCH";
  const now = new Date();
  const creationDateTime = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const messageId = `APTEST-${reference}`.slice(0, 35);
  const items = calculation.lines.map((line) => {
    const tax = line.taxCode ? `<Tax><TaxCode>${xml(line.taxCode)}</TaxCode></Tax>` : "";
    return `<Item>
              <GLAccount>${xml(line.glAccount)}</GLAccount>
              <AmountInTransactionCurrency currencyCode="${xml(currency)}">${line.netAmount.toFixed(2)}</AmountInTransactionCurrency>
              <DebitCreditCode>S</DebitCreditCode>
              <DocumentItemText>${xml((line.text || headerText).slice(0, 50))}</DocumentItemText>
              ${tax}
              <AccountAssignment>
                <CostCenter>${xml(line.costCenter)}</CostCenter>
              </AccountAssignment>
            </Item>`;
  }).join("\n            ");

  const journalEntry = `<JournalEntry>
          <OriginalReferenceDocumentType>BKPFF</OriginalReferenceDocumentType>
          <BusinessTransactionType>RFBU</BusinessTransactionType>
          <AccountingDocumentType>KR</AccountingDocumentType>
          <DocumentReferenceID>${xml(reference)}</DocumentReferenceID>
          <DocumentHeaderText>${xml(headerText)}</DocumentHeaderText>
          <ReversalReason>02</ReversalReason>
          <CreatedByUser>${xml(postingUser)}</CreatedByUser>
          <CompanyCode>${xml(companyCode)}</CompanyCode>
          <DocumentDate>${xml(dateOnly(payload.documentDate))}</DocumentDate>
          <PostingDate>${xml(dateOnly(payload.postingDate))}</PostingDate>
          ${items}
          <CreditorItem>
            <ReferenceDocumentItem>1</ReferenceDocumentItem>
            <Creditor>${xml(supplier)}</Creditor>
            <AmountInTransactionCurrency currencyCode="${xml(currency)}">${(-calculation.grossAmount).toFixed(2)}</AmountInTransactionCurrency>
            <DebitCreditCode>H</DebitCreditCode>
            <DocumentItemText>${xml(headerText)}</DocumentItemText>
          </CreditorItem>
        </JournalEntry>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
                  xmlns:sfin="http://sap.com/xi/SAPSCORE/SFIN">
  <soapenv:Header/>
  <soapenv:Body>
    <sfin:JournalEntryBulkCreateRequest>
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
    </sfin:JournalEntryBulkCreateRequest>
  </soapenv:Body>
</soapenv:Envelope>`;
}

function unwrapODataRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  const nested = record.d ?? record.value;
  if (nested && typeof nested === "object") return nested as Record<string, unknown>;
  return record;
}

function compareDocumentNumbersDesc(a: unknown, b: unknown): number {
  const left = clean(a);
  const right = clean(b);
  const numericLeft = /^\d+$/.test(left) ? BigInt(left) : null;
  const numericRight = /^\d+$/.test(right) ? BigInt(right) : null;
  if (numericLeft !== null && numericRight !== null) {
    return numericLeft === numericRight ? 0 : numericLeft > numericRight ? -1 : 1;
  }
  return right.localeCompare(left);
}

function latestAccountingDocument(rows: Record<string, unknown>[]): string {
  const sorted = rows
    .filter((row) => clean(row.AccountingDocument))
    .sort((a, b) => compareDocumentNumbersDesc(a.AccountingDocument, b.AccountingDocument));
  return clean(sorted[0]?.AccountingDocument);
}

/**
 * Resolves the accounting document created by an OData supplier invoice post.
 *
 * SAP returns two different numbers: the supplier invoice (e.g. 8400000125)
 * and the accounting document shown in Reversal Center (e.g. 1900000028).
 * The Manage Journal Entries header stores the supplier invoice key in
 * `OriginalReferenceDocument` as `<supplierInvoice><fiscalYear>`, which gives
 * an exact match even when the same reference was posted more than once.
 * When that field is unavailable, fall back to the newest matching KR
 * accounting document rather than the first row SAP happened to return.
 */
export function findAccountingDocumentForSupplierInvoice(
  entries: Record<string, unknown>[],
  options: {
    supplierInvoiceNumber?: string | null;
    fiscalYear?: string | null;
    reference?: string | null;
    fallback?: string | null;
  },
): string {
  const supplierInvoice = clean(options.supplierInvoiceNumber);
  const fiscalYear = clean(options.fiscalYear);
  if (supplierInvoice && fiscalYear) {
    const target = `${supplierInvoice}${fiscalYear}`.toUpperCase();
    const exact = entries.filter((row) => {
      if (String(row.AccountingDocumentType ?? "").trim().toUpperCase() === "SA") return false;
      return clean(row.OriginalReferenceDocument).toUpperCase() === target;
    });
    const accountingDocument = latestAccountingDocument(exact);
    if (accountingDocument) return padDocumentNumber(accountingDocument);
  }
  const reference = clean(options.reference);
  if (reference) {
    const sorted = [...entries].sort((a, b) => compareDocumentNumbersDesc(a.AccountingDocument, b.AccountingDocument));
    const match = selectApInvoiceCandidate(sorted, { reference }, undefined);
    const accountingDocument = clean(match?.AccountingDocument);
    if (accountingDocument) return padDocumentNumber(accountingDocument);
  }
  return clean(options.fallback);
}

export async function resolveApAccountingDocument(
  companyCode: string,
  reference: string,
  fallback: string,
  supplierInvoiceNumber?: string,
  fiscalYear?: string,
  fetchEntries: (companyCode: string, days: number) => Promise<Record<string, unknown>[]> = fetchRecentJournalEntries,
): Promise<string> {
  try {
    const entries = await fetchEntries(clean(companyCode), 90);
    const resolved = findAccountingDocumentForSupplierInvoice(entries, {
      supplierInvoiceNumber,
      fiscalYear,
      reference,
      fallback,
    });
    if (resolved) return resolved;
  } catch {
    // Keep the supplier invoice number when the lookup is unavailable.
  }
  return fallback;
}

async function postViaOData(payload: TestApInvoicePayload, calculation: Calculation): Promise<TestApInvoiceResult> {
  const response = await executeHttpRequest(
    await sapDestination(),
    {
      method: "POST",
      url: supplierInvoicePath,
      data: supplierInvoicePayload(payload, calculation),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
    },
    { fetchCsrfToken: true },
  );
  const raw = bodyToString(response.data);
  const record = unwrapODataRecord(response.data);
  const supplierInvoiceNumber = firstValue(
    record,
    "SupplierInvoice",
    "SupplierInvoiceIDByInvcgParty",
    "AccountingDocument",
  );
  if (!supplierInvoiceNumber) {
    return {
      success: false,
      errors: ["SAP accepted the request but did not return a supplier invoice document number."],
      rawResponse: raw,
    };
  }
  const fiscalYear = firstValue(record, "FiscalYear") || dateOnly(payload.postingDate).slice(0, 4);
  const documentNumber = await resolveApAccountingDocument(
    clean(payload.companyCode),
    clean(payload.reference),
    supplierInvoiceNumber,
    supplierInvoiceNumber,
    fiscalYear,
  );
  return {
    success: true,
    apInvoiceDocumentNumber: documentNumber,
    supplierInvoiceDocumentNumber: supplierInvoiceNumber,
    sapMessage: `Supplier invoice posted through OData (supplier invoice document ${supplierInvoiceNumber}).`,
    methodUsed: "odata",
    rawResponse: raw,
  };
}

async function postViaSoap(payload: TestApInvoicePayload, calculation: Calculation): Promise<TestApInvoiceResult> {
  const xmlPayload = buildApInvoiceSoapXml(payload, calculation);
  let responseXml: string;
  try {
    responseXml = await postSoap(singleJournalPostPath, singleJournalSoapAction, xmlPayload);
  } catch (error) {
    const raw = responseBody(error);
    const notes = extractSapErrorNotes(raw);
    return {
      success: false,
      errors: notes.length > 0 ? notes : [errorMessage(error)],
      rawResponse: raw,
    };
  }
  const documentNumber = extractAccountingDocument(responseXml);
  const notes = extractSapNotes(responseXml);
  if (!documentNumber || documentNumber === "0000000000") {
    return {
      success: false,
      errors: notes.length > 0 ? notes : ["SAP did not return an AP invoice document number."],
      rawResponse: responseXml,
    };
  }
  return {
    success: true,
    apInvoiceDocumentNumber: documentNumber,
    sapMessage: notes.length > 0 ? notes.join(" | ") : "Supplier invoice posted through SOAP.",
    methodUsed: "soap",
    rawResponse: responseXml,
  };
}

export function isApInvoiceLinked(journal: Pick<TestApInvoiceJournal, "ap_invoice_document_number" | "ap_invoice_posted_at">): boolean {
  return Boolean(clean(journal.ap_invoice_document_number) || clean(journal.ap_invoice_posted_at));
}

export function assertTestApInvoiceJournalAllowed(journal: TestApInvoiceJournal): void {
  if (isApInvoiceLinked(journal)) {
    const linked = clean(journal.ap_invoice_document_number) || "already linked";
    throw new HttpError(
      409,
      `This journal already has an AP invoice (${linked}). Posting another test AP invoice is blocked to prevent duplicates.`,
    );
  }
  const status = clean(journal.reversal_status).toLowerCase();
  if (status === "reversed" || status === "cancelled") {
    throw new HttpError(409, `This journal is ${clean(journal.reversal_status)} and cannot receive a test AP invoice.`);
  }
}

export function planApInvoiceLink(
  journal: TestApInvoiceJournal,
  apInvoiceDocumentNumber: string,
  payload: TestApInvoicePayload,
  calculation: Calculation,
): ApInvoiceLinkPlan {
  const companyCode = clean(payload.companyCode) || journal.company_code;
  const fiscalYear = dateOnly(clean(payload.postingDate)).slice(0, 4)
    || clean(journal.posting_date).slice(0, 4);
  const reversalStatus = clean(journal.reversal_status).toLowerCase() === "scheduled"
    ? "Ready to Reverse"
    : journal.reversal_status ?? "Scheduled";
  const apDocument = padDocumentNumber(clean(apInvoiceDocumentNumber));
  return {
    apInvoiceDocumentNumber: apDocument,
    companyCode,
    fiscalYear,
    reversalStatus,
    details: {
      originalAccrualDocument: journal.document_number ?? null,
      apInvoiceDocument: apDocument,
      reversalDocument: null,
      invoiceNumber: journal.invoice_number ?? null,
      companyCode,
      reference: clean(payload.reference),
      apInvoiceDocumentNumber: apDocument,
      apInvoiceFiscalYear: fiscalYear,
      grossAmount: calculation.grossAmount,
      source: "Test AP Invoice Utility",
    },
  };
}

async function linkJournalToApInvoice(
  journal: TestApInvoiceJournal,
  apInvoiceDocumentNumber: string,
  payload: TestApInvoicePayload,
  calculation: Calculation,
  user: string,
): Promise<void> {
  const plan = planApInvoiceLink(journal, apInvoiceDocumentNumber, payload, calculation);
  const { rowCount } = await pool.query(
    `UPDATE journals
        SET ap_invoice_document_number = $2,
            ap_invoice_posted_at = NOW(),
            ap_invoice_company_code = $3,
            ap_invoice_fiscal_year = $4,
            reversal_status = CASE WHEN reversal_status = 'Scheduled' THEN 'Ready to Reverse' ELSE reversal_status END,
            last_sap_poll_at = NOW(),
            sap_poll_error = NULL
      WHERE id = $1 AND ap_invoice_document_number IS NULL AND ap_invoice_posted_at IS NULL`,
    [journal.id, plan.apInvoiceDocumentNumber, plan.companyCode, plan.fiscalYear],
  );
  if (!rowCount) return;
  await writeAudit(user, "AP invoice detected", "journal", journal.id, plan.details);
  await writeAudit(user, "AP invoice linked", "journal", journal.id, plan.details);
}

async function loadJournalForTestPost(id: string): Promise<TestApInvoiceJournal | null> {
  const { rows } = await pool.query(
    `SELECT j.id,
            j.company_code,
            j.document_number,
            j.posting_date,
            j.status,
            j.reversal_status,
            j.ap_invoice_document_number,
            j.ap_invoice_posted_at,
            (SELECT i.invoice_number
               FROM journal_lines jl
               JOIN esker_invoices i ON i.id = jl.invoice_id
              WHERE jl.journal_id = j.id
              ORDER BY i.invoice_number
              LIMIT 1) AS invoice_number
       FROM journals j
      WHERE j.id = $1`,
    [id],
  );
  return (rows[0] as TestApInvoiceJournal | undefined) ?? null;
}

/**
 * Demo/QA only: posts a real KR vendor invoice in S/4HANA DEV so the AP
 * invoice monitor can detect it and drive the accrual reversal lifecycle.
 * This is intentionally separate from the production accrual posting path.
 */
export async function postTestApInvoice(payload: TestApInvoicePayload): Promise<TestApInvoiceResult> {
  validate(payload);
  const calculation = calculateLines(payload);
  const journalId = clean(payload.journalId);
  let journal: TestApInvoiceJournal | null = null;
  if (journalId) {
    journal = await loadJournalForTestPost(journalId);
    if (!journal) throw new HttpError(404, "The selected journal was not found.");
    assertTestApInvoiceJournalAllowed(journal);
  }

  let result: TestApInvoiceResult;
  try {
    result = await postViaOData(payload, calculation);
  } catch (error) {
    const status = statusOf(error);
    if (status === 403 || status === 404) {
      result = await postViaSoap(payload, calculation);
    } else {
      const raw = responseBody(error);
      const notes = extractSapErrorNotes(raw);
      result = {
        success: false,
        errors: notes.length > 0 ? notes : [errorMessage(error)],
        rawResponse: raw,
      };
    }
  }

  if (result.success) {
    const user = clean(payload.user) || "Finance User";
    await writeAudit(
      user,
      "Test AP invoice posted",
      "journal",
      journalId || clean(payload.reference),
      {
        apInvoiceDocumentNumber: result.apInvoiceDocumentNumber,
        supplierInvoiceDocumentNumber: result.supplierInvoiceDocumentNumber ?? null,
        journalId,
        reference: clean(payload.reference),
        grossAmount: calculation.grossAmount,
      },
    );
    if (journal) {
      try {
        await linkJournalToApInvoice(journal, result.apInvoiceDocumentNumber, payload, calculation, user);
      } catch (error) {
        // The SAP document is already posted; do not turn that into a failed
        // post response. The next poll can still link the journal.
        console.error("[ap-test] could not link journal to posted AP invoice:", error);
      }
    }
  }
  return result;
}

export function supportedTaxCodes(country?: string): ApTaxCode[] {
  const normalized = clean(country).toUpperCase();
  return normalized
    ? AP_TAX_CODES.filter((code) => code.country === normalized)
    : AP_TAX_CODES;
}

export function defaultTaxCountry(companyCode: string): "SG" | "UAE" {
  return taxCountryFor(companyCode);
}
