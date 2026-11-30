import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import type { AuditLog, Invoice, Journal, Prediction, ValidationResult } from "./types";

const money = (value: number, currency = "SGD") =>
  new Intl.NumberFormat("en-SG", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
const date = (value?: string | null) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-SG", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const periodDefault = "2026-11";
const invoiceMonthRangeKey = "accrualAgent.invoiceMonthRange";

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
      {nav("/esker-invoices", "Invoice Accruals", "receipt", location.pathname === "/esker-invoices")}
      <div className="side-section side-section-spaced">OTHER SCENARIOS</div>
      {["PO Term Contract Accruals", "Non-PO Utility Accruals", "Retention Sum Accruals", "Season Parking"].map((item) =>
        <div className="side-link disabled-link" key={item} title={item}><span className="small-nav-icon">◦</span><span>{item}</span><span className="coming">Soon</span></div>
      )}
      <div className="side-section side-section-spaced">MONITORING</div>
      {monitoring.map(([to, label, icon]) => nav(to, label, icon, location.pathname === to))}
      <div className="sidebar-bottom">
        <div className="environment-tag"><span className="live-dot" /> SIMULATION ENVIRONMENT</div>
        <div className="profile"><div className="avatar">KB</div><div><b>Kuok Btp</b><small>kuok.btp@mark9solutions.com</small></div><span className="profile-more">···</span></div>
      </div>
    </aside>
  );
}

function Topbar({ lastUploadAt, sidebarCollapsed, onToggleSidebar }: { lastUploadAt: number | null; sidebarCollapsed: boolean; onToggleSidebar: () => void }) {
  const location = useLocation();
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
    "/workflow": "Processing workflow",
    "/journals": "Journal Documents",
    "/reconciliation": "Reconciliation",
    "/reversal": "Reversal Center",
    "/audit": "Audit Trail",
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
          <button onClick={() => setProfileOpen(false)}><Icon name="settings" />Setting</button>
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
  wbs: "WBS element", line_item_number: "Line item number", invoice_status: "Invoice status",
  source_invoice_status: "Source invoice status", verification_date: "Verification date",
  erp_integration_date: "ERP integration date", submitted_at: "Date/time submitted",
  service_period_start: "Service period start",
  service_period_end: "Service period end", confirmation_note: "Confirmation note",
};

function InvoiceDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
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
      <footer className="modal-footer"><button className="button button-outline" onClick={onClose}>Close</button></footer>
    </section>
  </div>;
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
      <div className="table-wrap"><table className="invoice-table full-invoice-table"><thead><tr><th>INVOICE TYPE</th><th>TRANSACTION TYPE</th><th>VENDOR NUMBER</th><th>VENDOR NAME</th><th>COMPANY CODE</th><th>INVOICE NUMBER</th><th>INVOICE DATE</th><th>CURRENCY</th><th>AMOUNT</th><th>GL ACCOUNT</th><th>GL ACCOUNT DESCRIPTION</th><th>TAX CODE</th><th>GOODS RECEIPT</th><th>WBS</th><th>LINE ITEM</th><th>SOURCE STATUS</th><th>INVOICE STATUS</th><th>CURRENT STATUS</th><th>STATUS REASON</th><th>VERIFICATION DATE</th><th>ERP INTEGRATION DATE</th><th>SUBMITTED AT</th><th>SERVICE PERIOD START</th><th>SERVICE PERIOD END</th><th>CONFIRMATION NOTE</th><th>ALLOCATED</th><th></th></tr></thead>
        <tbody>{loading ? <tr><td className="empty-row" colSpan={27}>Loading invoice data…</td></tr> : filtered.length === 0 ? <tr><td className="empty-row" colSpan={27}>No invoice lines match these filters.</td></tr> : pageInvoices.map((invoice) => <tr key={invoice.id} onClick={() => setSelected(invoice)} className="click-row">
          <td>{invoice.invoice_type || "—"}</td><td>{invoice.transaction_type || "—"}</td><td>{invoice.vendor_number || "—"}</td><td>{invoice.vendor_name || "—"}</td><td><span className="company-pill">{invoice.company_code}</span></td><td><b className="invoice-number">{invoice.invoice_number}</b></td><td>{date(invoice.invoice_date)}</td><td>{invoice.currency}</td><td className="amount-cell">{money(invoice.amount, invoice.currency)}</td><td>{invoice.gl_account || "—"}</td><td>{invoice.gl_account_description || "—"}</td><td>{invoice.tax_code || "—"}</td><td>{invoice.goods_receipt || "—"}</td><td>{invoice.wbs || "—"}</td><td className="line-number">{String(invoice.line_item_number).padStart(2, "0")}</td><td>{invoice.source_invoice_status || "—"}</td><td><StatusPill status={invoice.invoice_status} /></td><td><StatusPill status={invoice.eligibility_status} /></td><td className="confirmation-note-cell" title={invoice.eligibility_reason}>{invoice.eligibility_reason || "—"}</td><td>{date(invoice.verification_date)}</td><td>{date(invoice.erp_integration_date)}</td><td>{invoice.submitted_at ? new Date(invoice.submitted_at).toLocaleString("en-SG") : "—"}</td><td>{date(invoice.service_period_start)}</td><td>{date(invoice.service_period_end)}</td><td className="confirmation-note-cell" title={invoice.confirmation_note ?? ""}>{invoice.confirmation_note || "—"}</td><td><StatusPill status={invoice.allocated ? "Allocated" : "Not allocated"} /></td><td><button className="row-chevron" aria-label={`View ${invoice.invoice_number}`}><Icon name="chevron" /></button></td>
        </tr>)}</tbody></table></div>
      <div className="table-footer"><span>Showing <b>{pageStart}–{pageEnd}</b> of <b>{filtered.length}</b> invoice lines</span><div className="table-pagination"><label>Rows <select aria-label="Rows per page" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label><button aria-label="First page" disabled={currentPage === 1} onClick={() => setPage(1)}>«</button><button aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button><span aria-live="polite">{currentPage} / {pageCount}</span><button aria-label="Next page" disabled={currentPage === pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>›</button><button aria-label="Last page" disabled={currentPage === pageCount} onClick={() => setPage(pageCount)}>»</button></div><span>Accrual period: <b>{period === "2026-11" ? "Nov 2026" : "Dec 2026"}</b></span></div>
    </section>
    <div className="info-strip"><span className="info-icon">i</span><span><b>Accrual policy</b> — Only verified invoice lines for the selected period can be proposed. Lines needing service-period confirmation require Finance approval before allocation.</span><Link to="/workflow">View processing workflow <span>→</span></Link></div>
    {selected && <InvoiceDialog invoice={selected} onClose={() => setSelected(null)} />}
  </div>;
}

function InvoiceAccruals() {
  return <div className="page-content">
    <PageTitle eyebrow="ACCRUAL MANAGEMENT / ESKER · POC DEMO" title="Invoice Accruals" description="Review, validate and prepare invoice accruals for your November close." actions={<Link className="button button-outline" to="/journals"><Icon name="journal" /> Journal documents</Link>} />
    <div className="info-strip" role="note"><span className="info-icon">i</span><span><b>POC data and integration scope</b> — Upload an Excel workbook to simulate source-system data; there is no live Esker API or SAP HANA connection. AI predictions are advisory, Finance review remains part of the workflow, and posting and reversal are simulated.</span></div>
    <Workflow embedded />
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
  const [period, setPeriod] = useState(periodDefault);
  const workflowFileInput = useRef<HTMLInputElement>(null);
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
  const handleWorkflowFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void uploadExcel(file);
  };
  const validate = () => run(async () => { setValidation(await api.validate({ period, companyCode, currency })); setStep(2); });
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
  const approve = () => run(async () => { if (!journal) return; setJournal(await api.approve(journal.id, "approve")); setStep(4); });
  const returnForCorrection = () => run(async () => {
    if (!journal) return;
    await api.approve(journal.id, "return", "Returned to Finance for correction");
    setSelected([]); setConfirmed([]); setJournal(null);
    setValidation(await api.validate({ period, companyCode, currency }));
    setStep(2);
  });
  const post = () => run(async () => { if (!journal) return; setJournal(await api.post(journal.id)); setStep(5); setHistory(await api.journals()); });
  const nextBatch = () => { setStep(0); setInvoices([]); setValidation(null); setSelected([]); setConfirmed([]); setJournal(null); setError(""); };
  const toggle = (id: string, checked: boolean) => {
    setLowConfidenceConfirmed(false);
    setSelected((current) => checked ? [...current, id] : current.filter((value) => value !== id));
  };
  const canOpenStep = (index: number) => {
    if (index === 0) return true;
    if (index === 1) return invoices.length > 0 || validation !== null;
    if (index === 2) return validation !== null || invoices.length > 0;
    if (index === 3) return journal !== null;
    if (index === 4) return journal?.status === "Approved" || journal?.status === "Posted";
    if (index === 5) return journal?.status === "Posted";
    return false;
  };
  const goToStep = (index: number) => {
    if (index < 0 || index >= steps.length || index === step) return;
    if (index === 2 && !validation) {
      if (invoices.length) void validate();
      return;
    }
    if (canOpenStep(index)) setStep(index);
  };
  const selectedTotal = validation?.lines.filter((line) => selected.includes(line.id)).reduce((sum, line) => sum + line.amount, 0) ?? 0;
  const remainingEligibleAmount = validation?.lines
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
        const result = await api.validate({ period: periodDefault, companyCode: selectedCompany, currency: selectedCurrency });
        if (active) setValidation(result);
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
    {importMessage && <div className="success-banner" role="status">✓ {importMessage}</div>}
    <section className="workflow-card">
      <div className="stepper">{steps.map((label, index) => <button key={label} type="button" className={`step ${index === step ? "current" : index < step ? "done" : ""}`} onClick={() => goToStep(index)} disabled={index === step || !canOpenStep(index)} title={`Go to ${label}`}><div className="step-circle">{index < step ? "✓" : index + 1}</div><span>{label}</span>{index < steps.length - 1 && <div className="step-connector" />}</button>)}</div>
      <div className="workflow-body">
        {step === 0 && <div className="workflow-panel"><div className="panel-icon blue"><Icon name="upload" /></div><div className="panel-eyebrow">STEP 1 · ACQUIRE DATA</div><h2>Upload source workbook</h2><p>Choose an Esker-style Excel export to simulate source data for this demo. The workbook is processed by this application; no live Esker connection is used.</p><div className="acquire-actions"><input ref={workflowFileInput} className="file-input-hidden" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleWorkflowFile} /><button className="button button-primary" disabled={busy} onClick={() => workflowFileInput.current?.click()}><Icon name="upload" />{busy ? "Importing…" : "Upload Excel"}</button></div></div>}
        {step === 1 && <div className="workflow-panel"><div className="panel-icon blue"><Icon name="audit" /></div><div className="panel-eyebrow">STEP 2 · VALIDATE</div><h2>Data acquired successfully</h2><p>{scopedInvoiceCount} uploaded invoice lines are available for company {companyCode} in {currency}. Run validation to check mandatory fields, currency, period and duplicates.</p><div className="check-list"><span><b>Source</b> Excel upload · POC simulation <StatusPill status="Loaded" /></span><span><b>Accrual period</b> {period} <StatusPill status="Ready" /></span><span><b>Currency</b> {currency} <StatusPill status="Ready" /></span></div><button className="button button-primary" disabled={busy} onClick={validate}>{busy ? "Validating…" : "Run validation"} <span>→</span></button></div>}
        {(step === 0 || step === 2) && validation && <div className={`allocation-panel ${step === 0 ? "acquire-allocation" : ""}`}>
          <div className="allocation-heading"><div><div className="panel-eyebrow">{step === 0 ? "PREDICT / ALLOCATE" : "STEP 3 · ALLOCATE"}</div><h2>{step === 0 ? "Uploaded invoice lines" : "Select invoice lines for this journal"}</h2><p>Needs-confirmation lines can only be included after Finance confirms the service period.</p><button className="button button-outline predict-button" disabled={predicting || busy || !validation.lines.some((line) => line.eligible)} onClick={predict}><span>✦</span>{predicting ? "Predicting…" : Object.keys(predictions).length ? "Refresh predictions" : "Predict with AI"}</button></div><div className="allocation-total"><small>SELECTED TOTAL</small><b>{money(selectedTotal, currency)}</b><span>{selected.length} line{selected.length === 1 ? "" : "s"} selected</span></div></div>
          <div className="table-wrap allocation-table-wrap"><table className="invoice-table allocation-table"><thead><tr><th></th><th>INVOICE / VENDOR</th><th>GL ACCOUNT</th><th>STATUS</th><th>AMOUNT</th><th>PREDICTED AMOUNT</th><th>CONFIDENCE</th><th>REASON</th></tr></thead><tbody>{validation.lines.map((line) => {
            const invoice = invoiceById.get(line.id);
            const prediction = predictions[line.id];
            const isSelected = selected.includes(line.id);
            const canSelect = line.eligible || line.awaitingConfirmation;
            return <tr key={line.id} className={!canSelect ? "muted-row" : ""}><td><input type="checkbox" disabled={!canSelect} checked={isSelected} onChange={(event) => toggle(line.id, event.target.checked)} aria-label={`Select ${line.invoiceNumber} line ${invoice?.line_item_number}`} /></td><td><b>{line.invoiceNumber}</b><small className="secondary-line">{line.vendorName} · line {invoice?.line_item_number}</small></td><td>{invoice?.gl_account}<small className="secondary-line">{invoice?.gl_account_description}</small></td><td><StatusPill status={line.status} />{line.awaitingConfirmation && <label className="confirm-check"><input type="checkbox" checked={confirmed.includes(line.id)} onChange={(event) => setConfirmed((items) => event.target.checked ? [...items, line.id] : items.filter((id) => id !== line.id))} />Finance confirmed</label>}{line.reason && !line.awaitingConfirmation && <small className="reason-line">{line.reason}</small>}</td><td className="amount-cell">{money(line.amount, line.currency)}</td><td className="amount-cell">{prediction?.predicted_amount === null || !prediction ? "—" : money(prediction.predicted_amount, line.currency)}</td><td><ConfidenceBadge confidence={prediction?.confidence ?? null} /></td><td className="prediction-reason">{prediction?.reason ?? "Predict to get an explanation."}</td></tr>;
          })}</tbody></table></div>
          {selectedHasLowConfidence && <label className="low-confidence-check"><input type="checkbox" checked={lowConfidenceConfirmed} onChange={(event) => setLowConfidenceConfirmed(event.target.checked)} />I have reviewed the selected Low-confidence AI predictions and will make the final decision manually.</label>}
          <div className="allocation-footer"><span><StatusPill status={`${validation.lines.filter((line) => line.eligible).length} eligible`} /><span className="muted-copy">· {validation.lines.filter((line) => line.awaitingConfirmation).length} need confirmation · {validation.lines.filter((line) => !line.eligible && !line.awaitingConfirmation).length} excluded</span></span><button className="button button-primary" disabled={busy || selected.length === 0 || (selectedHasLowConfidence && !lowConfidenceConfirmed) || selected.some((id) => validation.lines.find((line) => line.id === id)?.awaitingConfirmation && !confirmed.includes(id))} onClick={create}>{busy ? "Preparing…" : "Create journal"} <span>→</span></button></div>
        </div>}
        {step === 3 && journal && <div className="approval-panel"><div className="panel-eyebrow">STEP 4 · FINANCE APPROVAL</div><div className="approval-heading"><div><h2>Review journal proposal</h2><p>Company {companyCode} · {journal.period} · {journal.lines?.length ?? selected.length} invoice lines</p></div><StatusPill status={journal.status} /></div><div className="table-wrap"><table className="invoice-table journal-table"><thead><tr><th>ACCOUNT</th><th>DESCRIPTION</th><th>INVOICE</th><th>DEBIT ({currency})</th><th>CREDIT ({currency})</th></tr></thead><tbody>{journal.lines?.map((line, index) => <tr key={`${line.invoiceId}-${index}`}><td>{line.glAccount}<small className="secondary-line">Expense</small></td><td>{line.glDescription}</td><td>{line.invoiceNumber}</td><td className="amount-cell">{money(line.amount, currency)}</td><td>—</td></tr>)}<tr className="journal-credit"><td>219900</td><td>Accrual liability</td><td>—</td><td>—</td><td className="amount-cell">{money(journal.total_amount, currency)}</td></tr></tbody><tfoot><tr><td colSpan={3}>Journal total</td><td className="amount-cell">{money(journal.total_amount, currency)}</td><td className="amount-cell">{money(journal.total_amount, currency)}</td></tr></tfoot></table></div><div className="approval-actions"><button className="button button-outline danger-outline" disabled={busy || journal.status !== "Draft"} onClick={returnForCorrection}>Return for correction</button><button className="button button-primary" disabled={busy || journal.status !== "Draft"} onClick={approve}>{busy ? "Approving…" : "Approve journal"} <span>→</span></button></div></div>}
        {step === 4 && journal && <div className="workflow-panel"><div className="panel-icon purple"><Icon name="journal" /></div><div className="panel-eyebrow">STEP 5 · SIMULATED SAP POSTING</div><h2>Journal approved and ready to post</h2><p>Journal {journal.id.slice(0, 8)} is approved. Posting simulates the SAP document creation for this demo.</p><div className="post-summary"><span><small>JOURNAL TOTAL</small><b>{money(journal.total_amount, currency)}</b></span><span><small>DEBIT / CREDIT</small><b>Balanced</b></span><span><small>PERIOD</small><b>{journal.period}</b></span></div><button className="button button-primary" disabled={busy || journal.status !== "Approved"} onClick={post}>{busy ? "Posting…" : "Simulate SAP posting"} <span>→</span></button></div>}
        {step === 5 && journal && <div className="complete-panel"><div className="complete-icon">✓</div><div className="panel-eyebrow">STEP 6 · COMPLETED</div><h2>Accrual posting simulated</h2><p>A demo document number was generated; no journal was sent to SAP. Download the GL lines for review.</p>        <div className="posted-document"><span><small>DEMO DOCUMENT NUMBER</small><b>{journal.document_number}</b></span><span><small>JOURNAL TOTAL</small><b>{money(journal.total_amount, currency)}</b></span><span><small>PERIOD</small><b>{journal.period}</b></span><span><small>REMAINING ELIGIBLE</small><b>{money(remainingEligibleAmount, currency)}</b></span></div><div className="complete-actions"><button className="button button-outline" onClick={downloadGl}><Icon name="download" /> Download GL CSV</button><button className="button button-primary" onClick={nextBatch}><Icon name="plus" /> Select more invoices</button></div><div className="history-list"><h3>Journal history</h3>{history.slice(0, 5).map((item) => <div className="history-item" key={item.id}><div><b>{item.document_number ?? `Draft ${item.id.slice(0, 8)}`}</b><small>{item.period} · {item.line_count ?? 0} lines</small></div><StatusPill status={item.status} /><strong>{money(item.total_amount, item.currency)}</strong></div>)}</div></div>}
      </div>
      <div className="workflow-nav">
        <button className="button button-outline" disabled={step === 0} onClick={() => goToStep(step - 1)}>← Previous</button>
        <span>Step {step + 1} of {steps.length}</span>
        <button className="button button-primary" disabled={step >= steps.length - 1 || !canOpenStep(step + 1)} onClick={() => goToStep(step + 1)}>Next →</button>
      </div>
    </section>
  </div>;
}

function JournalDocuments() {
  const [journals, setJournals] = useState<Journal[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { api.journals().then(setJournals).catch((err: Error) => setError(err.message)); }, []);
  return <div className="page-content"><PageTitle eyebrow="MONITORING / JOURNALS" title="Journal Documents" description="Review accrual journals, approvals and simulated SAP document references." actions={<Link to="/workflow" className="button button-primary"><Icon name="plus" /> New journal</Link>} />{error && <ErrorBanner message={error} />}<section className="table-card"><div className="table-heading"><div><h2>Journal register</h2><p>All journals created for Esker Invoice Accruals</p></div></div><div className="table-wrap"><table className="invoice-table"><thead><tr><th>JOURNAL / DOCUMENT</th><th>PERIOD</th><th>COMPANY</th><th>LINES</th><th>TOTAL</th><th>STATUS</th><th>CREATED</th></tr></thead><tbody>{journals.length ? journals.map((item) => <tr key={item.id}><td><b>{item.document_number ?? `JRN-${item.id.slice(0, 8)}`}</b><small className="secondary-line">{item.id}</small></td><td>{item.period}</td><td>{item.company_code}</td><td>{item.line_count ?? "—"}</td><td className="amount-cell">{money(item.total_amount, item.currency)}</td><td><StatusPill status={item.status} /></td><td>{new Date(item.created_at).toLocaleDateString("en-SG")}</td></tr>) : <tr><td colSpan={7} className="empty-row">No journal documents yet. Start processing invoices to create one.</td></tr>}</tbody></table></div></section></div>;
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
  return <div className="page-content"><PageTitle eyebrow="MONITORING / CONTROLS" title="Reversal Center" description="Reverse posted accruals in the next period after reconciliation evidence is verified." />{error && <ErrorBanner message={error} onClose={() => setError("")} />}{message && <div className="success-banner">✓ {message}</div>}<section className="table-card"><div className="table-heading"><div><h2>Posted journals available for reversal</h2><p>Evidence must be verified before reversal.</p></div></div><div className="table-wrap"><table className="invoice-table"><thead><tr><th>DOCUMENT</th><th>PERIOD</th><th>ACCRUAL AMOUNT</th><th>RECONCILIATION</th><th>REVERSAL PERIOD</th><th></th></tr></thead><tbody>{posted.map((item) => <tr key={item.id}><td><b>{item.document_number}</b></td><td>{item.period}</td><td>{money(item.total_amount, item.currency)}</td><td>{item.evidence_verified ? <StatusPill status="Verified" /> : <StatusPill status="Pending" />}</td><td>{nextPeriod(item.period)}</td><td><button className="button button-outline button-compact" disabled={!item.evidence_verified || busy === item.id} onClick={() => reverse(item)}>{busy === item.id ? "Reversing…" : "Reverse journal"}</button></td></tr>)}{posted.length === 0 && <tr><td colSpan={6} className="empty-row">No posted journals are awaiting reversal.</td></tr>}</tbody></table></div></section><div className="info-strip"><span className="info-icon">i</span><span>Reversal entries are simulated. The reversal period is automatically set to the month after the original accrual period.</span></div></div>;
}

function nextPeriod(period: string) { const date = new Date(`${period}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + 1); return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`; }

function AuditTrail() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { api.audit().then(setLogs).catch((err: Error) => setError(err.message)); }, []);
  return <div className="page-content"><PageTitle eyebrow="MONITORING / CONTROLS" title="Audit Trail" description="A chronological record of accrual processing and journal state changes." />{error && <ErrorBanner message={error} />}<section className="table-card"><div className="table-heading"><div><h2>Recent activity</h2><p>Every state-changing action is recorded for audit purposes.</p></div><span className="result-count">{logs.length} records</span></div><div className="table-wrap"><table className="invoice-table"><thead><tr><th>TIMESTAMP</th><th>USER</th><th>ACTION</th><th>RECORD</th><th>DETAILS</th></tr></thead><tbody>{logs.map((log) => <tr key={log.id}><td>{new Date(log.created_at).toLocaleString("en-SG")}</td><td><span className="audit-user">{log.user_name.slice(0, 1)}</span>{log.user_name}</td><td><b>{log.action}</b></td><td><span className="company-pill">{log.record_type}</span><small className="secondary-line">{log.record_id}</small></td><td>{Object.keys(log.details ?? {}).length ? JSON.stringify(log.details) : "—"}</td></tr>)}{logs.length === 0 && <tr><td colSpan={5} className="empty-row">No audit activity yet. Journal changes will appear here.</td></tr>}</tbody></table></div></section></div>;
}

export default function App() {
  return <Shell><Routes><Route path="/" element={<Dashboard />} /><Route path="/esker-invoices" element={<InvoiceAccruals />} /><Route path="/workflow" element={<Workflow />} /><Route path="/journals" element={<JournalDocuments />} /><Route path="/reconciliation" element={<Reconciliation />} /><Route path="/reversal" element={<ReversalCenter />} /><Route path="/audit" element={<AuditTrail />} /><Route path="*" element={<Dashboard />} /></Routes></Shell>;
}
