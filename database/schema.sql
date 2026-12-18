CREATE TABLE IF NOT EXISTS esker_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_type TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  vendor_number TEXT,
  vendor_name TEXT NOT NULL,
  company_code TEXT NOT NULL,
  invoice_number TEXT NOT NULL,
  invoice_date DATE NOT NULL,
  currency CHAR(3) NOT NULL,
  amount NUMERIC(14, 2) NOT NULL,
  gl_account TEXT NOT NULL,
  gl_account_description TEXT NOT NULL,
  tax_code TEXT NOT NULL,
  goods_receipt TEXT,
  wbs TEXT,
  cost_center TEXT,
  line_item_number INTEGER NOT NULL,
  invoice_status TEXT NOT NULL CHECK (invoice_status IN ('Pending approval', 'Needs confirmation', 'Already posted', 'Future period')),
  accrual_status TEXT NOT NULL DEFAULT 'Needs Validation',
  source_invoice_status TEXT,
  verification_date DATE,
  erp_integration_date DATE,
  submitted_at TIMESTAMPTZ,
  service_period_start DATE,
  service_period_end DATE,
  confirmation_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT esker_invoices_identity_unique
    UNIQUE (company_code, vendor_number, invoice_number, line_item_number)
);

ALTER TABLE esker_invoices ADD COLUMN IF NOT EXISTS source_invoice_status TEXT;
ALTER TABLE esker_invoices ADD COLUMN IF NOT EXISTS erp_integration_date DATE;
ALTER TABLE esker_invoices ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
ALTER TABLE esker_invoices ADD COLUMN IF NOT EXISTS cost_center TEXT;
ALTER TABLE esker_invoices ADD COLUMN IF NOT EXISTS accrual_status TEXT NOT NULL DEFAULT 'Needs Validation';
ALTER TABLE esker_invoices ALTER COLUMN vendor_number DROP NOT NULL;
ALTER TABLE esker_invoices DROP CONSTRAINT IF EXISTS esker_invoices_invoice_number_line_item_number_key;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'esker_invoices_identity_unique'
      AND conrelid = 'esker_invoices'::regclass
  ) THEN
    ALTER TABLE esker_invoices
      ADD CONSTRAINT esker_invoices_identity_unique
      UNIQUE (company_code, vendor_number, invoice_number, line_item_number);
  END IF;
END
$$;
ALTER TABLE esker_invoices DROP CONSTRAINT IF EXISTS esker_invoices_amount_check;

CREATE TABLE IF NOT EXISTS journals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_code TEXT NOT NULL,
  currency CHAR(3) NOT NULL,
  period CHAR(7) NOT NULL,
  total_amount NUMERIC(14, 2) NOT NULL CHECK (total_amount >= 0),
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Approved', 'Returned', 'Posted', 'Reversed')),
  document_number TEXT UNIQUE,
  approval_comment TEXT,
  evidence_reference TEXT,
  actual_amount NUMERIC(14, 2),
  evidence_verified BOOLEAN NOT NULL DEFAULT FALSE,
  reversal_period CHAR(7),
  approved_at TIMESTAMPTZ,
  posted_at TIMESTAMPTZ,
  reversed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- FR-51 / FR-55 B2: deferred reversal at event time (AP invoice detection).
ALTER TABLE journals ADD COLUMN IF NOT EXISTS posting_date DATE;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS reversal_date DATE;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS reversal_reason TEXT DEFAULT '02';
ALTER TABLE journals ADD COLUMN IF NOT EXISTS intended_reversal_period VARCHAR(7);
ALTER TABLE journals ADD COLUMN IF NOT EXISTS reversal_period VARCHAR(7);
ALTER TABLE journals ADD COLUMN IF NOT EXISTS reversal_status TEXT DEFAULT 'Scheduled';
ALTER TABLE journals ADD COLUMN IF NOT EXISTS reversal_document_number TEXT;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS reversed_by TEXT;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS reversal_error TEXT;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS ap_invoice_document_number TEXT;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS ap_invoice_posted_at TIMESTAMPTZ;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS ap_invoice_company_code TEXT;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS ap_invoice_fiscal_year TEXT;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS last_sap_poll_at TIMESTAMPTZ;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS sap_poll_attempt_count INTEGER DEFAULT 0;
ALTER TABLE journals ADD COLUMN IF NOT EXISTS sap_poll_error TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'journals_reversal_status_check'
      AND conrelid = 'journals'::regclass
  ) THEN
    ALTER TABLE journals
      ADD CONSTRAINT journals_reversal_status_check
      CHECK (reversal_status IN ('Scheduled', 'Ready to Reverse', 'Reversed', 'Exception', 'Cancelled'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_journals_reversal_status ON journals (reversal_status, intended_reversal_period);
CREATE INDEX IF NOT EXISTS idx_journals_ap_invoice ON journals (ap_invoice_document_number);

-- Backfill reversal scheduling for journals created before FR-51.
UPDATE journals
SET posting_date = (date_trunc('month', (period || '-01')::date) + interval '1 month - 1 day')::date
WHERE posting_date IS NULL AND period ~ '^\d{4}-\d{2}$';
UPDATE journals
SET reversal_date = (date_trunc('month', posting_date) + interval '1 month')::date
WHERE reversal_date IS NULL AND posting_date IS NOT NULL;
UPDATE journals
SET intended_reversal_period = to_char(reversal_date, 'YYYY-MM')
WHERE intended_reversal_period IS NULL AND reversal_date IS NOT NULL;
UPDATE journals
SET reversal_period = intended_reversal_period
WHERE reversal_period IS NULL AND intended_reversal_period IS NOT NULL;
UPDATE journals
SET reversal_status = 'Reversed'
WHERE status = 'Reversed' AND reversal_status = 'Scheduled' AND reversal_document_number IS NULL;

CREATE TABLE IF NOT EXISTS journal_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id UUID NOT NULL REFERENCES journals(id) ON DELETE CASCADE,
  invoice_id UUID NOT NULL REFERENCES esker_invoices(id),
  debit_account TEXT NOT NULL,
  credit_account TEXT NOT NULL,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  UNIQUE (journal_id, invoice_id)
);

CREATE INDEX IF NOT EXISTS idx_esker_invoices_company_date ON esker_invoices(company_code, invoice_date);
CREATE INDEX IF NOT EXISTS idx_esker_invoices_vendor ON esker_invoices(vendor_name);
CREATE INDEX IF NOT EXISTS idx_journal_lines_invoice ON journal_lines(invoice_id);

CREATE TABLE IF NOT EXISTS ai_predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_line_id UUID NOT NULL REFERENCES esker_invoices(id) ON DELETE CASCADE,
  predicted_amount NUMERIC(14, 2),
  confidence NUMERIC(5, 2) NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  reason TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_predictions_line_created
  ON ai_predictions(invoice_line_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_name TEXT NOT NULL,
  action TEXT NOT NULL,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS term_contract_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  original_filename TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS term_contract_po_items (
  po_number TEXT NOT NULL,
  item_number TEXT NOT NULL,
  company_code TEXT NOT NULL,
  currency CHAR(3) NOT NULL,
  created_through TEXT NOT NULL,
  material_text TEXT NOT NULL,
  service_description TEXT NOT NULL,
  service_type TEXT NOT NULL,
  contract_period_source TEXT NOT NULL,
  anacle_po_number TEXT,
  anacle_item_number TEXT,
  contract_start_date DATE NOT NULL,
  contract_end_date DATE NOT NULL,
  agreed_contract_amount NUMERIC(14, 2),
  source_import_id UUID NOT NULL REFERENCES term_contract_imports(id),
  PRIMARY KEY (po_number, item_number),
  CHECK (contract_end_date >= contract_start_date),
  CHECK (agreed_contract_amount IS NULL OR agreed_contract_amount > 0)
);

ALTER TABLE term_contract_po_items ADD COLUMN IF NOT EXISTS anacle_po_number TEXT;
ALTER TABLE term_contract_po_items ADD COLUMN IF NOT EXISTS anacle_item_number TEXT;

CREATE TABLE IF NOT EXISTS term_contract_monthly_amounts (
  po_number TEXT NOT NULL,
  item_number TEXT NOT NULL,
  period CHAR(7) NOT NULL,
  monthly_amount NUMERIC(14, 2) NOT NULL CHECK (monthly_amount > 0),
  source_import_id UUID NOT NULL REFERENCES term_contract_imports(id),
  PRIMARY KEY (po_number, item_number, period)
);

CREATE TABLE IF NOT EXISTS term_contract_grn_history (
  po_number TEXT NOT NULL,
  item_number TEXT NOT NULL,
  material_document TEXT NOT NULL,
  posting_date DATE NOT NULL,
  movement_type TEXT NOT NULL,
  source_import_id UUID NOT NULL REFERENCES term_contract_imports(id),
  PRIMARY KEY (po_number, item_number, material_document, posting_date)
);

CREATE TABLE IF NOT EXISTS term_contract_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number TEXT NOT NULL,
  item_number TEXT NOT NULL,
  company_code TEXT NOT NULL,
  currency CHAR(3) NOT NULL,
  service_description TEXT NOT NULL,
  service_type TEXT NOT NULL,
  contract_start_date DATE NOT NULL,
  contract_end_date DATE NOT NULL,
  accounting_period CHAR(7) NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('Accrual', 'Reversal')),
  grn_status TEXT NOT NULL,
  anacle_monthly_amount NUMERIC(14, 2),
  proposed_amount NUMERIC(14, 2),
  amount_method TEXT,
  confidence NUMERIC(5, 2) NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  status TEXT NOT NULL CHECK (status IN ('Pending Finance Review', 'Needs Data', 'Approved', 'Returned', 'Superseded', 'Posted', 'Reversed')),
  reason TEXT NOT NULL,
  source_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_import_id UUID NOT NULL REFERENCES term_contract_imports(id),
  related_accrual_id UUID REFERENCES term_contract_recommendations(id),
  finance_review_comment TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  posting_document_reference TEXT,
  posted_by TEXT,
  posted_at TIMESTAMPTZ,
  reversal_document_reference TEXT,
  reversed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (proposed_amount IS NULL OR proposed_amount > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_term_contract_accrual_period_unique
  ON term_contract_recommendations (po_number, item_number, accounting_period)
  WHERE action_type = 'Accrual';
CREATE UNIQUE INDEX IF NOT EXISTS idx_term_contract_reversal_unique
  ON term_contract_recommendations (po_number, item_number, accounting_period)
  WHERE action_type = 'Reversal';
CREATE INDEX IF NOT EXISTS idx_term_contract_recommendations_period
  ON term_contract_recommendations (accounting_period, created_at DESC);
