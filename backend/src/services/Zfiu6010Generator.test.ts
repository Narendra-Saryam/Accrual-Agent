import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { generateZfiu6010, zfiu6010Filename, type Zfiu6010Journal } from "./Zfiu6010Generator";

const journal: Zfiu6010Journal = {
  id: "ced3e0d3-7def-410d-8497-393d0554304c",
  company_code: "EA01",
  currency: "SGD",
  period: "2026-11",
  lines: [
    {
      glAccount: "22301110",
      creditAccount: "219900",
      amount: 46400,
      costCenter: "EA01HOPJ00",
      invoiceNumber: "SG18S150164811",
      glDescription: "EXPENSES RECOVERY",
      invoiceDate: "2026-05-08",
    },
  ],
};

function rows(journalData: Zfiu6010Journal): Array<Array<string | number | null>> {
  const workbook = XLSX.read(generateZfiu6010(journalData), { type: "buffer" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, blankrows: true }) as Array<Array<string | number | null>>;
}

test("writes the header fields into the exact KUOK columns", () => {
  const [row] = rows(journal);
  assert.equal(row[0], 1); // A
  assert.equal(row[1], "EA01"); // B
  assert.equal(row[2], "08.05.2026"); // C document date
  assert.equal(row[3], "30.11.2026"); // D posting date
  assert.equal(row[4], "2026"); // E fiscal year
  assert.equal(row[5], "11"); // F fiscal period
  assert.equal(row[6], "SA"); // G document type
  assert.equal(row[7], "SGD"); // H currency
  assert.equal(row[9], "ACCR NOV26"); // J reference
  assert.equal(row[10], "AP Accruals NOV26"); // K header text
  assert.equal(row[15], "02"); // P reversal reason
  assert.equal(row[16], "01.12.2026"); // Q reversal date
  assert.equal(row[21], "22301110"); // V GL account
  assert.equal(row[24], 46400); // Y amount
  assert.equal(row[34], "EA01HOPJ00"); // AI cost centre
  assert.equal(row[38], "SG18S150164811"); // AM assignment
  assert.equal(row[46], "EXPENSES RECOVERY"); // AU line text
});

test("adds a balancing credit line on the accrual liability account", () => {
  const data = rows(journal);
  assert.equal(data.length, 2);
  const credit = data[1];
  assert.equal(credit[21], "219900");
  assert.equal(credit[24], -46400);
  assert.equal(credit[38], "ACCR-NOV26");
  assert.equal(credit[46], "Accrual liability NOV26");
});

test("one row per journal line plus the credit line and a balanced total", () => {
  const data = rows({ ...journal, lines: [...journal.lines!, { ...journal.lines![0], amount: 100, costCenter: "EA01CC02" }] });
  assert.equal(data.length, 3);
  const sum = data.reduce((total, row) => total + Number(row[24] ?? 0), 0);
  assert.equal(sum, 0);
  assert.equal(data[1][34], "EA01CC02");
});

test("maps February periods and year rollover dates", () => {
  const [row] = rows({ ...journal, period: "2028-02" });
  assert.equal(row[2], "08.05.2026");
  assert.equal(row[3], "29.02.2028");
  assert.equal(row[4], "2028");
  assert.equal(row[5], "02");
  assert.equal(row[9], "ACCR FEB28");
  assert.equal(row[16], "01.03.2028");
});

test("truncates SAP-length-limited text fields", () => {
  const [row] = rows({
    ...journal,
    lines: [{ ...journal.lines![0], glDescription: "X".repeat(80), invoiceNumber: "INV-12345678901234567890" }],
  });
  assert.equal(String(row[10]).length, "AP Accruals NOV26".length);
  assert.ok(String(row[10]).length <= 25);
  assert.equal(String(row[38]).length, 18);
  assert.equal(String(row[46]).length, 50);
});

test("rejects journals that cannot be mapped", () => {
  assert.throws(() => generateZfiu6010({ ...journal, lines: [] }), /no lines/);
  assert.throws(() => generateZfiu6010({ ...journal, period: "November" }), /YYYY-MM/);
  assert.throws(
    () => generateZfiu6010({ ...journal, lines: [{ ...journal.lines![0], glAccount: "" }] }),
    /missing the G\/L account/,
  );
  assert.throws(
    () => generateZfiu6010({ ...journal, lines: [{ ...journal.lines![0], costCenter: "" }] }),
    /missing the cost centre/,
  );
  assert.throws(
    () => generateZfiu6010({ ...journal, lines: [{ ...journal.lines![0], creditAccount: "" }] }),
    /missing the accrual liability account/,
  );
});

test("names the download after the journal id", () => {
  assert.equal(zfiu6010Filename("abc-123"), "ZFIU6010_Export_abc-123.xlsx");
});
