import * as XLSX from "xlsx";

export type Zfiu6010Line = {
  glAccount?: string | null;
  gl_account?: string | null;
  creditAccount?: string | null;
  credit_account?: string | null;
  amount?: number | string | null;
  costCenter?: string | null;
  cost_center?: string | null;
  profitCenter?: string | null;
  profit_center?: string | null;
  wbs?: string | null;
  invoiceNumber?: string | null;
  invoice_number?: string | null;
  glDescription?: string | null;
  gl_account_description?: string | null;
  invoiceDate?: string | null;
  invoice_date?: string | null;
};

export type Zfiu6010Journal = {
  id?: string;
  company_code: string;
  currency: string;
  period: string;
  document_number?: string | null;
  lines?: Zfiu6010Line[];
  total_amount?: number | string | null;
};

const monthNames = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const columnCount = 47; // A..AU

function text(...values: Array<string | null | undefined>): string {
  for (const value of values) {
    if (value !== null && value !== undefined && String(value).trim() !== "") return String(value).trim();
  }
  return "";
}

function numberValue(line: Zfiu6010Line, index: number): number {
  const parsed = Number(line.amount);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Journal line ${index + 1} has an invalid amount: ${line.amount ?? "(missing)"}.`);
  }
  return parsed;
}

function isoDate(value: string, label: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  if (match) return match[1];
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error(`${label} is not a valid date: ${value}.`);
  return parsed.toISOString().slice(0, 10);
}

function sapDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year}`;
}

function periodParts(period: string): { year: number; month: number; label: string } {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period?.trim() ?? "");
  if (!match) throw new Error(`Journal period "${period}" must be in YYYY-MM format.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  return { year, month, label: `${monthNames[month - 1]}${String(year).slice(-2)}` };
}

function lastDayOfPeriod(period: string): string {
  const { year, month } = periodParts(period);
  const lastDay = new Date(Date.UTC(year, month, 0));
  return lastDay.toISOString().slice(0, 10);
}

function firstDayOfFollowingMonth(iso: string): string {
  const [year, month] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

function truncate(value: string, length: number): string {
  return value.length > length ? value.slice(0, length) : value;
}

function blankRow(): Array<string | number | null> {
  return new Array(columnCount).fill(null);
}

/**
 * Builds the KUOK ZFIU6010 GL-upload workbook for one journal.
 *
 * The first sheet (`ZFIU6010`) is data-only: row 1 is the first document line
 * because the SAP upload program reads the sheet positionally. Column positions
 * follow the KUOK template exactly (A, B, C ... AU), with unused template
 * columns left empty.
 *
 * Each journal line produces a debit row against its expense G/L account, and a
 * single balancing credit row against the journal's accrual liability account.
 * Amounts are signed so that the workbook balances (debit positive, credit
 * negative).
 */
export function generateZfiu6010(journal: Zfiu6010Journal): Buffer {
  const lines = journal.lines ?? [];
  if (lines.length === 0) throw new Error("The journal has no lines to export.");
  if (!text(journal.company_code)) throw new Error("The journal is missing the company code.");
  if (!text(journal.currency)) throw new Error("The journal is missing the currency.");

  const postingDate = lastDayOfPeriod(journal.period);
  const reversalDate = firstDayOfFollowingMonth(postingDate);
  const firstLine = lines[0];
  const documentDate = isoDate(text(firstLine.invoiceDate, firstLine.invoice_date) || postingDate, "Document date");
  const { label } = periodParts(journal.period);
  const reference = truncate(`ACCR ${label}`, 16);
  const headerText = truncate(`AP Accruals ${label}`, 25);
  const companyCode = text(journal.company_code);
  const currency = text(journal.currency);
  const creditAccount = text(firstLine.creditAccount, firstLine.credit_account);

  const header = (): Array<string | number | null> => {
    const row = blankRow();
    row[0] = 1; // A - Document line indicator
    row[1] = companyCode; // B - BKPF-BUKRS
    row[2] = sapDate(documentDate); // C - BKPF-BLDAT
    row[3] = sapDate(postingDate); // D - BKPF-BUDAT
    row[4] = postingDate.slice(0, 4); // E - BKPF-GJAHR
    row[5] = postingDate.slice(5, 7); // F - BKPF-MONAT
    row[6] = "SA"; // G - BKPF-BLART
    row[7] = currency; // H - BKPF-WAERS
    row[9] = reference; // J - BKPF-XBLNR
    row[10] = headerText; // K - BKPF-BKTXT
    row[15] = "02"; // P - BKPF-STGRD
    row[16] = sapDate(reversalDate); // Q - BKPF-STODT
    return row;
  };

  let total = 0;
  const rows: Array<Array<string | number | null>> = lines.map((line, index) => {
    const amount = numberValue(line, index);
    total += amount;
    const glAccount = text(line.glAccount, line.gl_account);
    if (!glAccount) throw new Error(`Journal line ${index + 1} is missing the G/L account.`);
    const costCenter = text(line.costCenter, line.cost_center);
    if (!costCenter) throw new Error(`Journal line ${index + 1} is missing the cost centre.`);
    const invoiceNumber = text(line.invoiceNumber, line.invoice_number);
    const row = header();
    row[21] = glAccount; // V - BSEG-HKONT
    row[24] = amount; // Y - BSEG-WRBTR
    row[34] = costCenter; // AI - BSEG-KOSTL
    row[35] = truncate(text(line.profitCenter, line.profit_center), 10) || null; // AJ - BSEG-PRCTR
    row[38] = truncate(invoiceNumber, 18) || null; // AM - BSEG-ZUONR
    row[46] = truncate(text(line.glDescription, line.gl_account_description) || `Accrual ${invoiceNumber}`, 50); // AU - BSEG-SGTXT
    return row;
  });

  if (!creditAccount) throw new Error("The journal lines are missing the accrual liability account.");
  const credit = header();
  credit[21] = creditAccount; // V - BSEG-HKONT
  credit[24] = -total; // Y - BSEG-WRBTR (opposite sign keeps the upload balanced)
  credit[38] = truncate(`ACCR-${label}`, 18); // AM - BSEG-ZUONR
  credit[46] = truncate(`Accrual liability ${label}`, 50); // AU - BSEG-SGTXT
  rows.push(credit);

  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  worksheet["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: columnCount - 1 } });
  worksheet["!cols"] = [
    { wch: 8 }, { wch: 10 }, { wch: 11 }, { wch: 11 }, { wch: 7 }, { wch: 7 }, { wch: 9 }, { wch: 6 },
    { wch: 4 }, { wch: 14 }, { wch: 26 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 10 },
    { wch: 11 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 12 }, { wch: 4 }, { wch: 4 },
    { wch: 14 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 },
    { wch: 4 }, { wch: 4 }, { wch: 12 }, { wch: 12 }, { wch: 4 }, { wch: 4 }, { wch: 18 }, { wch: 4 },
    { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 50 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "ZFIU6010");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export function zfiu6010Filename(journalId: string): string {
  return `ZFIU6010_Export_${journalId}.xlsx`;
}
