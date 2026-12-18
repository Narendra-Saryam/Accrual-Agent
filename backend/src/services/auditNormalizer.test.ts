import assert from "node:assert/strict";
import test from "node:test";
import { humanizeKey, normalizeAuditEntry, sortAuditEntriesNewestFirst } from "./auditNormalizer";

test("normalizes a journal created entry with a total amount", () => {
  const entry = normalizeAuditEntry({
    id: "audit-1",
    user_name: "Finance User",
    action: "Journal created",
    record_type: "journal",
    record_id: "c9f685f9-1234-5678-9abc-def012345678",
    details: { total: 4453.456 },
    created_at: "2026-12-14T08:31:22.000Z",
  });

  assert.equal(entry.stage, "created");
  assert.equal(entry.actionLabel, "Journal created");
  assert.equal(entry.user, "Finance User");
  assert.equal(entry.record, "journal");
  assert.deepEqual(entry.readableDetails, [
    { label: "Total amount", value: "SGD 4453.46", type: "amount" },
  ]);
  assert.equal(entry.rawResponse, undefined);
});

test("normalizes a posted entry, extracts the raw SAP response and success message", () => {
  const entry = normalizeAuditEntry({
    id: "audit-2",
    user_name: "Finance Approver",
    action: "Journal posted to SAP",
    record_type: "journal",
    record_id: "journal-2",
    details: {
      documentNumber: "0100000001",
      sapMessage: "Document posted successfully: BKPFF",
      sapResponse: "<xml>response</xml>",
    },
    created_at: "2026-12-14T08:31:33.000Z",
  });

  assert.equal(entry.stage, "posted");
  assert.equal(entry.rawResponse, "<xml>response</xml>");
  assert.deepEqual(entry.readableDetails, [
    { label: "SAP Document", value: "0100000001", type: "badge" },
    { label: "SAP Message", value: "Document posted successfully: BKPFF", type: "success" },
  ]);
});

test("marks SAP error messages as errors", () => {
  const entry = normalizeAuditEntry({
    id: "audit-3",
    action: "Journal posted to SAP",
    record_type: "journal",
    record_id: "journal-3",
    details: { sapMessage: "Posting failed: period is not open" },
    created_at: "2026-12-14T08:31:33.000Z",
  });

  assert.deepEqual(entry.readableDetails, [
    { label: "SAP Message", value: "Posting failed: period is not open", type: "error" },
  ]);
});

test("maps AI predictions and humanizes unknown primitive keys", () => {
  const entry = normalizeAuditEntry({
    id: "audit-4",
    user_name: "SAP AI Core",
    action: "AI prediction generated",
    record_type: "ai_prediction",
    record_id: "prediction-1",
    details: {
      invoiceLineId: "ae976520-1234-5678-9abc-def012345678",
      predictedAmount: 1171.77,
      confidence: 95,
      modelName: "gpt-4o",
      reviewed: true,
    },
    created_at: "2026-12-14T08:31:12.000Z",
  });

  assert.equal(entry.stage, "ai");
  assert.equal(entry.actionLabel, "AI prediction generated");
  assert.deepEqual(entry.readableDetails, [
    { label: "Invoice line", value: "ae976520…", type: "text" },
    { label: "Predicted amount", value: "SGD 1171.77", type: "amount" },
    { label: "Confidence", value: "95%", type: "badge" },
    { label: "Model name", value: "gpt-4o", type: "text" },
    { label: "Reviewed", value: "true", type: "text" },
  ]);
});

test("keeps unknown actions as other and uses the original label", () => {
  const entry = normalizeAuditEntry({
    id: "audit-5",
    action: "Evidence verified",
    record_type: "journal",
    record_id: "journal-5",
    details: { reference: "EVID-1" },
    created_at: "2026-12-14T08:31:40.000Z",
  });

  assert.equal(entry.stage, "other");
  assert.equal(entry.actionLabel, "Evidence verified");
  assert.deepEqual(entry.readableDetails, [
    { label: "Reference", value: "EVID-1", type: "text" },
  ]);
});

test("parses JSON string details and falls back to raw text", () => {
  const parsed = normalizeAuditEntry({
    id: "audit-6",
    action: "Journal approved",
    record_type: "journal",
    record_id: "journal-6",
    details: '{"comment":"Approved by Finance"}',
    created_at: "2026-12-14T08:31:29.000Z",
  });
  assert.deepEqual(parsed.readableDetails, [
    { label: "Finance decision", value: "Approved by Finance", type: "text" },
  ]);

  const fallback = normalizeAuditEntry({
    id: "audit-7",
    action: "Journal created",
    record_type: "journal",
    record_id: "journal-7",
    details: "not json",
    created_at: "2026-12-14T08:31:22.000Z",
  });
  assert.deepEqual(fallback.details, { raw: "not json" });
  assert.deepEqual(fallback.readableDetails, [
    { label: "Raw", value: "not json", type: "text" },
  ]);
});

test("maps error details and reverses actions", () => {
  const entry = normalizeAuditEntry({
    id: "audit-8",
    action: "Journal reversed",
    record_type: "journal",
    record_id: "journal-8",
    details: { reversalPeriod: "2026-12", sapError: "Reversal document missing" },
    created_at: "2026-12-14T08:31:45.000Z",
  });

  assert.equal(entry.stage, "reversed");
  assert.equal(entry.actionLabel, "Journal reversed");
  assert.deepEqual(entry.readableDetails, [
    { label: "Reversal period", value: "2026-12", type: "text" },
    { label: "Error", value: "Reversal document missing", type: "error" },
  ]);
});

test("humanizes snake_case and camelCase keys", () => {
  assert.equal(humanizeKey("invoiceNumber"), "Invoice number");
  assert.equal(humanizeKey("actual_amount"), "Actual amount");
  assert.equal(humanizeKey("SAP_document"), "Sap document");
});

test("sorts normalized entries newest first", () => {
  const older = normalizeAuditEntry({
    id: "older",
    action: "Journal created",
    created_at: "2026-12-14T08:01:00.000Z",
  });
  const newer = normalizeAuditEntry({
    id: "newer",
    action: "Journal approved",
    created_at: "2026-12-14T09:01:00.000Z",
  });

  assert.deepEqual(
    sortAuditEntriesNewestFirst([older, newer]).map((entry) => entry.id),
    ["newer", "older"],
  );
});

test("maps AP invoice detection and SAP reversal actions to their lifecycle stages", () => {
  const detected = normalizeAuditEntry({
    id: "audit-9",
    action: "AP invoice detected",
    record_type: "journal",
    record_id: "journal-9",
    details: { apInvoiceDocumentNumber: "5100000001", reversalDate: "2026-10-01", reversalReason: "02" },
    created_at: "2026-12-14T08:40:00.000Z",
  });
  assert.equal(detected.stage, "ap_detected");
  assert.equal(detected.actionLabel, "AP invoice detected");
  assert.deepEqual(detected.readableDetails, [
    { label: "AP Invoice Doc", value: "5100000001", type: "badge" },
    { label: "Reversal Date", value: "2026-10-01", type: "text" },
    { label: "Reversal Reason", value: "02 — Reversal in closed / next period", type: "text" },
  ]);

  const reversed = normalizeAuditEntry({
    id: "audit-10",
    action: "Journal reversed in SAP",
    record_type: "journal",
    record_id: "journal-9",
    details: { reversalDocumentNumber: "5200000002", originalAccrualDocument: "0100000008" },
    created_at: "2026-12-14T08:45:00.000Z",
  });
  assert.equal(reversed.stage, "reversed");
  assert.equal(reversed.actionLabel, "Journal reversed in SAP");
  assert.deepEqual(reversed.readableDetails, [
    { label: "Reversal Doc", value: "5200000002", type: "badge" },
    { label: "Original Accrual", value: "0100000008", type: "badge" },
  ]);

  const failed = normalizeAuditEntry({
    id: "audit-11",
    action: "Reversal failed",
    record_type: "journal",
    record_id: "journal-9",
    details: { errors: ["Posting period is closed"] },
    created_at: "2026-12-14T08:50:00.000Z",
  });
  assert.equal(failed.stage, "reversal_error");
  assert.equal(failed.actionLabel, "Reversal failed");
  assert.deepEqual(failed.readableDetails, [
    { label: "SAP Errors", value: "Posting period is closed", type: "error" },
  ]);
});
