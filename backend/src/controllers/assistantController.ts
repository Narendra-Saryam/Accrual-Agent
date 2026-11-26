import { askAssistant } from "../services/assistant.service";
import { asyncHandler } from "../types";

export const ask = asyncHandler(async (req, res) => {
  res.json(await askAssistant(req.body));
});
