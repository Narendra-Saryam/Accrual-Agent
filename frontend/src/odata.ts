export type ODataReadKind = "readJournal" | "readGl";

export type ODataField = { label: string; value: string };

export type ODataCard = { title: string; fields: ODataField[] };

export type ODataView = { records: ODataCard[]; error: boolean };

type Row = Record<string, unknown>;

const clean = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return "";
  return String(value).trim();
};

const sapDate = (value: unknown): string => {
  const text = clean(value);
  if (!text) return "";
  const match = /\/Date\((-?\d+)/.exec(text);
  if (match) {
    const date = new Date(Number(match[1]));
    if (!Number.isNaN(date.getTime())) {
      const pad = (part: number) => String(part).padStart(2, "0");
      return `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`;
    }
  }
  return text;
};

const named = (code: unknown, name: unknown): string => {
  const first = clean(code);
  const second = clean(name);
  if (first && second && first !== second) return `${first} — ${second}`;
  return first || second;
};

const debitCredit = (value: unknown): string => {
  const code = clean(value).toUpperCase();
  if (code === "S") return "Debit";
  if (code === "H") return "Credit";
  return code;
};

const add = (fields: ODataField[], label: string, value: string) => {
  if (value) fields.push({ label, value });
};

const amount = (value: unknown, currency: unknown): string => {
  const number = clean(value);
  if (!number) return "";
  const unit = clean(currency);
  return unit ? `${number} ${unit}` : number;
};

const ledgerAmount = (row: Row): string => {
  const currency = clean(row.CompanyCodeCurrency) || clean(row.TransactionCurrency);
  const debit = Number(clean(row.DebitAmountInCoCodeCrcy));
  const credit = Number(clean(row.CreditAmountInCoCodeCrcy));
  if (Number.isFinite(debit) && debit !== 0) return amount(debit.toFixed(2), currency);
  if (Number.isFinite(credit) && credit !== 0) return amount(credit.toFixed(2), currency);
  return amount(clean(row.DebitAmountInCoCodeCrcy) || clean(row.CreditAmountInCoCodeCrcy), currency);
};

const journalCard = (row: Row): ODataCard => {
  const fields: ODataField[] = [];
  add(fields, "Company Code", named(row.CompanyCode, row.CompanyCodeName));
  add(fields, "Document", clean(row.AccountingDocument));
  add(fields, "Fiscal Year", clean(row.FiscalYear));
  add(fields, "Line Item", clean(row.AccountingDocumentItem));
  add(fields, "Document Type", clean(row.AccountingDocumentType));
  add(fields, "Posting Date", sapDate(row.PostingDate));
  add(fields, "Document Date", sapDate(row.DocumentDate));
  add(fields, "Fiscal Period", clean(row.FiscalPeriod));
  add(fields, "Posting Key", named(row.PostingKey, row.PostingKeyName));
  add(fields, "Debit / Credit", debitCredit(row.DebitCreditCode));
  add(fields, "G/L Account", named(row.GLAccount, row.GLAccountName));
  add(fields, "Amount", amount(row.AmountInCompanyCodeCurrency, row.CompanyCodeCurrency));
  add(fields, "Cost Centre", named(row.CostCenter, row.CostCenterName));
  add(fields, "Profit Centre", named(row.ProfitCenter, row.ProfitCenterName));
  add(fields, "Segment", named(row.Segment, row.SegmentName));
  add(fields, "Assignment", clean(row.AssignmentReference));
  add(fields, "Item Text", clean(row.DocumentItemText));
  add(fields, "Tax Code", clean(row.TaxCode));
  const item = clean(row.AccountingDocumentItem) || "1";
  return { title: `Line ${item}`, fields };
};

const glCard = (row: Row): ODataCard => {
  const fields: ODataField[] = [];
  add(fields, "Ledger", named(row.SourceLedger, row.LedgerName));
  add(fields, "Company Code", named(row.CompanyCode, row.CompanyCodeName));
  add(fields, "Document", clean(row.AccountingDocument));
  add(fields, "Fiscal Year", clean(row.FiscalYear));
  add(fields, "Ledger Line", clean(row.LedgerGLLineItem));
  add(fields, "Document Type", clean(row.AccountingDocumentType));
  add(fields, "Posting Date", sapDate(row.PostingDate));
  add(fields, "Document Date", sapDate(row.DocumentDate));
  add(fields, "Fiscal Period", clean(row.FiscalPeriod));
  add(fields, "Posting Key", named(row.PostingKey, row.PostingKeyName));
  add(fields, "Debit / Credit", debitCredit(row.DebitCreditCode));
  add(fields, "G/L Account", named(row.GLAccount, row.GLAccountName));
  add(fields, "Amount", ledgerAmount(row));
  add(fields, "Cost Centre", named(row.CostCenter, row.CostCenterName));
  add(fields, "Profit Centre", named(row.ProfitCenter, row.ProfitCenterName));
  add(fields, "Segment", named(row.Segment, row.SegmentName));
  add(fields, "Offsetting Account", clean(row.OffsettingAccount));
  add(fields, "Assignment", clean(row.AssignmentReference));
  add(fields, "Item Text", clean(row.DocumentItemText));
  add(fields, "Tax Code", clean(row.TaxCode));
  const item = clean(row.LedgerGLLineItem) || "1";
  return { title: `Ledger line ${item}`, fields };
};

const errorCard = (error: unknown): ODataCard | null => {
  if (!error || typeof error !== "object") return null;
  const payload = error as { code?: unknown; message?: unknown; innererror?: unknown };
  const message = typeof payload.message === "object" && payload.message
    ? clean((payload.message as { value?: unknown }).value)
    : clean(payload.message);
  const inner = (payload.innererror ?? {}) as {
    transactionid?: unknown;
    errordetails?: Array<{ code?: unknown; message?: unknown }>;
  };
  const fields: ODataField[] = [];
  add(fields, "Code", clean(payload.code));
  add(fields, "Message", message);
  add(fields, "SAP Note", clean(inner.errordetails?.find((detail) => /SAP.?Note/i.test(clean(detail.code)))?.message));
  add(fields, "Transaction ID", clean(inner.transactionid));
  return fields.length ? { title: "SAP response", fields } : null;
};

/**
 * Turns a raw OData document read into display cards.
 *
 * SAP returns the complete CDS entity for each row (including `__metadata`,
 * `UICT_*` and `_fc` fields). Only the fields Finance actually reviews are kept,
 * and dates are converted from the `/Date(ms)/` format.
 */
export function buildODataView(kind: ODataReadKind, status: number, body: string): ODataView | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (status >= 400) {
    const payload = (parsed ?? {}) as { error?: unknown };
    const card = errorCard(payload.error);
    return card ? { records: [card], error: true } : null;
  }
  const payload = (parsed ?? {}) as { d?: { results?: unknown }; value?: unknown };
  const rows = Array.isArray(payload.d?.results)
    ? payload.d.results
    : Array.isArray(payload.value)
      ? payload.value
      : null;
  if (!rows) return null;
  const records = rows
    .filter((row): row is Row => Boolean(row) && typeof row === "object")
    .map((row) => (kind === "readJournal" ? journalCard(row) : glCard(row)));
  return { records, error: false };
}
