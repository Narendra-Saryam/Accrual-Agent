import { test } from "node:test";
import assert from "node:assert/strict";

type Service = typeof import("./apInvoiceTest.service");

let servicePromise: Promise<Service> | undefined;

function service(): Promise<Service> {
  if (!servicePromise) {
    // auditService -> db/pool validates DATABASE_URL on import. The pool is
    // lazy and no connection is opened by these calculation/XML tests.
    process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
    servicePromise = import("./apInvoiceTest.service");
  }
  return servicePromise;
}

function basePayload(overrides: Record<string, unknown> = {}) {
  return {
    journalId: "60b708ea-38e1-4b67-9e90-4e975821b3ac",
    companyCode: "EA41",
    supplier: "21000281",
    reference: "JRN-60b708ea",
    documentDate: "2026-11-30",
    postingDate: "2026-12-18",
    currency: "SGD",
    grossAmount: 109,
    headerText: "AP INV TEST 0100000013",
    taxHandling: "gross" as const,
    lines: [
      { glAccount: "63102110", amount: 109, costCenter: "EA41CC01", taxCode: "IJ", text: "Test line" },
    ],
    ...overrides,
  };
}

test("gross handling for IJ backs out 9% tax from the gross amount", async () => {
  const { calculateLines } = await service();
  const calc = calculateLines(basePayload({ grossAmount: 109, lines: [{ glAccount: "63102110", amount: 109, taxCode: "IJ" }] }));
  assert.equal(calc.netAmount, 100);
  assert.equal(calc.taxAmount, 9);
  assert.equal(calc.grossAmount, 109);
  assert.equal(calc.lines[0].netAmount, 100);
  assert.equal(calc.lines[0].taxAmount, 9);
  assert.equal(calc.lines[0].grossAmount, 109);
});

test("gross handling distributes net proportionally across lines and keeps the total exact", async () => {
  const { calculateLines } = await service();
  const calc = calculateLines(basePayload({
    grossAmount: 218,
    lines: [
      { glAccount: "63102110", amount: 100, taxCode: "IJ" },
      { glAccount: "63102120", amount: 68, taxCode: "IJ" },
      { glAccount: "63102130", amount: 50, taxCode: "IJ" },
    ],
  }));
  assert.equal(calc.netAmount, 200);
  assert.equal(calc.taxAmount, 18);
  assert.equal(calc.grossAmount, 218);
  assert.equal(calc.lines.reduce((sum, line) => sum + line.netAmount, 0).toFixed(2), "200.00");
  assert.equal(calc.lines.reduce((sum, line) => sum + line.grossAmount, 0).toFixed(2), "218.00");
});

test("net handling for ID adds 8% tax to the net lines", async () => {
  const { calculateLines } = await service();
  const calc = calculateLines(basePayload({
    grossAmount: 0,
    taxHandling: "net",
    lines: [
      { glAccount: "63102110", amount: 100, taxCode: "ID" },
      { glAccount: "63102120", amount: 50, taxCode: "ID" },
    ],
  }));
  assert.equal(calc.netAmount, 150);
  assert.equal(calc.taxAmount, 12);
  assert.equal(calc.grossAmount, 162);
});

test("IK applies 9% to 50% of the taxable base", async () => {
  const { calculateLines } = await service();
  const calc = calculateLines(basePayload({
    taxHandling: "net",
    lines: [{ glAccount: "63102110", amount: 100, taxCode: "IK" }],
  }));
  assert.equal(calc.netAmount, 100);
  assert.equal(calc.taxAmount, 4.5);
  assert.equal(calc.grossAmount, 104.5);
});

test("IN reverse charge keeps gross equal to net and reports tax informationally", async () => {
  const { calculateLines } = await service();
  const grossCalc = calculateLines(basePayload({
    grossAmount: 100,
    taxHandling: "gross",
    lines: [{ glAccount: "63102110", amount: 100, taxCode: "IN" }],
  }));
  assert.equal(grossCalc.netAmount, 100);
  assert.equal(grossCalc.taxAmount, 9);
  assert.equal(grossCalc.grossAmount, 100);

  const netCalc = calculateLines(basePayload({
    grossAmount: 0,
    taxHandling: "net",
    lines: [{ glAccount: "63102110", amount: 100, taxCode: "IN" }],
  }));
  assert.equal(netCalc.netAmount, 100);
  assert.equal(netCalc.taxAmount, 9);
  assert.equal(netCalc.grossAmount, 100);
});

test("gross handling rejects lines that do not match the invoice gross amount", async () => {
  const { calculateLines } = await service();
  assert.throws(
    () => calculateLines(basePayload({ grossAmount: 109, lines: [{ glAccount: "63102110", amount: 100, taxCode: "IJ" }] })),
    /line amounts total 100\.00.*gross amount is 109\.00/,
  );
});

test("OData supplier invoice payload uses net amounts and the required header fields", async () => {
  const { calculateLines, supplierInvoicePayload } = await service();
  const payload = basePayload();
  const calc = calculateLines(payload as never);
  const body = supplierInvoicePayload(payload as never, calc);
  assert.equal(body.CompanyCode, "EA41");
  assert.equal(body.AccountingDocumentType, "KR");
  assert.equal(body.InvoicingParty, "21000281");
  assert.equal(body.SupplierInvoiceIDByInvcgParty, "JRN-60b708ea");
  assert.equal(body.DocumentDate, `/Date(${Date.UTC(2026, 10, 30)})/`);
  assert.equal(body.PostingDate, `/Date(${Date.UTC(2026, 11, 18)})/`);
  assert.equal(body.DocumentCurrency, "SGD");
  assert.equal(body.InvoiceGrossAmount, "109.00");
  assert.equal(body.DocumentHeaderText, "AP INV TEST 0100000013");
  assert.equal(body.TaxIsCalculatedAutomatically, true);
  assert.equal(body.to_SupplierInvoiceItemGLAcct[0].SupplierInvoiceItem, "1");
  assert.equal(body.to_SupplierInvoiceItemGLAcct[0].GLAccount, "63102110");
  assert.equal(body.to_SupplierInvoiceItemGLAcct[0].DocumentCurrency, "SGD");
  assert.equal(body.to_SupplierInvoiceItemGLAcct[0].SupplierInvoiceItemAmount, "100.00");
  assert.equal(body.to_SupplierInvoiceItemGLAcct[0].DebitCreditCode, "S");
  assert.equal(body.to_SupplierInvoiceItemGLAcct[0].TaxCode, "IJ");
  assert.equal(body.to_SupplierInvoiceItemGLAcct[0].SupplierInvoiceItemText, "Test line");
});

test("extracts exact SAP messages from OData JSON errors, SOAP notes and fault strings", async () => {
  const { extractSapErrorNotes } = await service();
  const odata = JSON.stringify({
    error: {
      code: "CX_SY_CONVERSION_NO_DATE_TIME/ABC",
      message: { lang: "en", value: "Conversion error for property 'DocumentDate' at offset '124'" },
      innererror: { errordetails: [] },
    },
  });
  assert.deepEqual(extractSapErrorNotes(odata), ["Conversion error for property 'DocumentDate' at offset '124'"]);
  assert.deepEqual(
    extractSapErrorNotes("<Log><Note>Posting period 012 2026 is not open</Note></Log>"),
    ["Posting period 012 2026 is not open"],
  );
  assert.deepEqual(
    extractSapErrorNotes("<soap:Fault><faultstring>Vendor 999 not created in company code EA41</faultstring></soap:Fault>"),
    ["Vendor 999 not created in company code EA41"],
  );
});

test("SOAP fallback builds a KR JournalEntryBulkCreateRequest with net expense lines and a negative gross vendor line", async () => {
  const { calculateLines, buildApInvoiceSoapXml } = await service();
  const payload = basePayload();
  const calc = calculateLines(payload as never);
  const xml = buildApInvoiceSoapXml(payload as never, calc);
  assert.match(xml, /<sfin:JournalEntryBulkCreateRequest>/);
  assert.match(xml, /<AccountingDocumentType>KR<\/AccountingDocumentType>/);
  assert.match(xml, /<BusinessTransactionType>RFBU<\/BusinessTransactionType>/);
  assert.match(xml, /<OriginalReferenceDocumentType>BKPFF<\/OriginalReferenceDocumentType>/);
  assert.match(xml, /<DocumentReferenceID>JRN-60b708ea<\/DocumentReferenceID>/);
  assert.match(xml, /<ReversalReason>02<\/ReversalReason>/);
  assert.match(xml, /<CreatedByUser>MARK9-BATCH<\/CreatedByUser>/);
  assert.match(xml, /<Item>[\s\S]*<GLAccount>63102110<\/GLAccount>[\s\S]*<AmountInTransactionCurrency currencyCode="SGD">100\.00<\/AmountInTransactionCurrency>[\s\S]*<DebitCreditCode>S<\/DebitCreditCode>[\s\S]*<Tax><TaxCode>IJ<\/TaxCode><\/Tax>/);
  assert.match(xml, /<CreditorItem>[\s\S]*<ReferenceDocumentItem>1<\/ReferenceDocumentItem>[\s\S]*<Creditor>21000281<\/Creditor>[\s\S]*<AmountInTransactionCurrency currencyCode="SGD">-109\.00<\/AmountInTransactionCurrency>[\s\S]*<DebitCreditCode>H<\/DebitCreditCode>/);
});

test("SOAP fallback truncates header text to SAP's 25 character limit", async () => {
  const { calculateLines, buildApInvoiceSoapXml } = await service();
  const payload = basePayload({ headerText: "THIS HEADER TEXT IS DEFINITELY LONGER THAN 25" });
  const calc = calculateLines(payload as never);
  const xml = buildApInvoiceSoapXml(payload as never, calc);
  assert.match(xml, /<DocumentHeaderText>THIS HEADER TEXT IS DEFIN<\/DocumentHeaderText>/);
});

test("accounting document resolution matches the exact supplier invoice and fiscal year", async () => {
  const { findAccountingDocumentForSupplierInvoice, resolveApAccountingDocument } = await service();
  const entries = [
    {
      AccountingDocument: "1900000027",
      AccountingDocumentType: "KR",
      DocumentReferenceID: "JRN-6D2082AA",
      OriginalReferenceDocument: "84000001242026",
    },
    {
      AccountingDocument: "1900000028",
      AccountingDocumentType: "KR",
      DocumentReferenceID: "JRN-6D2082AA",
      OriginalReferenceDocument: "84000001252026",
    },
  ];
  assert.equal(
    findAccountingDocumentForSupplierInvoice(entries, {
      supplierInvoiceNumber: "8400000124",
      fiscalYear: "2026",
      reference: "JRN-6D2082AA",
      fallback: "8400000124",
    }),
    "1900000027",
  );
  assert.equal(
    findAccountingDocumentForSupplierInvoice(entries, {
      supplierInvoiceNumber: "8400000125",
      fiscalYear: "2026",
      reference: "JRN-6D2082AA",
      fallback: "8400000125",
    }),
    "1900000028",
  );
  const resolved = await resolveApAccountingDocument(
    "EA41",
    "JRN-6D2082AA",
    "8400000125",
    "8400000125",
    "2026",
    async () => entries,
  );
  assert.equal(resolved, "1900000028");
});

test("accounting document resolution falls back to the newest matching reference, not the first duplicate", async () => {
  const { findAccountingDocumentForSupplierInvoice } = await service();
  const entries = [
    { AccountingDocument: "1900000027", AccountingDocumentType: "KR", DocumentReferenceID: "JRN-6D2082AA" },
    { AccountingDocument: "1900000028", AccountingDocumentType: "KR", DocumentReferenceID: "JRN-6D2082AA" },
  ];
  assert.equal(
    findAccountingDocumentForSupplierInvoice(entries, {
      reference: "JRN-6D2082AA",
      fallback: "8400000125",
    }),
    "1900000028",
  );
});

test("duplicate AP invoice posting is blocked once a journal is linked", async () => {
  const { assertTestApInvoiceJournalAllowed, isApInvoiceLinked } = await service();
  const base = {
    id: "6d2082aa-d45c-4e90-9744-3852633bbdf9",
    company_code: "EA41",
    document_number: "0100000008",
    posting_date: "2026-11-30",
    reversal_status: "Scheduled",
    ap_invoice_document_number: null,
    ap_invoice_posted_at: null,
  };
  assert.equal(isApInvoiceLinked(base), false);
  assert.doesNotThrow(() => assertTestApInvoiceJournalAllowed(base));
  assert.throws(
    () => assertTestApInvoiceJournalAllowed({ ...base, ap_invoice_document_number: "1900000027" }),
    /already has an AP invoice \(1900000027\).*prevent duplicates/,
  );
  assert.throws(
    () => assertTestApInvoiceJournalAllowed({ ...base, ap_invoice_posted_at: "2026-12-18T11:44:18.603Z" }),
    /already has an AP invoice/,
  );
});

test("successful test AP post plans immediate Reversal Center linkage", async () => {
  const { calculateLines, planApInvoiceLink } = await service();
  const payload = basePayload();
  const calc = calculateLines(payload as never);
  const plan = planApInvoiceLink(
    {
      id: "6d2082aa-d45c-4e90-9744-3852633bbdf9",
      company_code: "EA41",
      document_number: "0100000008",
      posting_date: "2026-11-30",
      reversal_status: "Scheduled",
      ap_invoice_document_number: null,
      ap_invoice_posted_at: null,
      invoice_number: "2026-SG-I-149",
    },
    "1900000027",
    payload as never,
    calc,
  );
  assert.equal(plan.apInvoiceDocumentNumber, "1900000027");
  assert.equal(plan.companyCode, "EA41");
  assert.equal(plan.fiscalYear, "2026");
  assert.equal(plan.reversalStatus, "Ready to Reverse");
  assert.equal(plan.details.apInvoiceDocument, "1900000027");
  assert.equal(plan.details.originalAccrualDocument, "0100000008");
  assert.equal(plan.details.reference, "JRN-60b708ea");
});

test("supported tax codes expose SG/UAE codes and map company codes to a country", async () => {
  const { supportedTaxCodes, defaultTaxCountry } = await service();
  assert.deepEqual(supportedTaxCodes("SG").map((code) => code.code), ["I0", "ID", "IJ", "IK", "IN", "IS"]);
  assert.deepEqual(supportedTaxCodes("UAE").map((code) => code.code), ["P0", "P1"]);
  assert.equal(supportedTaxCodes().length, 8);
  assert.equal(defaultTaxCountry("EA41"), "SG");
  assert.equal(defaultTaxCountry("EA01"), "SG");
  assert.equal(defaultTaxCountry("AE01"), "UAE");
});
