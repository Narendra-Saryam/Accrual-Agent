import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";

test("parses invoice worksheets, skips summary rows, and makes line numbers unique per invoice identity", async () => {
  process.env.DATABASE_URL = "postgresql://localhost/accrual_agent_test";
  const { parseInvoiceWorkbook } = await import("./invoiceImport.service");
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("GL journal").addRow(["Posting date", "Account", "Debit"]);
  const invoices = workbook.addWorksheet("Invoice export");
  invoices.addRow(["Esker export"]);
  invoices.addRow([]);
  invoices.addRow([
    "Vendor name",
    "Company code",
    "Invoice number",
    "Invoice date",
    "Currency",
    "Amount (line)",
    "G/L account (line)",
    "Line item numbers (line)",
    "Invoice status",
    "Cost Center",
    "Vendor number",
  ]);
  invoices.addRow(["Example Vendor", "SG01", "INV-1", new Date("2026-10-01T00:00:00Z"), "SGD", -12.5, "600100", 1, "Paid", "CC-OPS", "V-1"]);
  invoices.addRow(["Example Vendor", "SG01", "INV-1", new Date("2026-10-01T00:00:00Z"), "SGD", 25, "600100", 1, "Pending payment", "CC-FIN", "V-1"]);
  invoices.addRow(["Example Vendor", "SG02", "INV-1", new Date("2026-10-01T00:00:00Z"), "SGD", 10, "600100", 1, "Pending approval", "CC-OPS", "V-1"]);
  invoices.addRow(["Example Vendor", "SG01", "INV-2", new Date("2026-10-02T00:00:00Z"), "SGD", 40, "600100", null, "Pending approval", null, ""]);
  invoices.addRow(["Example Vendor", "EA01", "INV-MAPPED", new Date("2026-10-02T00:00:00Z"), "SGD", 50, "600100", 1, "Pending approval", null, "V-2"]);
  invoices.addRow(["Example Vendor", "SG01", "SUMMARY", new Date("2026-10-02T00:00:00Z"), "SGD", 1, "600100", 3, "Total number of records", null, "V-1"]);

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const parsed = await parseInvoiceWorkbook(buffer, "invoice-export.xlsx");
  assert.equal(parsed.sheet, "Invoice export");
  assert.equal(parsed.invoices.length, 5);
  assert.equal(parsed.skippedRows, 1);
  assert.deepEqual(parsed.invoices.map((row) => row.line_item_number), [1, 2, 1, 1, 1]);
  assert.equal(parsed.invoices[0].source_invoice_status, "Paid");
  assert.equal(parsed.invoices[0].invoice_status, "Already posted");
  assert.equal(parsed.invoices[0].confirmation_note, null);
  assert.equal(parsed.invoices[1].invoice_status, "Pending approval");
  assert.equal(parsed.invoices[0].amount, -12.5);
  assert.equal(parsed.invoices[0].cost_center, "CC-OPS");
  assert.equal(parsed.invoices[3].cost_center, null);
  assert.equal(parsed.invoices[3].vendor_number, null);
  assert.equal(parsed.invoices[4].cost_center, "EA01HOCORP");
  assert.equal(parsed.invoices[4].vendor_number, "V-2");
  assert.equal(new Set(parsed.invoices.map((row) =>
    `${row.company_code}:${row.vendor_number}:${row.invoice_number}:${row.line_item_number}`,
  )).size, 5);
});
