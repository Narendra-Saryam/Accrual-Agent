import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSoapXml } from "./SapSoapMapper";

const baseLine = {
  invoice_number: "SG18S150164811",
  invoice_date: "2026-05-08",
  company_code: "EA01",
  currency: "SGD",
  amount: 46400,
  gl_account: "22301110",
  tax_code: "IJ",
  gl_account_description: "EXPENSES RECOVERY",
  costCenter: "EA01CC01",
};

function withoutDefaultCostCenter<T>(run: () => T): T {
  const previous = process.env.DEFAULT_COST_CENTER;
  delete process.env.DEFAULT_COST_CENTER;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.DEFAULT_COST_CENTER;
    else process.env.DEFAULT_COST_CENTER = previous;
  }
}

test("single shape produces a JournalEntryCreateRequest root", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single");
  assert.match(xml, /<sfin:JournalEntryCreateRequest>/);
  assert.doesNotMatch(xml, /JournalEntryBulkCreateRequest/);
  assert.match(xml, /<CompanyCode>EA01<\/CompanyCode>/);
  assert.match(xml, /<PostingDate>\d{4}-\d{2}-\d{2}<\/PostingDate>/);
});

test("bulk shape wraps one JournalEntryCreateRequest", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "bulk");
  assert.match(xml, /<sfin:JournalEntryBulkCreateRequest>/);
  assert.match(xml, /<JournalEntryCreateRequest>[\s\S]*<JournalEntry>/);
});

test("uses the cost center uploaded with the invoice row", () => {
  withoutDefaultCostCenter(() => {
    const xml = generateSoapXml("journal-1", [baseLine], "single");
    assert.equal([...xml.matchAll(/<CostCenter>([^<]+)<\/CostCenter>/g)].map((m) => m[1]).join(","), "EA01CC01,EA01CC01");
  });
});

test("per-line cost centers are preserved", () => {
  withoutDefaultCostCenter(() => {
    const xml = generateSoapXml("journal-1", [baseLine, { ...baseLine, invoice_number: "INV-2", costCenter: "EA01CC02" }], "single");
    assert.equal([...xml.matchAll(/<CostCenter>([^<]+)<\/CostCenter>/g)].map((m) => m[1]).join(","), "EA01CC01,EA01CC02,EA01CC01");
  });
});

test("falls back to DEFAULT_COST_CENTER when the row has none", () => {
  process.env.DEFAULT_COST_CENTER = "EA01OFLLLL";
  try {
    const xml = generateSoapXml("journal-1", [{ ...baseLine, costCenter: null }], "single");
    assert.equal([...xml.matchAll(/<CostCenter>([^<]+)<\/CostCenter>/g)].map((m) => m[1]).join(","), "EA01OFLLLL,EA01OFLLLL");
  } finally {
    delete process.env.DEFAULT_COST_CENTER;
  }
});

test("fails clearly when neither the row nor the environment has a cost center", () => {
  withoutDefaultCostCenter(() => {
    assert.throws(
      () => generateSoapXml("journal-1", [{ ...baseLine, costCenter: undefined }], "single"),
      /SG18S150164811.*has no cost center/,
    );
  });
});

test("signs amounts to match the debit/credit code and balances the entry", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single");
  const amounts = [...xml.matchAll(/<AmountInTransactionCurrency[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(amounts, ["46400.00", "-46400.00"]);
  assert.match(
    xml,
    /<GLAccount>31104100<\/GLAccount>\s*<AmountInTransactionCurrency[^>]*>-46400.00<\/AmountInTransactionCurrency>\s*<DebitCreditCode>H<\/DebitCreditCode>/,
  );
});

test("negative invoice amounts become credit items with a positive debit balance line", () => {
  const xml = generateSoapXml("journal-1", [{ ...baseLine, amount: -100 }], "single");
  assert.match(xml, /<AmountInTransactionCurrency[^>]*>-100.00<\/AmountInTransactionCurrency>\s*<DebitCreditCode>H<\/DebitCreditCode>/);
  assert.match(
    xml,
    /<GLAccount>31104100<\/GLAccount>[\s\S]*<AmountInTransactionCurrency[^>]*>100.00<\/AmountInTransactionCurrency>\s*<DebitCreditCode>S<\/DebitCreditCode>/,
  );
});

test("every amount sign agrees with its debit/credit code", () => {
  const xml = generateSoapXml("journal-1", [baseLine, { ...baseLine, invoice_number: "INV-2", amount: -25.5 }], "single");
  const items = [...xml.matchAll(/<AmountInTransactionCurrency[^>]*>([^<]+)<\/AmountInTransactionCurrency>\s*<DebitCreditCode>([SH])<\/DebitCreditCode>/g)];
  assert.ok(items.length >= 3);
  for (const [, amount, code] of items) {
    if (code === "S") assert.ok(Number(amount) >= 0, `S item has amount ${amount}`);
    else assert.ok(Number(amount) <= 0, `H item has amount ${amount}`);
  }
});

test("JournalEntry elements follow the WSDL sequence", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single");
  const order = [
    "<OriginalReferenceDocumentType>",
    "<BusinessTransactionType>",
    "<AccountingDocumentType>",
    "<DocumentReferenceID>",
    "<DocumentHeaderText>",
    "<ReversalReason>",
    "<ReversalDate>",
    "<CreatedByUser>",
    "<CompanyCode>",
    "<DocumentDate>",
    "<PostingDate>",
    "<Item>",
  ].map((tag) => xml.indexOf(tag));
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(order[i] > order[i - 1], `expected ${i} to come after ${i - 1}`);
  }
});

test("Item elements follow the WSDL sequence", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single");
  const firstItem = xml.slice(xml.indexOf("<Item>"), xml.indexOf("</Item>"));
  const order = [
    "<GLAccount>",
    "<AmountInTransactionCurrency",
    "<DebitCreditCode>",
    "<DocumentItemText>",
    "<AccountAssignment>",
    "<CostCenter>",
  ].map((tag) => firstItem.indexOf(tag));
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(order[i] > order[i - 1], `expected ${i} to come after ${i - 1}`);
  }
});

test("omits tax codes by default so SAP does not demand a tax statement line", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single");
  assert.doesNotMatch(xml, /<Tax>/);
  assert.doesNotMatch(xml, /<TaxCode>/);
});

test("SAP_INCLUDE_TAX_CODE re-enables the Tax structure in the WSDL position", () => {
  process.env.SAP_INCLUDE_TAX_CODE = "true";
  try {
    const xml = generateSoapXml("journal-1", [baseLine], "single");
    const firstItem = xml.slice(xml.indexOf("<Item>"), xml.indexOf("</Item>"));
    assert.match(firstItem, /<DocumentItemText>[\s\S]*<\/DocumentItemText>\s*<Tax><TaxCode>IJ<\/TaxCode><\/Tax>\s*<AccountAssignment>/);
  } finally {
    delete process.env.SAP_INCLUDE_TAX_CODE;
  }
});

test("posts into the last day of the journal period and sends a placeholder reversal date", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single", { period: "2026-11" });
  assert.match(xml, /<PostingDate>2026-11-30<\/PostingDate>/);
  // FR-55 B2: SAP must not auto-reverse; the app reverses when the AP invoice appears.
  assert.match(xml, /<ReversalDate>2099-12-31<\/ReversalDate>/);
  assert.match(xml, /<ReversalReason>02<\/ReversalReason>/);
});

test("reversal reason can be configured per journal", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single", { period: "2026-11", reversalReason: "05" });
  assert.match(xml, /<ReversalReason>05<\/ReversalReason>/);
  assert.match(xml, /<ReversalDate>2099-12-31<\/ReversalDate>/);
});

test("period posting dates handle short months and year rollover", () => {
  const leap = generateSoapXml("journal-1", [baseLine], "single", { period: "2028-02" });
  assert.match(leap, /<PostingDate>2028-02-29<\/PostingDate>/);
  assert.match(leap, /<ReversalDate>2099-12-31<\/ReversalDate>/);
  const december = generateSoapXml("journal-1", [baseLine], "single", { period: "2026-12" });
  assert.match(december, /<PostingDate>2026-12-31<\/PostingDate>/);
  assert.match(december, /<ReversalDate>2099-12-31<\/ReversalDate>/);
});

test("rejects a malformed journal period", () => {
  assert.throws(
    () => generateSoapXml("journal-1", [baseLine], "single", { period: "November 2026" }),
    /must be in YYYY-MM format/,
  );
});

test("falls back to today when no period is supplied", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single");
  const todayIso = new Date().toISOString().slice(0, 10);
  assert.match(xml, new RegExp(`<PostingDate>${todayIso}</PostingDate>`));
});

test("the balancing line carries no tax details", () => {
  const xml = generateSoapXml("journal-1", [baseLine], "single");
  const balancingItem = xml.slice(xml.lastIndexOf("<Item>"));
  assert.doesNotMatch(balancingItem, /<Tax>/);
  assert.doesNotMatch(balancingItem, /<TaxCode>/);
});
