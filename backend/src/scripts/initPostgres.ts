import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pool } from "../db/pool";

async function initializePostgres() {
  const schema = await readFile(resolve(__dirname, "../../../database/schema.sql"), "utf8");
  const seed = await readFile(resolve(__dirname, "../../../database/seed.sql"), "utf8");

  try {
    await pool.query(schema);
    await pool.query(seed);
    const result = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM esker_invoices",
    );
    console.log(`PostgreSQL initialized with ${result.rows[0].count} invoice lines.`);
  } finally {
    await pool.end();
  }
}

void initializePostgres().catch((error: unknown) => {
  console.error("Could not initialize PostgreSQL.", error);
  process.exitCode = 1;
});
