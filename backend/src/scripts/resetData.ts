import { pool } from "../db/pool";

const flags = new Set(process.argv.slice(2).filter((arg) => arg.startsWith("--")));

if (!flags.has("--yes")) {
  console.error(
    [
      "Refusing to delete data without --yes.",
      "",
      "Usage:",
      "  node dist/scripts/resetData.js --yes              clear invoices, journals and AI predictions",
      "  node dist/scripts/resetData.js --yes --term       also clear term contract imports and recommendations",
      "  node dist/scripts/resetData.js --yes --audit      also clear audit logs",
      "",
      "Paid invoices, posted journals and journal-linked lines are cleared as well; the database is left empty.",
    ].join("\n"),
  );
  process.exit(1);
}

async function main() {
  const withTermContracts = flags.has("--term");
  const withAudit = flags.has("--audit");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const targets: { table: string; sql: string }[] = [
      { table: "ai_predictions", sql: "DELETE FROM ai_predictions" },
      { table: "journal_lines", sql: "DELETE FROM journal_lines" },
      { table: "journals", sql: "DELETE FROM journals" },
      { table: "esker_invoices", sql: "DELETE FROM esker_invoices" },
    ];

    if (withTermContracts) {
      targets.push(
        { table: "term_contract_recommendations", sql: "DELETE FROM term_contract_recommendations" },
        { table: "term_contract_grn_history", sql: "DELETE FROM term_contract_grn_history" },
        { table: "term_contract_monthly_amounts", sql: "DELETE FROM term_contract_monthly_amounts" },
        { table: "term_contract_po_items", sql: "DELETE FROM term_contract_po_items" },
        { table: "term_contract_imports", sql: "DELETE FROM term_contract_imports" },
      );
    }

    if (withAudit) {
      targets.push({ table: "audit_logs", sql: "DELETE FROM audit_logs" });
    }

    for (const target of targets) {
      const result = await client.query(target.sql);
      console.log(`${target.table}: deleted ${result.rowCount ?? 0} row(s)`);
    }

    await client.query("COMMIT");
    console.log("Reset complete.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

main()
  .then(() => pool.end())
  .catch(async (error) => {
    console.error(`Reset failed: ${error instanceof Error ? error.message : String(error)}`);
    await pool.end().catch(() => undefined);
    process.exitCode = 1;
  });
