import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Draggable from "react-draggable";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import { buildODataView, type ODataCard } from "./odata";
import type {
  ApTaxCode,
  ApVendor,
  AuditLog,
  DueReversal,
  EditableInvoiceFields,
  Invoice,
  Journal,
  LinkedDocumentsResponse,
  Prediction,
  TermContractRecommendation,
  TermContractResult,
  TestApInvoiceResult,
  ValidationResult,
} from "./types";

const money = (value: number, currency = "SGD") =>
  new Intl.NumberFormat("en-SG", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
const date = (value?: string | null) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-SG", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const periodDefault = "2026-11";
const invoiceMonthRangeKey = "accrualAgent.invoiceMonthRange";

const REVERSAL_REASON_OPTIONS = [
  { value: "01", label: "01 — Reversal in current period" },
  { value: "02", label: "02 — Reversal in closed / next period (recommended for accruals)" },
  { value: "03", label: "03 — Negative posting in current period" },
  { value: "04", label: "04 — Negative posting in closed period" },
  { value: "05", label: "05 — Accrual / deferral posting" },
];
const REVERSAL_REASON_SHORT_LABELS: Record<string, string> = {
  "01": "Reversal in current period",
  "02": "Reversal in next period",
  "03": "Negative posting in current period",
  "04": "Negative posting in closed period",
  "05": "Accrual / deferral posting",
};
const reversalReasonShortLabel = (code?: string | null) =>
  `${code || "02"} — ${REVERSAL_REASON_SHORT_LABELS[code || "02"] ?? "Reversal in next period"}`;
const reversalReasonFullLabel = (code?: string | null) =>
  REVERSAL_REASON_OPTIONS.find((option) => option.value === (code || "02"))?.label
  ?? REVERSAL_REASON_OPTIONS[1].label;
const formatReversalPeriod = (period?: string | null) => {
  const match = /^(\d{4})-(\d{2})/.exec(period ?? "");
  if (!match) return "—";
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return period ?? "—";
  const name = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
  return `${name} ${year}`;
};
const lastDayOfPeriod = (period?: string | null) => {
  if (!period) return null;
  const match = /^(\d{4})-(\d{2})/.exec(period);
  if (!match) return null;
  const last = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0));
  return `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, "0")}-${String(last.getUTCDate()).padStart(2, "0")}`;
};
const currentPeriodValue = () => new Date().toISOString().slice(0, 7);
const todayIsoDate = () => new Date().toISOString().slice(0, 10);
const reversalStatusClass = (status?: string | null) =>
  (status || "Scheduled").toLowerCase().replace(/[^a-z0-9]+/g, "-");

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
type AssistantChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sapDataFetched?: boolean;
  sources?: string[];
};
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
    reset: "M3 12a9 9 0 1 0 3-6.7 M3 4v5h5",
    edit: "M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z",
    collapse: "M3 6h12 M3 12h12 M3 18h12 M21 8l-4 4 4 4",
    expand: "M3 6h12 M3 12h12 M3 18h12 M17 8l4 4-4 4",
    lock: "M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4",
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
  const [chatMessages, setChatMessages] = useState<AssistantChatMessage[]>([]);
  const [chatQuestion, setChatQuestion] = useState("");
  const [chatError, setChatError] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [fabPosition, setFabPosition] = useState({ x: 0, y: 0 });
  const assistantFabRef = useRef<HTMLButtonElement>(null);
  const chatBodyRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const fabDragStartRef = useRef({ x: 0, y: 0 });
  const fabStopHandledRef = useRef(false);
  const suggestedQuestions = [
    "How many invoices are pending approval?",
    "What is the current workflow state?",
    "Show SAP document 0100000008",
    "Which lines need Finance confirmation?",
  ];
  useEffect(() => {
    const input = chatInputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 112)}px`;
  }, [chatQuestion]);
  useEffect(() => {
    const body = chatBodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [chatMessages, chatBusy, chatError]);
  const ask = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const question = chatQuestion.trim();
    if (!question || chatBusy) return;
    setChatError("");
    setChatBusy(true);
    setChatQuestion("");
    setChatMessages((current) => [...current, { id: `user-${Date.now()}`, role: "user", content: question }]);
    try {
      const result = await api.askAssistant({ question });
      setChatMessages((current) => [...current, {
        id: `assistant-${Date.now()}-${current.length}`,
        role: "assistant",
        content: result.answer,
        sapDataFetched: result.sapDataFetched,
        sources: result.sources,
      }]);
    } catch (error) {
      setChatError(error instanceof Error ? error.message : "The assistant request failed.");
    } finally {
      setChatBusy(false);
    }
  };
  const clearChat = () => {
    setChatMessages([]);
    setChatQuestion("");
    setChatError("");
  };
  const resetAssistantPosition = () => {
    setFabPosition({ x: 0, y: 0 });
  };
  return <InvoiceMonthRangeContext.Provider value={publishInvoiceMonthRange}><LastUploadContext.Provider value={publishLastUpload}><div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}><Topbar lastUploadAt={lastUploadAt} sidebarCollapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} /><Sidebar collapsed={sidebarCollapsed} /><main className="main-area">{children}</main>
    <div className="assistant-fab-layer">
      <Draggable
        nodeRef={assistantFabRef}
        bounds="parent"
        position={fabPosition}
        onStart={() => {
          fabDragStartRef.current = fabPosition;
          fabStopHandledRef.current = false;
        }}
        onDrag={(_event, data) => { setFabPosition({ x: data.x, y: data.y }); }}
        onStop={(_event, data) => {
          const moved = Math.abs(data.x - fabDragStartRef.current.x) > 4 || Math.abs(data.y - fabDragStartRef.current.y) > 4;
          fabStopHandledRef.current = true;
          setFabPosition({ x: 0, y: 0 });
          if (!moved) setAssistantOpen((open) => !open);
        }}
      >
        <button ref={assistantFabRef} className="assistant-fab" onClick={() => { if (fabStopHandledRef.current) { fabStopHandledRef.current = false; return; } setAssistantOpen((open) => !open); }} aria-label={assistantOpen ? "Close assistant" : "Open assistant"} title="Accrual Assistant"><span>✦</span></button>
      </Draggable>
    </div>
    {assistantOpen && <section className="assistant-chat" role="dialog" aria-modal="false" aria-labelledby="assistant-title">
      <header className="assistant-chat-header">
        <div><span className="assistant-spark">✦</span><div><b id="assistant-title">Accrual Assistant</b><small>Live accrual and SAP document answers</small></div></div>
        <div className="assistant-chat-actions">
          <button className="icon-button" onClick={resetAssistantPosition} aria-label="Reset assistant position" title="Reset position"><Icon name="reset" /></button>
          <button className="icon-button" onClick={clearChat} aria-label="Clear chat" title="Clear chat" disabled={chatBusy || (!chatMessages.length && !chatQuestion && !chatError)}><Icon name="trash" /></button>
          <button className="icon-button" onClick={() => setAssistantOpen(false)} aria-label="Close assistant" title="Close assistant"><Icon name="close" /></button>
        </div>
      </header>
      <div className="assistant-chat-body" ref={chatBodyRef}>
        {chatMessages.length === 0 && <div className="assistant-empty">
          <p className="assistant-welcome">Ask about accruals, SAP documents, or invoice status.</p>
          <div className="assistant-suggestions">{suggestedQuestions.map((question) => <button key={question} className="suggested-question" onClick={() => { setChatQuestion(question); chatInputRef.current?.focus(); }}>{question}</button>)}</div>
        </div>}
        {chatMessages.map((message) => message.role === "user"
          ? <div key={message.id} className="assistant-message assistant-message-user"><div className="assistant-bubble assistant-bubble-user">{message.content}</div></div>
          : <div key={message.id} className="assistant-message assistant-message-assistant">
            <span className="assistant-avatar" aria-hidden="true">✦</span>
            <div className="assistant-bubble assistant-bubble-assistant">
              <div className="assistant-markdown">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: ({ node, ...props }) => { void node; return <div className="assistant-table-wrap"><table {...props} /></div>; } }}>{message.content}</ReactMarkdown>
              </div>
              {message.sapDataFetched && <span className="assistant-live-badge">Based on live SAP data</span>}
              {message.sources?.length ? <small className="assistant-sources">Source: {message.sources.join(", ")}</small> : null}
            </div>
          </div>)}
        {chatBusy && <div className="assistant-message assistant-message-assistant"><span className="assistant-avatar" aria-hidden="true">✦</span><div className="assistant-typing" role="status"><span className="assistant-typing-dots"><i /><i /><i /></span>Assistant is checking SAP…</div></div>}
        {chatError && <p className="assistant-error" role="alert">{chatError}</p>}
      </div>
      <form className="assistant-input-row" onSubmit={ask}>
        <textarea ref={chatInputRef} rows={1} aria-label="Ask the Accrual Assistant" value={chatQuestion} onChange={(event) => setChatQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void ask(); } }} placeholder="Ask about accruals, SAP documents, or invoice status…" maxLength={1000} disabled={chatBusy} />
        <button className="button button-primary" disabled={chatBusy || !chatQuestion.trim()} type="submit">{chatBusy ? "Checking…" : "Send"}</button>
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
  const isInvoicePosted = (invoice: Invoice) => invoice.posted === true || invoice.invoice_status === "Already posted";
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
  return <div className="page-content dashboard-page">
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
      <div className="table-wrap"><table className="invoice-table full-invoice-table"><thead><tr><th>INVOICE TYPE</th><th>TRANSACTION TYPE</th><th>VENDOR NUMBER</th><th>VENDOR NAME</th><th>COMPANY CODE</th><th>INVOICE NUMBER</th><th>INVOICE DATE</th><th>CURRENCY</th><th>AMOUNT</th><th>GL ACCOUNT</th><th>GL ACCOUNT DESCRIPTION</th><th>TAX CODE</th><th>GOODS RECEIPT</th><th>WBS</th><th>COST CENTER</th><th>LINE ITEM</th><th>SOURCE STATUS</th><th>APP POST STATUS</th><th>VERIFICATION DATE</th><th>ERP INTEGRATION DATE</th><th>SUBMITTED AT</th><th>SERVICE PERIOD START</th><th>SERVICE PERIOD END</th><th>CONFIRMATION NOTE</th><th>ALLOCATED</th><th>ACTIONS</th></tr></thead>
        <tbody>{loading ? <tr><td className="empty-row" colSpan={26}>Loading invoice data…</td></tr> : filtered.length === 0 ? <tr><td className="empty-row" colSpan={26}>No invoice lines match these filters.</td></tr> : pageInvoices.map((invoice) => <tr key={invoice.id} onClick={() => setSelected(invoice)} className="click-row">
          <td>{invoice.invoice_type || "—"}</td><td>{invoice.transaction_type || "—"}</td><td>{invoice.vendor_number || "—"}</td><td>{invoice.vendor_name || "—"}</td><td><span className="company-pill">{invoice.company_code}</span></td><td><b className="invoice-number">{invoice.invoice_number}</b></td><td>{date(invoice.invoice_date)}</td><td>{invoice.currency}</td><td className="amount-cell">{money(invoice.amount, invoice.currency)}</td><td>{invoice.gl_account || "—"}</td><td>{invoice.gl_account_description || "—"}</td><td>{invoice.tax_code || "—"}</td><td>{invoice.goods_receipt || "—"}</td><td>{invoice.wbs || "—"}</td><td>{invoice.cost_center || "—"}</td><td className="line-number">{String(invoice.line_item_number).padStart(2, "0")}</td><td>{invoice.source_invoice_status || "—"}</td><td><StatusPill status={isInvoicePosted(invoice) ? "Posted" : "Pending"} />{isInvoicePosted(invoice) && invoice.posted_document_number && <small className="posted-document-number">{invoice.posted_document_number}</small>}</td><td>{date(invoice.verification_date)}</td><td>{date(invoice.erp_integration_date)}</td><td>{invoice.submitted_at ? new Date(invoice.submitted_at).toLocaleString("en-SG") : "—"}</td><td>{date(invoice.service_period_start)}</td><td>{date(invoice.service_period_end)}</td><td className="confirmation-note-cell" title={invoice.confirmation_note ?? ""}>{invoice.confirmation_note || "—"}</td><td><StatusPill status={invoice.allocated ? "Allocated" : "Not allocated"} /></td><td><div className="invoice-row-actions"><button type="button" className="button button-outline button-compact" onClick={(event) => { event.stopPropagation(); setSelected(invoice); }}>View</button><button type="button" className="button button-outline button-compact" disabled={invoice.invoice_status === "Already posted" || invoice.allocated} onClick={(event) => { event.stopPropagation(); setEditing(invoice); }}><Icon name="edit" />Edit</button></div></td>
        </tr>)}</tbody></table></div>
      <div className="table-footer"><span>Showing <b>{pageStart}–{pageEnd}</b> of <b>{filtered.length}</b> invoice lines</span><div className="table-pagination"><label>Rows <select aria-label="Rows per page" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label><button aria-label="First page" disabled={currentPage === 1} onClick={() => setPage(1)}>«</button><button aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button><span aria-live="polite">{currentPage} / {pageCount}</span><button aria-label="Next page" disabled={currentPage === pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>›</button><button aria-label="Last page" disabled={currentPage === pageCount} onClick={() => setPage(pageCount)}>»</button></div><span>Accrual period: <b>{period === "2026-11" ? "Nov 2026" : "Dec 2026"}</b></span></div>
    </section>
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

function ReversalStatusBadge({ status }: { status?: string | null }) {
  const value = status || "Scheduled";
  return <span className={`reversal-status-badge reversal-status-${reversalStatusClass(value)}`}>
    {value === "Reversed" && <span aria-hidden="true">✓</span>}{value}
  </span>;
}

function ReversalConfigSection({ journal, onUpdated }: { journal: Journal; onUpdated: (journal: Journal) => void }) {
  const locked = ["Approved", "Posted", "Reversed"].includes(journal.status);
  const postingDate = journal.posting_date ?? lastDayOfPeriod(journal.period) ?? "";
  const [reversalDate, setReversalDate] = useState(journal.reversal_date ?? "");
  const [reversalReason, setReversalReason] = useState(journal.reversal_reason ?? "02");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setReversalDate(journal.reversal_date ?? "");
    setReversalReason(journal.reversal_reason ?? "02");
  }, [journal.id, journal.reversal_date, journal.reversal_reason]);

  const persist = async (nextDate: string, nextReason: string) => {
    setError("");
    setSaving(true);
    try {
      const updated = await api.updateReversal(journal.id, { reversal_date: nextDate, reversal_reason: nextReason });
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reversal configuration could not be saved.");
    } finally {
      setSaving(false);
    }
  };
  const changeDate = (value: string) => {
    setReversalDate(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    if (postingDate && value <= postingDate) {
      setError("Reversal date must be after the posting date.");
      return;
    }
    void persist(value, reversalReason);
  };
  const changeReason = (value: string) => {
    setReversalReason(value);
    if (reversalDate) void persist(reversalDate, value);
  };
  const reversalPeriod = reversalDate ? reversalDate.slice(0, 7) : (journal.intended_reversal_period ?? "");
  const closedPeriod = Boolean(reversalDate)
    && (reversalDate < todayIsoDate() || reversalDate.slice(0, 7) < currentPeriodValue());
  const lockTitle = locked ? "Locked after approval" : undefined;

  return <section className="reversal-config-section">
    <div className="reversal-config-heading">
      <div>
        <h3>Reversal Configuration {locked && <span className="lock-hint" title="Locked after approval" aria-label="Locked after approval"><Icon name="lock" /></span>}</h3>
        <p>Choose when and why SAP should reverse this accrual after the matching AP invoice is detected.</p>
      </div>
    </div>
    <div className="reversal-config-grid">
      <label className="reversal-field" title={lockTitle}>
        <span>Posting Date</span>
        <input type="date" value={postingDate} readOnly disabled />
      </label>
      <label className="reversal-field" title={lockTitle}>
        <span>Reversal Date</span>
        <input
          type="date"
          value={reversalDate}
          min={postingDate || undefined}
          disabled={locked || saving}
          title={lockTitle}
          onChange={(event) => changeDate(event.target.value)}
        />
      </label>
      <label className="reversal-field" title={lockTitle}>
        <span>Reversal Reason <span className="info-tip" tabIndex={0} title="02 is standard for accruals — SAP posts the reversal in a later, open period." aria-label="02 is standard for accruals — SAP posts the reversal in a later, open period.">i</span></span>
        <select value={reversalReason} disabled={locked || saving} title={lockTitle} onChange={(event) => changeReason(event.target.value)}>
          {REVERSAL_REASON_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <div className="reversal-field" title={lockTitle}>
        <span>Reversal Period</span>
        <b className="reversal-readonly">{formatReversalPeriod(reversalPeriod)}</b>
      </div>
    </div>
    {closedPeriod && <div className="reversal-warning" role="status">This date is in a closed period. SAP may reject the reversal. Use the first day of the next open period.</div>}
    {error && <div className="reversal-config-error" role="alert">{error}</div>}
    {saving && <div className="reversal-config-saving">Saving reversal configuration…</div>}
  </section>;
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
  const downloadZfiu6010 = () => {
    if (!journal) return;
    void (async () => {
      setError("");
      try {
        const blob = await api.exportZfiu6010(journal.id);
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `ZFIU6010_Export_${journal.id}.xlsx`;
        link.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        setError(err instanceof Error ? err.message : "The ZFIU6010 export could not be generated.");
      }
    })();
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
        {step === 3 && journal && <div className="approval-panel"><div className="panel-eyebrow">STEP 4 · FINANCE APPROVAL</div><div className="approval-heading"><div><h2>Review journal proposal</h2><p>Company {companyCode} · {journal.period} · {journal.lines?.length ?? selected.length} invoice lines</p></div><StatusPill status={journal.status} /></div><ReversalConfigSection journal={journal} onUpdated={setJournal} />{journal.lines?.some((line) => !line.costCenter) && <p className="reason-line">Cost centers are assigned from the configured SAP default when the journal is posted.</p>}<div className="table-wrap"><table className="invoice-table journal-table"><thead><tr><th>ACCOUNT</th><th>DESCRIPTION</th><th>INVOICE</th><th>COST CENTER</th><th>DEBIT ({currency})</th><th>CREDIT ({currency})</th></tr></thead><tbody>{journal.lines?.map((line, index) => <tr key={`${line.invoiceId}-${index}`}><td>{line.glAccount}<small className="secondary-line">Expense</small></td><td>{line.glDescription}</td><td>{line.invoiceNumber}</td><td>{line.costCenter || "—"}</td><td className="amount-cell">{money(line.amount, currency)}</td><td>—</td></tr>)}<tr className="journal-credit"><td>219900</td><td>Accrual liability</td><td>—</td><td>—</td><td>—</td><td className="amount-cell">{money(journal.total_amount, currency)}</td></tr></tbody><tfoot><tr><td colSpan={4}>Journal total</td><td className="amount-cell">{money(journal.total_amount, currency)}</td><td className="amount-cell">{money(journal.total_amount, currency)}</td></tr></tfoot></table></div><div className="approval-actions"><button className="button button-outline danger-outline" disabled={busy || journal.status !== "Draft"} onClick={returnForCorrection}>Return for correction</button><button className="button button-primary" disabled={busy || journal.status !== "Draft"} onClick={approve}>{busy ? "Approving…" : "Approve journal"} <span>→</span></button></div></div>}
        {step === 4 && journal && <div className="workflow-panel">
          <div className="panel-icon purple"><Icon name="journal" /></div>
          <div className="panel-eyebrow">STEP 5 · SAP POSTING</div>
          <h2>Journal approved and ready to post</h2>
          <p>Journal {journal.id.slice(0, 8)} will be posted to SAP S/4HANA company {journal.company_code} for period {journal.period}. The accrual will be reversed when the matching AP invoice is detected in SAP.</p>
          <section className="posting-payload-card">
            <h3>Posting Payload Summary</h3>
            <div className="posting-payload-grid">
              <div><small>Company Code</small><b>{journal.company_code}</b></div>
              <div><small>Document Type</small><b>SA</b></div>
              <div><small>Posting Date</small><b>{date(journal.posting_date ?? lastDayOfPeriod(journal.period))}</b></div>
              <div><small>Currency</small><b>{journal.currency}</b></div>
              <div><small>Reversal Date</small><b>{date(journal.reversal_date)}</b></div>
              <div><small>Reversal Reason</small><b>{reversalReasonShortLabel(journal.reversal_reason)}</b></div>
            </div>
            <div className="posting-payload-note"><span className="info-icon">i</span><span>SAP will NOT auto-reverse this document. The reversal will be posted when the matching AP invoice is detected in SAP.</span></div>
          </section>
          <div className="post-summary"><span><small>JOURNAL TOTAL</small><b>{money(journal.total_amount, currency)}</b></span><span><small>DEBIT / CREDIT</small><b>Balanced</b></span><span><small>PERIOD</small><b>{journal.period}</b></span><span><small>COMPANY</small><b>{journal.company_code}</b></span></div>
          <div className="posting-actions">
            <button className="button button-outline" onClick={downloadZfiu6010}><Icon name="download" /> Download ZFIU6010 (Excel)</button>
            <button className="button button-primary" disabled={busy || journal.status !== "Approved"} onClick={postToSap}>{busy ? <><span className="button-spinner" aria-hidden="true" />Posting to SAP…</> : "Post to SAP"} {!busy && <span>→</span>}</button>
          </div>
        </div>}
        {step === 5 && journal && <div className="complete-panel">
          <div className="complete-icon">✓</div>
          <div className="panel-eyebrow">STEP 6 · COMPLETED</div>
          <h2>SAP posting completed</h2>
          <p>SAP document {journal.document_number} was posted for company {journal.company_code}, period {journal.period}. The accrual will be reversed automatically once the matching AP invoice is detected in SAP.</p>
          <div className="posted-document"><span><small>SAP DOCUMENT</small><b>{journal.document_number}</b></span><span><small>JOURNAL TOTAL</small><b>{money(journal.total_amount, currency)}</b></span><span><small>PERIOD</small><b>{journal.period}</b></span><span><small>REMAINING ELIGIBLE</small><b>{money(remainingEligibleAmount, currency)}</b></span></div>
          <section className="reversal-schedule-card">
            <h3>Reversal Schedule</h3>
            <div className="reversal-schedule-grid">
              <div><small>ORIGINAL ACCRUAL DOC</small><b>{journal.document_number ?? journal.linkedDocuments?.accrualDocument ?? "—"}</b></div>
              <div><small>REVERSAL DATE</small><b>{date(journal.reversal_date ?? journal.linkedDocuments?.reversalDate)}</b></div>
              <div><small>REVERSAL REASON</small><b>{reversalReasonFullLabel(journal.reversal_reason ?? journal.linkedDocuments?.reversalReason)}</b></div>
              <div><small>REVERSAL STATUS</small><ReversalStatusBadge status={journal.reversal_status ?? journal.linkedDocuments?.reversalStatus ?? "Scheduled"} /></div>
              <div><small>AP INVOICE DOC</small><b>{journal.ap_invoice_document_number ?? journal.linkedDocuments?.apInvoiceDocument ?? "—"}</b></div>
              <div><small>REVERSAL DOC</small><b>{journal.reversal_document_number ?? journal.linkedDocuments?.reversalDocument ?? "—"}</b></div>
            </div>
            <Link className="reversal-center-link" to="/reversal" state={{ journalId: journal.id }}>View reversal in Reversal Center →</Link>
          </section>
          <div className="complete-actions"><button className="button button-outline" onClick={downloadGl}><Icon name="download" /> Download GL CSV</button><button className="button button-outline" onClick={downloadZfiu6010}><Icon name="download" /> Download ZFIU6010 (Excel)</button><button className="button button-primary" onClick={nextBatch}><Icon name="plus" /> Select more invoices</button></div>
          {sapResponseXml && <details className="sap-response-details"><summary>View raw SAP response</summary><pre className="settings-pre">{sapResponseXml}</pre></details>}
          <div className="history-list"><h3>Journal history</h3>{history.slice(0, 5).map((item) => <div className="history-item" key={item.id}><div><b>{item.document_number ?? `JRN-${item.id.slice(0, 8)}`}</b><small>{item.period} · {item.line_count ?? 0} lines</small></div><StatusPill status={item.status} /><strong>{money(item.total_amount, item.currency)}</strong></div>)}</div>
        </div>}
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

function JournalDetailDialog({ journal, onClose }: { journal: Journal; onClose: () => void }) {
  const lines = journal.lines ?? [];
  const lineCount = journal.line_count ?? lines.length;
  const reference = `JRN-${journal.id.slice(0, 8)}`;
  const timestamp = (value?: string | null) => value ? new Date(value).toLocaleString("en-SG") : "—";
  return <div className="modal-backdrop" onClick={onClose}>
    <section className="modal journal-detail-modal" role="dialog" aria-modal="true" aria-labelledby="journal-detail-title" onClick={(event) => event.stopPropagation()}>
      <header className="modal-header">
        <div><div className="eyebrow">JOURNAL DOCUMENT</div><h2 id="journal-detail-title">{journal.document_number ?? reference}</h2><p>{journal.company_code} · {journal.period} · {journal.currency} · {lineCount} invoice line{lineCount === 1 ? "" : "s"}</p></div>
        <div className="journal-detail-head"><StatusPill status={journal.status} /><button type="button" className="icon-button" onClick={onClose} aria-label="Close journal details"><Icon name="close" /></button></div>
      </header>
      <div className="detail-grid journal-detail-grid">
        <div className="detail-item"><small>SAP DOCUMENT</small><b>{journal.document_number ?? "Not posted"}</b></div>
        <div className="detail-item"><small>APPLICATION REFERENCE</small><b>{reference}</b></div>
        <div className="detail-item"><small>STATUS</small><b>{journal.status}</b></div>
        <div className="detail-item"><small>COMPANY CODE</small><b>{journal.company_code}</b></div>
        <div className="detail-item"><small>PERIOD</small><b>{journal.period}</b></div>
        <div className="detail-item"><small>CURRENCY</small><b>{journal.currency}</b></div>
        <div className="detail-item"><small>JOURNAL TOTAL</small><b>{money(journal.total_amount, journal.currency)}</b></div>
        <div className="detail-item"><small>INVOICE LINES</small><b>{lineCount}</b></div>
        <div className="detail-item"><small>REVERSAL PERIOD</small><b>{journal.reversal_period ?? "—"}</b></div>
        <div className="detail-item"><small>CREATED</small><b>{timestamp(journal.created_at)}</b></div>
        <div className="detail-item"><small>APPROVED</small><b>{timestamp(journal.approved_at)}</b></div>
        <div className="detail-item"><small>POSTED</small><b>{timestamp(journal.posted_at)}</b></div>
        <div className="detail-item"><small>REVERSED</small><b>{timestamp(journal.reversed_at)}</b></div>
        <div className="detail-item"><small>EVIDENCE VERIFIED</small><b>{journal.evidence_verified ? "Yes" : "No"}</b></div>
        <div className="detail-item"><small>EVIDENCE REFERENCE</small><b>{journal.evidence_reference ?? "—"}</b></div>
        <div className="detail-item"><small>ACTUAL AMOUNT</small><b>{journal.actual_amount === null || journal.actual_amount === undefined ? "—" : money(journal.actual_amount, journal.currency)}</b></div>
        <div className="detail-item"><small>JOURNAL ID</small><b>{journal.id}</b></div>
        {journal.approval_comment && <div className="detail-item journal-detail-wide"><small>APPROVAL COMMENT</small><b>{journal.approval_comment}</b></div>}
      </div>
      <div className="journal-detail-lines">
        <h3>Journal lines</h3>
        <div className="table-wrap"><table className="invoice-table journal-detail-table">
          <thead><tr><th>INVOICE</th><th>VENDOR</th><th>INVOICE DATE</th><th>GL ACCOUNT</th><th>DESCRIPTION</th><th>COST CENTER</th><th>WBS</th><th>TAX CODE</th><th>DEBIT</th><th>CREDIT</th><th>CREDIT ACCOUNT</th></tr></thead>
          <tbody>{lines.length ? lines.map((line, index) => <tr key={`${line.invoiceId}-${index}`}>
            <td><b>{line.invoiceNumber}</b><small className="secondary-line">Line {String(line.lineItemNumber).padStart(2, "0")}</small></td>
            <td>{line.vendorName}</td>
            <td>{date(line.invoiceDate)}</td>
            <td>{line.glAccount}</td>
            <td>{line.glDescription}</td>
            <td>{line.costCenter || "—"}</td>
            <td>{line.wbs || "—"}</td>
            <td>{line.taxCode || "—"}</td>
            <td className="amount-cell">{money(line.amount, journal.currency)}</td>
            <td>—</td>
            <td>{line.creditAccount}</td>
          </tr>) : <tr><td colSpan={11} className="empty-row">No line items returned for this journal.</td></tr>}</tbody>
          <tfoot><tr><td colSpan={8}>Journal total</td><td className="amount-cell">{money(journal.total_amount, journal.currency)}</td><td className="amount-cell">{money(journal.total_amount, journal.currency)}</td><td>{lines[0]?.creditAccount ?? "—"}</td></tr></tfoot>
        </table></div>
      </div>
      <footer className="modal-footer"><button type="button" className="button button-outline" onClick={onClose}>Close</button></footer>
    </section>
  </div>;
}

function JournalDocuments() {
  const [journals, setJournals] = useState<Journal[]>([]);
  const [detail, setDetail] = useState<Journal | null>(null);
  const [loadingId, setLoadingId] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { api.journals().then(setJournals).catch((err: Error) => setError(err.message)); }, []);
  const openDetail = async (id: string) => {
    setError("");
    setLoadingId(id);
    try {
      setDetail(await api.journal(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The journal details could not be loaded.");
    } finally {
      setLoadingId("");
    }
  };
  return <div className="page-content journal-documents-page"><PageTitle eyebrow="MONITORING / JOURNALS" title="Journal Documents" description="Review accrual journals, approvals and document references. Select a journal to see every detail." actions={<Link to="/workflow" className="button button-primary"><Icon name="plus" /> New journal</Link>} />{error && <ErrorBanner message={error} onClose={() => setError("")} />}<section className="table-card"><div className="table-heading"><div><h2>Journal register</h2><p>All journals created for Esker Invoice Accruals</p></div></div><div className="table-wrap"><table className="invoice-table"><thead><tr><th>JOURNAL / DOCUMENT</th><th>PERIOD</th><th>COMPANY</th><th>LINES</th><th>TOTAL</th><th>STATUS</th><th>CREATED</th><th></th></tr></thead><tbody>{journals.length ? journals.map((item) => <tr key={item.id} className="click-row" onClick={() => void openDetail(item.id)}>
    <td><b>{item.document_number ?? `JRN-${item.id.slice(0, 8)}`}</b><small className="secondary-line">{item.id}</small></td><td>{item.period}</td><td>{item.company_code}</td><td>{item.line_count ?? "-"}</td><td className="amount-cell">{money(item.total_amount, item.currency)}</td><td><StatusPill status={item.status} /></td><td>{new Date(item.created_at).toLocaleDateString("en-SG")}</td><td className="journal-open-cell">{loadingId === item.id ? "Loading…" : "View details ›"}</td>
  </tr>) : <tr><td colSpan={8} className="empty-row">No journal documents yet. Start processing invoices to create one.</td></tr>}</tbody></table></div></section>{detail && <JournalDetailDialog journal={detail} onClose={() => setDetail(null)} />}</div>;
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

type ReversalRow = {
  journalId: string;
  invoiceNumber: string | null;
  companyCode: string;
  vendorName: string | null;
  sapDocumentNumber: string | null;
  apInvoiceDocumentNumber: string | null;
  reversalDocumentNumber: string | null;
  intendedReversalPeriod: string | null;
  reversalStatus: string;
  reversalReason: string;
  apInvoicePostedAt: string | null;
  daysSincePosting: number | null;
  canReverseNow: boolean;
  blockReason: string | null;
  currency: string;
  totalAmount: number;
  postingDate: string | null;
  reversalDate: string | null;
  reversalError: string | null;
};

const REVERSAL_STATUS_ORDER: Record<string, number> = {
  "Ready to Reverse": 0,
  Scheduled: 1,
  Exception: 2,
  Reversed: 3,
  Cancelled: 4,
};

function dueToRow(item: DueReversal): ReversalRow {
  return {
    journalId: item.journalId,
    invoiceNumber: item.invoiceNumber,
    companyCode: item.companyCode,
    vendorName: item.vendorName,
    sapDocumentNumber: item.sapDocumentNumber,
    apInvoiceDocumentNumber: item.apInvoiceDocumentNumber,
    reversalDocumentNumber: item.reversalDocumentNumber,
    intendedReversalPeriod: item.intendedReversalPeriod,
    reversalStatus: item.reversalStatus || "Scheduled",
    reversalReason: item.reversalReason || "02",
    apInvoicePostedAt: item.apInvoicePostedAt,
    daysSincePosting: item.daysSincePosting,
    canReverseNow: item.canReverseNow,
    blockReason: item.blockReason,
    currency: item.currency,
    totalAmount: Number(item.totalAmount ?? 0),
    postingDate: item.postingDate,
    reversalDate: item.reversalDate,
    reversalError: item.reversalError,
  };
}

function journalToReversalRow(journal: Journal): ReversalRow {
  return {
    journalId: journal.id,
    invoiceNumber: journal.invoice_number ?? journal.linkedDocuments?.invoiceNumber ?? null,
    companyCode: journal.company_code,
    vendorName: journal.vendor_name ?? null,
    sapDocumentNumber: journal.document_number ?? journal.linkedDocuments?.accrualDocument ?? null,
    apInvoiceDocumentNumber: journal.ap_invoice_document_number ?? journal.linkedDocuments?.apInvoiceDocument ?? null,
    reversalDocumentNumber: journal.reversal_document_number ?? journal.linkedDocuments?.reversalDocument ?? null,
    intendedReversalPeriod: journal.intended_reversal_period ?? journal.reversal_period ?? journal.reversal_date?.slice(0, 7) ?? null,
    reversalStatus: String(journal.reversal_status ?? (journal.status === "Reversed" ? "Reversed" : "Scheduled")),
    reversalReason: journal.reversal_reason ?? journal.linkedDocuments?.reversalReason ?? "02",
    apInvoicePostedAt: journal.ap_invoice_posted_at ?? null,
    daysSincePosting: null,
    canReverseNow: false,
    blockReason: "Already reversed",
    currency: journal.currency,
    totalAmount: Number(journal.total_amount ?? 0),
    postingDate: journal.posting_date ?? null,
    reversalDate: journal.reversal_date ?? journal.linkedDocuments?.reversalDate ?? null,
    reversalError: journal.reversal_error ?? null,
  };
}

function LinkedDocumentModal({ journalId, fallback, onClose }: { journalId: string; fallback: ReversalRow; onClose: () => void }) {
  const [docs, setDocs] = useState<LinkedDocumentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeStep, setActiveStep] = useState<"invoice" | "accrual" | "ap" | "reversal" | null>(null);
  const [items, setItems] = useState<{ step: string; status: number; body: string; loading: boolean; error: string } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.linkedDocuments(journalId)
      .then((result) => {
        if (active) setDocs(result);
      })
      .catch((loadError: Error) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [journalId]);

  const invoiceNumber = docs?.invoiceNumber ?? fallback.invoiceNumber;
  const accrualDocument = docs?.accrualDocument ?? docs?.sapDocumentNumber ?? fallback.sapDocumentNumber;
  const apDocument = docs?.apInvoiceDocument ?? fallback.apInvoiceDocumentNumber;
  const reversalDocument = docs?.reversalDocument ?? fallback.reversalDocumentNumber;
  const companyCode = docs?.companyCode ?? fallback.companyCode;
  const postingDate = docs?.postingDate ?? fallback.postingDate;
  const reversalDate = docs?.reversalDate ?? fallback.reversalDate;
  const reversalStatus = docs?.reversalStatus ?? fallback.reversalStatus;
  const reversalReason = docs?.reversalReason ?? fallback.reversalReason;
  const reversalError = docs?.reversalError ?? fallback.reversalError;
  const postingYear = String(postingDate ?? `${fallback.intendedReversalPeriod ?? "2026"}-01`).slice(0, 4);
  const reversalYear = docs?.reversalFiscalYear ?? String(docs?.reversalPeriod ?? reversalDate ?? `${fallback.intendedReversalPeriod ?? postingYear}-01`).slice(0, 4);
  const apCompanyCode = docs?.apInvoiceCompanyCode ?? companyCode;
  const apFiscalYear = docs?.apInvoiceFiscalYear ?? postingYear;

  const loadItems = async (step: "invoice" | "accrual" | "ap" | "reversal", docCompany: string, docFiscalYear: string, documentNumber: string | null) => {
    setActiveStep(step);
    if (step === "invoice") {
      setItems(null);
      return;
    }
    if (!documentNumber) {
      setItems({ step, status: 0, body: "", loading: false, error: "No document number is linked for this step yet." });
      return;
    }
    if (!docCompany || !docFiscalYear) {
      setItems({ step, status: 0, body: "", loading: false, error: "Company code or fiscal year is missing for this document." });
      return;
    }
    setItems({ step, status: 0, body: "", loading: true, error: "" });
    try {
      const result = await api.readJournalItems(docCompany, docFiscalYear, documentNumber);
      setItems({ step, status: result.status, body: result.body, loading: false, error: "" });
    } catch (readError) {
      setItems({ step, status: 0, body: "", loading: false, error: readError instanceof Error ? readError.message : "SAP line items could not be read." });
    }
  };

  const renderItems = () => {
    if (activeStep === null) return <div className="doc-chain-empty">Select a document in the chain to load its SAP line items.</div>;
    if (activeStep === "invoice") {
      return <div className="doc-chain-empty">Invoice <b>{invoiceNumber ?? "—"}</b> is the source Esker reference. Select Accrual, AP Invoice or Reversal to load SAP line items.</div>;
    }
    if (loading && !items) return <div className="doc-chain-empty">Loading linked documents…</div>;
    if (!items || items.loading) return <div className="doc-chain-empty">Loading SAP line items…</div>;
    if (items.error) return <div className="doc-chain-error">{items.error}</div>;
    const view = buildODataView("readJournal", items.status, items.body);
    if (!view) return <pre className="settings-pre">{items.body || "(empty response)"}</pre>;
    if (view.records.length === 0) return <div className="doc-chain-empty">No line items were returned for this document.</div>;
    return <div className="settings-records doc-chain-records">
      {view.records.map((card, index) => <ODataRecordCard key={`${card.title}-${index}`} card={card} error={view.error} />)}
    </div>;
  };

  return <div className="modal-backdrop" onClick={onClose}>
    <section className="modal linked-documents-modal" role="dialog" aria-modal="true" aria-labelledby="linked-documents-title" onClick={(event) => event.stopPropagation()}>
      <header className="modal-header">
        <div>
          <div className="eyebrow">LINKED DOCUMENT CHAIN</div>
          <h2 id="linked-documents-title">{fallback.invoiceNumber ?? `Journal ${journalId.slice(0, 8)}`}</h2>
          <p>{fallback.companyCode} · {fallback.vendorName ?? "Vendor not recorded"} · {money(fallback.totalAmount, fallback.currency)}</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close linked documents"><Icon name="close" /></button>
      </header>
      <div className="doc-chain-meta">
        <span><small>Reversal Date</small><b>{date(reversalDate)}</b></span>
        <span><small>Reversal Reason</small><b>{reversalReasonShortLabel(reversalReason)}</b></span>
        <span><small>Status</small><ReversalStatusBadge status={reversalStatus} /></span>
        {docs?.apInvoicePostedAt && <span><small>AP Invoice Posted</small><b>{new Date(docs.apInvoicePostedAt).toLocaleString("en-SG")}</b></span>}
      </div>
      {error && <div className="doc-chain-error">{error}</div>}
      {reversalError && <div className="doc-chain-error">{reversalError}</div>}
      {loading && <div className="doc-chain-empty">Loading linked documents…</div>}
      <div className="doc-chain">
        <button type="button" className={`doc-chain-step ${activeStep === "invoice" ? "active" : ""}`} onClick={() => void loadItems("invoice", "", "", null)}>
          <small>INVOICE</small><b>{invoiceNumber ?? "—"}</b>
        </button>
        <span className="doc-chain-arrow" aria-hidden="true">→</span>
        <button type="button" className={`doc-chain-step ${activeStep === "accrual" ? "active" : ""}`} onClick={() => void loadItems("accrual", companyCode, postingYear, accrualDocument)}>
          <small>ACCRUAL</small><b>{accrualDocument ?? "—"}</b>
        </button>
        <span className="doc-chain-arrow" aria-hidden="true">→</span>
        <button type="button" className={`doc-chain-step ${activeStep === "ap" ? "active" : ""}`} onClick={() => void loadItems("ap", apCompanyCode, apFiscalYear, apDocument)}>
          <small>AP INVOICE</small><b>{apDocument ?? "—"}</b>
        </button>
        <span className="doc-chain-arrow" aria-hidden="true">→</span>
        <button type="button" className={`doc-chain-step ${activeStep === "reversal" ? "active" : ""}`} onClick={() => void loadItems("reversal", companyCode, reversalYear, reversalDocument)}>
          <small>REVERSAL</small><b>{reversalDocument ?? "—"}</b>
        </button>
      </div>
      <div className="doc-chain-items">{renderItems()}</div>
      <footer className="modal-footer"><button type="button" className="button button-outline" onClick={onClose}>Close</button></footer>
    </section>
  </div>;
}

function ReversalCenter() {
  const location = useLocation();
  const focusJournalId = (location.state as { journalId?: string } | null)?.journalId ?? null;
  const [due, setDue] = useState<DueReversal[]>([]);
  const [journals, setJournals] = useState<Journal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState("");
  const [polling, setPolling] = useState(false);
  const [busy, setBusy] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [periodFilter, setPeriodFilter] = useState<"this-month" | "next-month" | "all">("all");
  const [journalFilter, setJournalFilter] = useState<string | null>(focusJournalId);
  const [selected, setSelected] = useState<{ journalId: string; row: ReversalRow } | null>(null);

  useEffect(() => {
    setJournalFilter(focusJournalId);
  }, [focusJournalId]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [dueRows, journalRows] = await Promise.all([api.dueReversals("all"), api.journals()]);
      setDue(dueRows);
      setJournals(journalRows);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load reversals.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 7000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const lastPollAt = useMemo(() => {
    const times = journals
      .map((journal) => (journal.last_sap_poll_at ? new Date(journal.last_sap_poll_at).getTime() : Number.NaN))
      .filter((time) => Number.isFinite(time));
    return times.length ? new Date(Math.max(...times)).toISOString() : null;
  }, [journals]);

  const pollNow = async () => {
    if (polling) return;
    setError("");
    setMessage("");
    setPolling(true);
    try {
      const result = await api.pollReversals();
      setToast(`Checked ${result.checked} journals, detected ${result.detected} AP invoices`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to poll SAP for AP invoices.");
    } finally {
      setPolling(false);
    }
  };

  const allRows = useMemo(() => {
    const openRows = due.map(dueToRow);
    const reversedRows = journals
      .filter((journal) => String(journal.reversal_status ?? "") === "Reversed" || journal.status === "Reversed")
      .map(journalToReversalRow);
    const openIds = new Set(openRows.map((row) => row.journalId));
    return [...openRows, ...reversedRows.filter((row) => !openIds.has(row.journalId))]
      .sort((left, right) => {
        const stage = (REVERSAL_STATUS_ORDER[left.reversalStatus] ?? 9) - (REVERSAL_STATUS_ORDER[right.reversalStatus] ?? 9);
        if (stage !== 0) return stage;
        return String(left.postingDate ?? "").localeCompare(String(right.postingDate ?? ""));
      });
  }, [due, journals]);

  const thisMonth = currentPeriodValue();
  const nextMonth = nextPeriod(thisMonth);
  const periodScoped = useMemo(() => allRows.filter((row) => {
    if (journalFilter && row.journalId !== journalFilter) return false;
    if (periodFilter === "this-month") return row.intendedReversalPeriod === thisMonth;
    if (periodFilter === "next-month") return row.intendedReversalPeriod === nextMonth;
    return true;
  }), [allRows, journalFilter, periodFilter, thisMonth, nextMonth]);

  const kpi = useMemo(() => ({
    scheduled: periodScoped.filter((row) => row.reversalStatus === "Scheduled").length,
    ready: periodScoped.filter((row) => row.reversalStatus === "Ready to Reverse").length,
    reversed: periodScoped.filter((row) => row.reversalStatus === "Reversed").length,
    exception: periodScoped.filter((row) => row.reversalStatus === "Exception").length,
  }), [periodScoped]);

  const visible = useMemo(() => periodScoped.filter((row) => statusFilter === "all" || row.reversalStatus === statusFilter), [periodScoped, statusFilter]);

  const execute = async (row: ReversalRow) => {
    if (!row.canReverseNow || busy) return;
    setError("");
    setMessage("");
    setBusy(row.journalId);
    try {
      const result = await api.executeReversal(row.journalId);
      if (result.success) {
        setMessage(`Reversal document ${result.reversalDocumentNumber} posted in SAP.`);
      } else {
        setError(result.errors.join(" | ") || "SAP rejected the reversal document.");
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to reverse journal.");
    } finally {
      setBusy("");
    }
  };

  return <div className="page-content reversal-center-page">
    <PageTitle eyebrow="MONITORING / CONTROLS" title="Reversal Center" description="Track accruals scheduled for reversal and post the reversal once the matching AP invoice is detected in SAP." />
    {error && <ErrorBanner message={error} onClose={() => setError("")} />}
    {message && <div className="success-banner" role="status">✓ {message}</div>}
    {toast && <div className="toast toast-success" role="status"><span>{"\u2713"}</span>{toast}</div>}
    <div className="reversal-kpi-strip">
      <div className="reversal-kpi reversal-kpi-scheduled"><span>Scheduled</span><b>{kpi.scheduled}</b></div>
      <div className="reversal-kpi reversal-kpi-ready"><span>Ready to Reverse</span><b>{kpi.ready}</b></div>
      <div className="reversal-kpi reversal-kpi-reversed"><span>Reversed</span><b>{kpi.reversed}</b></div>
      <div className="reversal-kpi reversal-kpi-exception"><span>Exception</span><b>{kpi.exception}</b></div>
    </div>
    <section className="table-card">
      <div className="table-heading">
        <div><h2>Accruals due for reversal</h2><p>Rows highlight Scheduled (amber), Ready to Reverse (green) and Exception (red). Select a row to view its linked-document chain.</p></div>
      </div>
      <div className="reversal-toolbar">
        <div className="reversal-toolbar-group">
          <div className="filters">
            <select aria-label="Status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="all">All statuses</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Ready to Reverse">Ready to Reverse</option>
              <option value="Reversed">Reversed</option>
              <option value="Exception">Exception</option>
            </select>
            <select aria-label="Period" value={periodFilter} onChange={(event) => setPeriodFilter(event.target.value as "this-month" | "next-month" | "all")}>
              <option value="this-month">This month</option>
              <option value="next-month">Next month</option>
              <option value="all">All open</option>
            </select>
          </div>
          <button type="button" className="button button-primary button-compact" disabled={polling} onClick={() => void pollNow()}>
            {polling ? <><span className="button-spinner" /> Polling SAP…</> : <><Icon name="search" /> Poll SAP Now</>}
          </button>
        </div>
        <div className="reversal-toolbar-group">
          {lastPollAt && <span className="reversal-last-poll">Last poll: {new Date(lastPollAt).toLocaleString("en-SG")}</span>}
          {journalFilter && <button type="button" className="button button-outline button-compact" onClick={() => setJournalFilter(null)}>Filtered to journal {journalFilter.slice(0, 8)} · Show all</button>}
        </div>
      </div>
      <div className="table-wrap">
        <table className="invoice-table reversal-table">
          <thead><tr>
            <th>Journal</th><th>Company</th><th>Vendor</th><th>Accrual Doc</th><th>Amount</th><th>Posting Date</th><th>Reversal Date</th><th>Reversal Period</th><th>Reason</th><th>AP Invoice Doc</th><th>Reversal Doc</th><th>Status</th><th>Action</th>
          </tr></thead>
          <tbody>
            {loading
              ? <tr><td colSpan={13} className="empty-row">Loading reversals…</td></tr>
              : visible.length
                ? visible.map((row) => {
                  const rowClass = `click-row reversal-row reversal-row-${reversalStatusClass(row.reversalStatus)}`;
                  return <tr key={row.journalId} className={rowClass} onClick={() => setSelected({ journalId: row.journalId, row })}>
                    <td><b>{row.invoiceNumber ?? `JRN-${row.journalId.slice(0, 8)}`}</b><small className="secondary-line">JRN-{row.journalId.slice(0, 8)}</small></td>
                    <td>{row.companyCode}</td>
                    <td>{row.vendorName ?? "—"}</td>
                    <td>{row.sapDocumentNumber ?? "—"}</td>
                    <td className="amount-cell">{money(row.totalAmount, row.currency)}</td>
                    <td>{date(row.postingDate)}</td>
                    <td>{date(row.reversalDate)}</td>
                    <td>{row.intendedReversalPeriod ?? "—"}</td>
                    <td>{row.reversalReason}</td>
                    <td>{row.apInvoiceDocumentNumber ?? "—"}</td>
                    <td>{row.reversalDocumentNumber ?? "—"}</td>
                    <td><ReversalStatusBadge status={row.reversalStatus} /></td>
                    <td>
                      <span className="reverse-now-wrap" title={!row.canReverseNow ? row.blockReason ?? "Not ready to reverse" : "Post the reversal document to SAP"}>
                        <button
                          type="button"
                          className="button button-outline button-compact"
                          disabled={!row.canReverseNow || busy === row.journalId}
                          onClick={(event) => { event.stopPropagation(); void execute(row); }}
                        >{busy === row.journalId ? "Reversing…" : "Reverse Now"}</button>
                      </span>
                    </td>
                  </tr>;
                })
                : <tr><td colSpan={13} className="empty-row">No reversals match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
    <div className="info-strip"><span className="info-icon">i</span><span>SAP no longer auto-reverses accruals. When the matching AP invoice is detected, the journal becomes <b>Ready to Reverse</b> and is posted to SAP once its reversal period is open.</span></div>
    {selected && <LinkedDocumentModal journalId={selected.journalId} fallback={selected.row} onClose={() => setSelected(null)} />}
  </div>;
}

function nextPeriod(period: string) { const date = new Date(`${period}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + 1); return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`; }

const AUDIT_STAGE_LABELS: Record<string, string> = {
  created: "Created",
  approved: "Approved",
  posted: "Posted",
  ap_detected: "AP invoice detected",
  reversed: "Journal reversed in SAP",
  reversal_error: "Reversal failed",
  completed: "Completed",
  ai: "AI prediction",
  other: "Activity",
};

function auditTimestamp(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleString("en-SG", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function AuditDetails({ details }: { details: AuditLog["readableDetails"] }) {
  if (!details.length) return null;
  return <ul className="audit-detail-list">{details.map((detail, index) => <li key={`${detail.label}-${index}`} className={`audit-detail audit-detail-${detail.type}`}>
    <span className="audit-detail-label">{detail.label}</span>
    {detail.type === "badge" ? <span className="audit-badge">{detail.value}</span>
      : detail.type === "success" ? <span className="audit-detail-value audit-detail-success"><span className="audit-detail-icon">✓</span>{detail.value}</span>
      : detail.type === "error" ? <span className="audit-detail-value audit-detail-error"><span className="audit-detail-icon">!</span>{detail.value}</span>
      : detail.type === "amount" ? <span className="audit-amount">{detail.value}</span>
      : <span className="audit-detail-value">{detail.value}</span>}
  </li>)}</ul>;
}

function AuditTimelineStep({ log }: { log: AuditLog }) {
  return <li className={`audit-timeline-step audit-stage-${log.stage}`}>
    <span className="audit-step-dot" aria-hidden="true" />
    <div className="audit-step-body">
      <div className="audit-step-heading"><b>{log.actionLabel}</b><span className="audit-step-meta">{log.user || "Unknown user"} · {auditTimestamp(log.timestamp)}</span></div>
      <AuditDetails details={log.readableDetails} />
      {log.rawResponse && <details className="audit-raw"><summary>View raw SAP response</summary><pre>{log.rawResponse}</pre></details>}
    </div>
  </li>;
}

function AuditTrail() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [recordFilter, setRecordFilter] = useState("all");
  const [query, setQuery] = useState("");
  useEffect(() => {
    api.audit()
      .then(setLogs)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  const isJournal = (log: AuditLog) => log.record.toLowerCase() === "journal";
  const visible = logs.filter((log) => {
    const matchesRecord = recordFilter === "all" || (recordFilter === "journal" ? isJournal(log) : log.record.toLowerCase().includes("ai"));
    const needle = query.trim().toLowerCase();
    const matchesQuery = !needle || log.recordId.toLowerCase().includes(needle) || log.user.toLowerCase().includes(needle) || log.actionLabel.toLowerCase().includes(needle);
    return matchesRecord && matchesQuery;
  });

  const journalGroups = new Map<string, AuditLog[]>();
  for (const log of visible.filter(isJournal)) {
    const group = journalGroups.get(log.recordId) ?? [];
    group.push(log);
    journalGroups.set(log.recordId, group);
  }
  const lifecycles = [...journalGroups.entries()].map(([recordId, entries]) => {
    const sorted = [...entries].sort((left, right) => new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime());
    const staged = sorted.filter((log) => log.stage !== "other");
    const latest = (staged.length ? staged : sorted)[(staged.length ? staged : sorted).length - 1];
    return { recordId, entries: sorted, latest };
  }).sort((left, right) => new Date(right.latest.timestamp).getTime() - new Date(left.latest.timestamp).getTime());
  const otherActivity = visible.filter((log) => !isJournal(log));

  return <div className="page-content audit-page">
    <PageTitle eyebrow="MONITORING / CONTROLS" title="Audit Trail" description="A chronological record of accrual processing and journal state changes." />
    {error && <ErrorBanner message={error} onClose={() => setError("")} />}
    <section className="audit-section">
      <div className="audit-section-heading">
        <div><h2>Journal Lifecycles</h2><p>Each journal is grouped with its full lifecycle, oldest step first.</p></div>
        <span className="result-count">{loading ? "Loading…" : `${visible.length} records`}</span>
      </div>
      <div className="audit-filter-bar">
        <div className="filters">
          <label className="audit-filter-label" htmlFor="audit-record-filter">Record type
            <select id="audit-record-filter" value={recordFilter} onChange={(event) => setRecordFilter(event.target.value)}>
              <option value="all">All records</option>
              <option value="journal">Journal</option>
              <option value="ai">AI Prediction</option>
            </select>
          </label>
          <div className="search-field"><Icon name="search" /><input aria-label="Search audit activity" placeholder="Search journal ID or user" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
        </div>
      </div>
      {loading ? <div className="table-card audit-state-card"><div className="empty-row">Loading audit activity…</div></div>
        : lifecycles.length === 0 ? <div className="table-card audit-state-card"><div className="empty-row">No journal activity matches these filters.</div></div>
        : <div className="audit-lifecycles">{lifecycles.map((lifecycle) => <article className="audit-card" key={lifecycle.recordId}>
          <header className="audit-card-header">
            <div><span className="panel-eyebrow">JOURNAL</span><h3>Journal {lifecycle.recordId.slice(0, 8)}</h3></div>
            <span className={`audit-stage-badge audit-stage-badge-${lifecycle.latest.stage}`}>{AUDIT_STAGE_LABELS[lifecycle.latest.stage] ?? lifecycle.latest.stage}</span>
          </header>
          <ol className="audit-timeline">{lifecycle.entries.map((log) => <AuditTimelineStep log={log} key={log.id} />)}</ol>
        </article>)}</div>}
    </section>

    <section className="audit-section">
      <div className="audit-section-heading">
        <div><h2>AI Predictions &amp; Other Activity</h2><p>Predictions, invoice changes and evidence actions outside a journal lifecycle.</p></div>
        <span className="result-count">{otherActivity.length} entries</span>
      </div>
      {!loading && otherActivity.length === 0 ? <div className="table-card audit-state-card"><div className="empty-row">No other audit activity matches these filters.</div></div>
        : <div className="table-card audit-other-card"><div className="audit-other-list">{otherActivity.map((log) => <article className="audit-other-row" key={log.id}>
          <span className={`audit-stage-dot audit-stage-${log.stage}`} aria-hidden="true" />
          <div className="audit-other-body">
            <div className="audit-other-heading"><b>{log.actionLabel}</b><span className="audit-step-meta">{log.user || "Unknown user"} · {auditTimestamp(log.timestamp)}</span><span className="company-pill">{log.record || "activity"}</span></div>
            <AuditDetails details={log.readableDetails} />
            {log.rawResponse && <details className="audit-raw"><summary>View raw SAP response</summary><pre>{log.rawResponse}</pre></details>}
          </div>
        </article>)}</div></div>}
    </section>
  </div>;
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

type SettingsTestResult = { label: string; status: number; body: string; kind?: "readJournal" | "readGl" };

function ODataRecordCard({ card, error }: { card: ODataCard; error: boolean }) {
  return <article className={`settings-record${error ? " error" : ""}`}>
    <h4>{card.title}</h4>
    <dl className="settings-record-grid">
      {card.fields.map((field) => <div className="settings-record-field" key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}
    </dl>
  </article>;
}

type ApTestLineForm = {
  glAccount: string;
  description: string;
  costCenter: string;
  taxCode: string;
  amount: string;
  text: string;
  costCenterRequired?: boolean;
  lookupWarning?: string | null;
};

type ApTestFormState = {
  companyCode: string;
  supplier: string;
  reference: string;
  documentDate: string;
  postingDate: string;
  currency: string;
  grossAmount: string;
  headerText: string;
  taxHandling: "gross" | "net";
};

function ApInvoiceTestCard() {
  const [open, setOpen] = useState(false);
  const [journals, setJournals] = useState<Journal[]>([]);
  const [journalsLoading, setJournalsLoading] = useState(false);
  const [journalsError, setJournalsError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [journal, setJournal] = useState<Journal | null>(null);
  const [form, setForm] = useState<ApTestFormState>({
    companyCode: "",
    supplier: "",
    reference: "",
    documentDate: "",
    postingDate: new Date().toISOString().slice(0, 10),
    currency: "",
    grossAmount: "",
    headerText: "",
    taxHandling: "gross",
  });
  const [defaultReference, setDefaultReference] = useState("");
  const [lines, setLines] = useState<ApTestLineForm[]>([]);
  const [taxCodes, setTaxCodes] = useState<ApTaxCode[]>([]);
  const [vendors, setVendors] = useState<ApVendor[]>([]);
  const [vendorWarning, setVendorWarning] = useState<string | null>(null);
  const [vendorLoading, setVendorLoading] = useState(false);
  const [showVendors, setShowVendors] = useState(false);
  const [posting, setPosting] = useState(false);
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [result, setResult] = useState<TestApInvoiceResult | null>(null);

  useEffect(() => {
    api.apTaxCodes().then(setTaxCodes).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setJournalsLoading(true);
    setJournalsError("");
    api.journals("Posted")
      .then((rows) => {
        if (cancelled) return;
        setJournals(rows.filter((row) => String(row.reversal_status ?? "Scheduled") === "Scheduled"));
      })
      .catch((err: Error) => { if (!cancelled) setJournalsError(err.message); })
      .finally(() => { if (!cancelled) setJournalsLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const selectJournal = async (id: string) => {
    setSelectedId(id);
    setError("");
    setResult(null);
    setShowVendors(false);
    setVendorWarning(null);
    if (!id) {
      setJournal(null);
      setLines([]);
      return;
    }
    try {
      const full = await api.journal(id);
      setJournal(full);
      const reference = `JRN-${full.id.slice(0, 8)}`;
      setDefaultReference(reference);
      const firstLine = full.lines?.[0];
      setForm({
        companyCode: full.company_code,
        supplier: firstLine?.vendorNumber ?? "",
        reference,
        documentDate: firstLine?.invoiceDate?.slice(0, 10) ?? full.posting_date?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
        postingDate: new Date().toISOString().slice(0, 10),
        currency: full.currency,
        grossAmount: Number(full.total_amount).toFixed(2),
        headerText: `AP INV TEST ${full.document_number ?? ""}`.trim().slice(0, 25),
        taxHandling: "gross",
      });
      setLines((full.lines ?? []).map((line) => ({
        glAccount: line.glAccount,
        description: line.glDescription ?? "",
        costCenter: line.costCenter ?? "",
        taxCode: line.taxCode ?? "I0",
        amount: Number(line.amount).toFixed(2),
        text: line.invoiceNumber ?? line.vendorName ?? "",
      })));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load journal details.");
    }
  };

  const lookupSupplier = async () => {
    setVendorLoading(true);
    setError("");
    try {
      const response = await api.apVendors(form.companyCode);
      setVendors(response.vendors);
      setVendorWarning(response.warning);
      setShowVendors(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to look up suppliers.");
      setShowVendors(false);
    } finally {
      setVendorLoading(false);
    }
  };

  const lookupGl = async (index: number, value: string) => {
    if (!value.trim() || !form.companyCode) return;
    try {
      const response = await api.apGlLookup(form.companyCode, value.trim());
      setLines((current) => current.map((line, lineIndex) => lineIndex === index
        ? {
            ...line,
            description: response.description || line.description,
            costCenterRequired: response.costCenterRequired,
            lookupWarning: response.warning,
          }
        : line));
    } catch (err) {
      const message = err instanceof Error ? err.message : "G/L lookup failed.";
      setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, lookupWarning: message } : line));
    }
  };

  const updateLine = (index: number, patch: Partial<ApTestLineForm>) => {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));
  };

  const taxCountry = /^(EA|SG)/i.test(form.companyCode) ? "SG" : "UAE";
  const countryTaxCodes = taxCodes.filter((code) => code.country === taxCountry);
  const primaryTaxCode = countryTaxCodes.find((code) => code.code === (lines.find((line) => line.taxCode)?.taxCode ?? ""))
    ?? countryTaxCodes.find((code) => code.code === "I0")
    ?? taxCodes[0];
  const effectiveRate = primaryTaxCode ? primaryTaxCode.rate * primaryTaxCode.baseFactor : 0;
  const lineTotal = lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  const headerGross = Number(form.grossAmount) || 0;
  let netCalc = 0;
  let taxCalc = 0;
  let grossCalc = 0;
  if (form.taxHandling === "gross") {
    grossCalc = headerGross;
    if (primaryTaxCode?.reverseCharge) {
      netCalc = grossCalc;
      taxCalc = netCalc * effectiveRate;
    } else {
      netCalc = grossCalc / (1 + effectiveRate);
      taxCalc = grossCalc - netCalc;
    }
  } else {
    netCalc = lineTotal;
    taxCalc = netCalc * effectiveRate;
    grossCalc = primaryTaxCode?.reverseCharge ? netCalc : netCalc + taxCalc;
  }
  const grossLinesMatch = form.taxHandling === "net" || Math.abs(lineTotal - headerGross) <= 0.01;
  const balanceMatch = primaryTaxCode?.reverseCharge || Math.abs(netCalc + taxCalc - grossCalc) <= 0.01;
  const balanced = lines.length > 0 && lineTotal > 0 && grossLinesMatch && balanceMatch;
  const referenceChanged = Boolean(defaultReference && form.reference.trim() !== defaultReference);
  const alreadyLinked = Boolean(journal?.ap_invoice_document_number || journal?.ap_invoice_posted_at || result?.success);
  const canPost = Boolean(
    balanced
    && !posting
    && !alreadyLinked
    && form.companyCode.trim()
    && form.supplier.trim()
    && form.reference.trim()
    && form.documentDate
    && form.postingDate,
  );

  const postInvoice = async () => {
    setPosting(true);
    setError("");
    setResult(null);
    setToast("");
    try {
      const response = await api.postTestApInvoice({
        journalId: journal?.id ?? selectedId,
        companyCode: form.companyCode.trim(),
        supplier: form.supplier.trim(),
        reference: form.reference.trim(),
        documentDate: form.documentDate,
        postingDate: form.postingDate,
        currency: form.currency.trim(),
        grossAmount: Number(form.grossAmount),
        headerText: form.headerText.trim().slice(0, 25),
        taxHandling: form.taxHandling,
        lines: lines.map((line) => ({
          glAccount: line.glAccount.trim(),
          amount: Number(line.amount) || 0,
          costCenter: line.costCenter.trim() || null,
          taxCode: line.taxCode || null,
          text: line.text.trim() || null,
        })),
      });
      setResult(response);
      if (response.success) {
        setJournal((current) => current ? {
          ...current,
          ap_invoice_document_number: response.apInvoiceDocumentNumber,
          ap_invoice_posted_at: new Date().toISOString(),
          reversal_status: "Ready to Reverse",
        } : current);
      } else {
        setError(response.errors.join(" | "));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to post the test AP invoice.");
    } finally {
      setPosting(false);
    }
  };

  const pollNow = async () => {
    if (polling) return;
    setPolling(true);
    setError("");
    try {
      const response = await api.pollReversals();
      setToast(`Checked ${response.checked}, detected ${response.detected}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to poll SAP.");
    } finally {
      setPolling(false);
    }
  };

  return <>
    {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    <section className="table-card ap-test-card">
      <div className="table-heading">
        <div>
          <h2>Post Test AP Invoice (Demo / QA Utility)</h2>
          <p>Create a real KR vendor invoice in S/4HANA DEV so the accrual monitor can detect it and drive the reversal lifecycle.</p>
        </div>
        <div className="ap-test-head-actions">
          <span className="ap-test-warn-badge">For testing accrual reversal only — not production AP posting</span>
          <button type="button" className={`button button-outline settings-toggle ${open ? "active" : ""}`} aria-pressed={open} onClick={() => setOpen((value) => !value)}>
            {open ? "COLLAPSE" : "OPEN"}
          </button>
        </div>
      </div>
      {open && <div className="ap-test-body">
        <div className="ap-test-note">This posts a real KR vendor invoice in S/4HANA DEV. Do not use in production.</div>
        {error && <ErrorBanner message={error} onClose={() => setError("")} />}
        {journalsError && <ErrorBanner message={journalsError} onClose={() => setJournalsError("")} />}

        <div className="ap-test-section">
          <h3>Journal to test</h3>
          <label className="settings-field">
            <span>Posted journal (Reversal status: Scheduled)</span>
            <select value={selectedId} disabled={journalsLoading} onChange={(event) => void selectJournal(event.target.value)}>
              <option value="">{journalsLoading ? "Loading posted journals…" : journals.length === 0 ? "No Scheduled posted journals found" : "Select a posted journal"}</option>
              {journals.map((item) => {
                const reference = `JRN-${item.id.slice(0, 8)}`;
                const period = item.intended_reversal_period ?? item.reversal_period ?? "-";
                return <option key={item.id} value={item.id}>
                  {`${item.document_number ?? "-"} | ${item.company_code} | ${item.vendor_name ?? "-"} | ${reference} | ${item.currency} ${Number(item.total_amount).toFixed(2)} | ${period}`}
                </option>;
              })}
            </select>
          </label>
        </div>

        {journal && <>
          <div className="ap-test-grid">
            <label className="settings-field"><span>Company Code</span><input value={form.companyCode} readOnly /></label>
            <label className="settings-field">
              <span>Supplier / Vendor</span>
              <div className="ap-test-inline">
                <input value={form.supplier} onChange={(event) => setForm((current) => ({ ...current, supplier: event.target.value }))} placeholder="e.g. ZA01 or 21000281" spellCheck={false} />
                <button type="button" className="button button-outline button-compact" disabled={vendorLoading || !form.companyCode} onClick={() => void lookupSupplier()}>
                  {vendorLoading ? "…" : "Lookup"}
                </button>
              </div>
              {vendorWarning && <small className="ap-test-hint warn">{vendorWarning}</small>}
              {showVendors && vendors.length > 0 && <div className="ap-test-vendor-list">
                {vendors.map((vendor) => <button type="button" key={vendor.supplierId} onClick={() => { setForm((current) => ({ ...current, supplier: vendor.supplierId })); setShowVendors(false); }}>
                  <b>{vendor.supplierId}</b><span>{vendor.name}</span><small>{vendor.country}</small>
                </button>)}
              </div>}
              {journal.vendor_name && <small className="ap-test-hint">Journal vendor: {journal.vendor_name}</small>}
            </label>
            <label className="settings-field">
              <span>Reference</span>
              <input value={form.reference} onChange={(event) => setForm((current) => ({ ...current, reference: event.target.value }))} spellCheck={false} />
              {referenceChanged && <small className="ap-test-hint warn">Reference changed from {defaultReference}. The AP invoice monitor matches SAP DocumentReferenceID to this exact reference (case-insensitive).</small>}
            </label>
            <label className="settings-field"><span>Invoice Date</span><input type="date" value={form.documentDate} onChange={(event) => setForm((current) => ({ ...current, documentDate: event.target.value }))} /></label>
            <label className="settings-field"><span>Posting Date</span><input type="date" value={form.postingDate} onChange={(event) => setForm((current) => ({ ...current, postingDate: event.target.value }))} /></label>
            <label className="settings-field"><span>Currency</span><input value={form.currency} readOnly /></label>
            <label className="settings-field"><span>Gross Amount</span><input value={form.grossAmount} readOnly /></label>
            <label className="settings-field"><span>Document Header Text (max 25)</span><input maxLength={25} value={form.headerText} onChange={(event) => setForm((current) => ({ ...current, headerText: event.target.value.slice(0, 25) }))} /></label>
            <div className="settings-field">
              <span>Tax Handling</span>
              <div className="ap-test-toggle">
                <button type="button" className={form.taxHandling === "gross" ? "active" : ""} onClick={() => setForm((current) => ({ ...current, taxHandling: "gross" }))}>Gross amounts</button>
                <button type="button" className={form.taxHandling === "net" ? "active" : ""} onClick={() => setForm((current) => ({ ...current, taxHandling: "net" }))}>Net amounts</button>
              </div>
            </div>
          </div>

          <div className="ap-test-section">
            <h3>Line items</h3>
            <div className="table-wrap">
              <table className="invoice-table ap-test-table">
                <thead><tr>
                  <th>G/L Account</th><th>Description</th><th>Cost Center</th><th>Tax Code</th><th>Net / Gross Amount</th><th>Line Text</th>
                </tr></thead>
                <tbody>
                  {lines.map((line, index) => <tr key={index}>
                    <td><input value={line.glAccount} onChange={(event) => updateLine(index, { glAccount: event.target.value })} onBlur={(event) => void lookupGl(index, event.target.value)} spellCheck={false} /></td>
                    <td>
                      <input value={line.description} readOnly placeholder="Auto-filled from SAP" />
                      {line.costCenterRequired && <small className="ap-test-hint warn">Cost center required</small>}
                      {!line.costCenterRequired && line.lookupWarning && <small className="ap-test-hint warn">{line.lookupWarning}</small>}
                    </td>
                    <td>
                      <input value={line.costCenter} onChange={(event) => updateLine(index, { costCenter: event.target.value })} spellCheck={false} />
                      {line.costCenterRequired && !line.costCenter.trim() && <small className="ap-test-hint warn">Required for this account</small>}
                    </td>
                    <td>
                      <select value={line.taxCode} onChange={(event) => updateLine(index, { taxCode: event.target.value })}>
                        {countryTaxCodes.map((code) => <option key={code.code} value={code.code}>{code.code} — {code.description}</option>)}
                        {!countryTaxCodes.some((code) => code.code === line.taxCode) && <option value={line.taxCode}>{line.taxCode}</option>}
                      </select>
                    </td>
                    <td><input type="number" min="0" step="0.01" value={line.amount} onChange={(event) => updateLine(index, { amount: event.target.value })} /></td>
                    <td><input value={line.text} onChange={(event) => updateLine(index, { text: event.target.value })} /></td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            {!balanced && <div className="ap-test-unbalanced" role="alert">
              {form.taxHandling === "gross" && Math.abs(lineTotal - headerGross) > 0.01
                ? `Lines total ${money(lineTotal, form.currency)} but the journal gross amount is ${money(headerGross, form.currency)}. Adjust line amounts to balance before posting.`
                : "Net + Tax does not equal Gross. Review the tax code and line amounts."}
            </div>}
            <div className="ap-test-summary">
              <span>Net <b>{money(netCalc, form.currency || "SGD")}</b></span>
              <span>+ Tax <b>{money(taxCalc, form.currency || "SGD")}</b>{primaryTaxCode?.reverseCharge ? " (reverse charge)" : ""}</span>
              <span>= Gross <b>{money(grossCalc, form.currency || "SGD")}</b></span>
              <span className="ap-test-summary-meta">Tax code {primaryTaxCode?.code ?? "-"} · {taxCountry}</span>
            </div>
          </div>

          <div className="settings-actions ap-test-actions">
            <button type="button" className="button button-primary" disabled={!canPost} onClick={() => void postInvoice()}>
              {posting ? <><span className="button-spinner" /> Posting to SAP…</> : "Post Test AP Invoice to SAP"}
            </button>
            {result?.success && <>
              <button type="button" className="button button-outline" disabled={polling} onClick={() => void pollNow()}>
                {polling ? <><span className="button-spinner" /> Polling…</> : "Poll SAP Now"}
              </button>
              <Link className="button button-outline" to="/reversal" state={{ journalId: journal.id }}>Open Reversal Center →</Link>
            </>}
          </div>

          {result?.success && <div className="success-banner ap-test-success" role="status">
            <div>
              <b>AP invoice posted:</b> {result.apInvoiceDocumentNumber} · Method: {result.methodUsed === "odata" ? "OData" : "SOAP"} · {result.sapMessage}
            </div>
            {result.rawResponse && <details className="sap-response-details"><summary>View raw SAP response</summary><pre className="settings-pre">{result.rawResponse}</pre></details>}
          </div>}
          {result && !result.success && <div className="ap-test-error" role="alert">
            <b>SAP rejected the AP invoice</b>
            <ul>{result.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
            {result.rawResponse && <details className="sap-response-details"><summary>View raw SAP response</summary><pre className="settings-pre">{result.rawResponse}</pre></details>}
          </div>}
        </>}
      </div>}
    </section>
  </>;
}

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
        : await api.readGlItems(documentNumber, companyCode, fiscalYear);
      setOdataResult({ label: kind === "readJournal" ? "Read Journal Items" : "Read G/L Items", status: result.status, body: result.body || "(empty response)", kind });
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
          {odataResult && (() => {
            const view = buildODataView(odataResult.kind ?? "readJournal", odataResult.status, odataResult.body);
            return <div className="settings-response">
              <div className="settings-response-head"><strong>{odataResult.label}</strong><span className={`settings-status ${odataResult.status < 400 ? "ok" : "failed"}`}>HTTP {odataResult.status}</span></div>
              {view
                ? view.records.length > 0
                  ? <div className="settings-records">{view.records.map((card, index) => <ODataRecordCard key={`${card.title}-${index}`} card={card} error={view.error} />)}</div>
                  : <p className="settings-empty">No line items were returned for this document.</p>
                : <pre className="settings-pre">{odataResult.body}</pre>}
            </div>;
          })()}
        </div>
      </div>
      <ApInvoiceTestCard />
    </section>
  </div>;
}

export default function App() {
  return <Shell><Routes><Route path="/" element={<Dashboard />} /><Route path="/esker-invoices" element={<InvoiceAccruals />} /><Route path="/term-contract-accruals" element={<TermContractAccruals />} /><Route path="/workflow" element={<Workflow />} /><Route path="/journals" element={<JournalDocuments />} /><Route path="/reconciliation" element={<Reconciliation />} /><Route path="/reversal" element={<ReversalCenter />} /><Route path="/audit" element={<AuditTrail />} /><Route path="/settings" element={<Settings />} /><Route path="*" element={<Dashboard />} /></Routes></Shell>;
}
