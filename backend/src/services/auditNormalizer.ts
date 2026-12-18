import { reversalReasonLabel } from "./reversalSchedule";

export type AuditStage =
  | "created"
  | "approved"
  | "posted"
  | "ap_detected"
  | "reversed"
  | "reversal_error"
  | "completed"
  | "ai"
  | "other";

export type ReadableDetailType = "text" | "amount" | "badge" | "success" | "error";

export type ReadableDetail = {
  label: string;
  value: string;
  type: ReadableDetailType;
};

export type AuditEntryRow = {
  id: string;
  action: string;
  details?: unknown;
  user_name?: string;
  userName?: string;
  user?: string;
  record_type?: string;
  recordType?: string;
  record_id?: string;
  recordId?: string;
  created_at?: string | Date;
  timestamp?: string | Date;
};

export type NormalizedAuditEntry = {
  id: string;
  timestamp: string;
  user: string;
  action: string;
  actionLabel: string;
  record: string;
  recordId: string;
  stage: AuditStage;
  details: Record<string, unknown> | null;
  readableDetails: ReadableDetail[];
  rawResponse?: string;
};

const SUCCESS_PATTERN = /\b(success|successful|posted|created|completed|ok)\b/i;
const FAILURE_PATTERN = /\b(error|failed|failure|exception|denied|rejected|invalid|not open|not posted)\b/i;

/** Convert snake_case or camelCase keys into a readable sentence-case label. */
export function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  if (!words.length) return key;
  const [first, ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
}

/** Parse audit `details` that may arrive as JSONB objects or JSON strings. */
export function parseAuditDetails(details: unknown): Record<string, unknown> | null {
  if (details === null || details === undefined) return null;
  if (typeof details === "string") {
    const trimmed = details.trim();
    if (!trimmed) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return { raw: parsed };
    } catch {
      return { raw: details };
    }
  }
  if (typeof details === "object") {
    if (Array.isArray(details)) return { raw: details };
    return { ...(details as Record<string, unknown>) };
  }
  return { raw: String(details) };
}

function stageForAction(action: string): { stage: AuditStage; label: string } {
  const normalized = action.toLowerCase();
  if (normalized.includes("journal created")) return { stage: "created", label: "Journal created" };
  if (normalized.includes("journal approved")) return { stage: "approved", label: "Journal approved" };
  if (normalized.includes("journal posted to sap")) return { stage: "posted", label: "Journal posted to SAP" };
  if (normalized.includes("ap invoice detected") || normalized.includes("ap invoice linked")) {
    return { stage: "ap_detected", label: "AP invoice detected" };
  }
  if (normalized.includes("journal reversed in sap")) {
    return { stage: "reversed", label: "Journal reversed in SAP" };
  }
  if (normalized.includes("reversal document linked")) {
    return { stage: "reversed", label: "Journal reversed in SAP" };
  }
  if (normalized.includes("reversal failed")) {
    return { stage: "reversal_error", label: "Reversal failed" };
  }
  if (normalized.includes("journal reversed") || normalized.includes("reversed")) {
    return { stage: "reversed", label: "Journal reversed" };
  }
  if (normalized.includes("journal completed")) return { stage: "completed", label: "Journal completed" };
  if (normalized.includes("ai prediction generated")) {
    return { stage: "ai", label: "AI prediction generated" };
  }
  return { stage: "other", label: action };
}

function formatAmount(value: unknown): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  return `SGD ${amount.toFixed(2)}`;
}

function looksLikeSuccess(message: string): boolean {
  if (FAILURE_PATTERN.test(message)) return false;
  return SUCCESS_PATTERN.test(message) || message.trim().length > 0;
}

function buildReadableDetails(details: Record<string, unknown> | null): {
  readableDetails: ReadableDetail[];
  rawResponse?: string;
} {
  const readableDetails: ReadableDetail[] = [];
  let rawResponse: string | undefined;
  if (!details) return { readableDetails };

  for (const [key, rawValue] of Object.entries(details)) {
    if (rawValue === null || rawValue === undefined) continue;

    if (key === "sapResponse") {
      rawResponse = typeof rawValue === "string" ? rawValue : JSON.stringify(rawValue);
      continue;
    }

    if (key === "total") {
      readableDetails.push({ label: "Total amount", value: formatAmount(rawValue), type: "amount" });
      continue;
    }
    if (key === "predictedAmount") {
      readableDetails.push({ label: "Predicted amount", value: formatAmount(rawValue), type: "amount" });
      continue;
    }
    if (key === "documentNumber") {
      readableDetails.push({ label: "SAP Document", value: String(rawValue), type: "badge" });
      continue;
    }
    if (key === "originalAccrualDocument") {
      readableDetails.push({ label: "Original Accrual", value: String(rawValue), type: "badge" });
      continue;
    }
    if (key === "apInvoiceDocumentNumber" || key === "apInvoiceDocument") {
      readableDetails.push({ label: "AP Invoice Doc", value: String(rawValue), type: "badge" });
      continue;
    }
    if (key === "reversalDocumentNumber" || key === "reversalDocument") {
      readableDetails.push({ label: "Reversal Doc", value: String(rawValue), type: "badge" });
      continue;
    }
    if (key === "reversalDate") {
      readableDetails.push({ label: "Reversal Date", value: String(rawValue), type: "text" });
      continue;
    }
    if (key === "reversalReason") {
      const code = String(rawValue);
      readableDetails.push({ label: "Reversal Reason", value: `${code} — ${reversalReasonLabel(code)}`, type: "text" });
      continue;
    }
    if (key === "errors") {
      const list = Array.isArray(rawValue) ? rawValue.map(String) : [String(rawValue)];
      readableDetails.push({ label: "SAP Errors", value: list.join(" | "), type: "error" });
      continue;
    }
    if (key === "sapMessage") {
      const message = String(rawValue);
      readableDetails.push({
        label: "SAP Message",
        value: message,
        type: looksLikeSuccess(message) ? "success" : "error",
      });
      continue;
    }
    if (key === "confidence") {
      readableDetails.push({ label: "Confidence", value: `${String(rawValue)}%`, type: "badge" });
      continue;
    }
    if (key === "invoiceLineId") {
      const value = String(rawValue);
      readableDetails.push({
        label: "Invoice line",
        value: `${value.substring(0, 8)}…`,
        type: "text",
      });
      continue;
    }
    if (key === "decision" || key === "comment") {
      readableDetails.push({ label: "Finance decision", value: String(rawValue), type: "text" });
      continue;
    }
    if (key === "error" || key === "sapError") {
      readableDetails.push({ label: "Error", value: String(rawValue), type: "error" });
      continue;
    }

    if (["string", "number", "boolean"].includes(typeof rawValue)) {
      readableDetails.push({ label: humanizeKey(key), value: String(rawValue), type: "text" });
    }
  }

  const seen = new Set<string>();
  const deduped = readableDetails.filter((detail) => {
    const key = `${detail.label}|${detail.value}|${detail.type}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return rawResponse === undefined ? { readableDetails: deduped } : { readableDetails: deduped, rawResponse };
}

export function normalizeAuditEntry(entry: AuditEntryRow): NormalizedAuditEntry {
  const action = entry.action ?? "";
  const { stage, label } = stageForAction(action);
  const details = parseAuditDetails(entry.details);
  const { readableDetails, rawResponse } = buildReadableDetails(details);
  const timestampValue = entry.created_at ?? entry.timestamp;

  const normalized: NormalizedAuditEntry = {
    id: entry.id,
    timestamp:
      timestampValue instanceof Date
        ? timestampValue.toISOString()
        : timestampValue === undefined || timestampValue === null
          ? ""
          : String(timestampValue),
    user: entry.user_name ?? entry.userName ?? entry.user ?? "",
    action,
    actionLabel: label,
    record: entry.record_type ?? entry.recordType ?? "",
    recordId: entry.record_id ?? entry.recordId ?? "",
    stage,
    details,
    readableDetails,
  };

  if (rawResponse !== undefined) normalized.rawResponse = rawResponse;
  return normalized;
}

export function sortAuditEntriesNewestFirst(entries: NormalizedAuditEntry[]): NormalizedAuditEntry[] {
  return [...entries].sort((a, b) => {
    const left = Date.parse(a.timestamp);
    const right = Date.parse(b.timestamp);
    if (Number.isNaN(left) && Number.isNaN(right)) return 0;
    if (Number.isNaN(left)) return 1;
    if (Number.isNaN(right)) return -1;
    return right - left;
  });
}
