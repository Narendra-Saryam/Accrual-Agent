import { listAuditLogs } from "../services/auditService";
import { asyncHandler } from "../types";

export const auditLogs = asyncHandler(async (_req, res) => {
  res.json(await listAuditLogs());
});
