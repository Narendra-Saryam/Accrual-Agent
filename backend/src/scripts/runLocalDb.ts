import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

async function main() {
  const database = await PGlite.create(resolve(__dirname, "../../.local-db"));
  let server: PGLiteSocketServer | undefined;
  try {
    const schema = await readFile(resolve(__dirname, "../../../database/schema.sql"), "utf8");
    await database.exec(schema);
    server = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 5432, maxConnections: 10 });
    await server.start();
    console.log("Local PostgreSQL-compatible database ready on 127.0.0.1:5432.");

    const shutdown = () => {
      void (async () => {
        await server?.stop();
        await database.close();
        process.exit(0);
      })();
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (error) {
    await server?.stop();
    await database.close();
    throw error;
  }
}

void main().catch((error: unknown) => {
  console.error("Could not start the local database.", error);
  process.exitCode = 1;
});
