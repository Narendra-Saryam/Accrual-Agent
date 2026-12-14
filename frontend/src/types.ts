export type Invoice = {
  id: string;
  invoice_type: string;
  transaction_type: string;
  vendor_number: string | null;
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
  cost_center: string | null;
  line_item_number: number;
  invoice_status: string;
  accrual_status: string;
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

export type EditableInvoiceFields = Partial<Pick<Invoice,
  | "invoice_type"
  | "transaction_type"
  | "vendor_number"
  | "vendor_name"
  | "company_code"
  | "invoice_number"
  | "invoice_date"
  | "currency"
  | "amount"
  | "gl_account"
  | "gl_account_description"
  | "tax_code"
  | "goods_receipt"
  | "wbs"
  | "cost_center"
  | "line_item_number"
  | "source_invoice_status"
  | "verification_date"
  | "erp_integration_date"
  | "submitted_at"
  | "service_period_start"
  | "service_period_end"
  | "confirmation_note"
>>;

export type JournalLine = {
  invoiceId: string;
  invoiceNumber: string;
  vendorName: string;
  glAccount: string;
  glDescription: string;
  amount: number;
  creditAccount: string;
  costCenter: string | null;
  wbs: string | null;
  taxCode: string | null;
  invoiceDate: string | null;
  lineItemNumber: number;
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

export type JournalPostingResult = {
  posted: boolean;
  documentNumber: string | null;
  responseXml: string;
  journal?: Journal;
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
  companyCode: string;
  vendorNumber: string | null;
  amount: number;
  currency: string;
  status: string;
  awaitingConfirmation: boolean;
  confirmationRequired: boolean;
  eligible: boolean;
  reason: string | null;
};

export type ValidationInvoice = {
  companyCode: string;
  vendorNumber: string | null;
  invoiceNumber: string;
  eligible: boolean;
  reason: string | null;
  lines: ValidationLine[];
};

export type ValidationResult = {
  period: string;
  companyCode: string;
  currency: string;
  checks: { name: string; status: string }[];
  invoices: ValidationInvoice[];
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

export type TermContractGRN = {
  materialDocument: string;
  postingDate: string;
  movementType: string;
};

export type TermContractSources = {
  sap: {
    source: string;
    materialText: string;
    contractPeriodSource: string;
    contractStartDate: string;
    contractEndDate: string;
    grnHistory: TermContractGRN[];
    relevantGRNs?: TermContractGRN[];
  };
  anacle: {
    source: string;
    createdThrough: string;
    purchaseOrderNumber?: string | null;
    itemNumber?: string | null;
    agreedContractAmount: number | null;
    contractAmountSource?: string | null;
    scheduledMonthlyAmount?: number | null;
    monthlyAmount?: number | null;
    amountMethod?: string | null;
  };
  sourceWorkbook: string;
  relatedAccrual?: {
    recommendationId: string;
    period: string;
    postingDocumentReference: string | null;
    amount: number;
  };
};

export type TermContractRecommendation = {
  id: string;
  po_number: string;
  item_number: string;
  company_code: string;
  currency: string;
  service_description: string;
  service_type: string;
  contract_start_date: string;
  contract_end_date: string;
  accounting_period: string;
  action_type: "Accrual" | "Reversal";
  grn_status: string;
  anacle_monthly_amount: number | null;
  proposed_amount: number | null;
  amount_method: string | null;
  confidence: number;
  status: string;
  reason: string;
  source_details: TermContractSources;
  related_accrual_id: string | null;
  related_accrual_document_reference: string | null;
  finance_review_comment: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  posting_document_reference: string | null;
  posted_at: string | null;
  reversal_document_reference: string | null;
  reversed_at: string | null;
};

export type TermContractImport = {
  id: string;
  original_filename: string;
  created_at: string;
  po_item_count: number;
  schedule_count: number;
  grn_history_count: number;
};

export type TermContractResult = {
  period: string;
  latestImport: TermContractImport | null;
  recommendations: TermContractRecommendation[];
  created?: number;
  warnings?: string[];
};
