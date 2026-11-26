export type Invoice = {
  id: string;
  invoice_type: string;
  transaction_type: string;
  vendor_number: string;
  vendor_name: string;
  company_code: string;
  invoice_number: string;
  invoice_date: string;
  currency: string;
  amount: number;
  gl_account: string;
  gl_account_description: string;
  tax_code: string;
  goods_receipt: string | null;
  wbs: string | null;
  line_item_number: number;
  invoice_status: string;
  source_invoice_status: string | null;
  verification_date: string | null;
  erp_integration_date: string | null;
  submitted_at: string | null;
  service_period_start: string | null;
  service_period_end: string | null;
  confirmation_note: string | null;
  eligibility_status: string;
  eligibility_reason: string;
  allocated?: boolean;
};

export type JournalLine = {
  invoiceId: string;
  invoiceNumber: string;
  vendorName: string;
  glAccount: string;
  glDescription: string;
  amount: number;
  creditAccount: string;
};

export type Journal = {
  id: string;
  company_code: string;
  currency: string;
  period: string;
  total_amount: number;
  status: string;
  document_number: string | null;
  approval_comment: string | null;
  evidence_reference: string | null;
  actual_amount: number | null;
  evidence_verified: boolean;
  reversal_period: string | null;
  created_at: string;
  lines?: JournalLine[];
  line_count?: number;
  variance?: number | null;
};

export type AuditLog = {
  id: string;
  user_name: string;
  action: string;
  record_type: string;
  record_id: string;
  details: Record<string, unknown>;
  created_at: string;
};

export type ValidationLine = {
  id: string;
  invoiceNumber: string;
  vendorName: string;
  amount: number;
  currency: string;
  status: string;
  awaitingConfirmation: boolean;
  confirmationRequired: boolean;
  eligible: boolean;
  reason: string | null;
};

export type ValidationResult = {
  period: string;
  companyCode: string;
  currency: string;
  checks: { name: string; status: string }[];
  lines: ValidationLine[];
  eligibleAmount: number;
};

export type Prediction = {
  id: string;
  invoice_line_id: string;
  predicted_amount: number | null;
  confidence: number;
  reason: string;
  model: string;
  created_at: string;
};

export type InvoiceImportResult = {
  importId: string;
  sheet: string;
  importedCount: number;
  protectedRows: number;
  skippedRows: number;
  invoiceDateStart: string;
  invoiceDateEnd: string;
  companyCodes: string[];
  currencies: string[];
};
