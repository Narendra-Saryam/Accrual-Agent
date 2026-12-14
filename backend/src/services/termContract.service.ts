import type { PoolClient } from "pg";
import { pool } from "../db/pool";
import { HttpError } from "../types";
import { writeAudit } from "./auditService";
import { latestTermContractImport } from "./termContractImport.service";
import {
  amountForContractPeriod,
  contractAmountFromSchedule,
  shouldEvaluateContractPeriod,
} from "./termContractRules";

type PeriodInput = { period?: string };

function requirePeriod(period: string | undefined): string {
  if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new HttpError(400, "Accounting period must be in YYYY-MM format.");
  }
  return period;
}

async function recommendationRows(client: PoolClient, period: string) {
  const { rows } = await client.query(
    `SELECT recommendation.*,
       related.posting_document_reference AS related_accrual_document_reference
     FROM term_contract_recommendations recommendation
     LEFT JOIN term_contract_recommendations related
       ON related.id = recommendation.related_accrual_id
     WHERE recommendation.accounting_period = $1
     ORDER BY recommendation.created_at DESC, recommendation.po_number, recommendation.item_number`,
    [period],
  );
  return rows.map((row) => ({
    ...row,
    anacle_monthly_amount: row.anacle_monthly_amount === null ? null : Number(row.anacle_monthly_amount),
    proposed_amount: row.proposed_amount === null ? null : Number(row.proposed_amount),
    confidence: Number(row.confidence),
  }));
}

export async function listTermContractRecommendations(input: PeriodInput) {
  const period = requirePeriod(input.period);
  const client = await pool.connect();
  try {
    const latestImport = await latestTermContractImport(client);
    const importDetails = latestImport
      ? await client.query(
        `SELECT
           (SELECT count(*)::int FROM term_contract_po_items WHERE source_import_id = $1) AS po_item_count,
           (SELECT count(*)::int FROM term_contract_monthly_amounts WHERE source_import_id = $1) AS schedule_count,
           (SELECT count(*)::int FROM term_contract_grn_history WHERE source_import_id = $1) AS grn_history_count`,
        [latestImport.id],
      )
      : null;
    return {
      period,
      latestImport: latestImport ? { ...latestImport, ...importDetails!.rows[0] } : null,
      recommendations: await recommendationRows(client, period),
    };
  } finally {
    client.release();
  }
}

export async function evaluateTermContracts(input: PeriodInput) {
  const period = requirePeriod(input.period);
  const client = await pool.connect();
  const warnings: string[] = [];
  let created = 0;
  try {
    await client.query("BEGIN");
    const latestImport = await latestTermContractImport(client);
    if (!latestImport) throw new HttpError(409, "Upload a term-contract source workbook before evaluating a period.");
    const itemsResult = await client.query(
      `SELECT * FROM term_contract_po_items
       WHERE source_import_id = $1
         AND lower(trim(created_through)) IN ('anacle', 'yes', 'true')
       ORDER BY po_number, item_number`,
      [latestImport.id],
    );

    for (const item of itemsResult.rows) {
      const startDate = String(item.contract_start_date).slice(0, 10);
      const endDate = String(item.contract_end_date).slice(0, 10);
      const grnResult = await client.query(
        `SELECT material_document, posting_date, movement_type
         FROM term_contract_grn_history
         WHERE po_number = $1 AND item_number = $2 AND source_import_id = $3
         ORDER BY posting_date, material_document`,
        [item.po_number, item.item_number, latestImport.id],
      );
      const grnHistory = grnResult.rows.map((row) => ({
        materialDocument: row.material_document as string,
        postingDate: String(row.posting_date).slice(0, 10),
        movementType: row.movement_type as string,
      }));
      const currentPeriodReceipts = grnHistory.filter((grn) =>
        grn.movementType.trim() === "101" && grn.postingDate.slice(0, 7) === period,
      );
      if (!shouldEvaluateContractPeriod(period, startDate, endDate, grnHistory)) continue;
      const scheduleResult = await client.query(
        `SELECT period, monthly_amount
         FROM term_contract_monthly_amounts
         WHERE po_number = $1 AND item_number = $2 AND source_import_id = $3`,
        [item.po_number, item.item_number, latestImport.id],
      );
      const scheduledAmounts = new Map<string, number>(
        scheduleResult.rows.map((row) => [String(row.period).slice(0, 7), Number(row.monthly_amount)]),
      );
      const scheduleAmount = scheduledAmounts.get(period) ?? null;
      const agreedAmount = item.agreed_contract_amount === null ? null : Number(item.agreed_contract_amount);
      const derivedContractAmount = contractAmountFromSchedule(startDate, endDate, scheduledAmounts);
      const contractAmount = agreedAmount ?? derivedContractAmount;
      const contractAmountSource = agreedAmount !== null
        ? "PO Items (Agreed Contract Amount)"
        : derivedContractAmount !== null
          ? "Anacle budget total (sum of AMOUNT (S$))"
          : null;
      const sourceDetails = {
        sap: {
          source: "SAP PO Item Text (Material Text)",
          materialText: item.material_text,
          contractPeriodSource: item.contract_period_source,
          contractStartDate: startDate,
          contractEndDate: endDate,
          grnHistory,
        },
        anacle: {
          source: "Anacle",
          createdThrough: item.created_through,
          agreedContractAmount: contractAmount,
          contractAmountSource,
          purchaseOrderNumber: item.anacle_po_number,
          itemNumber: item.anacle_item_number,
          scheduledMonthlyAmount: scheduleAmount,
        },
        sourceWorkbook: latestImport.original_filename,
      };

      const hasCurrentPeriodGRN = currentPeriodReceipts.length > 0;
      if (hasCurrentPeriodGRN) {
        const staleRecommendation = await client.query(
          `SELECT id, status FROM term_contract_recommendations
           WHERE po_number = $1 AND item_number = $2 AND accounting_period = $3
             AND action_type = 'Accrual'
             AND status IN ('Pending Finance Review', 'Needs Data', 'Approved')
           FOR UPDATE`,
          [item.po_number, item.item_number, period],
        );
        if (staleRecommendation.rows[0]) {
          const receiptReferences = currentPeriodReceipts.map((grn) => grn.materialDocument).join(", ");
          await client.query(
            `UPDATE term_contract_recommendations SET status = 'Superseded',
               grn_status = 'Movement type 101 GRN posted in accounting period',
               reason = $2, source_details = $3, source_import_id = $4, updated_at = now()
             WHERE id = $1`,
            [
              staleRecommendation.rows[0].id,
              `A movement type 101 GRN (${receiptReferences}) is now posted in ${period}. This earlier accrual recommendation is superseded and cannot be approved or posted.`,
              JSON.stringify(sourceDetails),
              latestImport.id,
            ],
          );
          await writeAudit("Finance User", "Term contract accrual recommendation superseded by GRN", "term_contract_recommendation", staleRecommendation.rows[0].id, {
            poNumber: item.po_number,
            item: item.item_number,
            period,
            materialDocuments: currentPeriodReceipts.map((grn) => grn.materialDocument),
          }, client);
        }
      }
      if (!hasCurrentPeriodGRN) {
        const monthly = amountForContractPeriod(
          period,
          startDate,
          endDate,
          scheduledAmounts,
          contractAmount,
        );
        const enrichedSources = {
          ...sourceDetails,
          anacle: {
            ...sourceDetails.anacle,
            monthlyAmount: monthly?.amount ?? null,
            amountMethod: monthly?.method ?? null,
          },
        };
        const status = monthly ? "Pending Finance Review" : "Needs Data";
        const reason = monthly
          ? `No movement type 101 GRN was posted in ${period}. Recommend ${item.currency} ${monthly.amount.toFixed(2)} using ${monthly.method}.`
          : scheduledAmounts.size > 0
            ? `No movement type 101 GRN was posted in ${period}, but the Anacle schedule has no amount for this month; a variable schedule is not prorated.`
            : `No movement type 101 GRN was posted in ${period}, and neither an Anacle monthly amount nor a contract amount is available.`;
        const inserted = await client.query(
          `INSERT INTO term_contract_recommendations (
             po_number, item_number, company_code, currency, service_description, service_type,
             contract_start_date, contract_end_date, accounting_period, action_type, grn_status,
             anacle_monthly_amount, proposed_amount, amount_method, confidence, status, reason,
             source_details, source_import_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Accrual', $10, $11, $12, $13, $14, $15, $16, $17, $18)
           ON CONFLICT (po_number, item_number, accounting_period) WHERE action_type = 'Accrual'
           DO UPDATE SET
             company_code = EXCLUDED.company_code, currency = EXCLUDED.currency,
             service_description = EXCLUDED.service_description, service_type = EXCLUDED.service_type,
             contract_start_date = EXCLUDED.contract_start_date, contract_end_date = EXCLUDED.contract_end_date,
             grn_status = EXCLUDED.grn_status, anacle_monthly_amount = EXCLUDED.anacle_monthly_amount,
             proposed_amount = EXCLUDED.proposed_amount, amount_method = EXCLUDED.amount_method,
             confidence = EXCLUDED.confidence, status = EXCLUDED.status, reason = EXCLUDED.reason,
             source_details = EXCLUDED.source_details, source_import_id = EXCLUDED.source_import_id,
             updated_at = now()
           WHERE term_contract_recommendations.status = 'Needs Data'
           RETURNING id`,
          [
            item.po_number, item.item_number, item.company_code, item.currency,
            item.service_description, item.service_type, startDate, endDate, period,
            "No GRN in accounting period", scheduleAmount, monthly?.amount ?? null,
            monthly?.method ?? null, monthly?.confidence ?? 0, status, reason,
            JSON.stringify(enrichedSources), latestImport.id,
          ],
        );
        if (inserted.rowCount) {
          created += 1;
          await writeAudit("Finance User", "Term contract accrual recommended", "term_contract_recommendation", inserted.rows[0].id, {
            poNumber: item.po_number, item: item.item_number, period, amount: monthly?.amount ?? null, status,
          }, client);
        }
        continue;
      }

      const outstanding = await client.query(
        `SELECT accrual.*
         FROM term_contract_recommendations accrual
         WHERE accrual.po_number = $1 AND accrual.item_number = $2
           AND accrual.action_type = 'Accrual' AND accrual.status = 'Posted'
           AND accrual.accounting_period < $3
           AND NOT EXISTS (
             SELECT 1 FROM term_contract_recommendations reversal
             WHERE reversal.action_type = 'Reversal' AND reversal.related_accrual_id = accrual.id
           )
         ORDER BY accrual.accounting_period`,
        [item.po_number, item.item_number, period],
      );
      if (outstanding.rows.length > 1) {
        warnings.push(
          `PO ${item.po_number}, item ${item.item_number} has multiple unreversed posted accrual periods. Confirm which period the ${currentPeriodReceipts[0].materialDocument} receipt relates to before proposing a reversal.`,
        );
        continue;
      }
      if (outstanding.rows.length !== 1) continue;

      const accrual = outstanding.rows[0];
      const reversalSources = {
        ...sourceDetails,
        sap: {
          ...sourceDetails.sap,
          relevantGRNs: currentPeriodReceipts,
        },
        relatedAccrual: {
          recommendationId: accrual.id,
          period: accrual.accounting_period,
          postingDocumentReference: accrual.posting_document_reference,
          amount: Number(accrual.proposed_amount),
        },
      };
      const inserted = await client.query(
        `INSERT INTO term_contract_recommendations (
           po_number, item_number, company_code, currency, service_description, service_type,
           contract_start_date, contract_end_date, accounting_period, action_type, grn_status,
           anacle_monthly_amount, proposed_amount, amount_method, confidence, status, reason,
           source_details, source_import_id, related_accrual_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Reversal', $10, $11, $12, $13, $14, 'Pending Finance Review', $15, $16, $17, $18)
         ON CONFLICT DO NOTHING RETURNING id`,
        [
          item.po_number, item.item_number, item.company_code, item.currency,
          item.service_description, item.service_type, startDate, endDate, period,
          "Movement type 101 GRN posted after an accrual", accrual.anacle_monthly_amount,
          accrual.proposed_amount, accrual.amount_method, accrual.confidence,
          `Movement type 101 GRN ${currentPeriodReceipts.map((grn) => grn.materialDocument).join(", ")} posted in ${period} after the ${accrual.accounting_period} accrual. Propose reversal of the posted accrual in ${period}.`,
          JSON.stringify(reversalSources), latestImport.id, accrual.id,
        ],
      );
      if (inserted.rowCount) {
        created += 1;
        await writeAudit("Finance User", "Term contract accrual reversal recommended", "term_contract_recommendation", inserted.rows[0].id, {
          poNumber: item.po_number,
          item: item.item_number,
          period,
          accrualPeriod: accrual.accounting_period,
          amount: Number(accrual.proposed_amount),
        }, client);
      }
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return { ...(await listTermContractRecommendations({ period })), created, warnings };
}

export async function reviewTermContractRecommendation(
  id: string,
  body: { decision?: string; comment?: string },
) {
  if (!["approve", "return"].includes(body.decision ?? "")) {
    throw new HttpError(400, "Decision must be approve or return.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT * FROM term_contract_recommendations WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!rows[0]) throw new HttpError(404, "Term contract recommendation not found.");
    if (rows[0].status !== "Pending Finance Review" || rows[0].proposed_amount === null) {
      throw new HttpError(409, "Only amount-backed recommendations awaiting Finance review can be approved or returned.");
    }
    const approved = body.decision === "approve";
    const comment = body.comment?.trim() || (approved ? "Approved by Finance." : "Returned for Finance review.");
    await client.query(
      `UPDATE term_contract_recommendations SET status = $2, finance_review_comment = $3,
         reviewed_by = 'Finance Approver', reviewed_at = now(), updated_at = now()
       WHERE id = $1`,
      [id, approved ? "Approved" : "Returned", comment],
    );
    await writeAudit("Finance Approver", approved ? "Term contract recommendation approved" : "Term contract recommendation returned", "term_contract_recommendation", id, {
      decision: body.decision,
      comment,
    }, client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return getTermContractRecommendation(id);
}

export async function postTermContractRecommendation(id: string, documentReference?: string) {
  const reference = documentReference?.trim();
  if (!reference) throw new HttpError(400, "A SAP document reference is required to record a posting.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT * FROM term_contract_recommendations WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!rows[0]) throw new HttpError(404, "Term contract recommendation not found.");
    if (rows[0].status !== "Approved") {
      throw new HttpError(409, "Only Finance-approved recommendations can be posted.");
    }
    if (rows[0].action_type === "Reversal") {
      if (!rows[0].related_accrual_id) throw new HttpError(409, "The reversal is not linked to an accrual.");
      const related = await client.query(
        "SELECT id, status FROM term_contract_recommendations WHERE id = $1 FOR UPDATE",
        [rows[0].related_accrual_id],
      );
      if (!related.rows[0] || related.rows[0].status !== "Posted") {
        throw new HttpError(409, "The related accrual must still be posted before its reversal.");
      }
      await client.query(
        `UPDATE term_contract_recommendations SET status = 'Reversed',
           posting_document_reference = $2, posted_by = 'Finance Approver',
           posted_at = now(), updated_at = now()
         WHERE id = $1`,
        [id, reference],
      );
      await client.query(
        `UPDATE term_contract_recommendations SET status = 'Reversed',
           reversal_document_reference = $2, reversed_at = now(), updated_at = now()
         WHERE id = $1`,
        [rows[0].related_accrual_id, reference],
      );
    } else {
      await client.query(
        `UPDATE term_contract_recommendations SET status = 'Posted',
           posting_document_reference = $2, posted_by = 'Finance Approver',
           posted_at = now(), updated_at = now()
         WHERE id = $1`,
        [id, reference],
      );
    }
    await writeAudit("Finance Approver", rows[0].action_type === "Reversal"
      ? "Term contract accrual reversal recorded"
      : "Term contract accrual posting recorded", "term_contract_recommendation", id, {
      documentReference: reference,
      poNumber: rows[0].po_number,
      item: rows[0].item_number,
      period: rows[0].accounting_period,
      amount: Number(rows[0].proposed_amount),
    }, client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return getTermContractRecommendation(id);
}

async function getTermContractRecommendation(id: string) {
  const { rows } = await pool.query(
    `SELECT recommendation.*,
       related.posting_document_reference AS related_accrual_document_reference
     FROM term_contract_recommendations recommendation
     LEFT JOIN term_contract_recommendations related
       ON related.id = recommendation.related_accrual_id
     WHERE recommendation.id = $1`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, "Term contract recommendation not found.");
  return {
    ...rows[0],
    anacle_monthly_amount: rows[0].anacle_monthly_amount === null ? null : Number(rows[0].anacle_monthly_amount),
    proposed_amount: rows[0].proposed_amount === null ? null : Number(rows[0].proposed_amount),
    confidence: Number(rows[0].confidence),
  };
}
