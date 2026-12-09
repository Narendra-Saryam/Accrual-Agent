import assert from "node:assert/strict";
import test from "node:test";
import {
  amountForContractPeriod,
  contractAmountFromSchedule,
  contractDatesFromMaterialText,
  contractMonthCount,
  has101GoodsReceipt,
  identifyServiceType,
  shouldEvaluateContractPeriod,
} from "./termContractRules";

test("uses a supplied Anacle month amount instead of spreading the contract total", () => {
  const result = amountForContractPeriod(
    "2026-09",
    "2025-06-01",
    "2027-12-31",
    new Map([["2026-09", 58114]]),
    1,
  );
  assert.deepEqual(result, { amount: 58114, method: "Anacle monthly schedule", confidence: 95 });
});

test("spreads the agreed amount over inclusive contract calendar months only without a schedule", () => {
  assert.equal(contractMonthCount("2025-06-01", "2027-12-31"), 31);
  assert.equal(
    amountForContractPeriod("2026-09", "2025-06-01", "2027-12-31", new Map(), 1000)?.amount,
    32.26,
  );
  assert.equal(amountForContractPeriod("2028-01", "2025-06-01", "2027-12-31", new Map(), 1000), null);
});

test("does not fill a missing month in a variable Anacle schedule from the total", () => {
  assert.equal(
    amountForContractPeriod("2026-09", "2025-06-01", "2027-12-31", new Map([["2026-08", 58114]]), 1000),
    null,
  );
});

test("derives the Anacle contract amount from a complete monthly budget schedule", () => {
  const budget = new Map<string, number>();
  const bands: [string, string, number][] = [
    ["2025-06", "2025-12", 55468],
    ["2026-01", "2026-12", 58114],
    ["2027-01", "2027-12", 60760],
  ];
  for (const [start, end, amount] of bands) {
    let year = Number(start.slice(0, 4));
    let month = Number(start.slice(5, 7));
    const endYear = Number(end.slice(0, 4));
    const endMonth = Number(end.slice(5, 7));
    while (year < endYear || (year === endYear && month <= endMonth)) {
      budget.set(`${year}-${String(month).padStart(2, "0")}`, amount);
      month += 1;
      if (month === 13) { month = 1; year += 1; }
    }
  }
  assert.equal(contractAmountFromSchedule("2025-06-01", "2027-12-31", budget), 1814764);
  budget.delete("2026-09");
  assert.equal(contractAmountFromSchedule("2025-06-01", "2027-12-31", budget), null);
});

test("only movement type 101 posted in the selected month is a GRN for that month", () => {
  const history = [
    { postingDate: "2026-09-30", movementType: "101" },
    { postingDate: "2026-10-01", movementType: "101" },
    { postingDate: "2026-09-15", movementType: "102" },
  ];
  assert.equal(has101GoodsReceipt(history, "2026-09"), true);
  assert.equal(has101GoodsReceipt(history, "2026-10"), true);
  assert.equal(has101GoodsReceipt(history, "2026-11"), false);
});

test("allows a later-period GRN to trigger reversal evaluation after contract expiry", () => {
  assert.equal(shouldEvaluateContractPeriod("2028-01", "2025-06-01", "2027-12-31", [
    { postingDate: "2028-01-03", movementType: "101" },
  ]), true);
  assert.equal(shouldEvaluateContractPeriod("2028-01", "2025-06-01", "2027-12-31", []), false);
});

test("reads contract dates from SAP material text and classifies supported service descriptions", () => {
  assert.deepEqual(
    contractDatesFromMaterialText("Outsource Security Services, contract period 1 Jun 2025 - 31 Dec 2027"),
    { startDate: "2025-06-01", endDate: "2027-12-31" },
  );
  assert.equal(identifyServiceType("Outsource Security Services"), "Security Services");
  assert.equal(identifyServiceType("Cleaning and maintenance", "Facilities"), "Facilities");
});
