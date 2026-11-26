import dotenv from "dotenv";

dotenv.config();

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL,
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

