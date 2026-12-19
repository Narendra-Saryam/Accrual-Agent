import { test } from "node:test";
import assert from "node:assert/strict";
import {
  currentPeriod,
  daysSince,
  defaultReversalReason,
  firstDayOfNextMonth,
  isReversalPeriodDue,
  lastDayOfMonth,
  normalizeDocumentNumber,
  padDocumentNumber,
  periodOf,
  reversalReasonLabel,
  selectApInvoiceCandidate,
} from "./reversalSchedule";

test("lastDayOfMonth handles short months and leap years", () => {
  assert.equal(lastDayOfMonth("2026-11"), "2026-11-30");
  assert.equal(lastDayOfMonth("2028-02"), "2028-02-29");
  assert.equal(lastDayOfMonth("2026-12"), "2026-12-31");
});

test("firstDayOfNextMonth handles year rollover", () => {
  assert.equal(firstDayOfNextMonth("2026-09-30"), "2026-10-01");
  assert.equal(firstDayOfNextMonth("2026-12-31"), "2027-01-01");
});

test("periodOf and currentPeriod return YYYY-MM", () => {
  assert.equal(periodOf("2026-09-30"), "2026-09");
  assert.equal(currentPeriod(new Date("2026-12-16T10:00:00Z")), "2026-12");
});

test("reversal period is due only when it has arrived", () => {
  assert.equal(isReversalPeriodDue("2026-11", "2026-12"), true);
  assert.equal(isReversalPeriodDue("2026-12", "2026-12"), true);
  assert.equal(isReversalPeriodDue("2027-01", "2026-12"), false);
});

test("default reversal reason is 02 unless configured", () => {
  const previous = process.env.DEFAULT_REVERSAL_REASON;
  delete process.env.DEFAULT_REVERSAL_REASON;
  try {
    assert.equal(defaultReversalReason(), "02");
    process.env.DEFAULT_REVERSAL_REASON = "05";
    assert.equal(defaultReversalReason(), "05");
    process.env.DEFAULT_REVERSAL_REASON = "99";
    assert.equal(defaultReversalReason(), "02");
  } finally {
    if (previous === undefined) delete process.env.DEFAULT_REVERSAL_REASON;
    else process.env.DEFAULT_REVERSAL_REASON = previous;
  }
});

test("reversal reason labels and daysSincePosting", () => {
  assert.equal(reversalReasonLabel("02"), "Reversal in closed / next period");
  assert.equal(daysSince("2026-12-10T00:00:00Z", new Date("2026-12-16T00:00:00Z")), 6);
  assert.equal(daysSince(null), null);
});

test("document numbers compare without SAP leading zeros", () => {
  assert.equal(normalizeDocumentNumber("0100000010"), "100000010");
  assert.equal(normalizeDocumentNumber("100000010"), "100000010");
  assert.equal(normalizeDocumentNumber("0000000000"), "0");
  assert.equal(padDocumentNumber("100000010"), "0100000010");
  assert.equal(padDocumentNumber("1900000000"), "1900000000");
});

test("AP invoice matching ignores the accrual document itself and type SA documents", () => {
  const rows = [
    { AccountingDocument: "100000010", AccountingDocumentType: "SA", DocumentReferenceID: "INV100041936" },
    { AccountingDocument: "100000011", AccountingDocumentType: "SA", DocumentReferenceID: "INV100041936" },
    { AccountingDocument: "100000012", AccountingDocumentType: "KR", DocumentReferenceID: "INV100041936" },
  ];
  const match = selectApInvoiceCandidate(rows, "INV100041936", "0100000010");
  assert.equal(match?.AccountingDocument, "100000012");
  assert.equal(selectApInvoiceCandidate(rows.slice(0, 2), "INV100041936", "0100000010"), undefined);
});

test("AP invoice matching compares references case-insensitively", () => {
  const rows = [
    { AccountingDocument: "100000013", AccountingDocumentType: "SA", DocumentReferenceID: "IN26G04376" },
    { AccountingDocument: "1900000025", AccountingDocumentType: "KR", DocumentReferenceID: "JRN-60B708EA" },
  ];
  const match = selectApInvoiceCandidate(
    rows,
    { reference: "JRN-60b708ea", invoiceNumber: "IN26G04376" },
    "0100000013",
  );
  assert.equal(match?.AccountingDocument, "1900000025");
});

test("AP invoice matching prefers the referenced invoice number", () => {
  const rows = [
    { AccountingDocument: "1900000001", AccountingDocumentType: "KR", DocumentReferenceID: "OTHER" },
    { AccountingDocument: "1900000002", AccountingDocumentType: "KR", DocumentReferenceID: "inv-123" },
  ];
  const match = selectApInvoiceCandidate(rows, "INV-123", "0100000000");
  assert.equal(match?.AccountingDocument, "1900000002");
});

test("AP invoice matching falls back to invoice_number when reference is null", () => {
  const rows = [
    { AccountingDocument: "1900000025", AccountingDocumentType: "KR", DocumentReferenceID: "IN26G04376" },
  ];
  const match = selectApInvoiceCandidate(
    rows,
    { reference: null, invoiceNumber: "in26g04376" },
    "0100000013",
  );
  assert.equal(match?.AccountingDocument, "1900000025");
});

test("AP invoice matching ignores documents without a reference", () => {
  const rows = [
    { AccountingDocument: "1900000026", AccountingDocumentType: "KR", DocumentReferenceID: "" },
    { AccountingDocument: "1900000027", AccountingDocumentType: "KR" },
  ];
  const match = selectApInvoiceCandidate(rows, { reference: "JRN-60b708ea", invoiceNumber: "IN26G04376" }, "0100000013");
  assert.equal(match, undefined);
});
