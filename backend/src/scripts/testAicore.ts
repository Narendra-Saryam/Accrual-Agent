import { chatCompletion, getAccessToken } from "../services/aicore.service";

async function main() {
  await getAccessToken();
  const response = await chatCompletion([
    { role: "system", content: "Return a JSON object with one property named status." },
    { role: "user", content: "Set status to OK." },
  ], { type: "json_object" });
  const result: unknown = JSON.parse(response);
  if (!result || typeof result !== "object" || !("status" in result) || result.status !== "OK") {
    throw new Error("SAP AI Core returned an unexpected JSON response.");
  }
  console.log("SAP AI Core token and inference test succeeded.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "SAP AI Core test failed.");
  process.exitCode = 1;
});
