import ExcelJS from "exceljs";
import type { PoolClient } from "pg";
import { pool } from "../db/pool";
import { HttpError } from "../types";
import { writeAudit } from "./auditService";
import {
  contractDatesFromMaterialText,
  identifyServiceType,
  parseSourceDate,
} from "./termContractRules";

const maxRows = 10_000;
const maxColumns = 60;

type POItem = {
  poNumber: string;
  itemNumber: string;
  companyCode: string;
  currency: string;
  createdThrough: string;
  materialText: string;
  serviceDescription: string;
  serviceType: string;
  contractPeriodSource: string;
  anaclePoNumber: string | null;
  anacleItemNumber: string | null;
  contractStartDate: string;
  contractEndDate: string;
  agreedContractAmount: number | null;
};

type MonthlyAmount = {
  poNumber: string;
  itemNumber: string;
  period: string;
  amount: number;
};

type GoodsReceipt = {
  poNumber: string;
  itemNumber: string;
  materialDocument: string;
  postingDate: string;
  movementType: string;
};

type Column = "poNumber" | "itemNumber" | "companyCode" | "currency" | "createdThrough"
  | "materialText" | "serviceDescription" | "serviceType" | "contractStartDate"
  | "contractEndDate" | "agreedContractAmount" | "anaclePoNumber" | "anacleItemNumber"
  | "period" | "monthlyAmount"
  | "materialDocument" | "postingDate" | "movementType";

const aliases: Record<Column, string[]> = {
  poNumber: ["ponumber", "purchaseordernumber", "purchasingdocument", "sapponumber"],
  itemNumber: ["item", "itemnumber", "poitem", "purchaseorderitem", "itemno"],
  anaclePoNumber: ["anacleponumber", "anacleporeference", "anaclereference", "anaclecontractnumber"],
  anacleItemNumber: ["anacleitem", "anacleitemnumber", "anacleitemno"],
  companyCode: ["companycode"],
  currency: ["currency"],
  createdThrough: ["createdthrough", "source", "createdby"],
  materialText: ["materialtext", "itemtext", "description"],
  serviceDescription: ["servicedescription", "servicetext"],
  serviceType: ["servicetype"],
  contractStartDate: ["contractstartdate", "startdate"],
  contractEndDate: ["contractenddate", "enddate"],
  agreedContractAmount: ["agreedcontractamount", "contractamount"],
  period: ["period", "accountingperiod", "month"],
  monthlyAmount: ["monthlyamount", "amountpermonth", "amounts", "amountsgd", "amount"],
  materialDocument: ["materialdocument", "grndocument", "documentnumber"],
  postingDate: ["postingdate"],
  movementType: ["movementtype", "movementtypekey"],
};

type LocatedSheet = {
  worksheet: ExcelJS.Worksheet;
  headerRow: number;
  columns: Map<Column, number>;
};

function normalized(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizedKey(value: unknown): string {
  return text(value).toUpperCase();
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
  return plain === null || plain === undefined ? "" : String(plain).trim();
}

function amount(value: unknown, rowNumber: number, label: string): number {
  const raw = text(value).replace(/^(S\$|SGD|USD|EUR)\s*/i, "").replace(/[,\s$]/g, "");
  const result = Number(raw);
  if (!raw || !Number.isFinite(result) || result <= 0 || result > 999_999_999_999.99) {
    throw new HttpError(422, `Row ${rowNumber} has an invalid ${label}.`);
  }
  return Math.round(result * 100) / 100;
}

function accountingPeriod(value: unknown): string | null {
  const plain = plainValue(value);
  if (plain instanceof Date || typeof plain === "number") {
    return parseSourceDate(plain)?.slice(0, 7) ?? null;
  }
  const raw = text(plain);
  const yearFirst = /^(\d{4})[-/](0?[1-9]|1[0-2])$/.exec(raw);
  if (yearFirst) return `${yearFirst[1]}-${yearFirst[2].padStart(2, "0")}`;
  const monthFirst = /^(0?[1-9]|1[0-2])[-/](\d{4})$/.exec(raw);
  if (monthFirst) return `${monthFirst[2]}-${monthFirst[1].padStart(2, "0")}`;
  const namedMonth = /^([A-Za-z]{3,9})[ -]+(\d{4})$/.exec(raw);
  if (namedMonth) {
    const monthIndex = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
      .indexOf(namedMonth[1].slice(0, 3).toLowerCase());
    if (monthIndex >= 0) return `${namedMonth[2]}-${String(monthIndex + 1).padStart(2, "0")}`;
  }
  return parseSourceDate(plain)?.slice(0, 7) ?? null;
}

function findSheet(
  workbook: ExcelJS.Workbook,
  names: string[],
  requiredColumns: Column[],
  optional = false,
): LocatedSheet | null {
  const acceptedNames = new Set(names.map(normalized));
  const worksheet = workbook.worksheets.find((candidate) => acceptedNames.has(normalized(candidate.name)));
  if (!worksheet) {
    if (optional) return null;
    throw new HttpError(422, `The workbook must include a "${names[0]}" worksheet.`);
  }
  if (worksheet.rowCount > maxRows || worksheet.columnCount > maxColumns) {
    throw new HttpError(422, `The "${worksheet.name}" worksheet exceeds the ${maxRows}-row or ${maxColumns}-column limit.`);
  }
  for (let rowNumber = 1; rowNumber <= Math.min(worksheet.rowCount, 50); rowNumber += 1) {
    const positions = new Map<string, number>();
    for (let column = 1; column <= Math.min(worksheet.columnCount, maxColumns); column += 1) {
      const key = normalized(worksheet.getCell(rowNumber, column).value);
      if (key) positions.set(key, column);
    }
    const columns = new Map<Column, number>();
    for (const [field, fieldAliases] of Object.entries(aliases) as [Column, string[]][]) {
      const position = fieldAliases.map((alias) => positions.get(alias)).find((candidate) => candidate !== undefined);
      if (position !== undefined) columns.set(field, position);
    }
    if (requiredColumns.every((column) => columns.has(column))) return { worksheet, headerRow: rowNumber, columns };
  }
  throw new HttpError(422, `The "${worksheet.name}" worksheet is missing required columns: ${requiredColumns.join(", ")}.`);
}

function rowsAfterHeader<T>(
  sheet: LocatedSheet,
  parseRow: (get: (column: Column) => unknown, rowNumber: number) => T | null,
): T[] {
  const result: T[] = [];
  for (let rowNumber = sheet.headerRow + 1; rowNumber <= sheet.worksheet.rowCount; rowNumber += 1) {
    const get = (column: Column) => {
      const position = sheet.columns.get(column);
      return position === undefined ? undefined : sheet.worksheet.getCell(rowNumber, position).value;
    };
    if ([...sheet.columns.values()].every((position) => text(sheet.worksheet.getCell(rowNumber, position).value) === "")) continue;
    result.push(parseRow(get, rowNumber) as T);
  }
  return result.filter((row) => row !== null);
}

function sheetCellsBeforeHeader(sheet: LocatedSheet): string[] {
  const values: string[] = [];
  for (let rowNumber = 1; rowNumber < sheet.headerRow; rowNumber += 1) {
    for (let column = 1; column <= Math.min(sheet.worksheet.columnCount, maxColumns); column += 1) {
      const value = text(sheet.worksheet.getCell(rowNumber, column).value);
      if (value) values.push(value);
    }
  }
  return values;
}

function anacleReportPOReference(sheet: LocatedSheet): string | null {
  const cells = sheetCellsBeforeHeader(sheet);
  const referencePattern = /\b[A-Z0-9][A-Z0-9.-]*\/PO\/[A-Z0-9][A-Z0-9./-]*\b/i;
  for (const cell of cells) {
    const match = referencePattern.exec(cell);
    if (match) return match[0].toUpperCase();
  }
  for (let index = 0; index < cells.length; index += 1) {
    if (!["number", "ponumber", "purchaseordernumber"].includes(normalized(cells[index]))) continue;
    for (const candidate of cells.slice(index + 1, index + 5)) {
      const match = referencePattern.exec(candidate);
      if (match) return match[0].toUpperCase();
    }
  }
  return null;
}

function anacleReportItem(sheet: LocatedSheet): string | null {
  const cells = sheetCellsBeforeHeader(sheet);
  const inlinePattern = /\bITEM\s*NO\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9._/-]*)/i;
  for (let index = 0; index < cells.length; index += 1) {
    const match = inlinePattern.exec(cells[index]);
    if (match) return match[1].toUpperCase();
    if (!["itemno", "anacleitem", "anacleitemno"].includes(normalized(cells[index]))) continue;
    const candidate = cells[index + 1];
    if (candidate && /^[A-Z0-9][A-Z0-9._/-]*$/i.test(candidate)) return candidate.toUpperCase();
  }
  return null;
}

function parsePOItems(sheet: LocatedSheet): POItem[] {
  const records = rowsAfterHeader(sheet, (get, row) => {
    const poNumber = normalizedKey(get("poNumber"));
    const itemNumber = normalizedKey(get("itemNumber"));
    const companyCode = text(get("companyCode"));
    const currency = text(get("currency")).toUpperCase();
    const createdThrough = text(get("createdThrough"));
    const materialText = text(get("materialText"));
    if (!poNumber || !itemNumber || !companyCode || !createdThrough || !materialText) {
      throw new HttpError(422, `Row ${row} in "${sheet.worksheet.name}" is missing PO number, item, company code, source, or material text.`);
    }
    if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(422, `Row ${row} has an invalid currency.`);

    const rawStart = text(get("contractStartDate"));
    const rawEnd = text(get("contractEndDate"));
    if (Boolean(rawStart) !== Boolean(rawEnd)) {
      throw new HttpError(422, `Row ${row} must include both contract start and end dates.`);
    }
    let contractStartDate: string | null;
    let contractEndDate: string | null;
    if (rawStart && rawEnd) {
      contractStartDate = parseSourceDate(plainValue(get("contractStartDate")));
      contractEndDate = parseSourceDate(plainValue(get("contractEndDate")));
    } else {
      const dates = contractDatesFromMaterialText(materialText);
      contractStartDate = dates?.startDate ?? null;
      contractEndDate = dates?.endDate ?? null;
    }
    if (!contractStartDate || !contractEndDate || contractEndDate < contractStartDate) {
      throw new HttpError(422, `Row ${row} needs a valid contract date range in Material Text or separate contract date columns.`);
    }

    const rawAgreedAmount = get("agreedContractAmount");
    const agreedContractAmount = text(rawAgreedAmount)
      ? amount(rawAgreedAmount, row, "agreed contract amount")
      : null;
    const anaclePoNumber = normalizedKey(get("anaclePoNumber")) || null;
    const anacleItemNumber = normalizedKey(get("anacleItemNumber")) || null;
    if (Boolean(anaclePoNumber) !== Boolean(anacleItemNumber)) {
      throw new HttpError(422, `Row ${row} must include both Anacle PO Number and Anacle Item when providing a cross-reference.`);
    }
    const serviceDescription = text(get("serviceDescription")) || materialText;
    return {
      poNumber,
      itemNumber,
      companyCode,
      currency,
      createdThrough,
      materialText,
      serviceDescription,
      serviceType: identifyServiceType(materialText, text(get("serviceType"))),
      contractPeriodSource: rawStart
        ? "Uploaded contract date columns; validate against SAP PO Item Text"
        : "Parsed from SAP PO Item Text (Material Text)",
      anaclePoNumber,
      anacleItemNumber,
      contractStartDate,
      contractEndDate,
      agreedContractAmount,
    };
  });
  if (records.length === 0) throw new HttpError(422, "No PO items were found below the PO Items header.");
  const keys = new Set<string>();
  for (const item of records) {
    const key = `${item.poNumber}\u0000${item.itemNumber}`;
    if (keys.has(key)) throw new HttpError(422, `PO ${item.poNumber}, item ${item.itemNumber} occurs more than once.`);
    keys.add(key);
  }
  const anacleKeys = new Set<string>();
  for (const item of records) {
    if (!item.anaclePoNumber || !item.anacleItemNumber) continue;
    const key = `${item.anaclePoNumber}\u0000${item.anacleItemNumber}`;
    if (anacleKeys.has(key)) {
      throw new HttpError(422, `Anacle PO ${item.anaclePoNumber}, item ${item.anacleItemNumber} maps to more than one SAP PO item.`);
    }
    anacleKeys.add(key);
  }
  return records;
}

function parseSchedule(sheet: LocatedSheet | null, poItems: POItem[]): MonthlyAmount[] {
  if (!sheet) return [];
  const reportPOReference = anacleReportPOReference(sheet);
  const reportItemNumber = anacleReportItem(sheet);
  const records = rowsAfterHeader(sheet, (get, row) => {
    const rawPeriod = text(get("period"));
    if (!rawPeriod || ["total", "grandtotal"].includes(normalized(rawPeriod))) return null;
    const period = accountingPeriod(get("period"));
    if (!period) {
      throw new HttpError(422, `Row ${row} in "${sheet.worksheet.name}" has an invalid Accounting Period.`);
    }

    const sourcePO = normalizedKey(get("poNumber"))
      || normalizedKey(get("anaclePoNumber"))
      || reportPOReference;
    const sourceItem = normalizedKey(get("anacleItemNumber"))
      || normalizedKey(get("itemNumber"))
      || reportItemNumber;
    if (!sourcePO) {
      throw new HttpError(422, `Row ${row} in "${sheet.worksheet.name}" needs a PO Number or an Anacle report NUMBER reference.`);
    }

    const candidates = poItems.filter((candidate) =>
      (candidate.poNumber === sourcePO || candidate.anaclePoNumber === sourcePO)
      && (!sourceItem || candidate.itemNumber === sourceItem || candidate.anacleItemNumber === sourceItem),
    );
    if (candidates.length === 0) {
      throw new HttpError(422, `Row ${row} in "${sheet.worksheet.name}" does not map to a SAP PO item. Check the PO and item cross-reference in PO Items.`);
    }
    if (candidates.length > 1) {
      throw new HttpError(422, `Row ${row} in "${sheet.worksheet.name}" has an ambiguous PO/item mapping. Add the Anacle item cross-reference in PO Items.`);
    }
    const item = candidates[0];
    if (period < item.contractStartDate.slice(0, 7) || period > item.contractEndDate.slice(0, 7)) {
      throw new HttpError(422, `Row ${row} has a monthly amount outside the contract period.`);
    }
    const amountHeader = String(sheet.worksheet.getCell(
      sheet.headerRow,
      sheet.columns.get("monthlyAmount")!,
    ).value ?? "");
    if (item.currency !== "SGD" && /S\$/.test(amountHeader)) {
      throw new HttpError(422, `Row ${row} has a Singapore-dollar Anacle amount but the mapped SAP PO currency is ${item.currency}.`);
    }
    return {
      poNumber: item.poNumber,
      itemNumber: item.itemNumber,
      period,
      amount: amount(get("monthlyAmount"), row, "monthly amount"),
    };
  });
  const keys = new Set<string>();
  for (const record of records) {
    const key = `${record.poNumber}\u0000${record.itemNumber}\u0000${record.period}`;
    if (keys.has(key)) throw new HttpError(422, `Anacle schedule repeats PO ${record.poNumber}, item ${record.itemNumber}, period ${record.period}.`);
    keys.add(key);
  }
  return records;
}

function parseGoodsReceipts(sheet: LocatedSheet, poItems: POItem[]): GoodsReceipt[] {
  const itemKeys = new Set(poItems.map((item) => `${item.poNumber}\u0000${item.itemNumber}`));
  const records = rowsAfterHeader(sheet, (get, row) => {
    const poNumber = text(get("poNumber"));
    const itemNumber = text(get("itemNumber"));
    const materialDocument = text(get("materialDocument"));
    const postingDate = parseSourceDate(plainValue(get("postingDate")));
    const movementType = text(get("movementType"));
    if (!poNumber || !itemNumber || !materialDocument || !postingDate || !movementType) {
      throw new HttpError(422, `Row ${row} in "${sheet.worksheet.name}" needs PO number, item, material document, posting date, and movement type.`);
    }
    if (!itemKeys.has(`${poNumber}\u0000${itemNumber}`)) {
      throw new HttpError(422, `Row ${row} in "${sheet.worksheet.name}" references unknown PO ${poNumber}, item ${itemNumber}.`);
    }
    return { poNumber, itemNumber, materialDocument, postingDate, movementType };
  });
  const keys = new Set<string>();
  for (const record of records) {
    const key = `${record.poNumber}\u0000${record.itemNumber}\u0000${record.materialDocument}\u0000${record.postingDate}`;
    if (keys.has(key)) throw new HttpError(422, `GRN document ${record.materialDocument} occurs more than once.`);
    keys.add(key);
  }
  return records;
}

export async function parseTermContractWorkbook(buffer: Buffer, originalName: string) {
  if (!originalName.toLowerCase().endsWith(".xlsx")) throw new HttpError(400, "Upload an .xlsx workbook.");
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new HttpError(400, "The uploaded file is not a valid .xlsx workbook.");
  }
  const workbook = new ExcelJS.Workbook();
  try {
    const workbookBytes = new ArrayBuffer(buffer.byteLength);
    new Uint8Array(workbookBytes).set(buffer);
    await workbook.xlsx.load(workbookBytes, { ignoreNodes: ["tableParts"] });
  } catch {
    throw new HttpError(400, "Could not read the .xlsx workbook. Check that it is a valid Excel workbook.");
  }
  const poSheet = findSheet(workbook, ["PO Items", "SAP PO Items"], [
    "poNumber", "itemNumber", "companyCode", "currency", "createdThrough", "materialText",
  ])!;
  const grnSheet = findSheet(workbook, ["SAP GRN History", "SAP PO History", "GRN History"], [
    "poNumber", "itemNumber", "materialDocument", "postingDate", "movementType",
  ])!;
  const scheduleSheet = findSheet(workbook, [
    "Anacle Schedule", "Anacle Export", "Anacle Budget", "Budgets", "Monthly Amounts",
  ], [
    "period", "monthlyAmount",
  ], true);
  const poItems = parsePOItems(poSheet);
  const schedules = parseSchedule(scheduleSheet, poItems);
  const goodsReceipts = parseGoodsReceipts(grnSheet, poItems);
  return { poItems, schedules, goodsReceipts };
}

export async function importTermContractWorkbook(buffer: Buffer, originalName: string) {
  const { poItems, schedules, goodsReceipts } = await parseTermContractWorkbook(buffer, originalName);
  const client = await pool.connect();
  let importId = "";
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      "INSERT INTO term_contract_imports (original_filename) VALUES ($1) RETURNING id",
      [originalName],
    );
    importId = inserted.rows[0].id as string;
    for (const item of poItems) {
      await client.query(
        `INSERT INTO term_contract_po_items (
           po_number, item_number, company_code, currency, created_through, material_text,
           service_description, service_type, contract_period_source, anacle_po_number,
           anacle_item_number, contract_start_date, contract_end_date,
           agreed_contract_amount, source_import_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (po_number, item_number) DO UPDATE SET
           company_code = EXCLUDED.company_code, currency = EXCLUDED.currency,
           created_through = EXCLUDED.created_through, material_text = EXCLUDED.material_text,
           service_description = EXCLUDED.service_description, service_type = EXCLUDED.service_type,
           contract_period_source = EXCLUDED.contract_period_source,
           anacle_po_number = EXCLUDED.anacle_po_number, anacle_item_number = EXCLUDED.anacle_item_number,
           contract_start_date = EXCLUDED.contract_start_date, contract_end_date = EXCLUDED.contract_end_date,
           agreed_contract_amount = EXCLUDED.agreed_contract_amount, source_import_id = EXCLUDED.source_import_id`,
        [
          item.poNumber, item.itemNumber, item.companyCode, item.currency, item.createdThrough,
          item.materialText, item.serviceDescription, item.serviceType, item.contractPeriodSource,
          item.anaclePoNumber, item.anacleItemNumber, item.contractStartDate, item.contractEndDate,
          item.agreedContractAmount, importId,
        ],
      );
    }
    for (const schedule of schedules) {
      await client.query(
        `INSERT INTO term_contract_monthly_amounts
           (po_number, item_number, period, monthly_amount, source_import_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (po_number, item_number, period) DO UPDATE SET
           monthly_amount = EXCLUDED.monthly_amount, source_import_id = EXCLUDED.source_import_id`,
        [schedule.poNumber, schedule.itemNumber, schedule.period, schedule.amount, importId],
      );
    }
    for (const grn of goodsReceipts) {
      await client.query(
        `INSERT INTO term_contract_grn_history
           (po_number, item_number, material_document, posting_date, movement_type, source_import_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (po_number, item_number, material_document, posting_date) DO UPDATE SET
           movement_type = EXCLUDED.movement_type, source_import_id = EXCLUDED.source_import_id`,
        [grn.poNumber, grn.itemNumber, grn.materialDocument, grn.postingDate, grn.movementType, importId],
      );
    }
    await writeAudit("Finance User", "Term contract source workbook imported", "term_contract_import", importId, {
      originalName,
      poItems: poItems.length,
      anacleMonthlyAmounts: schedules.length,
      sapHistoryRows: goodsReceipts.length,
    }, client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return {
    importId,
    originalName,
    poItems: poItems.length,
    anacleMonthlyAmounts: schedules.length,
    sapHistoryRows: goodsReceipts.length,
    anacleCreatedPOItems: poItems.filter((item) => /^(anacle|yes|true)$/i.test(item.createdThrough.trim())).length,
  };
}

export async function latestTermContractImport(client: PoolClient | typeof pool = pool) {
  const { rows } = await client.query(
    `SELECT id, original_filename, created_at
     FROM term_contract_imports ORDER BY created_at DESC, id DESC LIMIT 1`,
  );
  return rows[0] ?? null;
}
