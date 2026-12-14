import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import type {
  AuditLog,
  EditableInvoiceFields,
  Invoice,
  Journal,
  Prediction,
  TermContractRecommendation,
  TermContractResult,
  ValidationResult,
} from "./types";

const money = (value: number, currency = "SGD") =>
  new Intl.NumberFormat("en-SG", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
const date = (value?: string | null) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-SG", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const periodDefault = "2026-11";
const invoiceMonthRangeKey = "accrualAgent.invoiceMonthRange";

function getValidationLines(validation?: ValidationResult | null) {
  return validation?.invoices.flatMap((invoice) => invoice.lines) ?? [];
}

type InvoiceMonthRangePublisher = (range: string, source: "uploaded" | "loaded") => void;
const InvoiceMonthRangeContext = createContext<InvoiceMonthRangePublisher | null>(null);

function useInvoiceMonthRangePublisher() {
  const publish = useContext(InvoiceMonthRangeContext);
  if (!publish) throw new Error("Invoice month range must be used inside the application shell.");
  return publish;
}

const lastUploadKey = "accrualAgent.lastUploadAt";
const sidebarCollapsedKey = "accrualAgent.sidebarCollapsed";
type LastUploadPublisher = () => void;
const LastUploadContext = createContext<LastUploadPublisher | null>(null);

function useLastUploadPublisher() {
  const publish = useContext(LastUploadContext);
  if (!publish) throw new Error("Last upload must be used inside the application shell.");
  return publish;
}

function formatUploadTimestamp(value: number | null) {
  if (!value) return "25 Nov 2026, 07:12";
  return new Intl.DateTimeFormat("en-SG", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

function formatInvoiceMonthRange(startDate?: string | null, endDate?: string | null): string {
  const formatMonth = (value?: string | null) => {
    const match = /^(\d{4})-(\d{2})/.exec(value ?? "");
    if (!match) return "";
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) return "";
    const name = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" })
      .format(new Date(Date.UTC(year, month - 1, 1)));
    return `${name}-${year}`;
  };
  const first = formatMonth(startDate);
  const last = formatMonth(endDate ?? startDate);
  if (!first) return "";
  return first === last ? first : `${first}-${last}`;
}

function invoiceMonthRangeFromRows(invoices: Invoice[]): string {
  const dates = invoices.map((invoice) => invoice.invoice_date.slice(0, 10)).sort();
  return dates.length ? formatInvoiceMonthRange(dates[0], dates[dates.length - 1]) : "";
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    grid: "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z",
    receipt: "M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8 M8 12h8 M8 16h4",
    journal: "M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5",
    reconcile: "M4 7h15l-3-3 M20 17H5l3 3 M4 7v5 M20 17v-5",
    reverse: "M4 7h15l-3-3 M20 17H5l3 3 M4 7v5 M20 17v-5",
    audit: "M8 3h8l4 4v14H4V3z M8 11h8 M8 15h8 M8 7h3",
    search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16z M21 21l-4.4-4.4",
    bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
    plus: "M12 5v14 M5 12h14",
    download: "M12 3v12 M7 10l5 5 5-5 M4 19v2h16v-2",
    upload: "M12 15V3 M7 8l5-5 5 5 M4 19v2h16v-2",
    chevron: "M9 18l6-6-6-6",
    close: "M18 6 6 18 M6 6l12 12",
    settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
    info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 16v-4 M12 8h.01",
    logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9",
    trash: "M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6 M10 11v5 M14 11v5",
    edit: "M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z",
    collapse: "M3 6h12 M3 12h12 M3 18h12 M21 8l-4 4 4 4",
    expand: "M3 6h12 M3 12h12 M3 18h12 M17 8l4 4-4 4",
  };
  return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] ?? paths.grid} /></svg>;
}

function Sidebar({ collapsed }: { collapsed: boolean }) {
  const location = useLocation();
  const activeInvoices = location.pathname === "/";
  const nav = (to: string, label: string, icon: string, active: boolean) => (
    <NavLink key={`${to}-${label}`} to={to} title={label} className={`side-link ${active ? "active" : ""}`}>
      <Icon name={icon} /><span>{label}</span>
    </NavLink>
  );
  const monitoring = [
    ["/journals", "Journal Documents", "journal"],
    ["/reconciliation", "Reconciliation", "reconcile"],
    ["/reversal", "Reversal Center", "reverse"],
    ["/audit", "Audit Trail", "audit"],
  ];
  return (
    <aside className={`sidebar ${collapsed ? "sidebar-collapsed" : ""}`}>
      <div className="side-section">WORKSPACE</div>
      {nav("/", "Dashboard", "grid", activeInvoices)}
      <div className="side-section side-section-spaced">SCENARIOS</div>
      {nav("/esker-invoices", "Invoice Accruals", "receipt", location.pathname === "/esker-invoices")}
      {nav("/term-contract-accruals", "Term Contract Accruals", "receipt", location.pathname === "/term-contract-accruals")}
      <div className="side-section side-section-spaced">MONITORING</div>
      {monitoring.map(([to, label, icon]) => nav(to, label, icon, location.pathname === to))}
      <div className="sidebar-bottom">
        <div className="environment-tag"><span className="live-dot" /> BTP ENVIRONMENT</div>
        <div className="profile"><div className="avatar">KB</div><div><b>Kuok Btp</b><small>kuok.btp@mark9solutions.com</small></div><span className="profile-more">···</span></div>
      </div>
    </aside>
  );
}

function Topbar({ lastUploadAt, sidebarCollapsed, onToggleSidebar }: { lastUploadAt: number | null; sidebarCollapsed: boolean; onToggleSidebar: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!profileOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!profileRef.current?.contains(event.target as Node)) setProfileOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [profileOpen]);
  const pageTitles: Record<string, string> = {
    "/": "Dashboard",
    "/esker-invoices": "Invoice Accruals",
    "/term-contract-accruals": "Term Contract Accruals",
    "/workflow": "Processing workflow",
    "/journals": "Journal Documents",
    "/reconciliation": "Reconciliation",
    "/reversal": "Reversal Center",
    "/audit": "Audit Trail",
    "/settings": "Settings",
  };
  return <header className="topbar">
    <div className="topbar-left">
      <div className="topbar-brand">
        <button type="button" className="sidebar-toggle" onClick={onToggleSidebar} aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!sidebarCollapsed} title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}><Icon name={sidebarCollapsed ? "expand" : "collapse"} /></button>
        <Link to="/" className="brand">
          <span className="brand-mark"><img src="/kuok-logo.png" alt="" /></span>
          <span><strong>KUOK</strong><small>ACCRUAL AGENT</small></span>
        </Link>
      </div>
      <div className="breadcrumbs"><span>Workspace</span><Icon name="chevron" /><strong>{pageTitles[location.pathname] ?? "Dashboard"}</strong></div>
    </div>
    <div className="top-actions"><span className="invoice-date-chip" aria-label={`Last Upload: Data ${formatUploadTimestamp(lastUploadAt)}`}><Icon name="upload" />Last Upload: Data {formatUploadTimestamp(lastUploadAt)}</span><button className="icon-button" aria-label="Notifications"><Icon name="bell" /><i /></button><div className="top-profile" ref={profileRef}>
      <button className="top-avatar" aria-label="Open profile menu" aria-haspopup="dialog" aria-expanded={profileOpen} onClick={() => setProfileOpen((open) => !open)}>KB</button>
      {profileOpen && <section className="profile-menu" role="dialog" aria-label="Profile menu">
        <div className="profile-menu-identity"><div className="profile-menu-avatar">KB</div><div><strong>Kuok Btp</strong><small>kuok.btp@mark9solutions.com</small></div></div>
        <div className="profile-menu-actions">
          <button onClick={() => { setProfileOpen(false); navigate("/settings"); }}><Icon name="settings" />Setting</button>
          <button onClick={() => setProfileOpen(false)}><Icon name="info" />About</button>
        </div>
        <div className="profile-menu-footer"><button onClick={() => setProfileOpen(false)}><Icon name="logout" />Log out</button></div>
      </section>}
    </div></div>
  </header>;
}

function Shell({ children }: { children: React.ReactNode }) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem(sidebarCollapsedKey) === "true");
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((current) => {
      const next = !current;
      localStorage.setItem(sidebarCollapsedKey, String(next));
      return next;
    });
  }, []);
  const [invoiceMonthRange, setInvoiceMonthRange] = useState(() => localStorage.getItem(invoiceMonthRangeKey) ?? "");
  const [lastUploadAt, setLastUploadAt] = useState<number | null>(() => {
    const stored = localStorage.getItem(lastUploadKey);
    return stored ? Number(stored) : null;
  });
  const publishLastUpload = useCallback<LastUploadPublisher>(() => {
    const uploadedAt = Date.now();
    setLastUploadAt(uploadedAt);
    localStorage.setItem(lastUploadKey, String(uploadedAt));
  }, []);
  const publishInvoiceMonthRange = useCallback<InvoiceMonthRangePublisher>((range, source) => {
    if (source === "loaded" && localStorage.getItem(invoiceMonthRangeKey)) return;
    setInvoiceMonthRange(range);
    if (range) localStorage.setItem(invoiceMonthRangeKey, range);
    else localStorage.removeItem(invoiceMonthRangeKey);
  }, []);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [chatQuestion, setChatQuestion] = useState("");
  const [chatAnswer, setChatAnswer] = useState("");
  const [chatError, setChatError] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const suggestedQuestions = [
    "How many invoices are pending approval?",
    "What is the current workflow state?",
    "Which lines need Finance confirmation?",
    "Show invoices for J.O.L. Environmental",
  ];
  const ask = async (event: React.FormEvent) => {
    event.preventDefault();
    setChatError("");
    setChatAnswer("");
    setChatBusy(true);
    try {
      const result = await api.askAssistant({ question: chatQuestion });
      setChatAnswer(result.answer);
    } catch (error) {
      setChatError(error instanceof Error ? error.message : "The assistant request failed.");
    } finally {
      setChatBusy(false);
    }
  };
  const clearChat = () => {
    setChatQuestion("");
    setChatAnswer("");
    setChatError("");
  };
  return <InvoiceMonthRangeContext.Provider value={publishInvoiceMonthRange}><LastUploadContext.Provider value={publishLastUpload}><div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}><Topbar lastUploadAt={lastUploadAt} sidebarCollapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} /><Sidebar collapsed={sidebarCollapsed} /><main className="main-area">{children}</main>
    <button className="assistant-fab" onClick={() => setAssistantOpen((open) => !open)} aria-label="Open assistant"><span>✦</span></button>
    {assistantOpen && <section className="assistant-chat" role="dialog" aria-modal="false" aria-labelledby="assistant-title">
      <header className="assistant-chat-header"><div><span className="assistant-spark">✦</span><div><b id="assistant-title">Accrual assistant</b><small>Answers from invoice data</small></div></div><div className="assistant-chat-actions"><button className="icon-button" onClick={clearChat} aria-label="Clear chat" title="Clear chat" disabled={chatBusy || (!chatQuestion && !chatAnswer && !chatError)}><Icon name="trash" /></button><button className="icon-button" onClick={() => setAssistantOpen(false)} aria-label="Close assistant"><Icon name="close" /></button></div></header>
      <div className="assistant-chat-body">
        <p className="assistant-welcome">Ask about invoices, approvals, journals, or the current workflow state.</p>
        {suggestedQuestions.map((question) => <button key={question} className="suggested-question" onClick={() => setChatQuestion(question)}>{question}</button>)}
        {chatBusy && <p className="assistant-status">Checking invoice data…</p>}
        {chatError && <p className="assistant-error" role="alert">{chatError}</p>}
        {chatAnswer && <p className="assistant-answer">{chatAnswer}</p>}
      </div>
      <form className="assistant-input-row" onSubmit={ask}>
        <input aria-label="Ask about invoices" value={chatQuestion} onChange={(event) => setChatQuestion(event.target.value)} placeholder="Ask about invoices, approvals or journal state…" maxLength={1000} />
        <button className="button button-primary" disabled={chatBusy || !chatQuestion.trim()} type="submit">{chatBusy ? "…" : "Ask"}</button>
      </form>
    </section>}
  </div></LastUploadContext.Provider></InvoiceMonthRangeContext.Provider>;
}

function PageTitle({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: React.ReactNode }) {
  return <div className="page-title"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="title-actions">{actions}</div>}</div>;
}

function ErrorBanner({ message, onClose }: { message: string; onClose?: () => void }) {
  return <div className="error-banner" role="alert"><span>!</span><div>{message}</div>{onClose && <button onClick={onClose} aria-label="Dismiss error"><Icon name="close" /></button>}</div>;
}

function StatusPill({ status }: { status: string }) {
  const type = status.toLowerCase().replace(/ /g, "-");
  return <span className={`status-pill status-${type}`}><i />{status}</span>;
}

const steps = ["Acquire data", "Validate", "Predict / Allocate", "Finance approval", "SAP posting", "Completed"];

function ConfidenceBadge({ confidence }: { confidence: number | null }) {
  if (confidence === null) return <span className="confidence-badge confidence-none">Not run</span>;
  const level = confidence >= 85 ? "high" : confidence >= 60 ? "medium" : "low";
  const label = level === "high" ? "High" : level === "medium" ? "Medium" : "Low";
  return <span className={`confidence-badge confidence-${level}`}>{label} · {confidence}%</span>;
}

const fieldLabels: Record<string, string> = {
  invoice_type: "Invoice type", transaction_type: "Transaction type", vendor_number: "Vendor number",
  vendor_name: "Vendor name", company_code: "Company code", invoice_number: "Invoice number",
  invoice_date: "Invoice date", currency: "Currency", amount: "Line amount", gl_account: "GL account",
  gl_account_description: "GL account description", tax_code: "Tax code", goods_receipt: "Goods receipt",
  wbs: "WBS element", cost_center: "Cost center", line_item_number: "Line item number", invoice_status: "Invoice status",
  source_invoice_status: "Source invoice status", verification_date: "Verification date",
  erp_integration_date: "ERP integration date", submitted_at: "Date/time submitted",
  service_period_start: "Service period start",
  service_period_end: "Service period end", confirmation_note: "Confirmation note",
};

function InvoiceDialog({ invoice, onClose, onEdit }: { invoice: Invoice; onClose: () => void; onEdit?: () => void }) {
  const [prediction, setPrediction] = useState<Prediction | null>(null);
  const [predictionLoading, setPredictionLoading] = useState(true);
  const [predictionError, setPredictionError] = useState("");
  useEffect(() => {
    let active = true;
    setPredictionLoading(true);
    setPredictionError("");
    api.invoicePrediction(invoice.id)
      .then((result) => { if (active) setPrediction(result); })
      .catch((error: Error) => { if (active) setPredictionError(error.message); })
      .finally(() => { if (active) setPredictionLoading(false); });
    return () => { active = false; };
  }, [invoice.id]);
  const fields = Object.keys(fieldLabels) as (keyof Invoice)[];
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal invoice-modal" role="dialog" aria-modal="true" aria-labelledby="invoice-dialog-title">
      <header className="modal-header"><div><div className="eyebrow">INVOICE LINE · {invoice.invoice_number}</div><h2 id="invoice-dialog-title">{invoice.vendor_name}</h2><p>{invoice.company_code} · Line {invoice.line_item_number}</p></div><button className="icon-button" onClick={onClose} aria-label="Close dialog"><Icon name="close" /></button></header>
      <div className="eligibility-box"><div><StatusPill status={invoice.eligibility_status} /><strong>Eligibility assessment</strong></div><p>{invoice.eligibility_reason}</p></div>
      <div className="prediction-detail"><div className="prediction-detail-heading"><strong>AI accrual prediction</strong>{prediction && <ConfidenceBadge confidence={prediction.confidence} />}</div>
        {predictionLoading ? <p>Loading prediction…</p> : predictionError ? <p className="assistant-error">{predictionError}</p> : prediction ? <><b className="prediction-detail-amount">{prediction.predicted_amount === null ? "—" : money(prediction.predicted_amount, invoice.currency)}</b><p>{prediction.reason}</p></> : <p>No AI prediction yet. Run Predict with AI in the Allocate step.</p>}
      </div>
      <div className="detail-grid">{fields.map((key) => {
        let value = invoice[key];
        if (key === "amount") value = money(invoice.amount, invoice.currency);
        if (["invoice_date", "verification_date", "erp_integration_date", "service_period_start", "service_period_end"].includes(key)) value = date(value as string | null);
        if (key === "submitted_at" && value) value = new Date(String(value)).toLocaleString("en-SG");
        return <div className="detail-item" key={key}><small>{fieldLabels[key]}</small><b>{value === null || value === "" ? "—" : String(value)}</b></div>;
      })}</div>
      <footer className="modal-footer">{onEdit && invoice.invoice_status !== "Already posted" && !invoice.allocated && <button className="button button-outline" onClick={onEdit}><Icon name="edit" /> Edit invoice</button>}<button className="button button-outline" onClick={onClose}>Close</button></footer>
    </section>
  </div>;
}

const invoiceEditFields: { key: keyof EditableInvoiceFields; label: string; type: string; required?: boolean; step?: string }[] = [
  { key: "invoice_type", label: fieldLabels.invoice_type, type: "text", required: true },
  { key: "transaction_type", label: fieldLabels.transaction_type, type: "text", required: true },
  { key: "vendor_number", label: fieldLabels.vendor_number, type: "text", required: true },
  { key: "vendor_name", label: fieldLabels.vendor_name, type: "text", required: true },
  { key: "company_code", label: fieldLabels.company_code, type: "text", required: true },
  { key: "invoice_number", label: fieldLabels.invoice_number, type: "text", required: true },
  { key: "invoice_date", label: fieldLabels.invoice_date, type: "date", required: true },
  { key: "currency", label: fieldLabels.currency, type: "text", required: true },
  { key: "amount", label: fieldLabels.amount, type: "number", required: true, step: "0.01" },
  { key: "gl_account", label: fieldLabels.gl_account, type: "text", required: true },
  { key: "gl_account_description", label: fieldLabels.gl_account_description, type: "text" },
  { key: "tax_code", label: fieldLabels.tax_code, type: "text" },
  { key: "goods_receipt", label: fieldLabels.goods_receipt, type: "text" },
  { key: "wbs", label: fieldLabels.wbs, type: "text" },
  { key: "cost_center", label: fieldLabels.cost_center, type: "text", required: true },
  { key: "line_item_number", label: fieldLabels.line_item_number, type: "number", required: true, step: "1" },
  { key: "source_invoice_status", label: fieldLabels.source_invoice_status, type: "text" },
  { key: "verification_date", label: fieldLabels.verification_date, type: "date" },
  { key: "erp_integration_date", label: fieldLabels.erp_integration_date, type: "date" },
  { key: "submitted_at", label: fieldLabels.submitted_at, type: "datetime-local" },
  { key: "service_period_start", label: fieldLabels.service_period_start, type: "date" },
  { key: "service_period_end", label: fieldLabels.service_period_end, type: "date" },
  { key: "confirmation_note", label: fieldLabels.confirmation_note, type: "text" },
];

function localDateTimeValue(value: string | null) {
  if (!value) return "";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

function invoiceEditValue(invoice: Invoice, key: keyof EditableInvoiceFields, type: string) {
  const value = invoice[key];
  return type === "datetime-local" ? localDateTimeValue(typeof value === "string" ? value : null) : value === null ? "" : String(value);
}

function InvoiceEditDialog({ invoice, onClose, onSaved }: { invoice: Invoice; onClose: () => void; onSaved: (invoice: Invoice) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(
    invoiceEditFields.map(({ key, type }) => [key, invoiceEditValue(invoice, key, type)]),
  ));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const hasChanges = invoiceEditFields.some(({ key, type }) => (draft[key] ?? "") !== invoiceEditValue(invoice, key, type));
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const updates = Object.fromEntries(invoiceEditFields.filter(({ key, type }) => (
        (draft[key] ?? "") !== invoiceEditValue(invoice, key, type)
      )).map(({ key, type }) => {
        const value = draft[key] ?? "";
        return [key, type === "number" ? Number(value) : key === "submitted_at" && value ? new Date(value).toISOString() : value];
      })) as EditableInvoiceFields;
      const updatedInvoice = await api.updateInvoice(invoice.id, updates);
      await onSaved(updatedInvoice);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The invoice changes could not be saved.");
    } finally {
      setSaving(false);
    }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section className="modal invoice-edit-modal" role="dialog" aria-modal="true" aria-labelledby="invoice-edit-title">
      <header className="modal-header"><div><div className="eyebrow">EDIT INVOICE LINE</div><h2 id="invoice-edit-title">{invoice.invoice_number}</h2><p>{invoice.vendor_name} · Line {invoice.line_item_number}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog" disabled={saving}><Icon name="close" /></button></header>
      <form onSubmit={save}>
        <div className="invoice-edit-grid">{invoiceEditFields.map((field) => <label key={field.key}>{field.label}{field.key === "source_invoice_status" && <small>Changing the source status recalculates the invoice status.</small>}<input type={field.type} step={field.step} required={field.required} value={draft[field.key] ?? ""} onChange={(event) => setDraft((current) => ({ ...current, [field.key]: event.target.value }))} /></label>)}</div>
        <div className="invoice-edit-readonly"><b>Current invoice status:</b> {invoice.invoice_status} <span>Eligibility is recalculated by the accrual rules.</span></div>
        {error && <ErrorBanner message={error} />}
        <footer className="modal-footer"><button type="button" className="button button-outline" disabled={saving} onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={saving || !hasChanges}>{saving ? "Saving…" : "Save changes"}</button></footer>
      </form>
    </section>
  </div>;
}

const invoiceTableFields: { key: keyof Invoice; label: string }[] = [
  { key: "invoice_type", label: fieldLabels.invoice_type },
  { key: "transaction_type", label: fieldLabels.transaction_type },
  { key: "vendor_number", label: fieldLabels.vendor_number },
  { key: "vendor_name", label: fieldLabels.vendor_name },
  { key: "company_code", label: fieldLabels.company_code },
  { key: "invoice_number", label: fieldLabels.invoice_number },
  { key: "invoice_date", label: fieldLabels.invoice_date },
  { key: "currency", label: fieldLabels.currency },
  { key: "amount", label: fieldLabels.amount },
  { key: "gl_account", label: fieldLabels.gl_account },
  { key: "gl_account_description", label: fieldLabels.gl_account_description },
  { key: "tax_code", label: fieldLabels.tax_code },
  { key: "goods_receipt", label: fieldLabels.goods_receipt },
  { key: "wbs", label: fieldLabels.wbs },
  { key: "cost_center", label: fieldLabels.cost_center },
  { key: "line_item_number", label: fieldLabels.line_item_number },
  { key: "source_invoice_status", label: fieldLabels.source_invoice_status },
  { key: "invoice_status", label: fieldLabels.invoice_status },
  { key: "eligibility_status", label: "Current status" },
  { key: "eligibility_reason", label: "Status reason" },
  { key: "verification_date", label: fieldLabels.verification_date },
  { key: "erp_integration_date", label: fieldLabels.erp_integration_date },
  { key: "submitted_at", label: fieldLabels.submitted_at },
  { key: "service_period_start", label: fieldLabels.service_period_start },
  { key: "service_period_end", label: fieldLabels.service_period_end },
  { key: "confirmation_note", label: fieldLabels.confirmation_note },
  { key: "allocated", label: "Allocated" },
];

function invoiceTableValue(invoice: Invoice, key: keyof Invoice) {
  if (key === "amount") return money(invoice.amount, invoice.currency);
  if (["invoice_date", "verification_date", "erp_integration_date", "service_period_start", "service_period_end"].includes(key)) {
    return date(invoice[key] as string | null);
  }
  if (key === "submitted_at") return invoice.submitted_at ? new Date(invoice.submitted_at).toLocaleString("en-SG") : "—";
  if (key === "invoice_status" || key === "eligibility_status") return <StatusPill status={String(invoice[key] ?? "—")} />;
  if (key === "allocated") return <StatusPill status={invoice.allocated ? "Allocated" : "Not allocated"} />;
  const value = invoice[key];
  return value === null || value === "" ? "—" : String(value);
}

function InvoiceRecordsTable({ invoices, onSaved, validation }: { invoices: Invoice[]; onSaved: (invoice: Invoice) => void | Promise<void>; validation?: ValidationResult | null }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [viewing, setViewing] = useState<Invoice | null>(null);
  const [editing, setEditing] = useState<Invoice | null>(null);
  const validationById = useMemo(
    () => new Map(getValidationLines(validation).map((line) => [line.id, line])),
    [validation],
  );
  const validationInvoiceById = useMemo(
    () => new Map(validation?.invoices.flatMap((invoice) => invoice.lines.map((line) => [line.id, invoice] as const)) ?? []),
    [validation],
  );
  const invalidLineIds = useMemo(
    () => new Set(validation?.invoices
      .filter((invoice) => !invoice.eligible)
      .flatMap((invoice) => invoice.lines.map((line) => line.id)) ?? []),
    [validation],
  );
  const remainingInvoices = validation
    ? invoices.filter((invoice) => invalidLineIds.has(invoice.id))
    : invoices;
  const filtered = remainingInvoices.filter((invoice) => !query || [
    invoice.invoice_number, invoice.vendor_name, invoice.vendor_number, invoice.cost_center,
  ].some((value) => value?.toLowerCase().includes(query.toLowerCase())));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const handleSaved = async (invoice: Invoice) => {
    await onSaved(invoice);
    setEditing(null);
    setViewing(null);
  };
  return <>
    <section className="table-card invoice-records-card">
      <div className="table-heading"><div><h2>{validation ? "Invoice lines requiring attention" : "Imported invoice lines"}</h2><p>{validation ? "Passed lines are ready for Predict / Allocate; lines needing correction remain here." : "All workbook fields, current status and eligibility details"}</p></div><label className="search-field"><Icon name="search" /><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Search invoice, vendor or cost center" aria-label="Search imported invoice lines" /></label></div>
      <div className="table-wrap"><table className="invoice-table invoice-records-table"><thead><tr>{invoiceTableFields.map(({ key, label }) => <th key={key}>{label.toUpperCase()}</th>)}<th>ACTIONS</th></tr></thead>
        <tbody>{visible.length ? visible.map((invoice) => {
          const validationLine = validationById.get(invoice.id);
          const validationInvoice = validationInvoiceById.get(invoice.id);
          return <tr key={invoice.id} className={validationInvoice && !validationInvoice.eligible ? "invoice-row-invalid" : undefined}>{invoiceTableFields.map(({ key }) => {
            if (key === "cost_center" && validation && !invoice.cost_center?.trim()) {
              return <td key={key}><span className="missing-field-value">Missing</span></td>;
            }
            if (key === "eligibility_status" && validationLine) {
              return <td key={key}><StatusPill status={validationLine.status} /></td>;
            }
            if (key === "eligibility_reason" && validationLine) {
              return <td key={key}>{validationInvoice?.reason ?? validationLine.reason ?? "Passed validation."}</td>;
            }
            return <td key={key}>{invoiceTableValue(invoice, key)}</td>;
          })}<td><div className="invoice-row-actions"><button type="button" className="button button-outline button-compact" onClick={() => setViewing(invoice)}>View</button><button type="button" className="button button-outline button-compact" disabled={invoice.invoice_status === "Already posted" || invoice.allocated} onClick={() => setEditing(invoice)}><Icon name="edit" />Edit</button></div></td></tr>;
        }) : <tr><td className="empty-row" colSpan={invoiceTableFields.length + 1}>{validation && validation.invoices.length > 0 && invalidLineIds.size === 0 ? "All invoices validated. Proceed to Approval." : "No invoice lines match this search."}</td></tr>}</tbody>
      </table></div>
      <div className="table-footer"><span>Showing <b>{filtered.length ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, filtered.length)}</b> of <b>{filtered.length}</b> lines</span><div className="table-pagination"><label>Rows <select aria-label="Imported rows per page" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label><button aria-label="Previous invoice page" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button><span>{currentPage} / {pageCount}</span><button aria-label="Next invoice page" disabled={currentPage === pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>›</button></div></div>
    </section>
    {viewing && <InvoiceDialog invoice={viewing} onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null); }} />}
    {editing && <InvoiceEditDialog invoice={editing} onClose={() => setEditing(null)} onSaved={handleSaved} />}
  </>;
}

function Dashboard() {
  const publishInvoiceMonthRange = useInvoiceMonthRangePublisher();
  const publishLastUpload = useLastUploadPublisher();
  const location = useLocation();
  const navigate = useNavigate();
  const routeState = location.state as { showImportedData?: boolean; importMessage?: string } | null;
  const showImportedData = routeState?.showImportedData === true;
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [importMessage, setImportMessage] = useState(routeState?.importMessage ?? "");
  const [uploading, setUploading] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("All invoices");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [vendor, setVendor] = useState("");
  const [status, setStatus] = useState("");
  const [period, setPeriod] = useState(periodDefault);
  const [company, setCompany] = useState(showImportedData ? "" : "CA01");
  const [currency, setCurrency] = useState(showImportedData ? "" : "SGD");
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [editing, setEditing] = useState<Invoice | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const tableRef = useRef<HTMLElement>(null);
  const requestVersion = useRef(0);
  const initialScopeChecked = useRef(false);
  const refresh = () => {
    const version = ++requestVersion.current;
    setLoading(true);
    api.invoices(period)
      .then((rows) => {
        if (version === requestVersion.current) {
          setInvoices(rows);
          publishInvoiceMonthRange(invoiceMonthRangeFromRows(rows), "loaded");
        }
      })
      .catch((err: Error) => { if (version === requestVersion.current) setError(`Could not retrieve invoice data: ${err.message}`); })
      .finally(() => { if (version === requestVersion.current) setLoading(false); });
  };
  useEffect(refresh, [period, publishInvoiceMonthRange]);
  useEffect(() => {
    if (loading || initialScopeChecked.current) return;
    initialScopeChecked.current = true;
    if (invoices.length && !invoices.some((invoice) => invoice.company_code === company)) {
      setCompany("");
      setCurrency("");
    }
  }, [loading, invoices, company]);
  const uploadWorkbook = async (file: File) => {
    const version = ++requestVersion.current;
    setError("");
    setImportMessage("");
    setUploading(true);
    try {
      const result = await api.uploadInvoiceWorkbook(file);
      publishLastUpload();
      publishInvoiceMonthRange(formatInvoiceMonthRange(result.invoiceDateStart, result.invoiceDateEnd), "uploaded");
      setCompany("");
      setVendor("");
      setStatus("");
      setTab("All invoices");
      setCurrency("");
      setSelected(null);
      setImportMessage(`${result.importedCount} invoice lines imported or updated from ${result.sheet}. ${result.skippedRows} blank or summary rows skipped; ${result.protectedRows} journal-linked or posted lines left unchanged. Paid records are excluded from the dashboard.`);
      try {
        const rows = await api.invoices(period);
        if (version === requestVersion.current) setInvoices(rows);
      } catch (refreshError) {
        const detail = refreshError instanceof Error ? refreshError.message : "The dashboard could not be refreshed.";
        setError(`Import completed, but refreshing invoice data failed: ${detail}`);
      }
    } catch (uploadError) {
      const detail = uploadError instanceof Error ? uploadError.message : "The workbook could not be imported.";
      setError(`Upload failed: ${detail}`);
    } finally {
      setUploading(false);
      if (version === requestVersion.current) setLoading(false);
    }
  };
  const handleWorkbookSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void uploadWorkbook(file);
  };
  const handleInvoiceSaved = async (updated: Invoice) => {
    const rows = await api.invoices(period);
    setInvoices(rows);
    publishInvoiceMonthRange(invoiceMonthRangeFromRows(rows), "loaded");
    setSelected(null);
    setEditing(null);
    setImportMessage(`Invoice line ${updated.invoice_number} was updated.`);
  };
  const showTileRecords = (nextTab: string, nextStatus: string) => {
    setTab(nextTab);
    setStatus(nextStatus);
    setQuery("");
    setVendor("");
    setPage(1);
    window.requestAnimationFrame(() => tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const companies = [...new Set(invoices.map((invoice) => invoice.company_code))].sort();
  const currencies = [...new Set(invoices.map((invoice) => invoice.currency))].sort();
  const companyInvoices = invoices.filter((invoice) => !company || invoice.company_code === company);
  const scopedInvoices = companyInvoices.filter((invoice) => !currency || invoice.currency === currency);
  const filtered = useMemo(() => invoices.filter((invoice) => {
    if (company && invoice.company_code !== company) return false;
    if (currency && invoice.currency !== currency) return false;
    if (vendor && invoice.vendor_name !== vendor) return false;
    if (status === "Excluded" ? !["Already posted", "Future period"].includes(invoice.eligibility_status) : status && invoice.eligibility_status !== status) return false;
    if (tab === "Pending approval" && invoice.eligibility_status !== "Pending approval") return false;
    if (tab === "Needs review" && !["Needs confirmation", "Future period"].includes(invoice.eligibility_status)) return false;
    if (query && !`${invoice.invoice_number} ${invoice.vendor_name} ${invoice.vendor_number}`.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  }), [invoices, company, currency, vendor, status, tab, query]);
  useEffect(() => { setPage(1); }, [invoices, company, currency, vendor, status, tab, query, period]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageStartIndex = (currentPage - 1) * pageSize;
  const pageInvoices = filtered.slice(pageStartIndex, pageStartIndex + pageSize);
  const pageStart = filtered.length ? pageStartIndex + 1 : 0;
  const pageEnd = Math.min(pageStartIndex + pageSize, filtered.length);
  const invoiceKey = (invoice: Invoice) => `${invoice.company_code}:${invoice.invoice_number}`;
  const pending = new Set(scopedInvoices.filter((i) => i.eligibility_status === "Pending approval" && !i.allocated).map(invoiceKey)).size;
  const awaiting = new Set(scopedInvoices.filter((i) => i.eligibility_status === "Needs confirmation").map(invoiceKey)).size;
  const excluded = new Set(scopedInvoices.filter((i) => ["Already posted", "Future period"].includes(i.eligibility_status)).map(invoiceKey)).size;
  const potentialByCurrency = companyInvoices.reduce<Record<string, number>>((totals, invoice) => {
    totals[invoice.currency] ??= 0;
    if (invoice.eligibility_status === "Pending approval" && !invoice.allocated) totals[invoice.currency] += invoice.amount;
    return totals;
  }, {});
  const potentialCurrencies = Object.keys(potentialByCurrency).sort();
  if (!potentialCurrencies.length) potentialCurrencies.push(currency || "SGD");
  const potentialValue = potentialCurrencies.map((code) => <span key={code}>{code}: {money(potentialByCurrency[code] ?? 0, code)}</span>);
  const potentialLineCount = companyInvoices.filter((invoice) => invoice.eligibility_status === "Pending approval" && !invoice.allocated).length;
  const vendors = [...new Set(scopedInvoices.map((invoice) => invoice.vendor_name))].sort();
  const pendingCount = scopedInvoices.filter((invoice) => invoice.eligibility_status === "Pending approval").length;
  const needsReviewCount = scopedInvoices.filter((invoice) => ["Needs confirmation", "Future period"].includes(invoice.eligibility_status)).length;
  return <div className="page-content">
    <PageTitle eyebrow="WORKSPACE" title="Dashboard" description="Overview of imported invoice accruals and current processing status." actions={<Link className="button button-primary" to="/esker-invoices"><Icon name="receipt" /> Invoice Accruals</Link>} />
    {error && <ErrorBanner message={error} onClose={() => setError("")} />}
    {importMessage && <div className="success-banner" role="status">✓ {importMessage}</div>}
    <div className="context-row"><div className="context-left"><span className="context-badge"><span className="live-dot" /> DATA SOURCE&nbsp; <b>Esker · Imported</b></span><span className="context-updated">Upload an Esker .xlsx export to refresh the dashboard</span></div><span className="context-right">Amounts shown in <b>{currency || "all currencies"}</b></span></div>
    <section className="kpi-grid">
      <KpiCard label="Pending approval" value={pending.toString()} meta="Invoices ready for review" color="blue" icon="receipt" onClick={() => showTileRecords("Pending approval", "")} />
      <KpiCard label="Potential accrual value" value={potentialValue} meta={`${potentialLineCount} eligible line${potentialLineCount === 1 ? "" : "s"} · totals kept separate by currency`} color="purple" icon="journal" valueClass="kpi-value-multi" onClick={() => navigate("/esker-invoices", { state: { workflowStep: 2, period } })} />
      <KpiCard label="Awaiting confirmation" value={awaiting.toString()} meta="Service period needs review" color="amber" icon="reconcile" onClick={() => showTileRecords("Needs review", "Needs confirmation")} />
      <KpiCard label="Already posted / excluded" value={excluded.toString()} meta="Posted or future period" color="green" icon="audit" onClick={() => showTileRecords("All invoices", "Excluded")} />
    </section>
    <section className="table-card" ref={tableRef}>
      <div className="table-heading"><div><h2>Invoice lines</h2><p>Review and manage invoices received from Esker</p></div><div className="table-actions"><input ref={uploadInput} className="file-input-hidden" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleWorkbookSelection} /><button className="button button-outline button-compact" disabled={uploading} onClick={() => uploadInput.current?.click()}><Icon name="upload" />{uploading ? "Importing…" : "Upload Excel"}</button></div></div>
      <div className="table-toolbar">
        <div className="tabs">{["All invoices", "Pending approval", "Needs review"].map((name) => <button key={name} onClick={() => setTab(name)} className={`tab ${tab === name ? "selected" : ""}`}>{name}<span>{name === "All invoices" ? scopedInvoices.length : name === "Pending approval" ? pendingCount : needsReviewCount}</span></button>)}</div>
        <div className="filters">
          <label className="search-field"><Icon name="search" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search invoice or vendor" /></label>
          <select aria-label="Company code" value={company} onChange={(e) => setCompany(e.target.value)}><option value="">All company codes</option>{companies.map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}><option value="">All currencies</option>{currencies.map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Vendor" value={vendor} onChange={(e) => setVendor(e.target.value)}><option value="">All vendors</option>{vendors.map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{["Pending approval", "Needs confirmation", "Already posted", "Future period", "Excluded"].map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Accrual period" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="2026-11">Nov 2026</option><option value="2026-12">Dec 2026</option></select>
        </div>
      </div>
      <div className="table-wrap"><table className="invoice-table full-invoice-table"><thead><tr><th>INVOICE TYPE</th><th>TRANSACTION TYPE</th><th>VENDOR NUMBER</th><th>VENDOR NAME</th><th>COMPANY CODE</th><th>INVOICE NUMBER</th><th>INVOICE DATE</th><th>CURRENCY</th><th>AMOUNT</th><th>GL ACCOUNT</th><th>GL ACCOUNT DESCRIPTION</th><th>TAX CODE</th><th>GOODS RECEIPT</th><th>WBS</th><th>COST CENTER</th><th>LINE ITEM</th><th>SOURCE STATUS</th><th>INVOICE STATUS</th><th>CURRENT STATUS</th><th>STATUS REASON</th><th>VERIFICATION DATE</th><th>ERP INTEGRATION DATE</th><th>SUBMITTED AT</th><th>SERVICE PERIOD START</th><th>SERVICE PERIOD END</th><th>CONFIRMATION NOTE</th><th>ALLOCATED</th><th>ACTIONS</th></tr></thead>
        <tbody>{loading ? <tr><td className="empty-row" colSpan={28}>Loading invoice data…</td></tr> : filtered.length === 0 ? <tr><td className="empty-row" colSpan={28}>No invoice lines match these filters.</td></tr> : pageInvoices.map((invoice) => <tr key={invoice.id} onClick={() => setSelected(invoice)} className="click-row">
          <td>{invoice.invoice_type || "—"}</td><td>{invoice.transaction_type || "—"}</td><td>{invoice.vendor_number || "—"}</td><td>{invoice.vendor_name || "—"}</td><td><span className="company-pill">{invoice.company_code}</span></td><td><b className="invoice-number">{invoice.invoice_number}</b></td><td>{date(invoice.invoice_date)}</td><td>{invoice.currency}</td><td className="amount-cell">{money(invoice.amount, invoice.currency)}</td><td>{invoice.gl_account || "—"}</td><td>{invoice.gl_account_description || "—"}</td><td>{invoice.tax_code || "—"}</td><td>{invoice.goods_receipt || "—"}</td><td>{invoice.wbs || "—"}</td><td>{invoice.cost_center || "—"}</td><td className="line-number">{String(invoice.line_item_number).padStart(2, "0")}</td><td>{invoice.source_invoice_status || "—"}</td><td><StatusPill status={invoice.invoice_status} /></td><td><StatusPill status={invoice.eligibility_status} /></td><td className="confirmation-note-cell" title={invoice.eligibility_reason}>{invoice.eligibility_reason || "—"}</td><td>{date(invoice.verification_date)}</td><td>{date(invoice.erp_integration_date)}</td><td>{invoice.submitted_at ? new Date(invoice.submitted_at).toLocaleString("en-SG") : "—"}</td><td>{date(invoice.service_period_start)}</td><td>{date(invoice.service_period_end)}</td><td className="confirmation-note-cell" title={invoice.confirmation_note ?? ""}>{invoice.confirmation_note || "—"}</td><td><StatusPill status={invoice.allocated ? "Allocated" : "Not allocated"} /></td><td><div className="invoice-row-actions"><button type="button" className="button button-outline button-compact" onClick={(event) => { event.stopPropagation(); setSelected(invoice); }}>View</button><button type="button" className="button button-outline button-compact" disabled={invoice.invoice_status === "Already posted" || invoice.allocated} onClick={(event) => { event.stopPropagation(); setEditing(invoice); }}><Icon name="edit" />Edit</button></div></td>
        </tr>)}</tbody></table></div>
      <div className="table-footer"><span>Showing <b>{pageStart}–{pageEnd}</b> of <b>{filtered.length}</b> invoice lines</span><div className="table-pagination"><label>Rows <select aria-label="Rows per page" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label><button aria-label="First page" disabled={currentPage === 1} onClick={() => setPage(1)}>«</button><button aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button><span aria-live="polite">{currentPage} / {pageCount}</span><button aria-label="Next page" disabled={currentPage === pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>›</button><button aria-label="Last page" disabled={currentPage === pageCount} onClick={() => setPage(pageCount)}>»</button></div><span>Accrual period: <b>{period === "2026-11" ? "Nov 2026" : "Dec 2026"}</b></span></div>
    </section>
    <div className="info-strip"><span className="info-icon">i</span><span><b>Accrual policy</b> — Only verified invoice lines for the selected period can be proposed. Lines needing service-period confirmation require Finance approval before allocation.</span><Link to="/workflow">View processing workflow <span>→</span></Link></div>
    {selected && <InvoiceDialog invoice={selected} onClose={() => setSelected(null)} onEdit={() => { setEditing(selected); setSelected(null); }} />}
    {editing && <InvoiceEditDialog invoice={editing} onClose={() => setEditing(null)} onSaved={handleInvoiceSaved} />}
  </div>;
}

function InvoiceAccruals() {
  return <div className="page-content invoice-accruals-page">
    <PageTitle eyebrow="ACCRUAL MANAGEMENT / INVOICE ACCRUALS" title="Invoice Accruals" description="Review, validate and prepare invoice accruals for the current close." actions={<Link className="button button-outline" to="/journals"><Icon name="journal" /> Journal documents</Link>} />
    <Workflow embedded />
  </div>;
}

function TermContractAccruals() {
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [result, setResult] = useState<TermContractResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reviewComments, setReviewComments] = useState<Record<string, string>>({});
  const workbookInput = useRef<HTMLInputElement>(null);
  const recommendations = result?.recommendations ?? [];
  const refresh = async (targetPeriod = period) => {
    setLoading(true);
    try {
      setResult(await api.termContractRecommendations(targetPeriod));
      setError("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Term contract recommendations could not be loaded.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void refresh(period); }, [period]);
  const handleWorkbook = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setMessage("");
    setUploading(true);
    try {
      const imported = await api.uploadTermContractWorkbook(file);
      setMessage(`${imported.poItems} PO items, ${imported.anacleMonthlyAmounts} Anacle monthly amounts and ${imported.sapHistoryRows} SAP PO history rows imported. ${imported.anacleCreatedPOItems} PO items are marked as created through Anacle.`);
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The source workbook could not be imported.");
    } finally {
      setUploading(false);
    }
  };
  const evaluate = async () => {
    setError("");
    setMessage("");
    setEvaluating(true);
    try {
      const evaluated = await api.evaluateTermContracts(period);
      setResult(evaluated);
      setMessage(`${evaluated.created ?? 0} new recommendation${evaluated.created === 1 ? "" : "s"} created for ${period}. Existing recommendations were not duplicated.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The selected accounting period could not be evaluated.");
    } finally {
      setEvaluating(false);
    }
  };
  const review = async (item: TermContractRecommendation, decision: "approve" | "return") => {
    setError("");
    setBusyId(item.id);
    try {
      await api.reviewTermContractRecommendation(item.id, decision, reviewComments[item.id] ?? "");
      setMessage(decision === "approve" ? "Finance review approved. The recommendation is ready for downstream processing." : "Recommendation returned by Finance for further review.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Finance review could not be saved.");
    } finally {
      setBusyId("");
    }
  };
  const pendingCount = recommendations.filter((item) => item.status === "Pending Finance Review").length;
  const approvedCount = recommendations.filter((item) => item.status === "Approved").length;
  return <div className="page-content term-contract-page">
    <PageTitle eyebrow="SCENARIOS / TERM CONTRACT ACCRUALS" title="Term Contract Accruals" description="Identify service contract POs without a current-period 101 goods receipt, review sourced monthly accruals, and manage subsequent-period reversals." />
    {error && <ErrorBanner message={error} onClose={() => setError("")} />}
    {message && <div className="success-banner" role="status">✓ {message}</div>}
    <section className="table-card term-contract-source-card">
      <div className="table-heading"><div><h2>Source data and accounting period</h2><p>Amounts and evidence are read only from the latest uploaded workbook; no PO or contract examples are preloaded.</p></div></div>
      <div className="term-contract-controls">
        <label>Accounting period<input type="month" value={period} onChange={(event) => setPeriod(event.target.value)} /></label>
        <input ref={workbookInput} className="file-input-hidden" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleWorkbook} />
        <button className="button button-outline" disabled={uploading} onClick={() => workbookInput.current?.click()}><Icon name="upload" />{uploading ? "Importing…" : "Upload source workbook"}</button>
        <button className="button button-primary" disabled={evaluating || loading || !result?.latestImport} onClick={evaluate}>{evaluating ? "Evaluating…" : "Evaluate period"} <span>→</span></button>
      </div>
      {result?.latestImport && <div className="term-contract-import-meta"><b>{result.latestImport.original_filename}</b><span>Uploaded {new Date(result.latestImport.created_at).toLocaleString("en-SG")}</span><span>{result.latestImport.po_item_count} PO items</span><span>{result.latestImport.schedule_count} Anacle schedule rows</span><span>{result.latestImport.grn_history_count} SAP history rows</span></div>}
    </section>
    {result?.warnings?.map((warning) => <div key={warning} className="term-contract-warning" role="status">Finance clarification required: {warning}</div>)}
    <section className="kpi-grid term-contract-kpis">
      <KpiCard label="Period recommendations" value={recommendations.length.toString()} meta={`Accrual and reversal proposals · ${period}`} color="blue" icon="receipt" />
      <KpiCard label="Awaiting Finance review" value={pendingCount.toString()} meta="Approval is required before downstream processing" color="amber" icon="audit" />
      <KpiCard label="Finance approved" value={approvedCount.toString()} meta="Approved recommendations" color="green" icon="journal" />
      <KpiCard label="Accrual candidates" value={recommendations.filter((item) => item.action_type === "Accrual").length.toString()} meta="No movement type 101 GRN in this period" color="purple" icon="reconcile" />
    </section>
    <section className="table-card">
      <div className="table-heading"><div><h2>Term contract recommendations</h2><p>One accrual per PO item and period; reversals link to a single previously posted accrual.</p></div><span className="result-count">{recommendations.length} records · {period}</span></div>
      <div className="table-wrap term-contract-table-wrap"><table className="invoice-table term-contract-table"><thead><tr>
        <th>PO / ITEM</th><th>COMPANY</th><th>SERVICE DESCRIPTION</th><th>CONTRACT PERIOD</th><th>ACCOUNTING PERIOD</th><th>GRN STATUS</th><th>ANACLE MONTHLY AMOUNT</th><th>PROPOSED AMOUNT</th><th>REASON</th><th>STATUS / CONFIDENCE</th><th>FINANCE REVIEW / ACTION</th><th>SOURCE EVIDENCE</th><th>DOCUMENT REFERENCES</th>
      </tr></thead><tbody>
        {loading ? <tr><td className="empty-row" colSpan={13}>Loading term contract data…</td></tr>
          : recommendations.length === 0 ? <tr><td className="empty-row" colSpan={13}>{result?.latestImport ? "No recommendations for this period. Evaluate the period after verifying the latest workbook contains complete SAP PO history." : "Upload the term contract workbook to begin. No sample PO, GRN, or Anacle amounts are assumed."}</td></tr>
            : recommendations.map((item) => <tr key={item.id}>
              <td><b>{item.po_number}</b><small className="secondary-line">Item {item.item_number} · {item.action_type}</small></td>
              <td><span className="company-pill">{item.company_code}</span><small className="secondary-line">{item.currency}</small></td>
              <td><b>{item.service_description}</b><small className="secondary-line">{item.service_type}</small></td>
              <td>{date(item.contract_start_date)}<small className="secondary-line">to {date(item.contract_end_date)}</small></td>
              <td>{item.accounting_period}</td>
              <td><StatusPill status={item.grn_status} />{(item.source_details.sap.relevantGRNs ?? item.source_details.sap.grnHistory.filter((grn) => grn.movementType === "101" && grn.postingDate.slice(0, 7) === item.accounting_period)).map((grn) => <small className="secondary-line" key={`${grn.materialDocument}-${grn.postingDate}`}>{grn.materialDocument} · {date(grn.postingDate)}</small>)}</td>
              <td>{item.anacle_monthly_amount === null ? "Not supplied" : money(item.anacle_monthly_amount, item.currency)}<small className="secondary-line">{item.amount_method ?? "No Anacle schedule amount"}</small></td>
              <td className="amount-cell">{item.proposed_amount === null ? "—" : money(item.proposed_amount, item.currency)}</td>
              <td className="term-contract-reason">{item.reason}</td>
              <td><StatusPill status={item.status} /><small className="secondary-line"><ConfidenceBadge confidence={item.confidence} /></small></td>
              <td className="term-contract-review">
                {item.status === "Pending Finance Review" && item.proposed_amount !== null ? <>
                  <input aria-label={`Finance review note for PO ${item.po_number}, item ${item.item_number}`} value={reviewComments[item.id] ?? ""} onChange={(event) => setReviewComments((notes) => ({ ...notes, [item.id]: event.target.value }))} placeholder="Optional review note" />
                  <div className="term-contract-actions"><button className="button button-outline button-compact danger-outline" disabled={busyId === item.id} onClick={() => void review(item, "return")}>Return</button><button className="button button-primary button-compact" disabled={busyId === item.id} onClick={() => void review(item, "approve")}>{busyId === item.id ? "Saving…" : "Approve"}</button></div>
                </> : item.reviewed_by ? <><b>{item.reviewed_by}</b><small className="secondary-line">{item.finance_review_comment || item.status}</small></> : item.status === "Needs Data" ? "Blocked: source amount required" : "—"}
              </td>
              <td className="term-contract-evidence">
                <details><summary>View SAP + Anacle evidence</summary>
                  <b>{item.source_details.sap.source}</b><p>{item.source_details.sap.materialText}</p>
                  <small>{item.source_details.sap.contractPeriodSource}: {date(item.source_details.sap.contractStartDate)} – {date(item.source_details.sap.contractEndDate)}</small>
                  <b>{item.source_details.anacle.source} · Created through {item.source_details.anacle.createdThrough}</b>
                  {(item.source_details.anacle.purchaseOrderNumber || item.source_details.anacle.itemNumber) && <small>Anacle PO / item: {item.source_details.anacle.purchaseOrderNumber ?? "not supplied"} / {item.source_details.anacle.itemNumber ?? "not supplied"}</small>}
                  <small>Contract amount{item.source_details.anacle.contractAmountSource ? ` (${item.source_details.anacle.contractAmountSource})` : ""}: {item.source_details.anacle.agreedContractAmount === null ? "not supplied" : money(item.source_details.anacle.agreedContractAmount, item.currency)}</small>
                  <small>Scheduled amount: {item.source_details.anacle.scheduledMonthlyAmount == null ? "not supplied" : money(item.source_details.anacle.scheduledMonthlyAmount, item.currency)}</small>
                  <b>SAP PO history · movement type 101</b>
                  {(item.source_details.sap.relevantGRNs ?? item.source_details.sap.grnHistory).map((grn) => <small key={`${grn.materialDocument}-${grn.postingDate}`}>{grn.materialDocument} · type {grn.movementType} · posted {date(grn.postingDate)}</small>)}
                  {item.source_details.relatedAccrual && <small>Related accrual {item.source_details.relatedAccrual.period} · {item.source_details.relatedAccrual.postingDocumentReference ?? "posted document reference unavailable"}</small>}
                  <small>Workbook: {item.source_details.sourceWorkbook}</small>
                </details>
              </td>
              <td>{item.posting_document_reference ? <><b>{item.posting_document_reference}</b><small className="secondary-line">{item.posted_at ? new Date(item.posted_at).toLocaleDateString("en-SG") : ""}</small></> : "—"}
                {item.reversal_document_reference && <><b className="secondary-line">Reversal {item.reversal_document_reference}</b><small className="secondary-line">{item.reversed_at ? new Date(item.reversed_at).toLocaleDateString("en-SG") : ""}</small></>}
              </td>
            </tr>)}
      </tbody></table></div>
    </section>
    <div className="info-strip"><span className="info-icon">i</span><span><b>Decision rules</b> — A movement type 101 GRN posted in the selected month suppresses accrual. An exact Anacle monthly schedule takes precedence; only if no schedule exists is the agreed total divided by inclusive contract calendar months. A later GRN proposes reversal only when exactly one earlier posted accrual is outstanding; ambiguous matching periods are held for Finance clarification.</span></div>
    <div className="info-strip term-contract-note"><span className="info-icon">i</span><span><b>Upload-driven data import</b> — Upload one workbook containing <b>PO Items</b> and a complete <b>SAP GRN History</b> snapshot; <b>Anacle Schedule</b> is optional when no monthly breakdown exists. Only movement type 101 uses its posting month. Finance approval is required before a recommendation is processed further. This application does not post term contract accruals to SAP.</span></div>
  </div>;
}

function KpiCard({ label, value, meta, color, icon, valueClass = "", onClick }: { label: string; value: React.ReactNode; meta: string; color: string; icon: string; valueClass?: string; onClick?: () => void }) {
  const content = <><div className="kpi-top"><span>{label}</span><span className={`kpi-icon ${color}`}><Icon name={icon} /></span></div><div className={`kpi-value ${valueClass}`}>{value}</div><div className="kpi-meta"><span className={`kpi-marker ${color}`} />{meta}</div></>;
  if (!onClick) return <div className="kpi-card">{content}</div>;
  return <button type="button" className="kpi-card kpi-card-action" onClick={onClick}>{content}</button>;
}

function Workflow({ embedded = false }: { embedded?: boolean }) {
  const publishInvoiceMonthRange = useInvoiceMonthRangePublisher();
  const publishLastUpload = useLastUploadPublisher();
  const location = useLocation();
  const routeState = location.state as { workflowStep?: number; companyCode?: string; currency?: string; period?: string } | null;
  const requestedStep = routeState?.workflowStep;
  const [step, setStep] = useState(0);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [readyInvoices, setReadyInvoices] = useState<Invoice[]>([]);
  const [readyInvoicesLoading, setReadyInvoicesLoading] = useState(false);
  const [companyCode, setCompanyCode] = useState("CA01");
  const [currency, setCurrency] = useState("SGD");
  const [importMessage, setImportMessage] = useState("");
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [predictions, setPredictions] = useState<Record<string, Prediction>>({});
  const [predicting, setPredicting] = useState(false);
  const [lowConfidenceConfirmed, setLowConfidenceConfirmed] = useState(false);
  const [journal, setJournal] = useState<Journal | null>(null);
  const [history, setHistory] = useState<Journal[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [postFailure, setPostFailure] = useState("");
  const [postSuccess, setPostSuccess] = useState("");
  const [sapResponseXml, setSapResponseXml] = useState("");
  const [period, setPeriod] = useState(periodDefault);
  const workflowFileInput = useRef<HTMLInputElement>(null);
  const scopeChangeVersion = useRef(0);
  const scopedInvoiceCount = invoices.filter((invoice) => invoice.company_code === companyCode && invoice.currency === currency).length;
  const invoiceById = useMemo(() => new Map(invoices.map((invoice) => [invoice.id, invoice])), [invoices]);
  const run = async (action: () => Promise<void>) => {
    setError(""); setBusy(true);
    try { await action(); } catch (err) { setError(err instanceof Error ? err.message : "The request could not be completed."); }
    finally { setBusy(false); }
  };
  const chooseAvailableScope = (rows: Invoice[], preferredCompany = companyCode, preferredCurrency = currency) => {
    const companyCodes = [...new Set(rows.map((invoice) => invoice.company_code))].sort();
    const availableCurrencies = [...new Set(rows.map((invoice) => invoice.currency))].sort();
    setCompanyCode(companyCodes.includes(preferredCompany) ? preferredCompany : companyCodes[0] ?? "CA01");
    setCurrency(availableCurrencies.includes(preferredCurrency) ? preferredCurrency : availableCurrencies[0] ?? "SGD");
  };
  const uploadExcel = (file: File) => run(async () => {
    const result = await api.uploadInvoiceWorkbook(file);
    publishLastUpload();
    publishInvoiceMonthRange(formatInvoiceMonthRange(result.invoiceDateStart, result.invoiceDateEnd), "uploaded");
    setImportMessage(`${result.importedCount} lines imported or updated from ${result.sheet}; ${result.protectedRows} posted or journal-linked lines were left unchanged. Paid records are excluded from invoice and accrual views.`);
    const rows = await api.invoices(period);
    setInvoices(rows);
    chooseAvailableScope(
      rows,
      result.companyCodes.includes(companyCode) ? companyCode : result.companyCodes[0] ?? companyCode,
      result.currencies.includes(currency) ? currency : result.currencies[0] ?? currency,
    );
    setStep(1);
  });
  const availableCompanyCodes = useMemo(() => [...new Set(invoices.map((invoice) => invoice.company_code))].sort(), [invoices]);
  const availableCurrencies = useMemo(
    () => [...new Set(invoices.filter((invoice) => invoice.company_code === companyCode).map((invoice) => invoice.currency))].sort(),
    [invoices, companyCode],
  );
  const clearScopeResults = () => {
    scopeChangeVersion.current += 1;
    setError("");
    setValidation(null);
    setReadyInvoices([]);
    setSelected([]);
    setConfirmed([]);
    setPredictions({});
    setLowConfidenceConfirmed(false);
  };
  const changeCompanyCode = (nextCompanyCode: string) => {
    const currencies = [...new Set(invoices.filter((invoice) => invoice.company_code === nextCompanyCode).map((invoice) => invoice.currency))].sort();
    setCompanyCode(nextCompanyCode);
    if (!currencies.includes(currency)) setCurrency(currencies[0] ?? "SGD");
    clearScopeResults();
  };
  const handleWorkflowFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void uploadExcel(file);
  };
  const validate = () => run(async () => {
    const result = await api.validate({ period, companyCode, currency });
    setValidation(result);
    setReadyInvoices([]);
    setSelected([]);
    setConfirmed([]);
    setLowConfidenceConfirmed(false);
    if (result.invoices.length > 0 && result.invoices.every((invoice) => invoice.eligible)) {
      setStep(2);
    }
  });
  const predict = async () => {
    setError("");
    setPredicting(true);
    try {
      const results = await api.predict({ period, companyCode, currency });
      setPredictions(Object.fromEntries(results.map((result) => [result.invoice_line_id, result])));
      setLowConfidenceConfirmed(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "AI predictions could not be loaded.");
    } finally {
      setPredicting(false);
    }
  };
  const selectedHasLowConfidence = selected.some((id) => {
    const prediction = predictions[id];
    return prediction !== undefined && prediction.confidence < 60;
  });
  const create = () => run(async () => {
    if (!selected.length) throw new Error("Select at least one invoice line to continue.");
    await api.propose({ period, companyCode, currency, lineIds: selected, confirmedLineIds: confirmed, lowConfidenceConfirmed });
    const result = await api.createJournal({ period, companyCode, currency, lineIds: selected, confirmedLineIds: confirmed, lowConfidenceConfirmed });
    setJournal(result); setStep(3);
  });
  const approve = () => run(async () => {
    if (!journal) return;
    setPostFailure(""); setPostSuccess("");
    setJournal(await api.approve(journal.id, "approve"));
    setHistory(await api.journals());
    setStep(4);
  });
  const returnForCorrection = () => run(async () => {
    if (!journal) return;
    setPostFailure(""); setPostSuccess("");
    await api.approve(journal.id, "return", "Returned to Finance for correction");
    setSelected([]); setConfirmed([]); setJournal(null);
    setValidation(await api.validate({ period, companyCode, currency }));
    setStep(2);
  });
  const postToSap = async () => {
    if (!journal) return;
    setError(""); setPostFailure(""); setPostSuccess(""); setBusy(true);
    try {
      const result = await api.postJournalToSap(journal.id);
      const postedJournal = result.journal ?? await api.journal(journal.id);
      setJournal(postedJournal);
      setSapResponseXml(result.responseXml);
      setPostSuccess(`SAP document ${result.documentNumber} posted successfully.`);
      setHistory(await api.journals());
      setStep(5);
    } catch (postError) {
      setPostFailure(postError instanceof Error ? postError.message : "The journal could not be posted to SAP.");
    } finally {
      setBusy(false);
    }
  };
  const nextBatch = () => { setStep(0); setInvoices([]); setReadyInvoices([]); setValidation(null); setSelected([]); setConfirmed([]); setJournal(null); setError(""); setPostFailure(""); setPostSuccess(""); setSapResponseXml(""); };
  useEffect(() => {
    if (!postSuccess) return;
    const timer = window.setTimeout(() => setPostSuccess(""), 8000);
    return () => window.clearTimeout(timer);
  }, [postSuccess]);
  const toggle = (id: string, checked: boolean) => {
    setLowConfidenceConfirmed(false);
    setSelected((current) => checked ? [...current, id] : current.filter((value) => value !== id));
  };
  const canOpenStep = (index: number) => {
    if (index === 0) return true;
    if (index === 1) return invoices.length > 0 || validation !== null;
    if (index === 2) return validation !== null;
    if (index === 3) return journal !== null;
    if (index === 4) return journal?.status === "Approved" || journal?.status === "Posted";
    if (index === 5) return journal?.status === "Posted";
    return false;
  };
  const allInvoicesValidated = validation !== null &&
    validation.invoices.length > 0 &&
    validation.invoices.every((invoice) => invoice.eligible);
  const goToStep = (index: number) => {
    if (index < 0 || index >= steps.length || index === step) return;
    if (canOpenStep(index)) setStep(index);
  };
  const validationLines = getValidationLines(validation);
  const readyInvoiceById = useMemo(() => new Map(readyInvoices.map((invoice) => [invoice.id, invoice])), [readyInvoices]);
  const allocationLines = step === 2
    ? readyInvoices.map((invoice) => ({
      id: invoice.id,
      invoiceNumber: invoice.invoice_number,
      vendorName: invoice.vendor_name,
      amount: invoice.amount,
      currency: invoice.currency,
      status: invoice.accrual_status,
      awaitingConfirmation: false,
      eligible: true,
      reason: null,
    }))
    : validationLines.filter((line) => line.eligible || line.awaitingConfirmation);
  const selectedTotal = allocationLines.filter((line) => selected.includes(line.id)).reduce((sum, line) => sum + line.amount, 0);
  const remainingEligibleAmount = allocationLines
    .filter((line) => line.eligible && !selected.includes(line.id))
    .reduce((sum, line) => sum + line.amount, 0) ?? 0;
  const downloadGl = () => {
    if (!journal?.lines) return;
    const rows = [["Document", "Company code", "Period", "Account", "Debit", "Credit", "Currency", "Invoice"], ...journal.lines.flatMap((line) => [
      [journal.document_number ?? "", journal.company_code, journal.period, line.glAccount, line.amount.toFixed(2), "0.00", journal.currency, line.invoiceNumber],
      [journal.document_number ?? "", journal.company_code, journal.period, line.creditAccount, "0.00", line.amount.toFixed(2), journal.currency, line.invoiceNumber],
    ])];
    const csv = rows.map((row) => row.map((field) => `"${String(field).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${journal.document_number}-gl.csv`; link.click(); URL.revokeObjectURL(url);
  };
  useEffect(() => { api.journals().then(setHistory).catch((err: Error) => setError(err.message)); }, []);
  useEffect(() => {
    if (step !== 2 || !validation) return;
    let active = true;
    setReadyInvoices([]);
    setReadyInvoicesLoading(true);
    api.readyAccrualInvoices(period, companyCode, currency)
      .then((rows) => {
        if (active) setReadyInvoices(rows);
      })
      .catch((loadError: Error) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setReadyInvoicesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [step, validation, period, companyCode, currency]);
  useEffect(() => {
    if (!Number.isInteger(requestedStep) || requestedStep === 0 || requestedStep === undefined || requestedStep < 0 || requestedStep > 5) return;
    let active = true;
    const loadInvoiceScope = async (targetPeriod: string) => {
      const rows = await api.invoices(targetPeriod);
      if (!active) return null;
      setInvoices(rows);
      publishInvoiceMonthRange(invoiceMonthRangeFromRows(rows), "loaded");
      const requestedCompany = routeState?.companyCode;
      const selectedCompany = rows.some((invoice) => invoice.company_code === requestedCompany)
        ? requestedCompany
        : rows[0]?.company_code;
      const companyRows = selectedCompany ? rows.filter((invoice) => invoice.company_code === selectedCompany) : [];
      const requestedCurrency = routeState?.currency;
      const selectedCurrency = companyRows.some((invoice) => invoice.currency === requestedCurrency)
        ? requestedCurrency
        : companyRows[0]?.currency;
      if (!selectedCompany || !selectedCurrency) return null;
      setCompanyCode(selectedCompany);
      setCurrency(selectedCurrency);
      setPeriod(targetPeriod);
      return { companyCode: selectedCompany, currency: selectedCurrency };
    };
    const hydrateRequestedStep = async () => {
      setBusy(true);
      setError("");
      try {
        const targetPeriod = routeState?.period ?? periodDefault;
        if (requestedStep <= 2) {
          const scope = await loadInvoiceScope(targetPeriod);
          if (!active) return;
          if (!scope) {
            setStep(0);
            setError("Upload an Esker Excel workbook before validating invoice lines.");
            return;
          }
          if (requestedStep === 1) {
            setStep(1);
            return;
          }
          setValidation(await api.validate({ period: targetPeriod, ...scope }));
          if (active) setStep(2);
          return;
        }

        const journals = await api.journals();
        if (!active) return;
        setHistory(journals);
        const statusOrder = requestedStep === 3
          ? ["Draft", "Approved", "Posted"]
          : requestedStep === 4
            ? ["Approved", "Draft", "Posted"]
            : ["Posted", "Approved", "Draft"];
        const candidate = statusOrder
          .map((journalStatus) => journals.find((item) => item.status === journalStatus))
          .find((item) => item !== undefined);
        if (!candidate) {
          const scope = await loadInvoiceScope(targetPeriod);
          if (!active) return;
          if (scope) {
            setValidation(await api.validate({ period: targetPeriod, ...scope }));
            if (active) setStep(2);
          } else {
            setStep(0);
          }
          setError("No journal exists at that stage yet. Continue from Predict / Allocate.");
          return;
        }

        const loadedJournal = await api.journal(candidate.id);
        if (!active) return;
        const actualStep = loadedJournal.status === "Draft" ? 3 : loadedJournal.status === "Approved" ? 4 : 5;
        setJournal(loadedJournal);
        setCompanyCode(loadedJournal.company_code);
        setCurrency(loadedJournal.currency);
        setPeriod(loadedJournal.period);
        setSelected(loadedJournal.lines?.map((line) => line.invoiceId) ?? []);
        if (actualStep === 5) {
          setValidation(await api.validate({
            period: loadedJournal.period,
            companyCode: loadedJournal.company_code,
            currency: loadedJournal.currency,
          }));
        }
        if (!active) return;
        setStep(actualStep);
        if (actualStep !== requestedStep) {
          setError(`No journal is currently at ${steps[requestedStep]}; showing the latest journal at ${steps[actualStep]}.`);
        }
      } catch (requestError) {
        if (active) setError(requestError instanceof Error ? requestError.message : "The requested workflow stage could not be loaded.");
      } finally {
        if (active) setBusy(false);
      }
    };
    void hydrateRequestedStep();
    return () => { active = false; };
  }, [requestedStep, routeState?.companyCode, routeState?.currency, routeState?.period, publishInvoiceMonthRange]);
  useEffect(() => {
    if (requestedStep !== undefined) return;
    let active = true;
    const loadUploadedRecords = async () => {
      try {
        const rows = await api.invoices(periodDefault);
        if (!active) return;
        setInvoices(rows);
        publishInvoiceMonthRange(invoiceMonthRangeFromRows(rows), "loaded");
        if (!rows.length) return;
        const selectedCompany = rows.some((invoice) => invoice.company_code === companyCode) ? companyCode : rows[0]?.company_code;
        if (!selectedCompany) return;
        const companyRows = rows.filter((invoice) => invoice.company_code === selectedCompany);
        const selectedCurrency = companyRows.some((invoice) => invoice.currency === currency) ? currency : companyRows[0]?.currency;
        if (!selectedCurrency) return;
        setCompanyCode(selectedCompany);
        setCurrency(selectedCurrency);
        const requestScopeVersion = scopeChangeVersion.current;
        const result = await api.validate({ period: periodDefault, companyCode: selectedCompany, currency: selectedCurrency });
        if (active && scopeChangeVersion.current === requestScopeVersion) setValidation(result);
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Uploaded invoice lines could not be loaded.");
      }
    };
    void loadUploadedRecords();
    return () => { active = false; };
  }, []);

  return <div className={embedded ? "workflow-page workflow-embedded" : "page-content workflow-page"}>
    {!embedded && <PageTitle eyebrow="PROCESSING / ESKER ACCRUAL" title="Accrual processing" description="Move verified invoice lines through the close process and create a balanced journal." actions={<Link className="button button-outline" to="/" state={importMessage ? { showImportedData: true, importMessage } : undefined}>{importMessage ? "View uploaded data" : "← Back to invoices"}</Link>} />}
    {error && <ErrorBanner message={error} onClose={() => setError("")} />}
    {postSuccess && <div className="toast toast-success" role="status"><span>✓</span>{postSuccess}</div>}
    {importMessage && <div className="success-banner" role="status">✓ {importMessage}</div>}
    {step === 2 && allInvoicesValidated && <div className="success-banner" role="status">✓ All invoices validated. Proceed to Approval.</div>}
    <section className="workflow-card">
      <div className="stepper">{steps.map((label, index) => <button key={label} type="button" className={`step ${index === step ? "current" : index < step ? "done" : ""}`} onClick={() => goToStep(index)} disabled={index === step || !canOpenStep(index)} title={`Go to ${label}`}><div className="step-circle">{index < step ? "✓" : index + 1}</div><span>{label}</span>{index < steps.length - 1 && <div className="step-connector" />}</button>)}</div>
      <div className="workflow-body">
        {step === 0 && <div className="workflow-panel"><div className="panel-icon blue"><Icon name="upload" /></div><div className="panel-eyebrow">STEP 1 · ACQUIRE DATA</div><h2>Upload source workbook</h2><p>Select an Excel workbook exported from Esker. The workbook is processed by this application.</p><div className="acquire-actions"><input ref={workflowFileInput} className="file-input-hidden" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleWorkflowFile} /><button className="button button-primary" disabled={busy} onClick={() => workflowFileInput.current?.click()}><Icon name="upload" />{busy ? "Importing…" : "Upload Excel"}</button></div></div>}
        {step === 1 && <div className="workflow-panel"><div className="panel-icon blue"><Icon name="audit" /></div><div className="panel-eyebrow">STEP 2 · VALIDATE</div><h2>Data acquired successfully</h2><p>{scopedInvoiceCount} uploaded invoice lines are available for company {companyCode} in {currency}. Choose the company and currency to validate, then review the imported fields.</p><div className="validation-scope"><label>Company code<select value={companyCode} disabled={busy || journal !== null} onChange={(event) => changeCompanyCode(event.target.value)}>{availableCompanyCodes.map((code) => <option key={code} value={code}>{code}</option>)}</select></label><label>Currency<select value={currency} disabled={busy || journal !== null} onChange={(event) => { setCurrency(event.target.value); clearScopeResults(); }}>{availableCurrencies.map((value) => <option key={value} value={value}>{value}</option>)}</select></label></div><div className="check-list"><span><b>Source</b> Excel import <StatusPill status="Loaded" /></span><span><b>Accrual period</b> {period} <StatusPill status="Ready" /></span><span><b>Lines in scope</b> {scopedInvoiceCount}</span></div><button className="button button-primary" disabled={busy || availableCompanyCodes.length === 0 || availableCurrencies.length === 0} onClick={validate}>{busy ? "Validating…" : "Run validation"} <span>→</span></button></div>}
        {step === 1 && invoices.length > 0 && <InvoiceRecordsTable invoices={invoices} validation={validation} onSaved={async (updated) => {
          const rows = await api.invoices(period);
          setInvoices(rows);
          setValidation(null);
          setReadyInvoices([]);
          setSelected([]);
          setConfirmed([]);
          setStep(1);
          setImportMessage(`Invoice line ${updated.invoice_number} was updated. Run validation again to refresh eligibility.`);
        }} />}
        {(step === 0 || step === 2) && validation && <div className={`allocation-panel ${step === 0 ? "acquire-allocation" : ""}`}>
          <div className="allocation-heading"><div><div className="panel-eyebrow">{step === 0 ? "PREDICT / ALLOCATE" : "STEP 3 · ALLOCATE"}</div><h2>{step === 0 ? "Uploaded invoice lines" : "Select invoice lines for this journal"}</h2><p>{step === 2 ? "This queue is loaded from invoice lines marked Ready for Approval." : "Needs-confirmation lines can only be included after Finance confirms the service period."}</p><button className="button button-outline predict-button" disabled={predicting || busy || readyInvoicesLoading || !allocationLines.some((line) => line.eligible)} onClick={predict}><span>✦</span>{predicting ? "Predicting…" : Object.keys(predictions).length ? "Refresh predictions" : "Predict with AI"}</button></div><div className="allocation-total"><small>SELECTED TOTAL</small><b>{money(selectedTotal, currency)}</b><span>{selected.length} line{selected.length === 1 ? "" : "s"} selected</span></div></div>
          <div className="table-wrap allocation-table-wrap"><table className="invoice-table allocation-table"><thead><tr><th></th><th>INVOICE / VENDOR</th><th>GL ACCOUNT</th><th>STATUS</th><th>AMOUNT</th><th>PREDICTED AMOUNT</th><th>CONFIDENCE</th><th>REASON</th></tr></thead><tbody>{readyInvoicesLoading
            ? <tr><td className="empty-row" colSpan={8}>Loading invoices ready for approval…</td></tr>
            : allocationLines.length
              ? allocationLines.map((line) => {
            const invoice = readyInvoiceById.get(line.id) ?? invoiceById.get(line.id);
            const prediction = predictions[line.id];
            const isSelected = selected.includes(line.id);
            const canSelect = line.eligible || line.awaitingConfirmation;
            return <tr key={line.id} className={!canSelect ? "muted-row" : ""}><td><input type="checkbox" disabled={!canSelect} checked={isSelected} onChange={(event) => toggle(line.id, event.target.checked)} aria-label={`Select ${line.invoiceNumber} line ${invoice?.line_item_number}`} /></td><td><b>{line.invoiceNumber}</b><small className="secondary-line">{line.vendorName} · line {invoice?.line_item_number}</small></td><td>{invoice?.gl_account}<small className="secondary-line">{invoice?.gl_account_description}</small></td><td><StatusPill status={line.status} />{line.awaitingConfirmation && <label className="confirm-check"><input type="checkbox" checked={confirmed.includes(line.id)} onChange={(event) => setConfirmed((items) => event.target.checked ? [...items, line.id] : items.filter((id) => id !== line.id))} />Finance confirmed</label>}{line.reason && !line.awaitingConfirmation && <small className="reason-line">{line.reason}</small>}</td><td className="amount-cell">{money(line.amount, line.currency)}</td><td className="amount-cell">{prediction?.predicted_amount === null || !prediction ? "—" : money(prediction.predicted_amount, line.currency)}</td><td><ConfidenceBadge confidence={prediction?.confidence ?? null} /></td><td className="prediction-reason">{prediction?.reason ?? "Predict to get an explanation."}</td></tr>;
          })
              : <tr><td className="empty-row" colSpan={8}>No invoices are marked Ready for Approval.</td></tr>}</tbody></table></div>
          {selectedHasLowConfidence && <label className="low-confidence-check"><input type="checkbox" checked={lowConfidenceConfirmed} onChange={(event) => setLowConfidenceConfirmed(event.target.checked)} />I have reviewed the selected Low-confidence AI predictions and will make the final decision manually.</label>}
          <div className="allocation-footer"><span><StatusPill status={`${allocationLines.filter((line) => line.eligible).length} eligible`} /><span className="muted-copy">· {allocationLines.filter((line) => line.awaitingConfirmation).length} need confirmation · {allocationLines.filter((line) => !line.eligible && !line.awaitingConfirmation).length} excluded</span></span><button className="button button-primary" disabled={busy || readyInvoicesLoading || selected.length === 0 || (selectedHasLowConfidence && !lowConfidenceConfirmed) || selected.some((id) => allocationLines.find((line) => line.id === id)?.awaitingConfirmation && !confirmed.includes(id))} onClick={create}>{busy ? "Preparing…" : "Create journal"} <span>→</span></button></div>
        </div>}
        {step === 3 && journal && <div className="approval-panel"><div className="panel-eyebrow">STEP 4 · FINANCE APPROVAL</div><div className="approval-heading"><div><h2>Review journal proposal</h2><p>Company {companyCode} · {journal.period} · {journal.lines?.length ?? selected.length} invoice lines</p></div><StatusPill status={journal.status} /></div>{journal.lines?.some((line) => !line.costCenter) && <p className="reason-line">Cost centers are assigned from the configured SAP default when the journal is posted.</p>}<div className="table-wrap"><table className="invoice-table journal-table"><thead><tr><th>ACCOUNT</th><th>DESCRIPTION</th><th>INVOICE</th><th>COST CENTER</th><th>DEBIT ({currency})</th><th>CREDIT ({currency})</th></tr></thead><tbody>{journal.lines?.map((line, index) => <tr key={`${line.invoiceId}-${index}`}><td>{line.glAccount}<small className="secondary-line">Expense</small></td><td>{line.glDescription}</td><td>{line.invoiceNumber}</td><td>{line.costCenter || "—"}</td><td className="amount-cell">{money(line.amount, currency)}</td><td>—</td></tr>)}<tr className="journal-credit"><td>219900</td><td>Accrual liability</td><td>—</td><td>—</td><td>—</td><td className="amount-cell">{money(journal.total_amount, currency)}</td></tr></tbody><tfoot><tr><td colSpan={4}>Journal total</td><td className="amount-cell">{money(journal.total_amount, currency)}</td><td className="amount-cell">{money(journal.total_amount, currency)}</td></tr></tfoot></table></div><div className="approval-actions"><button className="button button-outline danger-outline" disabled={busy || journal.status !== "Draft"} onClick={returnForCorrection}>Return for correction</button><button className="button button-primary" disabled={busy || journal.status !== "Draft"} onClick={approve}>{busy ? "Approving…" : "Approve journal"} <span>→</span></button></div></div>}
        {step === 4 && journal && <div className="workflow-panel"><div className="panel-icon purple"><Icon name="journal" /></div><div className="panel-eyebrow">STEP 5 · SAP POSTING</div><h2>Journal approved and ready to post</h2><p>Journal {journal.id.slice(0, 8)} will be posted to SAP S/4HANA company {journal.company_code} for period {journal.period}. SAP will schedule the accrual reversal for the first day of the month after the posting date.</p><div className="post-summary"><span><small>JOURNAL TOTAL</small><b>{money(journal.total_amount, currency)}</b></span><span><small>DEBIT / CREDIT</small><b>Balanced</b></span><span><small>PERIOD</small><b>{journal.period}</b></span><span><small>COMPANY</small><b>{journal.company_code}</b></span></div><button className="button button-primary" disabled={busy || journal.status !== "Approved"} onClick={postToSap}>{busy ? <><span className="button-spinner" aria-hidden="true" />Posting to SAP…</> : "Post to SAP"} {!busy && <span>→</span>}</button></div>}
        {step === 5 && journal && <div className="complete-panel"><div className="complete-icon">✓</div><div className="panel-eyebrow">STEP 6 · COMPLETED</div><h2>SAP posting completed</h2><p>SAP document {journal.document_number} was posted for company {journal.company_code}, period {journal.period}. The accrual reversal is scheduled for the first day of the month after the posting date.</p><div className="posted-document"><span><small>SAP DOCUMENT</small><b>{journal.document_number}</b></span><span><small>JOURNAL TOTAL</small><b>{money(journal.total_amount, currency)}</b></span><span><small>PERIOD</small><b>{journal.period}</b></span><span><small>REMAINING ELIGIBLE</small><b>{money(remainingEligibleAmount, currency)}</b></span></div><div className="complete-actions"><button className="button button-outline" onClick={downloadGl}><Icon name="download" /> Download GL CSV</button><button className="button button-primary" onClick={nextBatch}><Icon name="plus" /> Select more invoices</button></div>{sapResponseXml && <details className="sap-response-details"><summary>View raw SAP response</summary><pre className="settings-pre">{sapResponseXml}</pre></details>}<div className="history-list"><h3>Journal history</h3>{history.slice(0, 5).map((item) => <div className="history-item" key={item.id}><div><b>{item.document_number ?? `JRN-${item.id.slice(0, 8)}`}</b><small>{item.period} · {item.line_count ?? 0} lines</small></div><StatusPill status={item.status} /><strong>{money(item.total_amount, item.currency)}</strong></div>)}</div></div>}
      </div>
      <div className="workflow-nav">
        <button className="button button-outline" disabled={step === 0} onClick={() => goToStep(step - 1)}>← Previous</button>
        <span>Step {step + 1} of {steps.length}</span>
        <button className="button button-primary" disabled={step >= steps.length - 1 || !canOpenStep(step + 1)} onClick={() => goToStep(step + 1)}>Next →</button>
      </div>
    </section>
    {postFailure && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPostFailure(""); }}>
      <section className="modal post-error-modal" role="alertdialog" aria-modal="true" aria-labelledby="sap-error-title" aria-describedby="sap-error-message">
        <header className="modal-header">
          <div><div className="eyebrow">SAP POSTING FAILED</div><h2 id="sap-error-title">Journal was not posted</h2><p>Review the message below, correct the source data or posting configuration, then try again.</p></div>
          <button type="button" className="icon-button" onClick={() => setPostFailure("")} aria-label="Close SAP error"><Icon name="close" /></button>
        </header>
        <div className="post-error-body"><p id="sap-error-message">{postFailure}</p></div>
        <footer className="modal-footer"><button type="button" className="button button-primary" onClick={() => setPostFailure("")}>Close</button></footer>
      </section>
    </div>}
  </div>;
}

function JournalDocuments() {
  const [journals, setJournals] = useState<Journal[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { api.journals().then(setJournals).catch((err: Error) => setError(err.message)); }, []);
  return <div className="page-content"><PageTitle eyebrow="MONITORING / JOURNALS" title="Journal Documents" description="Review accrual journals, approvals and document references." actions={<Link to="/workflow" className="button button-primary"><Icon name="plus" /> New journal</Link>} />{error && <ErrorBanner message={error} />}<section className="table-card"><div className="table-heading"><div><h2>Journal register</h2><p>All journals created for Esker Invoice Accruals</p></div></div><div className="table-wrap"><table className="invoice-table"><thead><tr><th>JOURNAL / DOCUMENT</th><th>PERIOD</th><th>COMPANY</th><th>LINES</th><th>TOTAL</th><th>STATUS</th><th>CREATED</th></tr></thead><tbody>{journals.length ? journals.map((item) => <tr key={item.id}><td><b>{item.document_number ?? `JRN-${item.id.slice(0, 8)}`}</b><small className="secondary-line">{item.id}</small></td><td>{item.period}</td><td>{item.company_code}</td><td>{item.line_count ?? "—"}</td><td className="amount-cell">{money(item.total_amount, item.currency)}</td><td><StatusPill status={item.status} /></td><td>{new Date(item.created_at).toLocaleDateString("en-SG")}</td></tr>) : <tr><td colSpan={7} className="empty-row">No journal documents yet. Start processing invoices to create one.</td></tr>}</tbody></table></div></section></div>;
}

function Reconciliation() {
  const [journals, setJournals] = useState<Journal[]>([]);
  const [selected, setSelected] = useState("");
  const [reference, setReference] = useState("");
  const [actual, setActual] = useState("");
  const [verified, setVerified] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const refresh = () => api.journals().then(setJournals).catch((err: Error) => setError(err.message));
  useEffect(() => { void refresh(); }, []);
  const save = async (event: React.FormEvent) => { event.preventDefault(); setError(""); setMessage(""); try { await api.evidence(selected, { reference, actualAmount: Number(actual), verified }); setMessage("Evidence and actual amount saved to the journal."); setReference(""); setActual(""); setVerified(false); await refresh(); } catch (err) { setError(err instanceof Error ? err.message : "Unable to save evidence."); } };
  const posted = journals.filter((item) => ["Posted", "Reversed"].includes(item.status));
  return <div className="page-content"><PageTitle eyebrow="MONITORING / CONTROLS" title="Reconciliation" description="Record supporting evidence and compare actual amounts with posted accruals." />{error && <ErrorBanner message={error} onClose={() => setError("")} />}{message && <div className="success-banner">✓ {message}</div>}<div className="monitoring-grid"><section className="table-card"><div className="table-heading"><div><h2>Posted journals</h2><p>Reconcile recorded expenses against each accrual</p></div></div><div className="table-wrap"><table className="invoice-table"><thead><tr><th>DOCUMENT</th><th>ACCRUAL</th><th>ACTUAL</th><th>VARIANCE</th><th>EVIDENCE</th></tr></thead><tbody>{posted.map((item) => <tr key={item.id} className={selected === item.id ? "selected-row" : ""} onClick={() => { setSelected(item.id); setActual(item.actual_amount?.toString() ?? ""); setReference(item.evidence_reference ?? ""); setVerified(item.evidence_verified); }}><td><b>{item.document_number}</b><small className="secondary-line">{item.period}</small></td><td>{money(item.total_amount, item.currency)}</td><td>{item.actual_amount === null ? "—" : money(item.actual_amount, item.currency)}</td><td>{item.variance == null ? "—" : money(item.variance, item.currency)}</td><td>{item.evidence_verified ? <StatusPill status="Verified" /> : <StatusPill status="Pending" />}</td></tr>)}{posted.length === 0 && <tr><td colSpan={5} className="empty-row">No posted journals to reconcile.</td></tr>}</tbody></table></div></section><form className="form-card" onSubmit={save}><div className="form-card-title"><div className="panel-icon blue"><Icon name="reconcile" /></div><div><h2>Reconciliation evidence</h2><p>Evidence is required before a reversal can be created.</p></div></div><label>Posted journal<select required value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">Select a journal</option>{posted.map((item) => <option key={item.id} value={item.id}>{item.document_number} · {item.period}</option>)}</select></label><label>Evidence reference<input required value={reference} onChange={(event) => setReference(event.target.value)} placeholder="e.g. INV-REC-2026-11" /></label><label>Actual amount (SGD)<input required type="number" min="0" step="0.01" value={actual} onChange={(event) => setActual(event.target.value)} placeholder="0.00" /></label>{selected && actual !== "" && <div className="variance-preview">Variance <b>{money(Number(actual) - (posted.find((item) => item.id === selected)?.total_amount ?? 0))}</b></div>}<label className="checkbox-label"><input type="checkbox" checked={verified} onChange={(event) => setVerified(event.target.checked)} /> Evidence reviewed and verified by Finance</label><button className="button button-primary" disabled={!selected}>Save reconciliation</button></form></div></div>;
}

function ReversalCenter() {
  const [journals, setJournals] = useState<Journal[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const refresh = () => api.journals().then(setJournals).catch((err: Error) => setError(err.message));
  useEffect(() => { void refresh(); }, []);
  const reverse = async (item: Journal) => { setError(""); setMessage(""); setBusy(item.id); try { const result = await api.reverse(item.id); setMessage(`Journal ${item.document_number} reversed in ${result.reversal_period}.`); await refresh(); } catch (err) { setError(err instanceof Error ? err.message : "Unable to reverse journal."); } finally { setBusy(""); } };
  const posted = journals.filter((item) => item.status === "Posted");
  return <div className="page-content"><PageTitle eyebrow="MONITORING / CONTROLS" title="Reversal Center" description="Reverse posted accruals in the next period after reconciliation evidence is verified." />{error && <ErrorBanner message={error} onClose={() => setError("")} />}{message && <div className="success-banner">✓ {message}</div>}<section className="table-card"><div className="table-heading"><div><h2>Posted journals available for reversal</h2><p>Evidence must be verified before reversal.</p></div></div><div className="table-wrap"><table className="invoice-table"><thead><tr><th>DOCUMENT</th><th>PERIOD</th><th>ACCRUAL AMOUNT</th><th>RECONCILIATION</th><th>REVERSAL PERIOD</th><th></th></tr></thead><tbody>{posted.map((item) => <tr key={item.id}><td><b>{item.document_number}</b></td><td>{item.period}</td><td>{money(item.total_amount, item.currency)}</td><td>{item.evidence_verified ? <StatusPill status="Verified" /> : <StatusPill status="Pending" />}</td><td>{nextPeriod(item.period)}</td><td><button className="button button-outline button-compact" disabled={!item.evidence_verified || busy === item.id} onClick={() => reverse(item)}>{busy === item.id ? "Reversing…" : "Reverse journal"}</button></td></tr>)}{posted.length === 0 && <tr><td colSpan={6} className="empty-row">No posted journals are awaiting reversal.</td></tr>}</tbody></table></div></section><div className="info-strip"><span className="info-icon">i</span><span>Reversal entries are recorded in the application and are not transmitted to SAP. The reversal period is automatically set to the month after the original accrual period.</span></div></div>;
}

function nextPeriod(period: string) { const date = new Date(`${period}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + 1); return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`; }

function AuditTrail() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { api.audit().then(setLogs).catch((err: Error) => setError(err.message)); }, []);
  return <div className="page-content"><PageTitle eyebrow="MONITORING / CONTROLS" title="Audit Trail" description="A chronological record of accrual processing and journal state changes." />{error && <ErrorBanner message={error} />}<section className="table-card"><div className="table-heading"><div><h2>Recent activity</h2><p>Every state-changing action is recorded for audit purposes.</p></div><span className="result-count">{logs.length} records</span></div><div className="table-wrap"><table className="invoice-table"><thead><tr><th>TIMESTAMP</th><th>USER</th><th>ACTION</th><th>RECORD</th><th>DETAILS</th></tr></thead><tbody>{logs.map((log) => <tr key={log.id}><td>{new Date(log.created_at).toLocaleString("en-SG")}</td><td><span className="audit-user">{log.user_name.slice(0, 1)}</span>{log.user_name}</td><td><b>{log.action}</b></td><td><span className="company-pill">{log.record_type}</span><small className="secondary-line">{log.record_id}</small></td><td>{Object.keys(log.details ?? {}).length ? JSON.stringify(log.details) : "—"}</td></tr>)}{logs.length === 0 && <tr><td colSpan={5} className="empty-row">No audit activity yet. Journal changes will appear here.</td></tr>}</tbody></table></div></section></div>;
}

function downloadXml(xml: string, filename: string) {
  const blob = new Blob([xml], { type: "text/xml" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

type SettingsTestResult = { label: string; status: number; body: string };

function Settings() {
  const [downloading, setDownloading] = useState({ single: false, bulk: false });
  const [error, setError] = useState("");
  const [xmlPayload, setXmlPayload] = useState("");
  const [showSoapForm, setShowSoapForm] = useState(true);
  const [companyCode, setCompanyCode] = useState("");
  const [fiscalYear, setFiscalYear] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [testing, setTesting] = useState({ postSingle: false, postBulk: false, readJournal: false, readGl: false });
  const [soapResult, setSoapResult] = useState<SettingsTestResult | null>(null);
  const [odataResult, setOdataResult] = useState<SettingsTestResult | null>(null);

  const download = async (kind: "single" | "bulk") => {
    setError("");
    setDownloading((current) => ({ ...current, [kind]: true }));
    try {
      const xml = kind === "single" ? await api.wsdlSingle() : await api.wsdlBulk();
      downloadXml(xml, kind === "single" ? "JournalEntryCreate.wsdl" : "JournalEntryBulkCreation.wsdl");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to download the SAP WSDL.");
    } finally {
      setDownloading((current) => ({ ...current, [kind]: false }));
    }
  };

  const postSoap = async (kind: "postSingle" | "postBulk") => {
    setError("");
    setTesting((current) => ({ ...current, [kind]: true }));
    try {
      const result = kind === "postSingle" ? await api.postSingleJournal(xmlPayload) : await api.postBulkJournal(xmlPayload);
      setSoapResult({ label: kind === "postSingle" ? "Post Single Journal" : "Post Bulk Journal", status: result.status, body: result.body || "(empty response)" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to post to SAP.");
    } finally {
      setTesting((current) => ({ ...current, [kind]: false }));
    }
  };

  const readOData = async (kind: "readJournal" | "readGl") => {
    setError("");
    setTesting((current) => ({ ...current, [kind]: true }));
    try {
      const result = kind === "readJournal"
        ? await api.readJournalItems(companyCode, fiscalYear, documentNumber)
        : await api.readGlItems(documentNumber);
      setOdataResult({ label: kind === "readJournal" ? "Read Journal Items" : "Read G/L Items", status: result.status, body: result.body || "(empty response)" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read from SAP.");
    } finally {
      setTesting((current) => ({ ...current, [kind]: false }));
    }
  };

  return <div className="page-content">
    <PageTitle eyebrow="WORKSPACE / SETTINGS" title="Settings" description="Configure integrations, download the SAP service definitions, and test the S/4HANA APIs." />
    {error && <ErrorBanner message={error} onClose={() => setError("")} />}
    <section className="table-card">
      <div className="table-heading"><div><h2>SAP Integration</h2><p>Download the WSDL files for the S/4HANA journal entry services.</p></div></div>
      <div className="settings-actions">
        <button type="button" className="button button-primary" disabled={downloading.single} onClick={() => download("single")}>
          <Icon name="download" />{downloading.single ? "Downloading…" : "Download Single Journal WSDL"}
        </button>
        <button type="button" className="button button-outline" disabled={downloading.bulk} onClick={() => download("bulk")}>
          <Icon name="download" />{downloading.bulk ? "Downloading…" : "Download Bulk Journal WSDL"}
        </button>
      </div>
    </section>
    <section className="table-card">
      <div className="table-heading"><div><h2>SAP Integration Test</h2><p>Send SOAP journal postings and OData document reads to the S/4HANA system. Raw SAP responses are shown below each action.</p></div></div>
      <div className="settings-test">
        <div className="settings-test-block">
          <div className="settings-test-title">
            <h3>SOAP / Journal Posting</h3>
            <button type="button" className={`button button-outline settings-toggle ${showSoapForm ? "active" : ""}`} aria-pressed={showSoapForm} onClick={() => setShowSoapForm((value) => !value)}>FORM</button>
          </div>
          {showSoapForm && <label className="settings-field"><span>XML payload</span><textarea className="settings-xml" value={xmlPayload} onChange={(event) => setXmlPayload(event.target.value)} placeholder="Paste the raw XML payload here…" spellCheck={false} rows={12} /></label>}
          <div className="settings-actions">
            <button type="button" className="button button-primary" disabled={testing.postSingle || !xmlPayload.trim()} onClick={() => postSoap("postSingle")}>
              <Icon name="upload" />{testing.postSingle ? "Posting…" : "Post Single Journal"}
            </button>
            <button type="button" className="button button-outline" disabled={testing.postBulk || !xmlPayload.trim()} onClick={() => postSoap("postBulk")}>
              <Icon name="upload" />{testing.postBulk ? "Posting…" : "Post Bulk Journal"}
            </button>
          </div>
          {soapResult && <div className="settings-response"><div className="settings-response-head"><strong>{soapResult.label}</strong><span className={`settings-status ${soapResult.status < 400 ? "ok" : "failed"}`}>HTTP {soapResult.status}</span></div><pre className="settings-pre">{soapResult.body}</pre></div>}
        </div>
        <div className="settings-test-block">
          <div className="settings-test-title"><h3>OData / Document Read</h3></div>
          <label className="settings-field"><span>Company Code</span><input value={companyCode} onChange={(event) => setCompanyCode(event.target.value)} placeholder="e.g. EA41" spellCheck={false} /></label>
          <label className="settings-field"><span>Fiscal Year</span><input value={fiscalYear} onChange={(event) => setFiscalYear(event.target.value)} placeholder="e.g. 2026" spellCheck={false} /></label>
          <label className="settings-field"><span>Document Number</span><input value={documentNumber} onChange={(event) => setDocumentNumber(event.target.value)} placeholder="e.g. 0100000001" spellCheck={false} /></label>
          <div className="settings-actions">
            <button type="button" className="button button-primary" disabled={testing.readJournal || !companyCode.trim() || !fiscalYear.trim() || !documentNumber.trim()} onClick={() => readOData("readJournal")}>
              <Icon name="search" />{testing.readJournal ? "Reading…" : "Read Journal Items"}
            </button>
            <button type="button" className="button button-outline" disabled={testing.readGl || !documentNumber.trim()} onClick={() => readOData("readGl")}>
              <Icon name="search" />{testing.readGl ? "Reading…" : "Read G/L Items"}
            </button>
          </div>
          {odataResult && <div className="settings-response"><div className="settings-response-head"><strong>{odataResult.label}</strong><span className={`settings-status ${odataResult.status < 400 ? "ok" : "failed"}`}>HTTP {odataResult.status}</span></div><pre className="settings-pre">{odataResult.body}</pre></div>}
        </div>
      </div>
    </section>
  </div>;
}

export default function App() {
  return <Shell><Routes><Route path="/" element={<Dashboard />} /><Route path="/esker-invoices" element={<InvoiceAccruals />} /><Route path="/term-contract-accruals" element={<TermContractAccruals />} /><Route path="/workflow" element={<Workflow />} /><Route path="/journals" element={<JournalDocuments />} /><Route path="/reconciliation" element={<Reconciliation />} /><Route path="/reversal" element={<ReversalCenter />} /><Route path="/audit" element={<AuditTrail />} /><Route path="/settings" element={<Settings />} /><Route path="*" element={<Dashboard />} /></Routes></Shell>;
}
