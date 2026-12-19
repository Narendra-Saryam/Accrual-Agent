/**
 * FR-51 / FR-55 B2 reversal scheduling helpers.
 *
 * Accruals are no longer auto-reversed by SAP. The application stores the
 * intended reversal date and period, and the real reversal is posted when the
 * matching AP invoice is detected in SAP (see apInvoiceMonitor.service.ts).
 */

export const REVERSAL_REASON_CODES = ["01", "02", "03", "04", "05"] as const;

export const REVERSAL_REASON_LABELS: Record<string, string> = {
  "01": "Reversal in current period",
  "02": "Reversal in closed / next period",
  "03": "Negative posting in current period",
  "04": "Negative posting in closed period",
  "05": "Accrual / deferral posting",
};

export const REVERSAL_STATUSES = [
  "Scheduled",
  "Ready to Reverse",
  "Reversed",
  "Exception",
  "Cancelled",
] as const;

export type ReversalStatus = (typeof REVERSAL_STATUSES)[number];

export function defaultReversalReason(): string {
  const configured = (process.env.DEFAULT_REVERSAL_REASON ?? "").trim();
  return REVERSAL_REASON_CODES.includes(configured as (typeof REVERSAL_REASON_CODES)[number])
    ? configured
    : "02";
}

export function reversalReasonLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return REVERSAL_REASON_LABELS[code] ?? code;
}

function parts(value: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})/.exec(value.trim());
  if (!match) throw new Error(`"${value}" must start with a YYYY-MM date.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error(`"${value}" has an invalid month.`);
  return { year, month };
}

/** Last calendar day of an accrual period such as `2026-11` (the SAP posting date). */
export function lastDayOfMonth(period: string): string {
  const { year, month } = parts(period);
  const lastDay = new Date(Date.UTC(year, month, 0));
  return `${lastDay.getUTCFullYear()}-${String(lastDay.getUTCMonth() + 1).padStart(2, "0")}-${String(lastDay.getUTCDate()).padStart(2, "0")}`;
}

/** First day of the month after `date`. `2026-09-30` -> `2026-10-01`. */
export function firstDayOfNextMonth(date: string): string {
  const { year, month } = parts(date);
  const next = new Date(Date.UTC(year, month, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** `YYYY-MM` derived from a `YYYY-MM-DD` date. */
export function periodOf(date: string): string {
  const { year, month } = parts(date);
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function nextPeriod(period: string): string {
  const { year, month } = parts(period);
  const next = new Date(Date.UTC(year, month, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Current accounting period on the application server, e.g. `2026-12`. */
export function currentPeriod(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * A reversal can only be posted once its intended period has arrived.
 * `YYYY-MM` strings compare correctly with `<=`.
 */
export function isReversalPeriodDue(period: string | null | undefined, reference = currentPeriod()): boolean {
  if (!period) return true;
  return period <= reference;
}

/** Days between two ISO timestamps, floored and never negative. */
export function daysSince(value: string | Date | null | undefined, now: Date = new Date()): number | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - parsed.getTime()) / 86_400_000));
}

/** SAP OData returns numeric document numbers without leading zeros; compare canonically. */
export function normalizeDocumentNumber(value: unknown): string {
  const text = String(value ?? "").trim();
  return text.replace(/^0+/, "") || (text ? "0" : "");
}

export function padDocumentNumber(value: string): string {
  return /^\d+$/.test(value) ? value.padStart(10, "0") : value;
}

export function journalReference(journal: { id: string; reference?: string | null }): string | null {
  const explicit = journal.reference?.trim();
  if (explicit) return explicit;
  return journal.id ? `JRN-${journal.id.slice(0, 8)}` : null;
}

export type ApInvoiceMatchKeys =
  | string
  | {
      reference?: string | null;
      invoiceNumber?: string | null;
    };

/**
 * FR-55 A (1.0.10): pick the posted AP invoice document matching an accrual.
 *
 * `DocumentReferenceID` is compared case-insensitively in Node because SAP's
 * OData filter is case-sensitive. The journal reference (`JRN-<id8>`) is used
 * first, falling back to the legacy invoice number only when no reference is
 * available. The original accrual document and type SA G/L documents are
 * skipped so the accrual never detects itself as its own AP invoice.
 */
export function selectApInvoiceCandidate(
  rows: Record<string, unknown>[],
  match: ApInvoiceMatchKeys,
  originalDocument: unknown,
): Record<string, unknown> | undefined {
  const original = normalizeDocumentNumber(originalDocument);
  const rawKey = typeof match === "string"
    ? match
    : match.reference?.trim()
      ? match.reference
      : match.invoiceNumber;
  const needle = String(rawKey ?? "").trim().toUpperCase();
  if (!needle) return undefined;
  return rows.find((row) => {
    const documentNumber = String(row.AccountingDocument ?? "").trim();
    if (!documentNumber) return false;
    if (original && normalizeDocumentNumber(documentNumber) === original) return false;
    if (String(row.AccountingDocumentType ?? "").trim().toUpperCase() === "SA") return false;
    const reference = String(row.DocumentReferenceID ?? "").trim().toUpperCase();
    if (!reference) return false;
    return reference === needle;
  });
}
