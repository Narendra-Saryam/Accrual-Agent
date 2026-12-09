import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { parseTermContractWorkbook } from "./termContractImport.service";

async function workbookBuffer(includeGRNSheet = true): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const poItems = workbook.addWorksheet("PO Items");
  poItems.addRow([
    "PO Number", "Item", "Company Code", "Currency", "Created Through",
    "Material Text", "Service Description",
  ]);
  poItems.addRow([
    "5810005038", "10", "CA01", "SGD", "Anacle",
    "Outsource Security Services, contract period 1 Jun 2025 - 31 Dec 2027",
    "Outsource Security Services",
  ]);
  const schedule = workbook.addWorksheet("Anacle Schedule");
  schedule.addRow(["PO Number", "Item", "Period", "Monthly Amount"]);
  schedule.addRow(["5810005038", "10", "2026-09", 58114]);
  if (includeGRNSheet) {
    const history = workbook.addWorksheet("SAP GRN History");
    history.addRow(["PO Number", "Item", "Material Document", "Posting Date", "Movement Type"]);
    history.addRow(["5810005038", "10", "500001", new Date("2026-10-01T00:00:00.000Z"), "101"]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function anacleExportWorkbook(includeItem: boolean, addSecondItem = false): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const poItems = workbook.addWorksheet("PO Items");
  poItems.addRow([
    "PO Number", "Item", "Company Code", "Currency", "Created Through",
    "Material Text", "Anacle PO Number", "Anacle Item",
  ]);
  poItems.addRow([
    "5810005038", "10", "CA01", "SGD", "Anacle",
    "Outsource Security Services, contract period 1 Jun 2025 - 31 Dec 2027",
    "EA12/PO/2506/2210", "A",
  ]);
  if (addSecondItem) {
    poItems.addRow([
      "5810005038", "20", "CA01", "SGD", "Anacle",
      "Outsource Security Services, contract period 1 Jun 2025 - 31 Dec 2027",
      "EA12/PO/2506/2210", "B",
    ]);
  }

  const anacle = workbook.addWorksheet("Anacle Export");
  anacle.addRow(["NUMBER:"]);
  anacle.addRow(["EA12/PO/2506/2210"]);
  if (includeItem) anacle.addRow(["ITEM NO. A"]);
  anacle.addRow([""]);
  anacle.addRow(["ACCOUNTING PERIOD", "FISCAL YEAR", "AMOUNT (S$)", "BALANCE AMOUNT (S$)"]);
  anacle.addRow(["September 2026", "GWC FY 2026", "58,114.00", "23,245.60"]);

  const history = workbook.addWorksheet("SAP GRN History");
  history.addRow(["PO Number", "Item", "Material Document", "Posting Date", "Movement Type"]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function workbookWithAbsoluteTableRelationship(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Instructions");
  worksheet.addTable({
    name: "InstructionsTable",
    ref: "A1:B2",
    headerRow: true,
    columns: [{ name: "Field" }, { name: "Value" }],
    rows: [["Purpose", "Example"]],
  });
  const zip = await JSZip.loadAsync(Buffer.from(await workbook.xlsx.writeBuffer()));
  const relationshipPath = "xl/worksheets/_rels/sheet1.xml.rels";
  const relationshipFile = zip.file(relationshipPath);
  assert.ok(relationshipFile);
  const relationships = await relationshipFile.async("string");
  assert.ok(relationships.includes('Target="../tables/table1.xml"'));
  zip.file(relationshipPath, relationships.replace(
    'Target="../tables/table1.xml"',
    'Target="/xl/tables/table1.xml"',
  ));
  return zip.generateAsync({ type: "nodebuffer" });
}

async function mockMonthlyAmountsWorkbook(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const poItems = workbook.addWorksheet("PO Items");
  poItems.addRow([
    "PO Number", "Item", "Company Code", "Currency", "Created Through",
    "Material Text", "Anacle PO Number", "Anacle Item",
  ]);
  poItems.addRow([
    "5810005038", "1", "CA01", "SGD", "Anacle",
    "Security Services, contract period 1 Jun 2025 - 31 Dec 2027",
    "EA12/PO/2506/2210", "1",
  ]);
  const amounts = workbook.addWorksheet("Monthly_Amounts");
  amounts.addRow(["Anacle_Contract_Number", "SAP_PO_Number", "Item_No", "Accounting_Period", "Currency", "Amount"]);
  amounts.addRow(["EA12/PO/2506/2210", "5810005038", 1, "June 2025", "SGD", 55468]);
  const history = workbook.addWorksheet("SAP GRN History");
  history.addRow(["PO Number", "Item", "Material Document", "Posting Date", "Movement Type"]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test("parses SAP item text dates, monthly Anacle amounts, and SAP posting dates", async () => {
  const parsed = await parseTermContractWorkbook(await workbookBuffer(), "term-contract.xlsx");
  assert.equal(parsed.poItems[0].contractStartDate, "2025-06-01");
  assert.equal(parsed.poItems[0].contractEndDate, "2027-12-31");
  assert.equal(parsed.poItems[0].serviceType, "Security Services");
  assert.deepEqual(parsed.schedules, [{
    poNumber: "5810005038",
    itemNumber: "10",
    period: "2026-09",
    amount: 58114,
  }]);
  assert.equal(parsed.goodsReceipts[0].postingDate, "2026-10-01");
});

test("validates workbook sheets when Excel tables use absolute relationship targets", async () => {
  await assert.rejects(
    parseTermContractWorkbook(await workbookWithAbsoluteTableRelationship(), "term-contract.xlsx"),
    /must include a "PO Items" worksheet/,
  );
});

test("parses monthly amounts using SAP PO and item header aliases", async () => {
  const parsed = await parseTermContractWorkbook(await mockMonthlyAmountsWorkbook(), "term-contract.xlsx");
  assert.deepEqual(parsed.schedules, [{
    poNumber: "5810005038",
    itemNumber: "1",
    period: "2025-06",
    amount: 55468,
  }]);
});

test("maps an Anacle budget export by its report PO and item, using AMOUNT (S$)", async () => {
  const parsed = await parseTermContractWorkbook(await anacleExportWorkbook(true), "anacle-export.xlsx");
  assert.deepEqual(parsed.schedules, [{
    poNumber: "5810005038",
    itemNumber: "10",
    period: "2026-09",
    amount: 58114,
  }]);
});

test("rejects an Anacle budget export when its PO reference maps to multiple items", async () => {
  await assert.rejects(
    parseTermContractWorkbook(await anacleExportWorkbook(false, true), "anacle-export.xlsx"),
    /ambiguous PO\/item mapping/,
  );
});

test("requires explicit SAP PO history even when it contains no receipt rows", async () => {
  await assert.rejects(
    parseTermContractWorkbook(await workbookBuffer(false), "term-contract.xlsx"),
    /SAP GRN History/,
  );
});
