CREATE TABLE IF NOT EXISTS esker_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_type TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  vendor_number TEXT NOT NULL,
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
  line_item_number INTEGER NOT NULL,
  invoice_status TEXT NOT NULL CHECK (invoice_status IN ('Pending approval', 'Needs confirmation', 'Already posted', 'Future period')),
  source_invoice_status TEXT,
  verification_date DATE,
  erp_integration_date DATE,
  submitted_at TIMESTAMPTZ,
  service_period_start DATE,
  service_period_end DATE,
  confirmation_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (invoice_number, line_item_number)
);

ALTER TABLE esker_invoices ADD COLUMN IF NOT EXISTS source_invoice_status TEXT;
ALTER TABLE esker_invoices ADD COLUMN IF NOT EXISTS erp_integration_date DATE;
ALTER TABLE esker_invoices ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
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
