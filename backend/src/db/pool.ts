import { Pool } from "pg";
import { config } from "../config";

if (!config.databaseUrl) {
  throw new Error("DATABASE_URL must be configured.");
}

export const pool = new Pool({ connectionString: config.databaseUrl, ssl: config.databaseSsl });
