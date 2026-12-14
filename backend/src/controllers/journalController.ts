import {
  addEvidence,
  approveJournal,
  createJournal,
  getJournal,
  listJournals,
  reverseJournal,
} from "../services/journalService";
import { postJournalToSap } from "../services/sapJournalPosting.service";
import { sendSapError } from "../services/sapService";
import { asyncHandler, HttpError, pathParam } from "../types";

export const journals = asyncHandler(async (_req, res) => {
  res.json(await listJournals());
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

export const reverse = asyncHandler(async (req, res) => {
  res.json(await reverseJournal(pathParam(req, "id"), req.body.user));
});
