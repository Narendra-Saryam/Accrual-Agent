import { Router } from "express";
import {
  bulkJournalPostPath,
  bulkJournalSoapAction,
  bulkJournalWsdlPath,
  fetchGlItems,
  fetchJournalItems,
  fetchWsdl,
  postSoap,
  sendSapError,
  singleJournalPostPath,
  singleJournalSoapAction,
  singleJournalWsdlPath,
} from "../services/sapService";

const router = Router();

router.get("/wsdl/single", async (_req, res) => {
  try {
    const xml = await fetchWsdl(singleJournalWsdlPath);
    res.type("text/xml").send(xml);
  } catch (error) {
    sendSapError(res, error);
  }
});

router.get("/wsdl/bulk", async (_req, res) => {
  try {
    const xml = await fetchWsdl(bulkJournalWsdlPath);
    res.type("text/xml").send(xml);
  } catch (error) {
    sendSapError(res, error);
  }
});

router.post("/post/single", async (req, res) => {
  const xmlPayload = req.body?.xmlPayload;
  if (typeof xmlPayload !== "string" || !xmlPayload.trim()) {
    res.status(400).json({ error: "xmlPayload is required." });
    return;
  }
  try {
    const xml = await postSoap(singleJournalPostPath, singleJournalSoapAction, xmlPayload);
    res.type("text/xml").send(xml);
  } catch (error) {
    sendSapError(res, error);
  }
});

router.post("/post/bulk", async (req, res) => {
  const xmlPayload = req.body?.xmlPayload;
  if (typeof xmlPayload !== "string" || !xmlPayload.trim()) {
    res.status(400).json({ error: "xmlPayload is required." });
    return;
  }
  try {
    const xml = await postSoap(bulkJournalPostPath, bulkJournalSoapAction, xmlPayload);
    res.type("text/xml").send(xml);
  } catch (error) {
    sendSapError(res, error);
  }
});

router.get("/read/journal-items", async (req, res) => {
  const companyCode = typeof req.query.companyCode === "string" ? req.query.companyCode.trim() : "";
  const fiscalYear = typeof req.query.fiscalYear === "string" ? req.query.fiscalYear.trim() : "";
  const documentNumber = typeof req.query.documentNumber === "string" ? req.query.documentNumber.trim() : "";
  if (!companyCode || !fiscalYear || !documentNumber) {
    res.status(400).json({ error: "companyCode, fiscalYear, and documentNumber are required." });
    return;
  }
  try {
    const json = await fetchJournalItems(companyCode, fiscalYear, documentNumber);
    res.type("application/json").send(json);
  } catch (error) {
    sendSapError(res, error);
  }
});

router.get("/read/gl-items", async (req, res) => {
  const documentNumber = typeof req.query.documentNumber === "string" ? req.query.documentNumber.trim() : "";
  const companyCode = typeof req.query.companyCode === "string" ? req.query.companyCode.trim() : "";
  const fiscalYear = typeof req.query.fiscalYear === "string" ? req.query.fiscalYear.trim() : "";
  if (!documentNumber) {
    res.status(400).json({ error: "documentNumber is required." });
    return;
  }
  try {
    const json = await fetchGlItems(documentNumber, companyCode || undefined, fiscalYear || undefined);
    res.type("application/json").send(json);
  } catch (error) {
    sendSapError(res, error);
  }
});

export default router;
