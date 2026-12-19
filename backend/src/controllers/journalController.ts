import {
  addEvidence,
  approveJournal,
  createJournal,
  getJournal,
  getLinkedDocuments,
  listJournals,
  reverseJournal,
  updateReversalConfig,
} from "../services/journalService";
import { postJournalToSap } from "../services/sapJournalPosting.service";
import { sendSapError } from "../services/sapService";
import { generateZfiu6010, zfiu6010Filename } from "../services/Zfiu6010Generator";
import { asyncHandler, HttpError, pathParam } from "../types";

export const journals = asyncHandler(async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const rows = await listJournals();
  res.json(status ? rows.filter((row) => row.status === status) : rows);
});

export const journalById = asyncHandler(async (req, res) => {
  res.json(await getJournal(pathParam(req, "id")));
});

export const create = asyncHandler(async (req, res) => {
  res.status(201).json(await createJournal(req.body));
});

export const approve = asyncHandler(async (req, res) => {
  res.json(await approveJournal(pathParam(req, "id"), req.body));
});

export const post = asyncHandler(async (req, res) => {
  try {
    res.json(await postJournalToSap(pathParam(req, "id"), req.body?.user));
  } catch (error) {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    sendSapError(res, error);
  }
});

// Kept as an alias so older clients and bookmarked links continue to post the journal.
export const postToSap = post;

export const evidence = asyncHandler(async (req, res) => {
  res.json(await addEvidence(pathParam(req, "id"), req.body));
});

export const exportZfiu6010 = asyncHandler(async (req, res) => {
  const journal = await getJournal(pathParam(req, "id"));
  if (!["Approved", "Posted"].includes(journal.status)) {
    throw new HttpError(409, "Only approved or posted journals can be exported to ZFIU6010.");
  }
  const workbook = generateZfiu6010(journal);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${zfiu6010Filename(journal.id)}"`);
  res.setHeader("Content-Length", String(workbook.length));
  res.send(workbook);
});

export const reverse = asyncHandler(async (req, res) => {
  res.json(await reverseJournal(pathParam(req, "id"), req.body.user));
});

export const linkedDocuments = asyncHandler(async (req, res) => {
  res.json(await getLinkedDocuments(pathParam(req, "id")));
});

export const updateReversal = asyncHandler(async (req, res) => {
  res.json(await updateReversalConfig(pathParam(req, "id"), req.body ?? {}));
});
