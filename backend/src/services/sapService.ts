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

export async function fetchOData(path: string, documentNumber: string): Promise<string> {
  const filter = encodeURIComponent(`AccountingDocument eq '${documentNumber}'`);
  return requestOData(`${path}?$filter=${filter}`);
}

export async function fetchJournalItems(companyCode: string, fiscalYear: string, documentNumber: string): Promise<string> {
  const key = (value: string) => `'${encodeURIComponent(value.replace(/'/g, "''"))}'`;
  const path = `${journalItemsODataPath}(CompanyCode=${key(companyCode)},FiscalYear=${key(fiscalYear)},AccountingDocument=${key(documentNumber)})`;
  return requestOData(path);
}
