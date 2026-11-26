# Accrual-Agent

Accrual-Agent is a full-stack Esker invoice accrual management demo. It includes a React + TypeScript + Vite frontend, an Express + TypeScript REST API, and a PostgreSQL schema with sample Esker invoice lines.

The app simulates Esker data acquisition and SAP ERP posting. Optional AI predictions and invoice Q&A use SAP AI Core; they are advisory only and do not determine eligibility, approve, or post journals. The app does not include authentication or other accrual scenarios.

## Requirements

- Node.js 20 or newer
- npm
- Local development uses a bundled PostgreSQL-compatible PGlite database; a separate PostgreSQL 14+ server is optional.

## Local database

`npm run dev` starts the local database, API and frontend. The database listens only on `127.0.0.1:5432`, persists under `backend/.local-db`, and applies `database/schema.sql` at startup. It does not seed sample invoices, so the Excel upload is the data source for this local workflow. The development database uses the connection string in `backend/.env.example`; change `DATABASE_URL` there if you use an external PostgreSQL server.

To initialize a separate PostgreSQL database instead, create it and apply the schema from the repository root:

```powershell
createdb accrual_agent
psql -d accrual_agent -f database/schema.sql
```

Optional demo seed rows can be added with `psql -d accrual_agent -f database/seed.sql`.

## Import invoice data from Excel

On the **Dashboard** invoice table or in the workflow's **Acquire data** step, choose **Upload Excel** and select an `.xlsx` workbook (up to 5 MB). The importer scans worksheets for invoice headers, so summary tabs and unrelated GL journal sheets are ignored; blank rows and the "Total number of records" footer are skipped. The uploaded file is processed in memory and is not saved by the application.

The invoice worksheet should include vendor name, company code, invoice number, invoice date, currency, line amount and GL account. Esker fields such as vendor number, invoice type, transaction type, GL description, tax code, goods receipt, WBS, line number, invoice status and verification date are also imported when present. Blank or duplicate source line numbers are assigned stable line numbers, and repeated imports update unposted, unallocated lines without duplicating them. Journal-linked and already-posted rows are left unchanged.

Raw invoice statuses are preserved separately. "Paid", "Paid in full" and "Fully paid" lines are excluded from invoice listings and accrual proposals; "Pending payment" lines are mapped to **Pending approval**. Unknown source statuses are marked **Needs confirmation** so Finance can confirm eligibility. Credit and zero-value lines remain visible for review but cannot be allocated to an accrual journal. After import, company and currency filters are populated from the imported data; KPI totals are scoped to one currency at a time.

The Dashboard invoice table includes the imported line fields and current eligibility details in a horizontally scrollable view, with 10 rows per page by default. The separate **Invoice Accruals** page opens directly to the **Acquire data** workflow step, with workbook upload and the full processing stepper available without a separate Start processing action. Proceed through validation, allocation, approval, simulated posting and completion from this page; the **Journal Documents** action remains available in its header.

Re-apply `database/schema.sql` to an existing external PostgreSQL database before importing so the source-status and Excel date columns are added:

```powershell
psql -d accrual_agent -f database/schema.sql
```

## Configure and run

Copy the example environment files:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

Install dependencies and run the local database, API and frontend from the repository root:

```powershell
npm install
npm --prefix backend install
npm --prefix frontend install
npm run dev
```

The API is available at `http://localhost:4000/api` and the Vite app at `http://localhost:5173`. Configure the frontend API URL with `VITE_API_URL` in `frontend/.env`; configure `PORT`, `DATABASE_URL`, `FRONTEND_ORIGIN` and optionally `ACCRUAL_LIABILITY_ACCOUNT` in `backend/.env`. The local database data persists between runs and is ignored by Git.

## SAP AI Core

Set these values in `backend/.env` to enable AI predictions and the assistant. The frontend never receives AI Core credentials.

- `AICORE_AUTH_URL`, `AICORE_CLIENT_ID`, `AICORE_CLIENT_SECRET`
- `AICORE_API_URL`, `AICORE_DEPLOYMENT_ID`, `AICORE_RESOURCE_GROUP`
- Optional `AICORE_INFERENCE_PATH` (defaults to `/v2/inference/deployments/{deploymentId}/chat/completions`) and `AICORE_API_VERSION` (sent as the `api-version` query parameter)

The backend obtains and briefly caches client-credentials tokens. The configured GPT deployment uses resource group `default` and API version `2024-10-21`; adjust these values for another deployment. Inference omits `temperature` because this model only accepts its default. If inference or response validation fails, invoice predictions are stored with confidence `0` and reason `AI unavailable`; rule-engine eligibility and manual Finance decisions remain authoritative. Apply the updated `database/schema.sql` to add the `ai_predictions` table.

Check the configured token and deployed model with:

```powershell
npm run test:aicore
```

This command requires the SAP AI Core environment variables in `backend/.env`.

Build both applications with:

```powershell
npm run build
```

## Workflow

1. Review invoice lines and eligibility on the dashboard. Export the filtered table as CSV or open a line for its full details.
2. Upload an Esker `.xlsx` workbook in the workflow's Acquire data step, validate it, and select eligible lines. A Finance confirmation is required for lines with an unconfirmed service period.
3. Review the balanced expense debit / accrual liability credit journal and approve or return it for correction.
4. Simulate SAP posting, then download the generated GL CSV.
5. Record reconciliation evidence and actual values. Reversal is available in the next period only after evidence is verified.

All journal and reconciliation state changes, as well as each AI prediction, are written to `audit_logs`.

## REST API

- `GET /api/invoices` and `GET /api/invoices/:id`
- `POST /api/invoices/upload` (multipart form field `file`, `.xlsx`, maximum 5 MB)
- `POST /api/accruals/validate`, `POST /api/accruals/propose` and `POST /api/accruals/predict`
- `GET /api/invoices/:id/prediction`
- `POST /api/assistant/ask`
- `POST /api/journals`, `GET /api/journals`, `PATCH /api/journals/:id/approve`
- `POST /api/journals/:id/post`, `POST /api/journals/:id/evidence`, `POST /api/journals/:id/reverse`
- `GET /api/audit-logs`
- `GET /api/health`

Set `ACCRUAL_LIABILITY_ACCOUNT` in the backend environment to change the credit account used in proposed journals (default `219900`).
