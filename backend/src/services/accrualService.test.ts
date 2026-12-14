import assert from "node:assert/strict";
import { test } from "node:test";

test("groups validation lines by company, vendor, and invoice and aggregates eligibility", async () => {
  process.env.DATABASE_URL = "postgresql://localhost/accrual_agent_test";
  const { groupValidationLines } = await import("./accrualService");
  const line = (overrides: Partial<Parameters<typeof groupValidationLines>[0][number]> = {}) => ({
    id: "line-1",
    invoiceNumber: "INV-1",
    vendorName: "Example Vendor",
    companyCode: "EA01",
    vendorNumber: "V-1",
    amount: 10,
    currency: "SGD",
    status: "Pending approval",
    awaitingConfirmation: false,
    confirmationRequired: false,
    eligible: true,
    reason: null,
    ...overrides,
  });

  const grouped = groupValidationLines([
    line({ id: "line-1" }),
    line({ id: "line-2", eligible: false, reason: "Missing cost center." }),
    line({ id: "line-3", vendorNumber: "V-2", reason: null }),
    line({ id: "line-4", companyCode: "EA02", reason: null }),
  ]);

  assert.equal(grouped.length, 3);
  assert.deepEqual(grouped[0], {
    companyCode: "EA01",
    vendorNumber: "V-1",
    invoiceNumber: "INV-1",
    eligible: false,
    reason: "Missing cost center.",
    lines: [line({ id: "line-1" }), line({ id: "line-2", eligible: false, reason: "Missing cost center." })],
  });
  assert.equal(grouped[1].eligible, true);
  assert.equal(grouped[2].eligible, true);
});
