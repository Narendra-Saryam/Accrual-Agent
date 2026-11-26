import { proposeAccrual, validateAccrual } from "../services/accrualService";
import { predictAccrualLines } from "../services/prediction.service";
import { asyncHandler } from "../types";

export const validate = asyncHandler(async (req, res) => {
  res.json(await validateAccrual(req.body));
});

export const propose = asyncHandler(async (req, res) => {
  res.json(await proposeAccrual(req.body));
});

export const predict = asyncHandler(async (req, res) => {
  res.json(await predictAccrualLines(req.body));
});
