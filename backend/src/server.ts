import app from "./app";
import { config } from "./config";
import { pool } from "./db/pool";
import { startReversalScheduler } from "./services/apInvoiceMonitor.service";

const server = app.listen(config.port, () => {
  console.log(`KUOK Accrual API listening on port ${config.port}`);
  startReversalScheduler();
});

const shutdown = () => {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
