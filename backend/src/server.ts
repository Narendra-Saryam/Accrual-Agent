import app from "./app";
import { config } from "./config";
import { pool } from "./db/pool";

const server = app.listen(config.port, () => {
  console.log(`Accrual-Agent API listening on port ${config.port}`);
});

const shutdown = () => {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
