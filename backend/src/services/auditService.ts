import type { PoolClient } from "pg";
import { pool } from "../db/pool";
import {
  normalizeAuditEntry,
  sortAuditEntriesNewestFirst,
  type AuditEntryRow,
  type NormalizedAuditEntry,
} from "./auditNormalizer";

export async function writeAudit(
  user: string,
  action: string,
  recordType: string,
  recordId: string,
  details: Record<string, unknown> = {},
  client?: PoolClient,
): Promise<void> {
  const db = client ?? pool;
  await db.query(
    `INSERT INTO audit_logs (user_name, action, record_type, record_id, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [user, action, recordType, recordId, JSON.stringify(details)],
  );
}

export async function listAuditLogs(): Promise<NormalizedAuditEntry[]> {
  const { rows } = await pool.query(
    "SELECT id, user_name, action, record_type, record_id, details, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 200",
  );
  return sortAuditEntriesNewestFirst((rows as AuditEntryRow[]).map((row) => normalizeAuditEntry(row)));
}
