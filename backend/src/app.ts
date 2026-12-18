import cors from "cors";
import express from "express";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { config } from "./config";
import { authenticateRequest, requireApplicationRole } from "./middleware/auth";
import accrualRoutes from "./routes/accrualRoutes";
import assistantRoutes from "./routes/assistantRoutes";
import auditRoutes from "./routes/auditRoutes";
import invoiceRoutes from "./routes/invoiceRoutes";
import journalRoutes from "./routes/journalRoutes";
import reversalRoutes from "./routes/reversalRoutes";
import settingsRoutes from "./routes/settingsRoutes";
import termContractRoutes from "./routes/termContractRoutes";
import { HttpError } from "./types";

const app = express();
app.use(cors({ origin: config.frontendOrigin }));
app.use(express.json({ limit: "1mb" }));
app.use("/api", authenticateRequest, requireApplicationRole);

function isDatabaseUnavailable(error: unknown): boolean {
  if (error instanceof AggregateError) {
    return error.errors.some(isDatabaseUnavailable);
  }
  if (typeof error === "object" && error !== null && "code" in error) {
    return ["ECONNREFUSED", "08000", "08001", "08003", "08004", "08006", "57P03"].includes(String(error.code));
  }
  return false;
}

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.use("/api/invoices", invoiceRoutes);
app.use("/api/accruals", accrualRoutes);
app.use("/api/assistant", assistantRoutes);
app.use("/api/journals", journalRoutes);
app.use("/api/reversals", reversalRoutes);
app.use("/api/term-contracts", termContractRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/audit-logs", auditRoutes);

if (process.env.SERVE_FRONTEND === "true") {
  const frontendDirectory = resolve(__dirname, "../../frontend/dist");
  if (!existsSync(frontendDirectory)) throw new Error("The frontend build is missing.");
  app.use(express.static(frontendDirectory));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) {
      next();
      return;
    }
    res.sendFile(resolve(frontendDirectory, "index.html"));
  });
}

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (isDatabaseUnavailable(error)) {
    res.status(503).json({ error: "PostgreSQL is unavailable. Start the database and verify DATABASE_URL in backend/.env." });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "An unexpected server error occurred." });
});

export default app;
