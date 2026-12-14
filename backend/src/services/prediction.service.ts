import { pool } from "../db/pool";
import { HttpError } from "../types";
import { writeAudit } from "./auditService";
import { chatCompletion, type AiMessage } from "./aicore.service";
import { validateAccrual, type ValidationInput } from "./accrualService";

type InvoiceLine = {
  id: string;
  invoice_number: string;
  vendor_number: string | null;
  vendor_name: string;
  gl_account: string;
  wbs: string | null;
  goods_receipt: string | null;
  invoice_status: string;
  amount: string | number;
};

export type AiPrediction = {
  id: string;
  invoice_line_id: string;
  predicted_amount: number | null;
  confidence: number;
  reason: string;
  model: string;
  created_at: string;
};

type PredictionInput = ValidationInput & { lineIds?: string[] };

function parsePrediction(content: string): Omit<AiPrediction, "id" | "invoice_line_id" | "model" | "created_at"> {
  const prediction = JSON.parse(content) as Record<string, unknown>;
  if (
    typeof prediction.predicted_amount !== "number" ||
    !Number.isFinite(prediction.predicted_amount) ||
    prediction.predicted_amount < 0 ||
    prediction.predicted_amount > 999999999999.99 ||
    typeof prediction.confidence !== "number" ||
    !Number.isFinite(prediction.confidence) ||
    prediction.confidence < 0 ||
    prediction.confidence > 100 ||
    typeof prediction.reason !== "string" ||
    !prediction.reason.trim()
  ) {
    throw new Error("Invalid prediction shape.");
  }
  return {
    predicted_amount: prediction.predicted_amount,
    confidence: prediction.confidence,
    reason: prediction.reason.trim().slice(0, 1000),
  };
}

async function predictLine(
  line: InvoiceLine,
  period: string,
): Promise<Omit<AiPrediction, "id" | "invoice_line_id" | "model" | "created_at">> {
  const messages: AiMessage[] = [
    {
      role: "system",
      content: "Estimate the accrual amount for this eligible invoice line. Return JSON only with exactly predicted_amount (number), confidence (number 0-100), and reason (short string). Do not determine eligibility, approve, or post anything.",
    },
    {
      role: "user",
      content: JSON.stringify({
        invoice_number: line.invoice_number,
        vendor: { number: line.vendor_number, name: line.vendor_name },
        gl_account: line.gl_account,
        wbs: line.wbs,
        goods_receipt: line.goods_receipt,
        invoice_status: line.invoice_status,
        amount: Number(line.amount),
        period,
      }),
    },
  ];
  try {
    return parsePrediction(await chatCompletion(messages, { type: "json_object" }));
  } catch {
    return { predicted_amount: null, confidence: 0, reason: "AI unavailable" };
  }
}

async function savePredictions(
  predictions: { invoiceLineId: string; prediction: Omit<AiPrediction, "id" | "invoice_line_id" | "model" | "created_at"> }[],
): Promise<AiPrediction[]> {
  const client = await pool.connect();
  const saved: AiPrediction[] = [];
  try {
    await client.query("BEGIN");
    for (const { invoiceLineId, prediction } of predictions) {
      const { rows } = await client.query(
        `INSERT INTO ai_predictions (invoice_line_id, predicted_amount, confidence, reason, model)
         VALUES ($1, $2, $3, $4, 'SAP AI Core')
         RETURNING id, invoice_line_id, predicted_amount, confidence, reason, model, created_at`,
        [invoiceLineId, prediction.predicted_amount, prediction.confidence, prediction.reason],
      );
      const row = rows[0];
      await writeAudit(
        "SAP AI Core",
        prediction.reason === "AI unavailable" ? "AI prediction unavailable" : "AI prediction generated",
        "ai_prediction",
        row.id,
        { invoiceLineId, predictedAmount: prediction.predicted_amount, confidence: prediction.confidence },
        client,
      );
      saved.push({
        ...row,
        predicted_amount: row.predicted_amount === null ? null : Number(row.predicted_amount),
        confidence: Number(row.confidence),
      });
    }
    await client.query("COMMIT");
    return saved;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function predictAccrualLines(input: PredictionInput): Promise<AiPrediction[]> {
  if (input.lineIds !== undefined && (!Array.isArray(input.lineIds) || input.lineIds.length === 0)) {
    throw new HttpError(400, "Provide one or more invoice line IDs, or omit lineIds to predict all eligible lines.");
  }
  const validation = await validateAccrual(input);
  const eligible = validation.invoices.flatMap((invoice) => invoice.lines)
    .filter((line) => line.eligible);
  let selected = eligible;
  if (input.lineIds) {
    const requestedIds = new Set(input.lineIds);
    selected = eligible.filter((line) => requestedIds.has(line.id));
    if (selected.length !== requestedIds.size) {
      throw new HttpError(400, "Predictions are only available for invoice lines eligible under the accrual rules.");
    }
  }
  if (!selected.length) return [];

  const { rows } = await pool.query<InvoiceLine>(
    `SELECT id, invoice_number, vendor_number, vendor_name, gl_account, wbs,
            goods_receipt, invoice_status, amount
     FROM esker_invoices
     WHERE id = ANY($1::uuid[])`,
    [selected.map((line) => line.id)],
  );
  const byId = new Map(rows.map((line) => [line.id, line]));
  const predictions = await Promise.all(selected.map(async (line) => {
    const invoiceLine = byId.get(line.id);
    if (!invoiceLine) throw new HttpError(404, `Invoice line ${line.id} was not found.`);
    return {
      invoiceLineId: line.id,
      prediction: await predictLine(invoiceLine, validation.period),
    };
  }));
  return savePredictions(predictions);
}

export async function latestInvoicePrediction(invoiceLineId: string): Promise<AiPrediction | null> {
  const { rows: invoiceRows } = await pool.query(
    "SELECT id FROM esker_invoices WHERE id = $1",
    [invoiceLineId],
  );
  if (!invoiceRows[0]) throw new HttpError(404, "Invoice line not found.");
  const { rows } = await pool.query(
    `SELECT id, invoice_line_id, predicted_amount, confidence, reason, model, created_at
     FROM ai_predictions WHERE invoice_line_id = $1
     ORDER BY created_at DESC LIMIT 1`,
    [invoiceLineId],
  );
  if (!rows[0]) return null;
  return {
    ...rows[0],
    predicted_amount: rows[0].predicted_amount === null ? null : Number(rows[0].predicted_amount),
    confidence: Number(rows[0].confidence),
  };
}
