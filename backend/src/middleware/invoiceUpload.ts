import multer from "multer";
import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../types";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

export function invoiceWorkbookUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single("file")(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      next(new HttpError(tooLarge ? 413 : 400, tooLarge
        ? "The workbook must be 5 MB or smaller."
        : "Upload a single workbook using the file field."));
      return;
    }
    if (error) {
      next(error);
      return;
    }
    next();
  });
}
