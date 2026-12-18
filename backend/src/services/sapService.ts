import type { HttpDestination } from "@sap-cloud-sdk/connectivity";
import { getDestination } from "@sap-cloud-sdk/connectivity";
import { executeHttpRequest } from "@sap-cloud-sdk/http-client";
import type { Response } from "express";

const destinationName = "S4-API";
const destinationUrlOverride = process.env.SAP_S4_URL?.trim();

let resolvedDestination: Promise<HttpDestination> | undefined;

async function sapDestination(): Promise<HttpDestination | { destinationName: string }> {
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
 * FR-55 A: find accounting documents that reference one AP invoice number.
 *
 * `DocumentReferenceID` is a header field on Manage Journal Entries
 * (`C_ManageJournalEntryTP`). The basic item entity does not expose it and the
 * UI item entity only reaches it through `to_Header`, so query the header
 * entity set first and fall back to the item navigation filter.
 */
export async function fetchJournalEntryItemsByReference(invoiceNumber: string, companyCode: string): Promise<string> {
  const conditions = [
    `DocumentReferenceID eq ${odataLiteral(invoiceNumber)}`,
    `CompanyCode eq ${odataLiteral(companyCode)}`,
  ];
  const select = "$select=AccountingDocument,CompanyCode,FiscalYear,PostingDate,DocumentReferenceID,AccountingDocumentType&$top=10&$format=json";
  try {
    return await requestOData(`${journalEntriesODataPath}?$filter=${odataFilter(conditions)}&${select}`);
  } catch (error) {
    const status = odataStatus(error);
    if (status !== 403 && status !== 404) throw error;
    const navConditions = [
      `to_Header/DocumentReferenceID eq ${odataLiteral(invoiceNumber)}`,
      `CompanyCode eq ${odataLiteral(companyCode)}`,
    ];
    return requestOData(
      `${journalItemsODataPath}?$filter=${odataFilter(navConditions)}&$select=AccountingDocument,CompanyCode,FiscalYear,PostingDate,AccountingDocumentType&$top=10&$format=json`,
    );
  }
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
    if (status !== 403 && status !== 404) throw error;
    if (!companyCode || !fiscalYear) throw error;
    return fetchJournalItems(companyCode, fiscalYear, documentNumber);
  }
}
