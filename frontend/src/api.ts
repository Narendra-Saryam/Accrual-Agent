import type {
  ApGlLookup,
  ApTaxCode,
  ApVendorLookup,
  AuditLog,
  DueReversal,
  EditableInvoiceFields,
  Invoice,
  InvoiceImportResult,
  Journal,
  JournalPostingResult,
  LinkedDocumentsResponse,
  Prediction,
  ReversalExecutionResult,
  ReversalPollResult,
  TestApInvoicePayload,
  TestApInvoiceResult,
  TermContractResult,
  TermContractRecommendation,
  ValidationResult,
} from "./types";

const API_URL = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? "http://localhost:4000/api" : "/api");
let csrfTokenPromise: Promise<string> | undefined;

async function getCsrfToken(): Promise<string> {
  if (!csrfTokenPromise) {
    csrfTokenPromise = fetch(`${API_URL}/health`, { headers: { "x-csrf-token": "Fetch" } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Could not establish an authenticated session (${response.status}).`);
        const token = response.headers.get("x-csrf-token");
        if (!token) throw new Error("The Application Router did not provide a CSRF token.");
        return token;
      })
      .catch((error: unknown) => {
        csrfTokenPromise = undefined;
        throw error;
      });
  }
  return csrfTokenPromise;
}

async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  try {
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
      headers.set("x-csrf-token", await getCsrfToken());
    }
    return await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(`Cannot reach the KUOK Accrual API at ${API_URL}. Start the backend and check DATABASE_URL and FRONTEND_ORIGIN.`);
    }
    throw error;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchApi(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

async function requestText(path: string): Promise<string> {
  const response = await fetchApi(path);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `Request failed (${response.status}).`);
  }
  return response.text();
}

export type RawResponse = {
  status: number;
  ok: boolean;
  contentType: string;
  body: string;
};

async function requestRaw(path: string, init?: RequestInit): Promise<RawResponse> {
  const response = await fetchApi(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  return {
    status: response.status,
    ok: response.ok,
    contentType: response.headers.get("content-type") ?? "",
    body: await response.text(),
  };
}

export const api = {
  invoices: (
    period = "2026-11",
    filters: { companyCode?: string; currency?: string; accrualStatus?: string } = {},
  ) => {
    const params = new URLSearchParams({ period });
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value);
    }
    return request<Invoice[]>(`/invoices?${params.toString()}`);
  },
  readyAccrualInvoices: (period: string, companyCode: string, currency: string) =>
    api.invoices(period, { companyCode, currency, accrualStatus: "Ready for Approval" }),
  uploadInvoiceWorkbook: async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetchApi("/invoices/upload", { method: "POST", body: formData });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error ?? `Request failed (${response.status}).`);
    }
    return response.json() as Promise<InvoiceImportResult>;
  },
  termContractRecommendations: (period: string) =>
    request<TermContractResult>(`/term-contracts?period=${encodeURIComponent(period)}`),
  uploadTermContractWorkbook: async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetchApi("/term-contracts/upload", { method: "POST", body: formData });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error ?? `Request failed (${response.status}).`);
    }
    return response.json() as Promise<{
      importId: string;
      originalName: string;
      poItems: number;
      anacleMonthlyAmounts: number;
      sapHistoryRows: number;
      anacleCreatedPOItems: number;
    }>;
  },
  evaluateTermContracts: (period: string) =>
    request<TermContractResult>("/term-contracts/evaluate", {
      method: "POST",
      body: JSON.stringify({ period }),
    }),
  reviewTermContractRecommendation: (id: string, decision: "approve" | "return", comment = "") =>
    request<TermContractRecommendation>(`/term-contracts/${encodeURIComponent(id)}/review`, {
      method: "PATCH",
      body: JSON.stringify({ decision, comment }),
    }),
  postTermContractRecommendation: (id: string) =>
    request<TermContractRecommendation>(`/term-contracts/${encodeURIComponent(id)}/post`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  invoice: (id: string) => request<Invoice>(`/invoices/${id}`),
  updateInvoice: (id: string, fields: EditableInvoiceFields) =>
    request<Invoice>(`/invoices/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(fields),
    }),
  validate: (body: { period: string; companyCode: string; currency: string }) =>
    request<ValidationResult>("/accruals/validate", { method: "POST", body: JSON.stringify(body) }),
  predict: (body: { period: string; companyCode: string; currency: string; lineIds?: string[] }) =>
    request<Prediction[]>("/accruals/predict", { method: "POST", body: JSON.stringify(body) }),
  invoicePrediction: (id: string) => request<Prediction | null>(`/invoices/${id}/prediction`),
  askAssistant: (body: { question: string; invoiceId?: string }) =>
    request<{ answer: string; sources?: string[]; sapDataFetched?: boolean }>("/assistant/ask", { method: "POST", body: JSON.stringify(body) }),
  propose: (body: { period: string; companyCode: string; currency: string; lineIds: string[]; confirmedLineIds: string[]; lowConfidenceConfirmed: boolean }) =>
    request<{ total: number }>("/accruals/propose", { method: "POST", body: JSON.stringify(body) }),
  createJournal: (body: { period: string; companyCode: string; currency: string; lineIds: string[]; confirmedLineIds: string[]; lowConfidenceConfirmed: boolean }) =>
    request<Journal>("/journals", { method: "POST", body: JSON.stringify(body) }),
  journals: (status?: string) => request<Journal[]>(status ? `/journals?status=${encodeURIComponent(status)}` : "/journals"),
  journal: (id: string) => request<Journal>(`/journals/${encodeURIComponent(id)}`),
  linkedDocuments: (id: string) =>
    request<LinkedDocumentsResponse>(`/journals/${encodeURIComponent(id)}/linked-documents`),
  updateReversal: (id: string, body: { reversal_date: string; reversal_reason: string }) =>
    request<Journal>(`/journals/${encodeURIComponent(id)}/reversal`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  dueReversals: (period?: string) => {
    const suffix = period ? `?period=${encodeURIComponent(period)}` : "";
    return request<DueReversal[]>(`/reversals/due${suffix}`);
  },
  pollReversals: () => request<ReversalPollResult>("/reversals/poll-now", { method: "POST", body: JSON.stringify({}) }),
  executeReversal: (journalId: string) =>
    request<ReversalExecutionResult>(`/reversals/${encodeURIComponent(journalId)}/execute`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  exportZfiu6010: async (id: string): Promise<Blob> => {
    // Same-origin request: the Application Router validates the XSUAA session
    // and forwards the bearer token in the Authorization header to the backend.
    const response = await fetchApi(`/journals/${encodeURIComponent(id)}/export-zfiu6010`, {
      headers: { Accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error ?? `Request failed (${response.status}).`);
    }
    return response.blob();
  },
  approve: (id: string, decision: "approve" | "return", comment = "") =>
    request<Journal>(`/journals/${id}/approve`, { method: "PATCH", body: JSON.stringify({ decision, comment }) }),
  postJournalToSap: async (id: string): Promise<JournalPostingResult> => {
    const response = await requestRaw(`/journals/${encodeURIComponent(id)}/post`, { method: "POST", body: JSON.stringify({}) });
    if (!response.ok) {
      let message = response.body;
      try {
        const parsed = JSON.parse(response.body) as { error?: string };
        if (parsed?.error) message = parsed.error;
      } catch {
        // SAP errors may not be JSON; show the response body unchanged.
      }
      throw new Error(message || `SAP posting failed (${response.status}).`);
    }
    return JSON.parse(response.body) as JournalPostingResult;
  },
  evidence: (id: string, body: { reference: string; actualAmount: number; verified: boolean }) =>
    request<Journal>(`/journals/${id}/evidence`, { method: "POST", body: JSON.stringify(body) }),
  reverse: (id: string) => request<Journal>(`/journals/${id}/reverse`, { method: "POST", body: JSON.stringify({}) }),
  audit: () => request<AuditLog[]>("/audit-logs"),
  wsdlSingle: () => requestText("/settings/wsdl/single"),
  wsdlBulk: () => requestText("/settings/wsdl/bulk"),
  postSingleJournal: (xmlPayload: string) =>
    requestRaw("/settings/post/single", { method: "POST", body: JSON.stringify({ xmlPayload }) }),
  postBulkJournal: (xmlPayload: string) =>
    requestRaw("/settings/post/bulk", { method: "POST", body: JSON.stringify({ xmlPayload }) }),
  readJournalItems: (companyCode: string, fiscalYear: string, documentNumber: string) =>
    requestRaw(`/settings/read/journal-items?${new URLSearchParams({ companyCode, fiscalYear, documentNumber })}`),
  readGlItems: (documentNumber: string, companyCode = "", fiscalYear = "") => {
    const params = new URLSearchParams({ documentNumber });
    if (companyCode) params.set("companyCode", companyCode);
    if (fiscalYear) params.set("fiscalYear", fiscalYear);
    return requestRaw(`/settings/read/gl-items?${params.toString()}`);
  },
  apVendors: (companyCode = "") => {
    const suffix = companyCode ? `?companyCode=${encodeURIComponent(companyCode)}` : "";
    return request<ApVendorLookup>(`/settings/ap-invoice/vendors${suffix}`);
  },
  apGlLookup: (companyCode: string, glAccount: string) =>
    request<ApGlLookup>(`/settings/ap-invoice/gl-lookup?${new URLSearchParams({ companyCode, glAccount })}`),
  apTaxCodes: (country = "") => {
    const suffix = country ? `?country=${encodeURIComponent(country)}` : "";
    return request<ApTaxCode[]>(`/settings/ap-invoice/tax-codes${suffix}`);
  },
  postTestApInvoice: (body: TestApInvoicePayload) =>
    request<TestApInvoiceResult>("/settings/ap-invoice/post-test", { method: "POST", body: JSON.stringify(body) }),
};
