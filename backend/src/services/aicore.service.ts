import { config } from "../config";

export type AiMessage = {
  role: "system" | "user";
  content: string;
};

type TokenResponse = {
  access_token?: unknown;
  expires_in?: unknown;
};

type ChatResponse = {
  choices?: { message?: { content?: unknown } }[];
};

export class AiCoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiCoreError";
  }
}

let cachedToken: { value: string; expiresAt: number } | undefined;
let tokenRequest: Promise<string> | undefined;

function requiredAiCoreConfig() {
  const ai = config.aiCore;
  if (!ai.authUrl || !ai.clientId || !ai.clientSecret || !ai.apiUrl || !ai.deploymentId || !ai.resourceGroup) {
    throw new AiCoreError("SAP AI Core credentials and deployment settings are not configured.");
  }
  return ai as typeof ai & {
    authUrl: string;
    clientId: string;
    clientSecret: string;
    apiUrl: string;
    deploymentId: string;
    resourceGroup: string;
  };
}

async function requestToken(): Promise<string> {
  const ai = requiredAiCoreConfig();
  let response: Response;
  try {
    response = await fetch(`${ai.authUrl.replace(/\/+$/, "")}/oauth/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${ai.clientId}:${ai.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ grant_type: "client_credentials" }),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new AiCoreError("SAP AI Core authentication request failed.");
  }

  if (!response.ok) {
    throw new AiCoreError(`SAP AI Core authentication failed (HTTP ${response.status}).`);
  }
  let tokenBody: unknown;
  try {
    tokenBody = await response.json();
  } catch {
    throw new AiCoreError("SAP AI Core returned an invalid authentication response.");
  }
  if (!tokenBody || typeof tokenBody !== "object") {
    throw new AiCoreError("SAP AI Core returned an invalid authentication response.");
  }
  const payload = tokenBody as TokenResponse;
  if (typeof payload.access_token !== "string" || !payload.access_token) {
    throw new AiCoreError("SAP AI Core returned an invalid authentication response.");
  }
  const expiresIn = Number(payload.expires_in);
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new AiCoreError("SAP AI Core returned an invalid token expiry.");
  }
  cachedToken = {
    value: payload.access_token,
    expiresAt: Date.now() + Math.max(0, expiresIn - 60) * 1000,
  };
  return payload.access_token;
}

export async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.value;
  if (!tokenRequest) {
    tokenRequest = requestToken().finally(() => {
      tokenRequest = undefined;
    });
  }
  return tokenRequest;
}

export async function chatCompletion(
  messages: AiMessage[],
  responseFormat?: { type: "json_object" },
): Promise<string> {
  const ai = requiredAiCoreConfig();
  const token = await getAccessToken();
  const path = ai.inferencePath.replace("{deploymentId}", encodeURIComponent(ai.deploymentId));
  const url = new URL(`${ai.apiUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`);
  if (ai.apiVersion) url.searchParams.set("api-version", ai.apiVersion);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "AI-Resource-Group": ai.resourceGroup,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages,
        ...(responseFormat ? { response_format: responseFormat } : {}),
      }),
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw new AiCoreError("SAP AI Core inference request failed.");
  }

  if (!response.ok) {
    throw new AiCoreError(`SAP AI Core inference request failed (HTTP ${response.status}).`);
  }
  let responseBody: unknown;
  try {
    responseBody = await response.json();
  } catch {
    throw new AiCoreError("SAP AI Core returned an invalid inference response.");
  }
  if (!responseBody || typeof responseBody !== "object") {
    throw new AiCoreError("SAP AI Core returned an invalid inference response.");
  }
  const payload = responseBody as ChatResponse;
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new AiCoreError("SAP AI Core returned an empty inference response.");
  }
  return content.trim();
}
