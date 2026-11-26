import {
  addEvidence,
  approveJournal,
  createJournal,
  getJournal,
  listJournals,
  postJournal,
  reverseJournal,
} from "../services/journalService";
import { asyncHandler, pathParam } from "../types";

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
  res.json(await postJournal(pathParam(req, "id"), req.body.user));
});

export const evidence = asyncHandler(async (req, res) => {
  res.json(await addEvidence(pathParam(req, "id"), req.body));
});

export const reverse = asyncHandler(async (req, res) => {
  res.json(await reverseJournal(pathParam(req, "id"), req.body.user));
});
