import { importTermContractWorkbook } from "../services/termContractImport.service";
import {
  evaluateTermContracts,
  listTermContractRecommendations,
  postTermContractRecommendation,
  reviewTermContractRecommendation,
} from "../services/termContract.service";
import { asyncHandler, HttpError, pathParam } from "../types";

export const termContractRecommendations = asyncHandler(async (req, res) => {
  res.json(await listTermContractRecommendations(req.query as { period?: string }));
});

export const importTermContractSources = asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, "Choose a term-contract .xlsx source workbook to upload.");
  res.status(201).json(await importTermContractWorkbook(req.file.buffer, req.file.originalname));
});

export const evaluateTermContractPeriod = asyncHandler(async (req, res) => {
  res.json(await evaluateTermContracts(req.body));
});

export const reviewTermContract = asyncHandler(async (req, res) => {
  res.json(await reviewTermContractRecommendation(pathParam(req, "id"), req.body));
});

export const postTermContract = asyncHandler(async (req, res) => {
  res.json(await postTermContractRecommendation(pathParam(req, "id"), req.body.documentReference));
});
