import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db/pool";
import { HttpError } from "../types";
import { defaultCostCenterMap } from "../config/sapMapping";
import { writeAudit } from "./auditService";

const maxRows = 10_000;
const maxColumns = 60;
const batchSize = 250;

const headerAliases: Record<string, string[]> = {
  erpIntegrationDate: ["erpintegrationdate"],
  submittedAt: ["datetimesubmitted", "submittedat"],
  invoiceType: ["invoicetype"],
  transactionType: ["transactiontype"],
  vendorNumber: ["vendornumber"],
  vendorName: ["vendorname"],
  companyCode: ["companycode"],
  invoiceNumber: ["invoicenumber"],
  invoiceDate: ["invoicedate"],
  currency: ["currency"],
  amount: ["amountline", "lineamount", "amount"],
  glAccount: ["glaccountline", "glaccount", "generalledgeraccount"],
  glDescription: ["glaccountsdescriptionline", "glaccountdescriptionline", "glaccountdescription"],
  taxCode: ["taxcodesline", "taxcodeline", "taxcode"],
  goodsReceipt: ["goodsreceiptline", "goodsreceipt"],
  wbs: ["wbsline", "wbs"],
  costCenter: ["costcenterline", "costcenter", "costcentreline", "costcentre"],
  lineItemNumber: ["lineitemnumbersline", "lineitemnumberline", "lineitemnumber"],
  invoiceStatus: ["invoicestatus"],
  verificationDate: ["verificationdate"],
};

const requiredHeaders = [
  "vendorName",
  "companyCode",
  "invoiceNumber",
  "invoiceDate",
  "currency",
  "amount",
  "glAccount",
];

const paidStatuses = new Set(["paid", "paid in full", "fully paid"]);
const pendingPaymentStatuses = new Set(["pending payment", "payment pending", "unpaid", "outstanding"]);

type HeaderKey = keyof typeof headerAliases;
type ImportedInvoice = {
  invoice_type: string;
  transaction_type: string;
  vendor_number: string | null;
  vendor_name: string;
  company_code: string;
  invoice_number: string;
  invoice_date: string;
  currency: string;
  amount: number;
  gl_account: string;
  gl_account_description: string;
  tax_code: string;
  goods_receipt: string | null;
  wbs: string | null;
  cost_center: string | null;
  line_item_number: number;
  invoice_status: "Pending approval" | "Needs confirmation" | "Already posted" | "Future period";
  source_invoice_status: string;
  verification_date: string | null;
  erp_integration_date: string | null;
  submitted_at: string | null;
  confirmation_note: string | null;
};

function normalizeHeader(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function plainValue(value: unknown): unknown {
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  const cell = value as { text?: unknown; result?: unknown; richText?: { text?: string }[] };
  if (typeof cell.text === "string") return cell.text;
  if ("result" in cell) return cell.result;
  if (Array.isArray(cell.richText)) return cell.richText.map((part) => part.text ?? "").join("");
  return value;
}

function text(value: unknown): string {
  const plain = plainValue(value);
  if (plain === null || plain === undefined) return "";
  return String(plain).trim();
}

function excelDate(serial: number): Date {
  return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
}

function parsedDate(value: unknown, rowNumber: number, label: string): Date | null {
  const plain = plainValue(value);
  if (plain === null || plain === undefined || plain === "") return null;
  let date: Date;
  if (plain instanceof Date) {
    date = plain;
  } else if (typeof plain === "number" && Number.isFinite(plain)) {
    date = excelDate(plain);
  } else {
    const raw = String(plain).trim();
    const dayFirst = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
    date = dayFirst
      ? new Date(Date.UTC(Number(dayFirst[3]), Number(dayFirst[2]) - 1, Number(dayFirst[1])))
      : new Date(raw);
  }
  if (!Number.isFinite(date.getTime())) {
    throw new HttpError(422, `Row ${rowNumber} has an invalid ${label}.`);
  }
  return date;
}

function dateOnly(value: unknown, rowNumber: number, label: string): string | null {
  return parsedDate(value, rowNumber, label)?.toISOString().slice(0, 10) ?? null;
}

export function normalizeStatus(sourceStatus: string): {
  status: ImportedInvoice["invoice_status"];
  confirmationNote: string | null;
} {
  const normalized = sourceStatus.trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (paidStatuses.has(normalized)) {
    return { status: "Already posted", confirmationNote: null };
  }
  if (pendingPaymentStatuses.has(normalized)) {
    return { status: "Pending approval", confirmationNote: null };
  }
  const knownStatuses: Record<string, ImportedInvoice["invoice_status"]> = {
    "pending approval": "Pending approval",
    "needs confirmation": "Needs confirmation",
    "already posted": "Already posted",
    "future period": "Future period",
  };
  const status = knownStatuses[normalized];
  if (status) {
    return {
      status,
      confirmationNote: status === "Needs confirmation"
        ? "Confirm the service period with Finance before allocating this line."
        : null,
    };
  }
  const sourceDescription = sourceStatus ? ` '${sourceStatus}'` : "";
  return {
    status: "Needs confirmation",
    confirmationNote: `Source invoice status${sourceDescription} is retained for Finance review; confirm accrual eligibility.`,
  };
}

function findInvoiceSheet(workbook: ExcelJS.Workbook): {
  worksheet: ExcelJS.Worksheet;
  headerRow: number;
  columns: Map<HeaderKey, number>;
} {
  for (const worksheet of workbook.worksheets) {
    const rowLimit = Math.min(worksheet.rowCount, 50);
    const columnLimit = Math.min(worksheet.columnCount, maxColumns);
    for (let rowNumber = 1; rowNumber <= rowLimit; rowNumber += 1) {
      const positions = new Map<string, number>();
      for (let column = 1; column <= columnLimit; column += 1) {
        const header = normalizeHeader(worksheet.getCell(rowNumber, column).value);
        if (header) positions.set(header, column);
      }
      const columns = new Map<HeaderKey, number>();
      for (const [field, aliases] of Object.entries(headerAliases) as [HeaderKey, string[]][]) {
        const position = aliases.map((alias) => positions.get(alias)).find((candidate) => candidate !== undefined);
        if (position !== undefined) columns.set(field, position);
      }
      if (requiredHeaders.every((field) => columns.has(field as HeaderKey))) {
        return { worksheet, headerRow: rowNumber, columns };
      }
    }
  }
  throw new HttpError(422, "No worksheet contains the required invoice columns.");
}

function prepareRows(
  worksheet: ExcelJS.Worksheet,
  headerRow: number,
  columns: Map<HeaderKey, number>,
): { invoices: ImportedInvoice[]; skippedRows: number } {
  if (worksheet.rowCount > maxRows || worksheet.columnCount > maxColumns) {
    throw new HttpError(422, `The invoice worksheet exceeds the ${maxRows}-row or ${maxColumns}-column limit.`);
  }
  const parsedRows: Omit<ImportedInvoice, "line_item_number">[] = [];
  const sourceLineNumbers: (number | null)[] = [];
  let skippedRows = 0;
  const errors: string[] = [];

  for (let rowNumber = headerRow + 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const get = (field: HeaderKey) => {
      const column = columns.get(field);
      return column === undefined ? undefined : worksheet.getCell(rowNumber, column).value as unknown;
    };
    const rawValues = [...columns.values()].map((column) => worksheet.getCell(rowNumber, column).value);
    if (rawValues.every((value) => text(value) === "")) {
      skippedRows += 1;
      continue;
    }

    const rawStatus = text(get("invoiceStatus"));
    if (normalizeHeader(rawStatus) === "totalnumberofrecords") {
      skippedRows += 1;
      continue;
    }

    const invoiceNumber = text(get("invoiceNumber"));
    const vendorName = text(get("vendorName"));
    const companyCode = text(get("companyCode"));
    const currency = text(get("currency")).toUpperCase();
    const glAccount = text(get("glAccount"));
    const missing = [
      ["invoice number", invoiceNumber],
      ["vendor name", vendorName],
      ["company code", companyCode],
      ["currency", currency],
      ["GL account", glAccount],
    ].filter(([, value]) => !value).map(([label]) => label);
    const dateValue = get("invoiceDate");
    const amountValue = plainValue(get("amount"));
    if (dateValue === null || dateValue === undefined || dateValue === "") missing.push("invoice date");
    if (amountValue === null || amountValue === undefined || amountValue === "") missing.push("amount");
    if (missing.length) {
      errors.push(`Row ${rowNumber} is missing ${missing.join(", ")}.`);
      if (errors.length === 10) break;
      continue;
    }

    const amount = typeof amountValue === "number" ? amountValue : Number(String(amountValue).replace(/,/g, ""));
    if (!Number.isFinite(amount) || Math.abs(amount) > 999_999_999_999.99) {
      errors.push(`Row ${rowNumber} has an invalid amount.`);
      if (errors.length === 10) break;
      continue;
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      errors.push(`Row ${rowNumber} has an invalid currency.`);
      if (errors.length === 10) break;
      continue;
    }
    let invoiceDate: string;
    try {
      invoiceDate = dateOnly(dateValue, rowNumber, "invoice date")!;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : `Row ${rowNumber} has an invalid invoice date.`);
      if (errors.length === 10) break;
      continue;
    }

    const normalizedStatus = normalizeStatus(rawStatus);
    const status = rawStatus ? normalizedStatus.status : "Needs confirmation";
    const vendorNumber = text(get("vendorNumber"));
    const costCenter = text(get("costCenter"));
    parsedRows.push({
      invoice_type: text(get("invoiceType")) || "Standard",
      transaction_type: text(get("transactionType")) || "Unknown",
      vendor_number: vendorNumber || null,
      vendor_name: vendorName,
      company_code: companyCode,
      invoice_number: invoiceNumber,
      invoice_date: invoiceDate,
      currency,
      amount: Math.round(amount * 100) / 100,
      gl_account: glAccount,
      gl_account_description: text(get("glDescription")),
      tax_code: text(get("taxCode")),
      goods_receipt: text(get("goodsReceipt")) || null,
      wbs: text(get("wbs")) || null,
      cost_center: costCenter || defaultCostCenterMap[companyCode] || null,
      invoice_status: status,
      source_invoice_status: rawStatus,
      verification_date: dateOnly(get("verificationDate"), rowNumber, "verification date"),
      erp_integration_date: dateOnly(get("erpIntegrationDate"), rowNumber, "ERP integration date"),
      submitted_at: parsedDate(get("submittedAt"), rowNumber, "submission date")?.toISOString() ?? null,
      confirmation_note: normalizedStatus.confirmationNote,
    });

    const sourceLine = text(get("lineItemNumber"));
    const lineNumber = sourceLine ? Number(sourceLine) : Number.NaN;
    sourceLineNumbers.push(Number.isSafeInteger(lineNumber) && lineNumber > 0 ? lineNumber : null);
  }

  if (errors.length) {
    throw new HttpError(422, `The invoice worksheet has invalid rows: ${errors.join(" ")}`);
  }
  if (!parsedRows.length) {
    throw new HttpError(422, "No invoice rows were found below the worksheet header.");
  }

  const invoiceIdentityKey = (invoice: Pick<ImportedInvoice, "company_code" | "vendor_number" | "invoice_number">) =>
    `${invoice.company_code}\u0000${invoice.vendor_number}\u0000${invoice.invoice_number}`;
  const firstSourceOccurrence = new Set<string>();
  const reservedByInvoice = new Map<string, Set<number>>();
  parsedRows.forEach((invoice, index) => {
    const lineNumber = sourceLineNumbers[index];
    if (lineNumber === null) return;
    const invoiceKey = invoiceIdentityKey(invoice);
    const key = `${invoiceKey}\u0000${lineNumber}`;
    if (firstSourceOccurrence.has(key)) return;
    firstSourceOccurrence.add(key);
    const reserved = reservedByInvoice.get(invoiceKey) ?? new Set<number>();
    reserved.add(lineNumber);
    reservedByInvoice.set(invoiceKey, reserved);
  });

  const usedByInvoice = new Map<string, Set<number>>();
  const invoices = parsedRows.map((invoice, index) => {
    const invoiceKey = invoiceIdentityKey(invoice);
    const used = usedByInvoice.get(invoiceKey) ?? new Set<number>();
    const sourceLineNumber = sourceLineNumbers[index];
    const sourceKey = sourceLineNumber === null
      ? ""
      : `${invoiceKey}\u0000${sourceLineNumber}`;
    let lineItemNumber: number;
    if (sourceLineNumber !== null && firstSourceOccurrence.has(sourceKey) && !used.has(sourceLineNumber)) {
      lineItemNumber = sourceLineNumber;
      firstSourceOccurrence.delete(sourceKey);
    } else {
      const reserved = reservedByInvoice.get(invoiceKey) ?? new Set<number>();
      lineItemNumber = 1;
      while (reserved.has(lineItemNumber) || used.has(lineItemNumber)) lineItemNumber += 1;
    }
    used.add(lineItemNumber);
    usedByInvoice.set(invoiceKey, used);
    return { ...invoice, line_item_number: lineItemNumber };
  });

  return { invoices, skippedRows };
}

const columns: (keyof ImportedInvoice)[] = [
  "invoice_type",
  "transaction_type",
  "vendor_number",
  "vendor_name",
  "company_code",
  "invoice_number",
  "invoice_date",
  "currency",
  "amount",
  "gl_account",
  "gl_account_description",
  "tax_code",
  "goods_receipt",
  "wbs",
  "cost_center",
  "line_item_number",
  "invoice_status",
  "source_invoice_status",
  "verification_date",
  "erp_integration_date",
  "submitted_at",
  "confirmation_note",
];

async function insertBatch(client: PoolClient, batch: ImportedInvoice[]): Promise<number> {
  const values: (string | number | null)[] = [];
  const rows = batch.map((invoice, rowIndex) => {
    const placeholders = columns.map((column, columnIndex) => {
      values.push(invoice[column]);
      return `$${rowIndex * columns.length + columnIndex + 1}`;
    });
    return `(${placeholders.join(", ")})`;
  });
  const identityColumns = ["company_code", "vendor_number", "invoice_number", "line_item_number"];
  const updateColumns = columns.filter((column) => !identityColumns.includes(column));
  const updateClause = updateColumns.map((column) => `${column} = EXCLUDED.${column}`).join(", ");
  const result = await client.query(
    `INSERT INTO esker_invoices (${columns.join(", ")})
     VALUES ${rows.join(", ")}
     ON CONFLICT (company_code, vendor_number, invoice_number, line_item_number) DO UPDATE SET ${updateClause}
     WHERE esker_invoices.invoice_status <> 'Already posted'
       AND NOT EXISTS (
         SELECT 1 FROM journal_lines jl WHERE jl.invoice_id = esker_invoices.id
       )`,
    values,
  );
  return result.rowCount ?? 0;
}

export async function parseInvoiceWorkbook(buffer: Buffer, originalName: string) {
  if (!originalName.toLowerCase().endsWith(".xlsx")) {
    throw new HttpError(400, "Upload an .xlsx workbook.");
  }
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new HttpError(400, "The uploaded file is not a valid .xlsx workbook.");
  }

  const workbook = new ExcelJS.Workbook();
  try {
    const workbookBytes = new ArrayBuffer(buffer.byteLength);
    new Uint8Array(workbookBytes).set(buffer);
    await workbook.xlsx.load(workbookBytes);
  } catch {
    throw new HttpError(400, "Could not read the .xlsx workbook. Check that the file is a valid Excel workbook.");
  }
  const { worksheet, headerRow, columns: headerColumns } = findInvoiceSheet(workbook);
  const { invoices, skippedRows } = prepareRows(worksheet, headerRow, headerColumns);
  return { sheet: worksheet.name, invoices, skippedRows };
}

export async function importInvoiceWorkbook(buffer: Buffer, originalName: string) {
  const { sheet, invoices, skippedRows } = await parseInvoiceWorkbook(buffer, originalName);
  const companyCodes = [...new Set(invoices.map((invoice) => invoice.company_code))].sort();
  const currencies = [...new Set(invoices.map((invoice) => invoice.currency))].sort();
  const invoiceDates = invoices.map((invoice) => invoice.invoice_date).sort();
  const invoiceDateStart = invoiceDates[0];
  const invoiceDateEnd = invoiceDates[invoiceDates.length - 1];
  const importId = randomUUID();
  const client = await pool.connect();
  let importedCount = 0;
  try {
    await client.query("BEGIN");
    for (let start = 0; start < invoices.length; start += batchSize) {
      const batch = invoices.slice(start, start + batchSize);
      importedCount += await insertBatch(client, batch);
    }
    await writeAudit(
      "Finance User",
      "Esker invoice spreadsheet imported",
      "invoice_import",
      importId,
      {
        importedCount,
        protectedRows: invoices.length - importedCount,
        skippedRows,
        sheet,
        invoiceDateStart,
        invoiceDateEnd,
        companyCodes,
        currencies,
      },
      client,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return {
    importId,
    sheet,
    importedCount,
    protectedRows: invoices.length - importedCount,
    skippedRows,
    invoiceDateStart,
    invoiceDateEnd,
    companyCodes,
    currencies,
  };
}
