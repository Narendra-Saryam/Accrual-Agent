import type { HttpDestination } from "@sap-cloud-sdk/connectivity";
import { getDestination } from "@sap-cloud-sdk/connectivity";
import { executeHttpRequest } from "@sap-cloud-sdk/http-client";
import type { Response } from "express";

const destinationName = "S4-API";
const destinationUrlOverride = process.env.SAP_S4_URL?.trim();

let resolvedDestination: Promise<HttpDestination> | undefined;

export async function sapDestination(): Promise<HttpDestination | { destinationName: string }> {
  if (!destinationUrlOverride) {
    return { destinationName };
  }
  if (!resolvedDestination) {
    resolvedDestination = (async () => {
      const destination = await getDestination({ destinationName });
      if (!destination) {
        throw new Error(`Destination ${destinationName} was not found.`);
      }
      return {
        name: destination.name,
        url: destinationUrlOverride,
        authentication: destination.authentication,
        username: destination.username,
        password: destination.password,
        proxyType: "Internet",
        isTrustingAllCertificates: destination.isTrustingAllCertificates,
      };
    })();
  }
  try {
    return await resolvedDestination;
  } catch (error) {
    resolvedDestination = undefined;
    throw error;
  }
}

export const singleJournalWsdlPath =
  "/sap/bc/srt/wsdl/flv_10002A111AD1/srvc_url/sap/bc/srt/xip/sap/journalentrycreaterequestconfi/500/zsne_journalentrycreaterequestco/zbne_journalentrycreaterequestco?sap-client=500";
export const bulkJournalWsdlPath =
  "/sap/bc/srt/wsdl/flv_10002A111AD1/srvc_url/sap/bc/srt/xip/sap/journalentrybulkcreationreques/500/zsne_journalentrybulkcreationreq/zbne_journalentrybulkcreationrequest_in?sap-client=500";

export const singleJournalPostPath =
  "/sap/bc/srt/xip/sap/journalentrycreaterequestconfi/500/zsne_journalentrycreaterequestco/zbne_journalentrycreaterequestco?sap-client=500";
export const bulkJournalPostPath =
  "/sap/bc/srt/xip/sap/journalentrybulkcreationreques/500/zsne_journalentrybulkcreationreq/zbne_journalentrybulkcreationrequest_in?sap-client=500";
export const journalItemsODataPath =
  "/sap/opu/odata/sap/UI_JOURNALENTRY_MANAGE/C_ManageJournalEntryItemTP";
export const journalLedgerViewODataPath =
  "/sap/opu/odata/sap/UI_JOURNALENTRY_MANAGE/C_ManageJournalEntryLedgerView";
export const journalEntryItemBasicPath =
  "/sap/opu/odata/sap/API_JOURNALENTRYITEMBASIC_SRV/A_JournalEntryItemBasic";
export const journalEntriesODataPath =
  "/sap/opu/odata/sap/UI_JOURNALENTRY_MANAGE/C_ManageJournalEntryTP";
export const glItemsODataPath = "/sap/opu/odata/sap/API_GLACCOUNTLINEITEM_SRV/A_GLAccountLineItem";

export const singleJournalSoapAction =
  '"http://sap.com/xi/SAPSCORE/SFIN/JournalEntryCreateRequestConfirmation_In/JournalEntryCreateRequestConfirmation_InRequest"';
export const bulkJournalSoapAction =
  '"http://sap.com/xi/SAPSCORE/SFIN/JournalEntryBulkCreationRequest_In/JournalEntryBulkCreationRequest_InRequest"';

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The SAP request failed.";
}

export function bodyToString(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export type SapErrorResponse = {
  status?: number;
  data?: unknown;
  headers?: Record<string, string>;
};

export function sendSapError(res: Response, error: unknown): void {
  const response = (error as { response?: SapErrorResponse }).response;
  if (response) {
    const contentType = response.headers?.["content-type"] ?? "text/plain; charset=utf-8";
    res.status(response.status && response.status >= 400 ? response.status : 502);
    res.setHeader("Content-Type", contentType);
    res.send(bodyToString(response.data));
    return;
  }
  res.status(500).json({ error: errorMessage(error) });
}

export async function fetchWsdl(path: string): Promise<string> {
  const response = await executeHttpRequest(
    await sapDestination(),
    { method: "GET", url: path, responseType: "text" },
  );
  return bodyToString(response.data);
}

export async function postSoap(path: string, soapAction: string, xmlPayload: string): Promise<string> {
  const response = await executeHttpRequest(
    await sapDestination(),
    {
      method: "POST",
      url: path,
      data: xmlPayload,
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: soapAction,
      },
      responseType: "text",
    },
    { fetchCsrfToken: false },
  );
  return bodyToString(response.data);
}

export async function requestOData(url: string): Promise<string> {
  const response = await executeHttpRequest(
    await sapDestination(),
    {
      method: "GET",
      url,
      headers: { Accept: "application/json" },
      responseType: "text",
    },
  );
  return bodyToString(response.data);
}

function odataFilter(conditions: string[]): string {
  return encodeURIComponent(conditions.join(" and "));
}

function odataLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function fetchOData(
  path: string,
  documentNumber: string,
  companyCode?: string,
  fiscalYear?: string,
): Promise<string> {
  const conditions = [`AccountingDocument eq ${odataLiteral(documentNumber)}`];
  if (companyCode) conditions.push(`CompanyCode eq ${odataLiteral(companyCode)}`);
  if (fiscalYear) conditions.push(`FiscalYear eq ${odataLiteral(fiscalYear)}`);
  return requestOData(`${path}?$filter=${odataFilter(conditions)}`);
}

/**
 * Reads the journal-entry items of one accounting document.
 *
 * `C_ManageJournalEntryItemTP` has a four-part key
 * (CompanyCode, FiscalYear, AccountingDocument, AccountingDocumentItem), so a
 * key predicate without the line item is rejected by SAP with
 * "The request URI contains an invalid key predicate." Filtering the entity set
 * returns every line item of the document and only needs the header fields.
 */
export async function fetchJournalItems(companyCode: string, fiscalYear: string, documentNumber: string): Promise<string> {
  const conditions = [
    `CompanyCode eq ${odataLiteral(companyCode)}`,
    `FiscalYear eq ${odataLiteral(fiscalYear)}`,
    `AccountingDocument eq ${odataLiteral(documentNumber)}`,
  ];
  return requestOData(`${journalItemsODataPath}?$filter=${odataFilter(conditions)}`);
}

/**
 * Reads the G/L line items of one accounting document.
 *
 * DEV does not expose `API_GLACCOUNTLINEITEM_SRV` (it answers 403 "No service
 * found"), so fall back to the ledger view of the Manage Journal Entries
 * service, which returns the same document's ledger lines.
 */
export async function fetchGlItems(documentNumber: string, companyCode?: string, fiscalYear?: string): Promise<string> {
  try {
    return await fetchOData(glItemsODataPath, documentNumber, companyCode, fiscalYear);
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    if (status !== 403 && status !== 404) throw error;
    return fetchOData(journalLedgerViewODataPath, documentNumber, companyCode, fiscalYear);
  }
}

function odataStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } }).response?.status;
}

/** Normalizes an OData V2/V4 JSON payload into a plain array of records. */
export function parseODataRows(raw: string): Record<string, unknown>[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return [];
    const payload = parsed as { d?: unknown; value?: unknown };
    let value: unknown = payload.value ?? payload.d;
    if (payload.d && typeof payload.d === "object" && "results" in payload.d) {
      value = (payload.d as { results?: unknown }).results;
    }
    if (value === undefined) value = parsed;
    if (Array.isArray(value)) return value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object");
    return value && typeof value === "object" ? [value as Record<string, unknown>] : [];
  } catch {
    return [];
  }
}

/**
 * FR-55 A (1.0.10): fetch recent accounting document headers for a company.
 *
 * `DocumentReferenceID` is a header field on Manage Journal Entries
 * (`C_ManageJournalEntryTP`). SAP's OData filter on that field is
 * case-sensitive, so we only filter by company and posting date and compare
 * the reference in Node instead.
 */
export async function fetchRecentJournalEntries(
  companyCode: string,
  days = 90,
  now: Date = new Date(),
): Promise<Record<string, unknown>[]> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const conditions = [
    `CompanyCode eq ${odataLiteral(companyCode)}`,
    `PostingDate ge datetime'${since}T00:00:00'`,
  ];
  const pageSize = 500;
  const rows: Record<string, unknown>[] = [];
  for (let skip = 0; skip < 5000; skip += pageSize) {
    const query = [
      `$filter=${odataFilter(conditions)}`,
      "$select=AccountingDocument,CompanyCode,FiscalYear,PostingDate,DocumentReferenceID,AccountingDocumentType,OriginalReferenceDocument",
      `$orderby=${encodeURIComponent("PostingDate desc")}`,
      `$top=${pageSize}`,
      `$skip=${skip}`,
      "$format=json",
    ].join("&");
    const page = parseODataRows(await requestOData(`${journalEntriesODataPath}?${query}`));
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

function odataDocumentKey(documentNumber: string): string {
  const trimmed = documentNumber.trim();
  return /^\d+$/.test(trimmed) ? trimmed.replace(/^0+/, "") || "0" : trimmed;
}

function odataDateToIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /\/Date\((-?\d+)(?:[+-]\d+)?\)\//.exec(value);
  if (match) return new Date(Number(match[1])).toISOString().slice(0, 10);
  const datePart = value.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : null;
}

function isoDateToODataDate(isoDate: string): string {
  const time = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(time)) throw new Error(`Invalid planned reversal date: ${isoDate}`);
  return `/Date(${time})/`;
}

/**
 * Reads the header fields of one accounting document needed before reversing.
 * SAP OData returns document numbers without leading zeros, so the key is
 * normalized before filtering.
 */
export async function fetchJournalEntryHeader(
  companyCode: string,
  fiscalYear: string,
  documentNumber: string,
): Promise<Record<string, unknown> | undefined> {
  const conditions = [
    `CompanyCode eq ${odataLiteral(companyCode)}`,
    `FiscalYear eq ${odataLiteral(fiscalYear)}`,
    `AccountingDocument eq ${odataLiteral(odataDocumentKey(documentNumber))}`,
  ];
  const query = [
    `$filter=${odataFilter(conditions)}`,
    "$select=AccountingDocument,PlannedReversalDate,IsReversal,IsReversed,AccountingDocumentIsReversible",
    "$top=1",
    "$format=json",
  ].join("&");
  const rows = parseODataRows(await requestOData(`${journalEntriesODataPath}?${query}`));
  return rows[0];
}

/**
 * 1.0.10: documents posted with a far-future planned reversal date (1.0.9)
 * cannot be reversed manually: SAP rejects FB08/SOAP with F5 603 "Document is
 * marked for reversal on ...". Move the planned reversal date to the manual
 * reversal posting date so SAP accepts the reversal and clears the flag.
 */
export async function alignPlannedReversalDate(
  companyCode: string,
  fiscalYear: string,
  documentNumber: string,
  postingDate: string,
): Promise<{ aligned: boolean; previous: string | null }> {
  const header = await fetchJournalEntryHeader(companyCode, fiscalYear, documentNumber);
  const previous = odataDateToIsoDate(header?.PlannedReversalDate);
  if (!previous || previous === postingDate) return { aligned: false, previous };
  const key = [
    `CompanyCode=${odataLiteral(companyCode)}`,
    `FiscalYear=${odataLiteral(fiscalYear)}`,
    `AccountingDocument=${odataLiteral(odataDocumentKey(documentNumber))}`,
  ].join(",");
  await executeHttpRequest(
    await sapDestination(),
    {
      method: "PATCH",
      url: `${journalEntriesODataPath}(${key})`,
      data: { PlannedReversalDate: isoDateToODataDate(postingDate) },
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "If-Match": "*",
        "X-Requested-With": "XMLHttpRequest",
      },
    },
    { fetchCsrfToken: true },
  );
  return { aligned: true, previous };
}

/** Reads the line items of one accounting document through the basic item API. */
export async function fetchJournalEntryItemBasic(
  documentNumber: string,
  companyCode?: string,
  fiscalYear?: string,
): Promise<string> {
  const conditions = [`AccountingDocument eq ${odataLiteral(documentNumber)}`];
  if (companyCode) conditions.push(`CompanyCode eq ${odataLiteral(companyCode)}`);
  if (fiscalYear) conditions.push(`FiscalYear eq ${odataLiteral(fiscalYear)}`);
  const query = `$filter=${odataFilter(conditions)}&$top=50&$format=json`;
  try {
    return await requestOData(`${journalEntryItemBasicPath}?${query}`);
  } catch (error) {
    const status = odataStatus(error);
    // DEV's A_JournalEntryItemBasicType does not expose AccountingDocument
    // (SAP answers 400), so fall back to the Manage Journal Entries items.
    if (status !== 400 && status !== 403 && status !== 404) throw error;
    if (!companyCode || !fiscalYear) throw error;
    return fetchJournalItems(companyCode, fiscalYear, documentNumber);
  }
}
