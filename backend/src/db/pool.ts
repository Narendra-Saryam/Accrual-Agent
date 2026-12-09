import { Pool, types } from "pg";
import { config } from "../config";

// Return DATE columns as YYYY-MM-DD strings instead of JS Date objects, which
// stringify with a timezone-dependent day and break period comparisons.
types.setTypeParser(1082, (value) => value);

if (!config.databaseUrl) {
  throw new Error("DATABASE_URL must be configured.");
}

export const pool = new Pool({ connectionString: config.databaseUrl, ssl: config.databaseSsl });
