import type { AuditLog, Invoice, InvoiceImportResult, Journal, Prediction, ValidationResult } from "./types";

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
      throw new Error(`Cannot reach the Accrual-Agent API at ${API_URL}. Start the backend and check DATABASE_URL and FRONTEND_ORIGIN.`);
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

export const api = {
  invoices: (period = "2026-11") =>
    request<Invoice[]>(`/invoices?period=${encodeURIComponent(period)}`),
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
  invoice: (id: string) => request<Invoice>(`/invoices/${id}`),
  validate: (body: { period: string; companyCode: string; currency: string }) =>
    request<ValidationResult>("/accruals/validate", { method: "POST", body: JSON.stringify(body) }),
  predict: (body: { period: string; companyCode: string; currency: string; lineIds?: string[] }) =>
    request<Prediction[]>("/accruals/predict", { method: "POST", body: JSON.stringify(body) }),
  invoicePrediction: (id: string) => request<Prediction | null>(`/invoices/${id}/prediction`),
  askAssistant: (body: { question: string; invoiceId?: string }) =>
    request<{ answer: string }>("/assistant/ask", { method: "POST", body: JSON.stringify(body) }),
  propose: (body: { period: string; companyCode: string; currency: string; lineIds: string[]; confirmedLineIds: string[]; lowConfidenceConfirmed: boolean }) =>
    request<{ total: number }>("/accruals/propose", { method: "POST", body: JSON.stringify(body) }),
  createJournal: (body: { period: string; companyCode: string; currency: string; lineIds: string[]; confirmedLineIds: string[]; lowConfidenceConfirmed: boolean }) =>
    request<Journal>("/journals", { method: "POST", body: JSON.stringify(body) }),
  journals: () => request<Journal[]>("/journals"),
  journal: (id: string) => request<Journal>(`/journals/${encodeURIComponent(id)}`),
  approve: (id: string, decision: "approve" | "return", comment = "") =>
    request<Journal>(`/journals/${id}/approve`, { method: "PATCH", body: JSON.stringify({ decision, comment }) }),
  post: (id: string) => request<Journal>(`/journals/${id}/post`, { method: "POST", body: JSON.stringify({}) }),
  evidence: (id: string, body: { reference: string; actualAmount: number; verified: boolean }) =>
    request<Journal>(`/journals/${id}/evidence`, { method: "POST", body: JSON.stringify(body) }),
  reverse: (id: string) => request<Journal>(`/journals/${id}/reverse`, { method: "POST", body: JSON.stringify({}) }),
  audit: () => request<AuditLog[]>("/audit-logs"),
};
