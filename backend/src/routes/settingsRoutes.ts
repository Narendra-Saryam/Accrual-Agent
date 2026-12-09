import { executeHttpRequest } from "@sap-cloud-sdk/http-client";
import { Router } from "express";

const router = Router();
const destinationName = "S4-API";

const singleJournalWsdlPath =
  "/sap/bc/srt/wsdl/flv_10002A111AD1/srvc_url/sap/bc/srt/xip/sap/journalentrycreaterequestconfi/500/zsne_journalentrycreaterequestco/zbne_journalentrycreaterequestco?sap-client=500";
const bulkJournalWsdlPath =
  "/sap/bc/srt/wsdl/flv_10002A111AD1/srvc_url/sap/bc/srt/xip/sap/journalentrybulkcreationreques/500/zsne_journalentrybulkcreationreq/zbne_journalentrybulkcreationrequest_in?sap-client=500";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The SAP WSDL request failed.";
}

async function fetchWsdl(path: string): Promise<string> {
  const response = await executeHttpRequest(
    { destinationName },
    { method: "GET", url: path, responseType: "text" },
  );
  return typeof response.data === "string" ? response.data : String(response.data);
}

router.get("/wsdl/single", async (_req, res) => {
  try {
    const xml = await fetchWsdl(singleJournalWsdlPath);
    res.type("text/xml").send(xml);
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

router.get("/wsdl/bulk", async (_req, res) => {
  try {
    const xml = await fetchWsdl(bulkJournalWsdlPath);
    res.type("text/xml").send(xml);
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

export default router;
