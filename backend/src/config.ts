import dotenv from "dotenv";
import type { ConnectionOptions } from "node:tls";

dotenv.config();

interface VcapDatabaseConfig {
  url: string;
  ssl: ConnectionOptions;
}

function databaseConfigFromVcapServices(): VcapDatabaseConfig | undefined {
  const raw = process.env.VCAP_SERVICES;
  if (!raw) return undefined;

  let bindings: Record<string, unknown>;
  try {
    bindings = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("VCAP_SERVICES must contain valid JSON.");
  }

  const postgresqlBindings = bindings["postgresql-db"];
  if (!Array.isArray(postgresqlBindings)) return undefined;
  for (const binding of postgresqlBindings) {
    if (!binding || typeof binding !== "object" || !("credentials" in binding)) continue;
    const credentials = binding.credentials;
    if (!credentials || typeof credentials !== "object") continue;
    const values = credentials as Record<string, unknown>;
    const url = typeof values.uri === "string" && values.uri
      ? values.uri
      : typeof values.hostname === "string" &&
          typeof values.port === "number" &&
          typeof values.username === "string" &&
          typeof values.password === "string" &&
          typeof values.dbname === "string"
        ? `postgresql://${encodeURIComponent(values.username)}:${encodeURIComponent(values.password)}@${values.hostname}:${values.port}/${values.dbname}`
        : undefined;
    if (!url) continue;

    const sslRootCertificate = typeof values.sslrootcert === "string" ? values.sslrootcert : undefined;
    if (
      sslRootCertificate
    ) {
      return { url, ssl: { ca: sslRootCertificate, rejectUnauthorized: true } };
    }
    return { url, ssl: { rejectUnauthorized: true } };
  }
  return undefined;
}

const vcapDatabase = databaseConfigFromVcapServices();

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: vcapDatabase?.url ?? process.env.DATABASE_URL,
  databaseSsl: vcapDatabase?.ssl,
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? "http://localhost:5173",
  accrualLiabilityAccount: process.env.ACCRUAL_LIABILITY_ACCOUNT ?? "219900",
  aiCore: {
    authUrl: process.env.AICORE_AUTH_URL,
    clientId: process.env.AICORE_CLIENT_ID,
    clientSecret: process.env.AICORE_CLIENT_SECRET,
    apiUrl: process.env.AICORE_API_URL,
    deploymentId: process.env.AICORE_DEPLOYMENT_ID,
    resourceGroup: process.env.AICORE_RESOURCE_GROUP,
    inferencePath: process.env.AICORE_INFERENCE_PATH ?? "/v2/inference/deployments/{deploymentId}/chat/completions",
    apiVersion: process.env.AICORE_API_VERSION,
  },
};

