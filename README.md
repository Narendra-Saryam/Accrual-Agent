# KUOK Accrual

KUOK Accrual is a full-stack invoice accrual application. It includes a React + TypeScript + Vite frontend, an Express + TypeScript REST API, and a PostgreSQL schema for Esker invoice lines.

The app imports Esker invoice data from Excel workbooks and prepares accrual journals for Finance review and SAP posting. Optional AI predictions and invoice Q&A use SAP AI Core; they are advisory only and do not determine eligibility or approve journals. The `mta.yaml` deployment uses SAP XSUAA and an Application Router for authentication and role-based API access. After Finance approval, the Invoice Accruals workflow posts the journal to SAP S/4HANA, stores the returned accounting document number, and keeps the GL CSV export available. Settings includes a separate SAP Integration Test that can send manually supplied SOAP payloads to the configured S/4HANA service.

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

Optional local sample rows can be added with `psql -d accrual_agent -f database/seed.sql`.

## Import invoice data from Excel

On the **Dashboard** invoice table or in the workflow's **Acquire data** step, choose **Upload Excel** and select an `.xlsx` workbook (up to 5 MB). The importer scans worksheets for invoice headers, so summary tabs and unrelated GL journal sheets are ignored; blank rows and the "Total number of records" footer are skipped. The uploaded file is processed in memory and is not saved by the application.

The invoice worksheet should include vendor name, company code, invoice number, invoice date, currency, line amount and GL account. Esker fields such as vendor number, invoice type, transaction type, GL description, tax code, goods receipt, WBS, cost center, line number, invoice status and verification date are also imported when present. Uploaded lines can be viewed and corrected in the Invoice Accruals validation step; changes are audited, and posted or journal-linked lines cannot be edited. Blank or duplicate source line numbers are assigned stable line numbers, and repeated imports update unposted, unallocated lines without duplicating them. Journal-linked and already-posted rows are left unchanged.

Raw invoice statuses are preserved separately. "Paid", "Paid in full" and "Fully paid" lines are excluded from invoice listings and accrual proposals; "Pending payment" lines are mapped to **Pending approval**. Unknown source statuses are marked **Needs confirmation** so Finance can confirm eligibility. Credit and zero-value lines remain visible for review but cannot be allocated to an accrual journal. After import, company and currency filters are populated from the imported data; KPI totals are scoped to one currency at a time.

The Dashboard invoice table includes the imported line fields and current eligibility details in a horizontally scrollable view, with 10 rows per page by default. The separate **Invoice Accruals** page opens directly to the **Acquire data** workflow step, with workbook upload and the full processing stepper available without a separate Start processing action. Proceed through validation, allocation, approval and SAP posting from this page; the **Journal Documents** action remains available in its header. Approved journals are posted to SAP S/4HANA from the workflow, and the returned document number is stored on the journal.

## Term Contract Accruals

Open **Term Contract Accruals** under **Scenarios**. The workflow is isolated from Esker Invoice Accruals and uses a separate upload, API and set of database tables. Source data is provided in an `.xlsx` workbook, and no sample PO amounts or GRN transactions are preloaded.

The workbook must contain:

- **PO Items** (or **SAP PO Items**) with `PO Number`, `Item`, `Company Code`, `Currency`, `Created Through`, and `Material Text`. The source must identify Anacle-created POs as `Anacle`, `Yes`, or `True`. Include `Service Description` and `Service Type` where available. Include `Contract Start Date` and `Contract End Date`, or include both dates in the SAP Material Text so the importer can extract them. `Agreed Contract Amount` is optional and is only used for an even monthly calculation when no Anacle schedule is present. For raw Anacle budget exports, add `Anacle PO Number` and `Anacle Item` to map the Anacle reference and item to the SAP PO item; mappings must be unique.
- **SAP GRN History** (also accepts **SAP PO History** or **GRN History**) with `PO Number`, `Item`, `Material Document`, `Posting Date`, and `Movement Type`. This sheet is required, including when it has headers only and no receipts: it is the uploaded snapshot used to decide whether there was no current-period GRN. Movement type `101` is counted as a goods receipt; accounting period is determined from its posting date.
- **Anacle Schedule** (or **Monthly Amounts**) is optional. A normalized schedule contains `PO Number`, `Item`, `Period` (`YYYY-MM`), and `Monthly Amount`, one row per item and month. The `Monthly_Amounts` template headers `SAP_PO_Number`, `Anacle_Contract_Number`, `Item_No`, `Accounting_Period`, and `Amount` are also accepted when mapped through the PO Items cross-reference. Raw Anacle budget sheets (`Anacle Export`, `Anacle Budget`, or `Budgets`) may instead provide `ACCOUNTING PERIOD` and `AMOUNT (S$)`; the importer reads `NUMBER:` and `ITEM NO.` report metadata and maps them through the PO Items cross-reference. Month names such as `September 2026` are accepted. Only `AMOUNT (S$)` is used; `BALANCE AMOUNT (S$)` is ignored. When the schedule covers every month of the contract period, the budget amounts are summed as the contract amount (for example, PO `EA12/PO/2506/2210` has 31 monthly budgets totalling SGD 1,814,764.00). A partial schedule is never summed, so the contract amount falls back to the optional `Agreed Contract Amount`. Scheduled values are used as supplied. If a schedule exists but omits the evaluated month, the application does not assume the amount is constant and will mark the recommendation **Needs Data**.

Select an accounting month and choose **Evaluate period** after importing. The service period uses inclusive calendar months; when no monthly schedule exists, a supplied agreed contract amount is divided by the number of contract months and rounded to cents. The contract amount retained as evidence comes from Anacle when a complete budget schedule is uploaded, otherwise from the workbook's `Agreed Contract Amount`. Partial-month proration is not defined and is not calculated. A missing amount is shown as **Needs Data**, never as an invented proposal. Service type is taken from the workbook when supplied, otherwise recognized from material-text keywords for cleaning, maintenance, and security services.

An eligible month without a movement type `101` receipt creates a recommendation in **Pending Finance Review**. A later-month receipt can create a reversal recommendation only when exactly one earlier posted accrual for that PO item remains unreversed. If multiple accrual periods are outstanding, the system raises a Finance clarification warning instead of guessing which period the receipt settles. Each accrual is unique per PO, item, and accounting period; a reversal is unique per related accrual and reversal period.

Finance Approvers (or Admins) must explicitly approve a recommendation. Approval is the final workflow step in this application. Source text, uploaded monthly amounts, GRN posting dates/documents, Finance decisions, posting references, and reversal status are retained with the recommendation and audit log. This application does not post term contract accruals to SAP. Re-running an evaluation does not duplicate recommendations.

Apply `database/schema.sql` to an existing PostgreSQL database before using Scenario 2. Run the focused rules test with `npm run test:term-contract`, and build both applications with `npm run build`.

## Data and integration boundaries

The application uses uploaded Esker Excel data and does not call an Esker API or connect to SAP HANA. AI predictions are advisory; Finance approval remains in the workflow. After approval, Invoice Accruals posts the journal to SAP S/4HANA through the configured destination, stores the returned accounting document number, and keeps the GL CSV export available. The separate SAP Integration Test in Settings can also send manually supplied SOAP payloads to the configured S/4HANA service. Use representative, non-sensitive workbook data.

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

The API is available at `http://localhost:4000/api` and the Vite app at `http://localhost:5173`. Configure `PORT`, `DATABASE_URL`, `FRONTEND_ORIGIN`, `DEFAULT_COST_CENTER` and optionally `SAP_POSTING_USER` and `ACCRUAL_LIABILITY_ACCOUNT` in `backend/.env`. `DEFAULT_COST_CENTER` is required for Invoice Accruals posting and must be a valid SAP cost center for the posting company code. The API now requires XSUAA credentials and a valid token; for end-to-end local login, use the Application Router workflow below instead of calling the backend directly. The local database data persists between runs and is ignored by Git.

## SAP AI Core

Set these values in `backend/.env` to enable AI predictions and the assistant. The frontend never receives AI Core credentials.

- `AICORE_AUTH_URL`, `AICORE_CLIENT_ID`, `AICORE_CLIENT_SECRET`
- `AICORE_API_URL`, `AICORE_DEPLOYMENT_ID`, `AICORE_RESOURCE_GROUP`
- Optional `AICORE_INFERENCE_PATH` (defaults to `/v2/inference/deployments/{deploymentId}/chat/completions`) and `AICORE_API_VERSION` (sent as the `api-version` query parameter)

For a Cloud Foundry deployment, set the same variables on the backend app with `cf set-env <app> <NAME> <VALUE>` and restart it. Use `AICORE_RESOURCE_GROUP=default` unless your AI Core deployment belongs to a different resource group; the deployment configuration ID is not the resource group. Do not commit the client secret.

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

## XSUAA authentication and Cloud Foundry deployment

The MTA deploys the React frontend and Express API behind the SAP Application Router. XSUAA validates user sessions and JWTs; the backend independently validates forwarded JWTs and checks role scopes. The `PostgreSQL_DEV` service instance is referenced as an existing service by the MTA. Use a PostgreSQL service instance with that name in the target space, or update the resource name in `mta.yaml`.

Install the Cloud MTA Build Tool (`mbt`) and the Cloud Foundry MultiApps CLI plugin, target the desired org and space, then build and deploy:

```powershell
cf target
cf service PostgreSQL_DEV
npm --prefix backend install
npm --prefix frontend install
npm run build
mbt build -t mta_archives
cf deploy mta_archives/kuok-accrual-app_1.0.0.mtar
cf set-env kuok-accrual-backend DEFAULT_COST_CENTER <optional-fallback-cost-center>
cf set-env kuok-accrual-backend SAP_POSTING_USER <sap-user>
cf restage kuok-accrual-backend
```

The cost center for each SAP line comes from the imported invoice row (`Cost center` column in the Esker export). `DEFAULT_COST_CENTER` is only a fallback for rows that have no cost center, so a single deployment can post several company codes as long as each sheet carries the right cost center per row. A journal cannot be posted if a selected row has neither value. `SAP_POSTING_USER` is optional and defaults to `MARK9-BATCH`. `SAP_JOURNAL_MESSAGE_SHAPE` selects the SOAP message shape and defaults to `bulk`:

- `bulk` builds `JournalEntryBulkCreateRequest` and posts it to `.../journalentrycreaterequestconfi/...`. This is the working DEV contract: that endpoint's WSDL declares `JournalEntryBulkCreateRequest` as its input message.
- `single` builds a bare `JournalEntryCreateRequest` and posts it to the same endpoint. Keep it only as a rollback switch; SAP's XI mapping rejects it in DEV.

Do not post to `.../journalentrybulkcreationreques/...`: in DEV that endpoint returns a generic `Web service processing error` fault even for a valid bulk payload. The manual settings routes (`/api/settings/post/single` and `/api/settings/post/bulk`) still target their respective endpoints for diagnostics.

Journal posting uses the selected journal's period, not today's date: `PostingDate` is the last day of that period and `ReversalDate` is the first day of the following month. This keeps the entry inside the posting period finance has opened in SAP; a closed period fails with `Posting period <period> <year> is not open for variant <company>`. Tax codes from the sheet are omitted from the accrual items by default because SAP rejects them with `Tax statement item missing for tax code <code>` (the balancing line carries no tax). Set `SAP_INCLUDE_TAX_CODE=true` only if the target interface posts a real tax statement line.

The MTA creates the `kuok-accrual-xsuaa` service from `xs-security.json` and binds it to both apps; it also binds the existing `PostgreSQL_DEV` service to the backend. The MTA module and XSUAA names have changed from `accrual-management-*` to `kuok-accrual-*`. Deploying this renamed MTA creates new Cloud Foundry apps and a new XSUAA service; it does not rename or remove the existing apps or service. Verify the new deployment and assign users to its new KUOK Accrual role collections before retiring any old resources. The existing `accrual-xsuaa` instance is left untouched because its reported generated `xsappname` and `shared` tenant mode do not match the application descriptor. XSUAA app names are fixed at service creation, and changing tenant mode can require replacing an instance. The XSUAA redirect allow-list includes the current `ap11` Cloud Foundry domain and the local router callback; replace the CF domain with the target landscape's domain when deploying elsewhere.

The backend uses `@sap/xsenv` and `@sap/xssec` (with `@types/sap__xsenv` for TypeScript); the router uses `@sap/approuter`. Run the focused authorization test with `npm --prefix backend run test:authz`. For manual service creation outside the MTA:

```powershell
cf create-service xsuaa application kuok-accrual-xsuaa -c xs-security.json
cf bind-service kuok-accrual-backend kuok-accrual-xsuaa
cf bind-service kuok-accrual-backend PostgreSQL_DEV
cf bind-service kuok-accrual-approuter kuok-accrual-xsuaa
cf restage kuok-accrual-backend
cf restage kuok-accrual-approuter
```

When binding manually, bind the backend to the existing PostgreSQL service as well. Keep XSUAA credentials in Cloud Foundry service bindings; do not place them in frontend variables or source files. The existing single-app `manifest.yml` binds XSUAA so the API does not start unsecured, but it does not provide an Application Router and is not the authenticated frontend deployment path. Use the MTA deployment for browser login.

### BTP role collections

`xs-security.json` declares the `FinanceUser`, `FinanceApprover`, `Admin` and `Auditor` role templates and matching role collections. After deployment, open the subaccount's **Security → Role Collections** page, open each `KUOK Accrual ...` collection, and assign the appropriate users or identity-provider groups. Then verify user assignments under **Security → Users**. The backend grants API access only when a validated XSUAA token contains one of the application's scopes.

The backend permits invoice and journal reads to all four roles. Finance Users can upload invoices, propose accruals, create journals and record evidence. Finance Approvers can validate recommendations, approve journals, record reconciliation evidence, reverse journals, and use the assistant. Administrators can perform all actions. Auditors can read application records and audit logs, but cannot perform mutations; audit logs are restricted to Auditors and Administrators.

### Local authentication test

Local authentication uses the correctly configured `kuok-accrual-xsuaa` instance created from `xs-security.json`. The older `accrual-xsuaa` instance has a different generated app name and shared tenant mode, so it does not match this application's scopes and localhost redirect configuration. Create a fresh key for the correctly configured instance:

```powershell
cf create-service-key kuok-accrual-xsuaa local-dev
.\scripts\configure-local-xsuaa.ps1
```

The helper reads the service key locally without printing it and creates `backend/default-env.json` and `approuter/default-env.json` with the same XSUAA binding. The router file also configures the `kuok-accrual-backend` destination at `http://localhost:4000` with `forwardAuthToken: true`. Both files are ignored by Git. Build the UI, then start the backend on port `4000`:

```powershell
npm run build
$env:SERVE_FRONTEND = "true"
$env:PORT = "4000"
npm --prefix backend start
```

In another terminal, start the Application Router on port `5000`:

```powershell
$env:NODE_ENV = "development"
$env:PORT = "5000"
npm --prefix approuter start
```

Open `http://localhost:5000`; the router should redirect to the configured identity provider and return to the application after sign-in. Do not test by opening the backend port directly; API requests there require a valid XSUAA bearer token.

### Authentication checks

After deployment, open the Application Router URL in a private browser window to verify login. An unauthenticated API request must be rejected:

```powershell
curl.exe -i https://<application-router-host>/api/health
```

The router redirects browser sessions to sign-in; a direct unauthenticated backend API request returns `401`. A logged-in user without the required scope receives `403`. For each role collection, verify a permitted operation and the expected denied operations:

- **KUOK Accrual Finance User:** invoice upload and journal creation permitted; approval and audit-log access return `403`.
- **KUOK Accrual Finance Approver:** journal approval permitted; invoice upload and audit-log access return `403`.
- **KUOK Accrual Administrator:** operational actions and audit-log access permitted.
- **KUOK Accrual Auditor:** record and audit-log reads permitted; invoice upload, approval and other mutations return `403`.

Use a valid record and request payload when testing operations that proceed beyond authorization; otherwise application-level validation can return its own `4xx` response.

## Workflow

1. Review invoice lines and eligibility on the dashboard. Export the filtered table as CSV or open a line for its full details.
2. Upload an Esker `.xlsx` workbook in the workflow's Acquire data step, validate it, and select eligible lines. A Finance confirmation is required for lines with an unconfirmed service period.
3. Review the balanced expense debit / accrual liability credit journal and approve or return it for correction.
4. Post the approved journal to SAP S/4HANA from the SAP posting step. The returned SAP accounting document number is stored on the journal, and the GL CSV remains available for reconciliation. The **Download ZFIU6010 (Excel)** action is available while the journal is approved and after it is posted. It writes the KUOK ZFIU6010 column layout (data starts in row 1, no header row): one signed debit row per journal line against the expense G/L account and one balancing credit row against the journal's accrual liability account. `PostingDate` is the last day of the journal period, `ReversalDate` is the first day of the next month, and date fields use `DD.MM.YYYY`. Profit centre (column AJ) is populated only when a journal line supplies one; WBS/order columns are left blank because the current journal model does not carry them.
5. Record reconciliation evidence and actual values. Reversal is available in the next period only after evidence is verified.

All journal and reconciliation state changes, as well as each AI prediction, are written to `audit_logs`.

## REST API

- `GET /api/invoices` and `GET /api/invoices/:id`
- `POST /api/invoices/upload` (multipart form field `file`, `.xlsx`, maximum 5 MB)
- `POST /api/accruals/validate`, `POST /api/accruals/propose` and `POST /api/accruals/predict`
- `GET /api/term-contracts?period=YYYY-MM`, `POST /api/term-contracts/upload` and `POST /api/term-contracts/evaluate`
- `PATCH /api/term-contracts/:id/review`
- `GET /api/invoices/:id/prediction`
- `POST /api/assistant/ask`
- `POST /api/journals`, `GET /api/journals`, `PATCH /api/journals/:id/approve`
- `POST /api/journals/:id/post` posts an approved journal to SAP S/4HANA
- `GET /api/journals/:id/export-zfiu6010` downloads the KUOK ZFIU6010 GL-upload workbook for an approved or posted journal
- `POST /api/journals/:id/evidence` and `POST /api/journals/:id/reverse`
- `GET /api/audit-logs`
- `GET /api/health`

Set `ACCRUAL_LIABILITY_ACCOUNT` in the backend environment to change the credit account used in proposed journals (default `219900`).
