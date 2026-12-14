import { test } from "node:test";
import assert from "node:assert/strict";
import { extractAccountingDocument, extractSapNote } from "./sapResponse";

const failureXml = `<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/">
  <soap-env:Body>
    <n0:JournalEntryBulkCreateConfirmation>
      <JournalEntryCreateConfirmation>
        <JournalEntryCreateConfirmation>
          <AccountingDocument>0000000000</AccountingDocument>
          <CompanyCode>EA38</CompanyCode>
          <FiscalYear>2026</FiscalYear>
        </JournalEntryCreateConfirmation>
        <Log>
          <MaximumLogItemSeverityCode>3</MaximumLogItemSeverityCode>
          <Item>
            <SeverityCode>3</SeverityCode>
            <Note>Error in document: BKPFF $ DEVCLNT500</Note>
          </Item>
          <Item>
            <SeverityCode>3</SeverityCode>
            <Note>Posting period 011 2026 is not open for variant EA38 and account category +</Note>
          </Item>
        </Log>
      </JournalEntryCreateConfirmation>
      <Log/>
    </n0:JournalEntryBulkCreateConfirmation>
  </soap-env:Body>
</soap-env:Envelope>`;

test("prefers the specific SAP note over the generic document error", () => {
  assert.equal(
    extractSapNote(failureXml),
    "Posting period 011 2026 is not open for variant EA38 and account category +",
  );
});

test("keeps every specific note and de-duplicates repeats", () => {
  const xml = `<Log><Item><Note>First reason</Note></Item><Item><Note>First reason</Note></Item><Item><Note>Second reason</Note></Item></Log>`;
  assert.equal(extractSapNote(xml), "First reason | Second reason");
});

test("falls back to the generic note when it is the only one", () => {
  const xml = `<Log><Item><Note>Error in document: BKPFF $ DEVCLNT500</Note></Item></Log>`;
  assert.equal(extractSapNote(xml), "Error in document: BKPFF $ DEVCLNT500");
});

test("returns the success note from a posted document", () => {
  const xml = `<Log><Item><Note>Document posted successfully: BKPFF 0100000000EA012026 DEVCLNT500</Note></Item></Log>`;
  assert.equal(extractSapNote(xml), "Document posted successfully: BKPFF 0100000000EA012026 DEVCLNT500");
});

test("decodes XML entities in notes", () => {
  const xml = `<Log><Item><Note>Value &amp; period &lt;open&gt;</Note></Item></Log>`;
  assert.equal(extractSapNote(xml), "Value & period <open>");
});

test("reads the accounting document number", () => {
  assert.equal(extractAccountingDocument(failureXml), "0000000000");
  assert.equal(extractAccountingDocument("<AccountingDocument>0100000000</AccountingDocument>"), "0100000000");
  assert.equal(extractAccountingDocument("<NoDocument/>"), null);
});
