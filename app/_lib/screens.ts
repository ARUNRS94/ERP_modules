/*
 * Point-and-click screens for each module, described as data. One renderer (app/use/[name]/Screens.tsx)
 * draws them all: a tab per view, a list, an "Add" form, a record drawer with buttons for what can happen
 * next, and reports. A record's details are shown automatically from whatever the module returns.
 *
 * Paths are under /api/erp. In an action's path or body, {id} or {lines.0.id} is read from the open record.
 * screens.test.ts checks every path against the routes the modules really mount.
 */
import type { Art } from "@erp/ui";

export type FieldType = "text" | "number" | "money" | "date" | "month" | "email" | "textarea" | "select" | "checkbox" | "lookup" | "lines" | "file" | "list" | "statuses";

export interface Lookup {
  /** GET path that lists the choices. */
  path: string;
  /** Where the list sits in the response, when it isn't the response itself. */
  rows?: string;
  /** Which field is sent. Default id. */
  value?: string;
  /** How a choice reads, e.g. "{code} {name}". */
  label: string;
}

export interface FieldSpec {
  key: string;
  label: string;
  type?: FieldType;
  required?: boolean;
  hint?: string;
  options?: readonly string[];
  lookup?: Lookup;
  /** For lines: the fields of one line. */
  fields?: FieldSpec[];
  /** A value, or a function for values that change (today's date). */
  default?: unknown;
  wide?: boolean;
}

export interface ColumnSpec {
  key: string;
  label: string;
  type?: "money" | "status" | "date" | "number" | "bool" | "count" | "text";
}

export interface ActionSpec {
  label: string;
  /** GET only with download: the file is fetched with this browser's workspace and saved. */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  download?: boolean;
  path: string;
  /** Sent as is (after {placeholders}); form fields are merged in. */
  body?: Record<string, unknown> | unknown[];
  fields?: FieldSpec[];
  /** Fill the form from the open record (for edits). */
  prefill?: boolean;
  /** Only show when the record's field has one of these values. */
  when?: Record<string, readonly unknown[]>;
  variant?: "secondary" | "danger";
  /** A stamp that lands when it works. */
  stamp?: string;
  /** What the person should know before pressing. */
  note?: string;
  /** After it works: close the record (it was deleted). */
  closes?: boolean;
}

export interface ViewSpec {
  key: string;
  title: string;
  /** A sentence on what this view is for. */
  intro: string;
  art?: Art;
  list?: {
    path: string;
    rows?: string;
    /** Leave out to pick sensible columns from the data. */
    columns?: ColumnSpec[];
    empty: string;
    /** Query filters shown above the list. */
    filters?: FieldSpec[];
    rowKey?: string;
  };
  create?: { label: string; method?: "POST" | "PUT"; path: string; fields: FieldSpec[]; body?: Record<string, unknown> };
  /** GET path for one record; leave out to show the list row itself. */
  detail?: string;
  /** How an open record is named, e.g. "{number}". */
  name?: string;
  /** The record's usual path, drawn as steps at the top. */
  steps?: { key: string; label: string }[];
  actions?: ActionSpec[];
  /** A report: fill in the questions, see the answer. */
  report?: { path: string; params: FieldSpec[]; run?: string };
  /** Forms that sit on the page one after another, each showing its own answer (steps of signing in). */
  forms?: FormSpec[];
}

export interface FormSpec {
  label: string;
  method?: "POST" | "PUT" | "PATCH";
  path: string;
  fields: FieldSpec[];
  body?: Record<string, unknown>;
  /** What the person should know first. */
  note?: string;
  /**
   * Keeps parts of the answer, by name, for the next forms: { token: "token" } keeps the answer's
   * token, and any later field called token is filled with it (on every tab of the module).
   */
  remember?: Record<string, string>;
}

export interface ScreenSpec {
  module: string;
  views: ViewSpec[];
}

/* ---------- Shared bits ---------- */

const st = (label: string, path: string, status: string, when?: readonly string[], extra: Partial<ActionSpec> = {}): ActionSpec => ({ label, path, body: { status }, when: when ? { status: when } : undefined, ...extra });
const lk = {
  customer: { key: "customerId", label: "Customer", type: "lookup", lookup: { path: "/customers", label: "{name}" } },
  vendor: { key: "vendorId", label: "Vendor", type: "lookup", lookup: { path: "/vendors", label: "{name}" } },
  item: (key = "itemId", label = "Item"): FieldSpec => ({ key, label, type: "lookup", lookup: { path: "/catalog/items", label: "{sku} {name}" } }),
  employee: (key = "employeeId"): FieldSpec => ({ key, label: "Employee", type: "lookup", required: true, lookup: { path: "/employees", label: "{code} {name}" } }),
  account: (key = "account"): FieldSpec => ({ key, label: "Account", type: "lookup", required: true, lookup: { path: "/accounting/accounts", value: "code", label: "{code} {name}" } }),
} satisfies Record<string, FieldSpec | ((...a: never[]) => FieldSpec)>;
const modes = ["upi", "bank_transfer", "cash", "card", "cheque", "other"] as const;
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- Screens ---------- */

export const SCREENS: ScreenSpec[] = [
  {
    module: "crm",
    views: [
      {
        key: "deals",
        title: "Deals",
        intro: "The sales you are chasing. Open one to move it along, log a call or plan a task.",
        art: "receipt",
        list: { path: "/crm/deals", empty: "No deals yet. Add a contact, then open a deal.", filters: [{ key: "status", label: "Status", type: "select", options: ["open", "won", "lost"] }, { key: "search", label: "Search" }], columns: [{ key: "number", label: "No." }, { key: "title", label: "Deal" }, { key: "company", label: "Company" }, { key: "stage", label: "Stage", type: "status" }, { key: "amount", label: "Amount", type: "money" }, { key: "weighted", label: "Weighted", type: "money" }, { key: "expectedClose", label: "Closes", type: "date" }] },
        create: { label: "Open a deal", path: "/crm/deals", fields: [{ key: "title", label: "What you hope to sell", required: true }, { key: "contactId", label: "Contact", type: "lookup", lookup: { path: "/crm/contacts", label: "{name} ({company})" } }, { key: "amount", label: "Amount", type: "money", required: true }, { key: "stage", label: "Stage", type: "lookup", lookup: { path: "/crm/stages", value: "key", label: "{name} ({probability}%)" } }, { key: "expectedClose", label: "Expected to close", type: "date" }] },
        detail: "/crm/deals/{id}",
        name: "{number} {title}",
        steps: [{ key: "new", label: "New" }, { key: "qualified", label: "Qualified" }, { key: "proposal", label: "Proposal" }, { key: "negotiation", label: "Negotiation" }, { key: "won", label: "Won" }],
        actions: [
          { label: "Move to a stage", path: "/crm/deals/{id}/move", fields: [{ key: "stage", label: "Stage", type: "lookup", required: true, lookup: { path: "/crm/stages", value: "key", label: "{name} ({probability}%)" } }, { key: "reason", label: "If lost, why" }], note: "Won and lost close the deal; moving back to an open stage reopens it." },
          { label: "Log a call, email or meeting", path: "/crm/activities", body: { dealId: "{id}" }, fields: [{ key: "kind", label: "What", type: "select", options: ["call", "email", "meeting", "note"], default: "call" }, { key: "subject", label: "Subject", required: true }, { key: "body", label: "Details", type: "textarea", wide: true }], variant: "secondary" },
          { label: "Plan a task", path: "/crm/activities", body: { dealId: "{id}", kind: "task" }, fields: [{ key: "subject", label: "What to do", required: true }, { key: "dueOn", label: "By", type: "date", required: true, default: today }], variant: "secondary" },
          { label: "Change amount or date", method: "PATCH", path: "/crm/deals/{id}", fields: [{ key: "amount", label: "Amount", type: "money" }, { key: "expectedClose", label: "Expected to close", type: "date" }], prefill: true, when: { status: ["open"] }, variant: "secondary" },
        ],
      },
      {
        key: "contacts",
        title: "Contacts",
        intro: "The people you deal with. Open one to see their deals and everything done with them.",
        art: "people",
        list: { path: "/crm/contacts", empty: "No contacts yet.", filters: [{ key: "search", label: "Search" }], columns: [{ key: "name", label: "Name" }, { key: "title", label: "Job" }, { key: "company", label: "Company" }, { key: "email", label: "Email" }, { key: "phone", label: "Phone" }, { key: "openDeals", label: "Open deals", type: "number" }] },
        create: { label: "Add a contact", path: "/crm/contacts", fields: [{ key: "name", label: "Name", required: true }, { key: "email", label: "Email", type: "email" }, { key: "phone", label: "Phone" }, { key: "title", label: "Job title" }, { key: "company", label: "Company" }, lk.customer, { key: "tags", label: "Tags", type: "list", hint: "Comma-separated, e.g. decision-maker" }] },
        detail: "/crm/contacts/{id}",
        name: "{name}",
        actions: [{ label: "Log a call, email or meeting", path: "/crm/activities", body: { contactId: "{id}" }, fields: [{ key: "kind", label: "What", type: "select", options: ["call", "email", "meeting", "note"], default: "call" }, { key: "subject", label: "Subject", required: true }, { key: "body", label: "Details", type: "textarea", wide: true }] }],
      },
      { key: "agenda", title: "Agenda", intro: "Tasks that are late, due today and coming up.", art: "calendar", report: { path: "/crm/agenda", params: [{ key: "date", label: "On", type: "date", default: today }] } },
      { key: "pipeline", title: "Pipeline", intro: "Deals by stage, weighed by each stage's chance of winning, and the win rate.", art: "search", report: { path: "/crm/pipeline", params: [] } },
      { key: "forecast", title: "Forecast", intro: "What should close each month, weighed by chance, and what was won.", art: "ledger", report: { path: "/crm/forecast", params: [{ key: "from", label: "From", type: "date", default: today }, { key: "months", label: "Months", type: "number", default: 6 }] } },
      {
        key: "stages",
        title: "Stages",
        intro: "The steps a deal goes through and the chance of winning at each.",
        art: "shield",
        list: { path: "/crm/stages", rowKey: "key", empty: "No stages.", columns: [{ key: "position", label: "Order", type: "number" }, { key: "name", label: "Stage" }, { key: "probability", label: "Chance %", type: "number" }, { key: "kind", label: "Kind", type: "status" }] },
        create: { label: "Add or change a stage", method: "PUT", path: "/crm/stages", fields: [{ key: "key", label: "Key", required: true, default: "demo", hint: "The same key changes that stage" }, { key: "name", label: "Name", required: true, default: "Demo given" }, { key: "probability", label: "Chance of winning %", type: "number", required: true, default: 60 }, { key: "position", label: "Order", type: "number", required: true, default: 3 }, { key: "kind", label: "Kind", type: "select", options: ["open", "won", "lost"], default: "open" }] },
        name: "{name}",
        actions: [{ label: "Remove the stage", method: "DELETE", path: "/crm/stages/{key}", variant: "danger", closes: true }],
      },
    ],
  },
  {
    module: "helpdesk",
    views: [
      {
        key: "queue",
        title: "Tickets",
        intro: "Customers' questions and problems, most urgent first. Open one to answer it.",
        art: "inbox",
        list: { path: "/helpdesk/tickets", empty: "No tickets. Raise one to try it.", filters: [{ key: "status", label: "Status", type: "select", options: ["active", "new", "open", "pending", "resolved", "closed"] }, { key: "priority", label: "Priority", type: "select", options: ["urgent", "high", "normal", "low"] }, { key: "assignee", label: "Assigned to", hint: "me, none, or a name" }, { key: "search", label: "Search" }], columns: [{ key: "number", label: "No." }, { key: "subject", label: "Subject" }, { key: "requesterName", label: "From" }, { key: "priority", label: "Priority", type: "status" }, { key: "status", label: "Status", type: "status" }, { key: "assignee", label: "Assigned" }, { key: "firstResponseDue", label: "Answer by", type: "date" }] },
        create: { label: "Raise a ticket", path: "/helpdesk/tickets", fields: [{ key: "requesterName", label: "Customer's name", required: true }, { key: "requesterEmail", label: "Their email", type: "email" }, { key: "subject", label: "Subject", required: true }, { key: "body", label: "What they said", type: "textarea", required: true, wide: true }, { key: "priority", label: "Priority", type: "select", options: ["low", "normal", "high", "urgent"], default: "normal" }, { key: "channel", label: "Came in by", type: "select", options: ["email", "phone", "web", "whatsapp", "chat"], default: "email" }, { key: "category", label: "Category" }] },
        detail: "/helpdesk/tickets/{id}",
        name: "{number} {subject}",
        steps: [{ key: "new", label: "New" }, { key: "open", label: "Open" }, { key: "resolved", label: "Solved" }, { key: "closed", label: "Closed" }],
        actions: [
          { label: "Reply", path: "/helpdesk/tickets/{id}/reply", fields: [{ key: "body", label: "Reply to the customer", type: "textarea", required: true, wide: true }, { key: "status", label: "Then", type: "select", options: ["pending", "resolved"], hint: "Leave empty to keep it open" }], when: { status: ["new", "open", "pending", "resolved"] } },
          { label: "Internal note", path: "/helpdesk/tickets/{id}/reply", body: { internal: true }, fields: [{ key: "body", label: "Note for the team", type: "textarea", required: true, wide: true }], when: { status: ["new", "open", "pending", "resolved"] }, variant: "secondary" },
          { label: "Send a canned reply", path: "/helpdesk/tickets/{id}/macro", fields: [{ key: "key", label: "Canned reply", type: "lookup", required: true, lookup: { path: "/helpdesk/macros", value: "key", label: "{name}" } }], when: { status: ["new", "open", "pending"] }, variant: "secondary" },
          { label: "Customer replies", path: "/helpdesk/tickets/{id}/customer-reply", fields: [{ key: "body", label: "What the customer wrote", type: "textarea", required: true, wide: true }], when: { status: ["new", "open", "pending", "resolved"] }, variant: "secondary", note: "For trying it out: plays the customer's side." },
          { label: "Take it", path: "/helpdesk/tickets/{id}/assign", body: { assignee: "visitor@demo" }, when: { status: ["new", "open", "pending"] }, variant: "secondary" },
          { label: "Change priority", path: "/helpdesk/tickets/{id}/priority", fields: [{ key: "priority", label: "Priority", type: "select", options: ["low", "normal", "high", "urgent"], required: true }], when: { status: ["new", "open", "pending"] }, variant: "secondary" },
          st("Mark solved", "/helpdesk/tickets/{id}/status", "resolved", ["new", "open", "pending"], { stamp: "SOLVED" }),
          { label: "Close", path: "/helpdesk/tickets/{id}/status", body: { status: "closed" }, fields: [{ key: "reason", label: "Why (needed for a new ticket)" }], when: { status: ["new", "resolved"] }, variant: "danger", stamp: "CLOSED" },
          { label: "Record the customer's rating", path: "/helpdesk/tickets/{id}/rate", fields: [{ key: "score", label: "Score 1–5", type: "number", required: true, default: 5 }, { key: "note", label: "Their comment" }], when: { status: ["resolved", "closed"], satisfaction: [null] } },
        ],
      },
      { key: "summary", title: "At a glance", intro: "Tickets by status and priority, deadlines missed, response time and ratings.", art: "search", report: { path: "/helpdesk/summary", params: [] } },
      {
        key: "macros",
        title: "Canned replies",
        intro: "Answers you send often. {requester}, {number} and {agent} are filled in.",
        art: "receipt",
        list: { path: "/helpdesk/macros", rowKey: "key", empty: "No canned replies yet.", columns: [{ key: "name", label: "Name" }, { key: "body", label: "Reply" }, { key: "setStatus", label: "Then", type: "status" }] },
        create: { label: "Add a canned reply", method: "PUT", path: "/helpdesk/macros", fields: [{ key: "key", label: "Key", required: true, default: "fixed" }, { key: "name", label: "Name", required: true, default: "Fixed" }, { key: "body", label: "Reply", type: "textarea", required: true, wide: true, default: "Hi {requester}, {number} is fixed. Reply here if anything is still wrong." }, { key: "setStatus", label: "Then mark it", type: "select", options: ["pending", "resolved"] }] },
        name: "{name}",
        actions: [{ label: "Remove", method: "DELETE", path: "/helpdesk/macros/{key}", variant: "danger", closes: true }],
      },
      {
        key: "sla",
        title: "Response times",
        intro: "Hours to the first answer and to a solution, by priority.",
        art: "calendar",
        list: { path: "/helpdesk/sla", rowKey: "priority", empty: "No response times.", columns: [{ key: "priority", label: "Priority", type: "status" }, { key: "firstHours", label: "Answer within (h)", type: "number" }, { key: "resolveHours", label: "Solve within (h)", type: "number" }] },
        create: { label: "Change response times", method: "PUT", path: "/helpdesk/sla", fields: [{ key: "priority", label: "Priority", type: "select", options: ["low", "normal", "high", "urgent"], required: true, default: "normal" }, { key: "firstHours", label: "Answer within (hours)", type: "number", required: true, default: 8 }, { key: "resolveHours", label: "Solve within (hours)", type: "number", required: true, default: 48 }] },
      },
    ],
  },
  {
    module: "timesheets",
    views: [
      {
        key: "mine",
        title: "My time",
        intro: "Your hours. Log a day, or use the timer; then send the week in. Switch “Acting as” to log as someone else and approve as yourself.",
        art: "calendar",
        list: { path: "/timesheets/entries", empty: "No time logged yet. Start a project first, then log a day.", columns: [{ key: "date", label: "Day", type: "date" }, { key: "person", label: "Who" }, { key: "projectName", label: "Project" }, { key: "task", label: "Task" }, { key: "hours", label: "Hours", type: "number" }, { key: "billable", label: "Billable", type: "bool" }, { key: "sheetStatus", label: "Week", type: "status" }] },
        create: { label: "Log time", path: "/timesheets/entries", fields: [{ key: "date", label: "Day", type: "date", required: true, default: today }, { key: "projectId", label: "Project", type: "lookup", required: true, lookup: { path: "/projects", label: "{code} {name}" } }, { key: "task", label: "What you did" }, { key: "hours", label: "Hours", type: "number", required: true, default: 1, hint: "Quarter hours: 0.25, 0.5…" }, { key: "billable", label: "The customer pays for it", type: "checkbox", default: true }, { key: "note", label: "Note" }] },
        name: "{date} {projectName}",
        actions: [
          { label: "Change hours", method: "PATCH", path: "/timesheets/entries/{id}", fields: [{ key: "hours", label: "Hours", type: "number" }, { key: "task", label: "What you did" }], prefill: true, when: { sheetStatus: ["draft", "rejected"] } },
          { label: "Delete", method: "DELETE", path: "/timesheets/entries/{id}", when: { sheetStatus: ["draft", "rejected"] }, variant: "danger", closes: true },
        ],
      },
      { key: "week", title: "My week", intro: "Your week as a grid: projects down, days across.", art: "ledger", report: { path: "/timesheets/week", params: [{ key: "weekStart", label: "Any day in the week", type: "date", default: today }] } },
      {
        key: "send",
        title: "Send and timer",
        intro: "Send a week in for approval, take it back, or time what you are doing now.",
        art: "inbox",
        forms: [
          { label: "Send the week", path: "/timesheets/week/submit", fields: [{ key: "weekStart", label: "Any day in the week", type: "date", required: true, default: today }, { key: "note", label: "Note for your approver" }] },
          { label: "Take the week back", path: "/timesheets/week/withdraw", fields: [{ key: "weekStart", label: "Any day in the week", type: "date", required: true, default: today }] },
          { label: "Start the timer", path: "/timesheets/timer/start", fields: [{ key: "projectId", label: "Project", type: "lookup", required: true, lookup: { path: "/projects", label: "{code} {name}" } }, { key: "task", label: "What you are doing" }, { key: "billable", label: "The customer pays for it", type: "checkbox", default: true }] },
          { label: "Stop the timer", path: "/timesheets/timer/stop", fields: [{ key: "note", label: "Note" }], note: "Logged on the day it started, rounded up to the next quarter hour." },
        ],
      },
      {
        key: "approve",
        title: "Approve",
        intro: "Weeks people sent in. Open one to approve it or send it back with a note.",
        art: "people",
        list: { path: "/timesheets/sheets", empty: "No weeks to look at.", filters: [{ key: "status", label: "Status", type: "select", options: ["submitted", "approved", "rejected", "draft"], default: "submitted" }], columns: [{ key: "person", label: "Who" }, { key: "weekStart", label: "Week of", type: "date" }, { key: "hours", label: "Hours", type: "number" }, { key: "billable", label: "Billable", type: "number" }, { key: "status", label: "Status", type: "status" }] },
        detail: "/timesheets/sheets/{id}",
        name: "{person}, week of {weekStart}",
        steps: [{ key: "draft", label: "Filling in" }, { key: "submitted", label: "Sent" }, { key: "approved", label: "Approved" }],
        actions: [
          { label: "Approve", path: "/timesheets/sheets/{id}/decide", body: { approve: true }, when: { status: ["submitted"] }, stamp: "APPROVED" },
          { label: "Send back", path: "/timesheets/sheets/{id}/decide", body: { approve: false }, fields: [{ key: "note", label: "What needs changing", required: true }], when: { status: ["submitted"] }, variant: "danger" },
          { label: "Reopen", path: "/timesheets/sheets/{id}/reopen", fields: [{ key: "note", label: "Why", required: true }], when: { status: ["approved"] }, variant: "secondary" },
        ],
      },
      {
        key: "rates",
        title: "Rates",
        intro: "What an hour of each person costs you, and what you charge for it.",
        art: "receipt",
        list: { path: "/timesheets/rates", rowKey: "person", empty: "No rates yet. Hours cost nothing until a rate is set.", columns: [{ key: "person", label: "Who" }, { key: "costRate", label: "Costs you", type: "money" }, { key: "billRate", label: "You charge", type: "money" }] },
        create: { label: "Set a rate", method: "PUT", path: "/timesheets/rates", fields: [{ key: "person", label: "Who", required: true, default: "visitor@demo" }, { key: "costRate", label: "Cost per hour", type: "money", required: true, default: 500 }, { key: "billRate", label: "Charge per hour", type: "money", required: true, default: 1500 }] },
      },
      { key: "utilization", title: "Utilization", intro: "Each person's hours, billable share, and billable hours against a full week.", art: "search", report: { path: "/timesheets/utilization", params: [{ key: "from", label: "From", type: "date", required: true }, { key: "to", label: "To", type: "date", required: true, default: today }] } },
      { key: "project", title: "By project", intro: "Hours on a project by person and task, their cost, and what can be billed.", art: "ledger", report: { path: "/timesheets/projects/{projectId}", params: [{ key: "projectId", label: "Project", type: "lookup", required: true, lookup: { path: "/projects", label: "{code} {name}" } }, { key: "all", label: "Include weeks not yet approved", type: "checkbox" }] } },
    ],
  },
  {
    module: "billing",
    views: [
      {
        key: "subscriptions",
        title: "Subscriptions",
        intro: "Who pays for which plan. Open one to change plan, cancel, pause, or record usage.",
        art: "receipt",
        list: { path: "/billing/subscriptions", empty: "No subscriptions yet. Make a plan first, then subscribe a customer.", filters: [{ key: "status", label: "Status", type: "select", options: ["trialing", "active", "past_due", "paused", "cancelled"] }, { key: "search", label: "Search" }], columns: [{ key: "number", label: "No." }, { key: "customerName", label: "Customer" }, { key: "planName", label: "Plan" }, { key: "quantity", label: "Seats", type: "number" }, { key: "periodEnd", label: "Renews", type: "date" }, { key: "monthlyValue", label: "Per month", type: "money" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Subscribe a customer", path: "/billing/subscriptions", fields: [{ key: "customerName", label: "Customer", required: true }, { key: "email", label: "Email", type: "email" }, { key: "plan", label: "Plan", type: "lookup", required: true, lookup: { path: "/billing/plans?active=true", value: "code", label: "{name} ({code})" } }, { key: "quantity", label: "Seats", type: "number", default: 1 }, { key: "startDate", label: "Starts on", type: "date", default: today }, { key: "trial", label: "Start with the free trial", type: "checkbox", default: true }] },
        detail: "/billing/subscriptions/{id}",
        name: "{number} {customerName}",
        steps: [{ key: "trialing", label: "Free trial" }, { key: "active", label: "Active" }, { key: "cancelled", label: "Cancelled" }],
        actions: [
          { label: "Change plan or seats", path: "/billing/subscriptions/{id}/change", fields: [{ key: "plan", label: "New plan", type: "lookup", lookup: { path: "/billing/plans?active=true", value: "code", label: "{name} ({code})" } }, { key: "quantity", label: "Seats", type: "number" }, { key: "date", label: "From", type: "date", default: today }], when: { status: ["trialing", "active", "past_due"] }, note: "The difference for the days left is billed now, or kept as credit." },
          { label: "Record usage", path: "/billing/subscriptions/{id}/usage", fields: [{ key: "metric", label: "What", required: true, default: "invoices" }, { key: "quantity", label: "How many", type: "number", required: true, default: 1 }], when: { status: ["trialing", "active", "past_due", "paused"] }, variant: "secondary" },
          { label: "Renew now", path: "/billing/run", body: { subscriptionId: "{id}" }, fields: [{ key: "date", label: "As if it were", type: "date", default: today }], when: { status: ["trialing", "active", "past_due"] }, variant: "secondary", note: "Raises any bills due by that date and chases late ones." },
          { label: "Cancel at period end", path: "/billing/subscriptions/{id}/cancel", body: { atPeriodEnd: true }, fields: [{ key: "reason", label: "Why" }], when: { status: ["active", "past_due"], cancelAtPeriodEnd: [false] }, variant: "danger" },
          { label: "Keep it", path: "/billing/subscriptions/{id}/keep", when: { cancelAtPeriodEnd: [true] } },
          { label: "Cancel now", path: "/billing/subscriptions/{id}/cancel", body: { atPeriodEnd: false }, fields: [{ key: "reason", label: "Why" }], when: { status: ["trialing", "active", "past_due", "paused"] }, variant: "danger", stamp: "CANCELLED" },
          { label: "Pause", path: "/billing/subscriptions/{id}/pause", when: { status: ["active"] }, variant: "secondary" },
          { label: "Resume", path: "/billing/subscriptions/{id}/resume", fields: [{ key: "date", label: "From", type: "date", default: today }], when: { status: ["paused"] } },
        ],
      },
      {
        key: "bills",
        title: "Bills",
        intro: "Bills raised by renewals and plan changes. Mark them paid when the money comes in.",
        art: "ledger",
        list: { path: "/billing/bills", empty: "No bills yet. They are raised when a period starts.", filters: [{ key: "status", label: "Status", type: "select", options: ["open", "paid", "void"] }], columns: [{ key: "number", label: "No." }, { key: "customerName", label: "Customer" }, { key: "date", label: "Date", type: "date" }, { key: "dueDate", label: "Due", type: "date" }, { key: "total", label: "Total", type: "money" }, { key: "status", label: "Status", type: "status" }] },
        detail: "/billing/bills/{id}",
        name: "{number}",
        actions: [
          { label: "Mark paid", path: "/billing/bills/{id}/pay", fields: [{ key: "date", label: "Paid on", type: "date", default: today }, { key: "ref", label: "Reference", hint: "UPI or cheque number" }], when: { status: ["open"] }, stamp: "PAID" },
          { label: "Void", path: "/billing/bills/{id}/void", fields: [{ key: "reason", label: "Why", required: true }], when: { status: ["open"] }, variant: "danger", stamp: "VOID" },
        ],
      },
      {
        key: "plans",
        title: "Plans",
        intro: "What you sell: price per seat, monthly or yearly, a free trial and usage limits.",
        art: "box",
        list: { path: "/billing/plans", empty: "No plans yet.", columns: [{ key: "code", label: "Code" }, { key: "name", label: "Name" }, { key: "price", label: "Price", type: "money" }, { key: "interval", label: "Every" }, { key: "trialDays", label: "Trial days", type: "number" }, { key: "active", label: "Offered", type: "bool" }] },
        create: { label: "Add or change a plan", method: "PUT", path: "/billing/plans", fields: [{ key: "code", label: "Code", required: true, default: "pro", hint: "Lowercase. The same code changes that plan." }, { key: "name", label: "Name", required: true, default: "Pro" }, { key: "price", label: "Price per seat", type: "money", required: true, default: 1000 }, { key: "interval", label: "Billed every", type: "select", options: ["month", "year"], default: "month" }, { key: "trialDays", label: "Free trial (days)", type: "number", default: 14 }, { key: "taxRate", label: "GST %", type: "number", default: 18 }, { key: "features", label: "What it includes", type: "list", hint: "Comma-separated" }, { key: "active", label: "Offered to new customers", type: "checkbox", default: true }] },
      },
      { key: "summary", title: "Revenue", intro: "Monthly recurring revenue, subscriptions by state, and money waiting to come in.", art: "search", report: { path: "/billing/summary", params: [{ key: "date", label: "On", type: "date", default: today }] } },
    ],
  },
  {
    module: "tenancy",
    views: [
      {
        key: "mine",
        title: "My organizations",
        intro: "The organizations you belong to. Open one to invite people, change roles or hand it over. Switch “Acting as” to try it as another person.",
        art: "people",
        list: { path: "/tenancy/orgs", empty: "You don't belong to any organization yet. Start one.", columns: [{ key: "name", label: "Name" }, { key: "slug", label: "Web address" }, { key: "role", label: "Your role", type: "status" }, { key: "memberCount", label: "Members", type: "number" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Start an organization", path: "/tenancy/orgs", fields: [{ key: "name", label: "Name", required: true }, { key: "slug", label: "Web address", hint: "Leave empty to make one from the name" }] },
        detail: "/tenancy/orgs/{id}",
        name: "{name}",
        steps: [{ key: "active", label: "Open" }, { key: "closed", label: "Closed" }],
        actions: [
          { label: "Invite someone", path: "/tenancy/orgs/{id}/invites", fields: [{ key: "email", label: "Email", required: true, default: "manager@demo", hint: "In the demo: manager@demo or owner@demo" }, { key: "role", label: "Role", type: "select", options: ["member", "admin", "owner"], default: "member" }], when: { status: ["active"], role: ["owner", "admin"] }, note: "You get the link's code back; they accept it on “Join with a link”." },
          { label: "Change a role", path: "/tenancy/orgs/{id}/members/role", fields: [{ key: "member", label: "Member", required: true }, { key: "role", label: "New role", type: "select", options: ["member", "admin", "owner"], default: "admin" }], when: { status: ["active"], role: ["owner", "admin"] }, variant: "secondary" },
          { label: "Remove a member", path: "/tenancy/orgs/{id}/members/remove", fields: [{ key: "member", label: "Member", required: true }], when: { role: ["owner", "admin"] }, variant: "danger" },
          { label: "Hand over ownership", path: "/tenancy/orgs/{id}/transfer", fields: [{ key: "to", label: "New owner", required: true }], when: { status: ["active"], role: ["owner"] }, variant: "secondary" },
          { label: "Leave", path: "/tenancy/orgs/{id}/leave", variant: "secondary", closes: true },
          { label: "Close it", path: "/tenancy/orgs/{id}/close", fields: [{ key: "confirm", label: "Type its web address to confirm", required: true }], when: { status: ["active", "suspended"], role: ["owner"] }, variant: "danger", stamp: "CLOSED" },
        ],
      },
      {
        key: "join",
        title: "Join with a link",
        intro: "Paste the code from an invitation. It only works for the person it was sent to, so switch “Acting as” first.",
        art: "inbox",
        forms: [
          { label: "See what it is for", path: "/tenancy/invites/preview", fields: [{ key: "token", label: "Invitation code", required: true }] },
          { label: "Accept the invitation", path: "/tenancy/invites/accept", fields: [{ key: "token", label: "Invitation code", required: true }] },
        ],
      },
      {
        key: "all",
        title: "Every organization",
        intro: "For the people who run the app: suspend an organization (unpaid, misuse) or reopen it.",
        art: "search",
        list: { path: "/tenancy/admin/orgs", empty: "No organizations yet.", filters: [{ key: "status", label: "Status", type: "select", options: ["active", "suspended", "closed"] }, { key: "search", label: "Search" }], columns: [{ key: "name", label: "Name" }, { key: "slug", label: "Web address" }, { key: "owners", label: "Owners" }, { key: "memberCount", label: "Members", type: "number" }, { key: "status", label: "Status", type: "status" }] },
        name: "{name}",
        actions: [
          { label: "Suspend", path: "/tenancy/admin/orgs/{id}/suspend", fields: [{ key: "reason", label: "Why", required: true }], when: { status: ["active"] }, variant: "danger", stamp: "SUSPENDED" },
          { label: "Reopen", path: "/tenancy/admin/orgs/{id}/reopen", when: { status: ["suspended", "closed"] } },
        ],
      },
      { key: "find", title: "Find by address", intro: "How the app knows which organization a web address (kaveri.yourapp.com) belongs to.", art: "search", report: { path: "/tenancy/resolve", params: [{ key: "slug", label: "Web address", required: true }] } },
    ],
  },
  {
    module: "core",
    views: [{ key: "numbers", title: "Document numbers", intro: "How each document is numbered. {seq} is the running number; {fy} the financial year.", art: "receipt", list: { path: "/core/number-formats", rowKey: "key", empty: "Every document uses its default." }, create: { label: "Change a format", method: "PUT", path: "/core/number-formats/{key}", fields: [{ key: "key", label: "Document", required: true, default: "sales.order", hint: "e.g. sales.order, invoicing.invoice" }, { key: "pattern", label: "Pattern", required: true, default: "SO-{fy}-{seq:4}" }] } }],
  },
  {
    module: "customers",
    views: [
      {
        key: "customers",
        title: "Customers",
        intro: "Everyone you sell to. Open one to edit, add a site or switch them off.",
        art: "people",
        list: { path: "/customers", empty: "No customers yet.", columns: [{ key: "code", label: "Code" }, { key: "name", label: "Name" }, { key: "mobile", label: "Mobile" }, { key: "state", label: "State" }, { key: "paymentTermsDays", label: "Days to pay", type: "number" }, { key: "active", label: "Active", type: "bool" }], filters: [{ key: "search", label: "Search" }] },
        create: {
          label: "Add a customer",
          path: "/customers",
          fields: [
            { key: "name", label: "Name", required: true },
            { key: "kind", label: "Kind", type: "select", options: ["company", "individual"] },
            { key: "contactPerson", label: "Contact person" },
            { key: "mobile", label: "Mobile" },
            { key: "email", label: "Email", type: "email" },
            { key: "taxId", label: "GSTIN", hint: "15 characters, starting with the state code" },
            { key: "state", label: "State" },
            { key: "paymentTermsDays", label: "Days to pay", type: "number" },
            { key: "billingAddress", label: "Billing address", type: "textarea", wide: true },
          ],
        },
        detail: "/customers/{id}",
        name: "{name}",
        actions: [
          { label: "Edit", method: "PATCH", path: "/customers/{id}", prefill: true, fields: [{ key: "name", label: "Name", required: true }, { key: "mobile", label: "Mobile" }, { key: "email", label: "Email", type: "email" }, { key: "state", label: "State" }, { key: "paymentTermsDays", label: "Days to pay", type: "number" }], variant: "secondary" },
          { label: "Add a site", path: "/customers/{id}/sites", fields: [{ key: "name", label: "Site name", required: true }, { key: "address", label: "Address", type: "textarea" }, { key: "contactMobile", label: "Site contact mobile" }], variant: "secondary" },
          { label: "Switch off", path: "/customers/{id}/active", body: { active: false }, when: { active: [true] }, variant: "danger" },
          { label: "Switch on", path: "/customers/{id}/active", body: { active: true }, when: { active: [false] } },
        ],
      },
    ],
  },
  {
    module: "vendors",
    views: [
      {
        key: "vendors",
        title: "Vendors",
        intro: "Everyone you buy from, with how to pay them.",
        art: "people",
        list: { path: "/vendors", empty: "No vendors yet.", columns: [{ key: "code", label: "Code" }, { key: "name", label: "Name" }, { key: "mobile", label: "Mobile" }, { key: "state", label: "State" }, { key: "status", label: "Status", type: "status" }], filters: [{ key: "search", label: "Search" }] },
        create: {
          label: "Add a vendor",
          path: "/vendors",
          fields: [
            { key: "name", label: "Name", required: true },
            { key: "contactPerson", label: "Contact person" },
            { key: "mobile", label: "Mobile" },
            { key: "email", label: "Email", type: "email" },
            { key: "state", label: "State" },
            { key: "taxId", label: "GSTIN" },
            { key: "upiId", label: "UPI id" },
            { key: "paymentTerms", label: "Payment terms" },
          ],
        },
        detail: "/vendors/{id}",
        name: "{name}",
        actions: [
          { label: "Edit", method: "PATCH", path: "/vendors/{id}", prefill: true, fields: [{ key: "name", label: "Name", required: true }, { key: "mobile", label: "Mobile" }, { key: "upiId", label: "UPI id" }, { key: "paymentTerms", label: "Payment terms" }], variant: "secondary" },
          st("Switch off", "/vendors/{id}/status", "inactive", ["active"], { variant: "danger" }),
          st("Switch on", "/vendors/{id}/status", "active", ["inactive"]),
        ],
      },
    ],
  },
  {
    module: "catalog",
    views: [
      {
        key: "items",
        title: "Items",
        intro: "What you sell, buy or make, with prices and tax.",
        art: "box",
        list: { path: "/catalog/items", empty: "No items yet.", columns: [{ key: "sku", label: "SKU" }, { key: "name", label: "Name" }, { key: "kind", label: "Kind" }, { key: "uom", label: "Unit" }, { key: "salePrice", label: "Sale price", type: "money" }, { key: "purchasePrice", label: "Cost", type: "money" }], filters: [{ key: "search", label: "Search" }] },
        create: {
          label: "Add an item",
          path: "/catalog/items",
          fields: [
            { key: "sku", label: "SKU or code", required: true },
            { key: "name", label: "Name", required: true },
            { key: "kind", label: "Kind", type: "select", options: ["product", "material", "service"] },
            { key: "uom", label: "Unit", default: "nos" },
            { key: "salePrice", label: "Sale price", type: "money" },
            { key: "purchasePrice", label: "Purchase price", type: "money" },
            { key: "taxCodeId", label: "Tax code", type: "lookup", lookup: { path: "/catalog/tax-codes", label: "{code} ({rate}%)" } },
            { key: "categoryId", label: "Category", type: "lookup", lookup: { path: "/catalog/categories", label: "{name}" } },
          ],
        },
        detail: "/catalog/items/{id}",
        name: "{sku} {name}",
        actions: [
          { label: "Change price", method: "PATCH", path: "/catalog/items/{id}", prefill: true, fields: [{ key: "sku", label: "SKU", required: true }, { key: "name", label: "Name", required: true }, { key: "salePrice", label: "Sale price", type: "money" }, { key: "purchasePrice", label: "Purchase price", type: "money" }], variant: "secondary" },
          { label: "Add a price break", path: "/catalog/items/{id}/prices", fields: [{ key: "list", label: "Price list", type: "select", options: ["sale", "purchase"], required: true }, { key: "rate", label: "Rate", type: "money", required: true }, { key: "minQty", label: "From quantity", type: "number" }], variant: "secondary" },
        ],
      },
      { key: "categories", title: "Categories", intro: "Groups of items, used on reports and expenses.", art: "box", list: { path: "/catalog/categories", empty: "No categories yet." }, create: { label: "Add a category", path: "/catalog/categories", fields: [{ key: "name", label: "Name", required: true }] } },
      { key: "tax", title: "Tax codes", intro: "HSN or SAC codes with their GST rate.", art: "receipt", list: { path: "/catalog/tax-codes", empty: "No tax codes yet." }, create: { label: "Add a tax code", path: "/catalog/tax-codes", fields: [{ key: "code", label: "HSN / SAC", required: true }, { key: "description", label: "Description" }, { key: "rate", label: "GST %", type: "number", required: true }] } },
    ],
  },
  {
    module: "leads",
    views: [
      {
        key: "leads",
        title: "Leads",
        intro: "People who might buy. Plan a follow-up, note how it went, and move them along.",
        art: "people",
        list: { path: "/leads", empty: "No leads yet.", columns: [{ key: "leadNo", label: "Lead" }, { key: "name", label: "Name" }, { key: "phone", label: "Phone" }, { key: "source", label: "Source" }, { key: "temperature", label: "Temperature" }, { key: "status", label: "Status", type: "status" }], filters: [{ key: "status", label: "Status", type: "select", options: ["new", "contacted", "qualified", "proposal", "won", "lost"] }, { key: "search", label: "Search" }] },
        create: { label: "Add a lead", path: "/leads", fields: [{ key: "name", label: "Name", required: true }, { key: "phone", label: "Phone" }, { key: "email", label: "Email", type: "email" }, { key: "source", label: "Where they came from", hint: "Instagram, walk-in, referral…" }, { key: "expectedValue", label: "Expected value", type: "money" }, { key: "temperature", label: "Temperature", type: "select", options: ["cold", "warm", "hot"] }] },
        detail: "/leads/{id}",
        name: "{leadNo} {name}",
        steps: [{ key: "new", label: "New" }, { key: "contacted", label: "Contacted" }, { key: "qualified", label: "Qualified" }, { key: "proposal", label: "Proposal" }, { key: "won", label: "Won" }],
        actions: [
          { label: "Plan a follow-up", path: "/leads/follow-ups", body: { leadId: "{id}" }, fields: [{ key: "type", label: "Type", type: "select", options: ["call", "meeting", "email", "whatsapp", "visit", "other"] }, { key: "notes", label: "Notes", type: "textarea" }], when: { status: ["new", "contacted", "qualified", "proposal"] } },
          st("Mark contacted", "/leads/{id}/status", "contacted", ["new"]),
          st("Qualify", "/leads/{id}/status", "qualified", ["contacted"]),
          st("Proposal sent", "/leads/{id}/status", "proposal", ["qualified"]),
          { label: "Mark lost", path: "/leads/{id}/status", body: { status: "lost" }, fields: [{ key: "reason", label: "Why was it lost?", required: true }], when: { status: ["new", "contacted", "qualified", "proposal"] }, variant: "danger" },
          { label: "Hot", path: "/leads/{id}/temperature", body: { temperature: "hot" }, when: { temperature: ["cold", "warm"] }, variant: "secondary" },
        ],
      },
      { key: "due", title: "Follow-ups due", intro: "Calls and visits planned for today or earlier.", art: "calendar", list: { path: "/leads/follow-ups/due", empty: "Nothing to follow up today." }, actions: [{ label: "Done", path: "/leads/follow-ups/{id}/complete", fields: [{ key: "outcome", label: "How did it go?", required: true }] }] },
      { key: "funnel", title: "Funnel", intro: "How many leads reached each stage, and where they came from.", art: "search", report: { path: "/leads/funnel", params: [] } },
    ],
  },
  {
    module: "enquiries",
    views: [
      {
        key: "enquiries",
        title: "Enquiries",
        intro: "What a lead asked for: the event, date, budget and how serious they are.",
        art: "inbox",
        list: { path: "/enquiries", empty: "No enquiries yet.", columns: [{ key: "enquiryNo", label: "Enquiry" }, { key: "type", label: "Type" }, { key: "eventDate", label: "Event", type: "date" }, { key: "budget", label: "Budget", type: "money" }, { key: "seriousness", label: "Serious" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Record an enquiry", path: "/enquiries", fields: [{ key: "leadId", label: "Lead", type: "lookup", required: true, lookup: { path: "/leads", label: "{leadNo} {name}" } }, { key: "type", label: "Event type", required: true, hint: "Reception, Mehendi…" }, { key: "eventDate", label: "Event date", type: "date" }, { key: "venue", label: "Venue" }, { key: "budget", label: "Budget", type: "money" }, { key: "seriousness", label: "How serious", type: "select", options: ["S25", "S50", "S75", "S100"] }] },
        detail: "/enquiries/{id}",
        name: "{enquiryNo} {type}",
        steps: [{ key: "ongoing", label: "Ongoing" }, { key: "quoted", label: "Quoted" }, { key: "converted", label: "Converted" }],
        actions: [
          { label: "Put on hold", path: "/enquiries/{id}/hold", when: { status: ["ongoing", "quoted"] }, variant: "secondary" },
          { label: "Lost", path: "/enquiries/{id}/lost", fields: [{ key: "reason", label: "Reason", required: true, hint: "Budget, date, went elsewhere…" }, { key: "remarks", label: "Remarks" }], when: { status: ["ongoing", "quoted", "on_hold"] }, variant: "danger" },
          { label: "Cancel", path: "/enquiries/{id}/cancel", when: { status: ["ongoing", "quoted", "on_hold"] }, variant: "danger" },
          { label: "Re-open", path: "/enquiries/{id}/reopen", when: { status: ["on_hold", "lost", "cancelled"] } },
          { label: "Start a quotation", path: "/quotations", body: { enquiryId: "{id}" }, when: { status: ["ongoing"] } },
        ],
      },
      { key: "summary", title: "Summary", intro: "Enquiries by type and how many were won or lost.", art: "search", report: { path: "/enquiries/summary", params: [] } },
    ],
  },
  {
    module: "quotations",
    views: [
      {
        key: "quotations",
        title: "Quotations",
        intro: "One quotation per enquiry, in revisions. Fill in the draft, send it, and revise when the client asks for changes.",
        art: "receipt",
        list: { path: "/quotations", empty: "No quotations yet. Start one from an enquiry." },
        detail: "/quotations/{id}",
        name: "{quoteNo}",
        actions: [
          { label: "Add a line to the draft", method: "PUT", path: "/quotations/revisions/{draft.id}", fields: [{ key: "items", label: "Lines", type: "lines", wide: true, fields: [{ key: "aspect", label: "Aspect", required: true }, { key: "element", label: "Element", required: true }, { key: "qty", label: "Qty", type: "number", default: 1 }, { key: "rate", label: "Rate", type: "money" }, { key: "cost", label: "Your cost", type: "money" }] }], when: { status: ["draft"] } },
          { label: "Send the draft", path: "/quotations/revisions/{draft.id}/send", when: { status: ["draft"] }, stamp: "SENT" },
          { label: "Start a new revision", path: "/quotations/{id}/revise", fields: [{ key: "summary", label: "What changed?" }], when: { status: ["sent"] }, variant: "secondary" },
        ],
      },
      { key: "negotiation", title: "Negotiation", intro: "Quotations sent and waiting, with what changed between revisions.", art: "search", report: { path: "/quotations/negotiation", params: [] } },
    ],
  },
  {
    module: "sales-orders",
    views: [
      {
        key: "orders",
        title: "Orders",
        intro: "Orders from taking them to delivery. Move one along, mark items finished and deliver.",
        art: "box",
        list: { path: "/sales-orders", empty: "No orders yet.", columns: [{ key: "orderNo", label: "Order" }, { key: "customerName", label: "Customer" }, { key: "orderDate", label: "Date", type: "date" }, { key: "grandTotal", label: "Total", type: "money" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Take an order", path: "/sales-orders", fields: [lk.customer as FieldSpec, { key: "channel", label: "Channel", type: "select", options: ["offline", "online", "phone", "whatsapp"] }, { key: "lines", label: "Lines", type: "lines", wide: true, required: true, fields: [{ key: "name", label: "What", required: true }, { key: "quantity", label: "Qty", type: "number", default: 1 }, { key: "unitPrice", label: "Price", type: "money" }, { key: "taxRate", label: "GST %", type: "number", default: 18 }] }] },
        detail: "/sales-orders/{id}",
        name: "{orderNo}",
        steps: [{ key: "order_received", label: "Received" }, { key: "confirmed", label: "Confirmed" }, { key: "in_production", label: "In production" }, { key: "ready_for_dispatch", label: "Ready" }, { key: "delivered", label: "Delivered" }, { key: "closed", label: "Closed" }],
        actions: [
          st("Confirm", "/sales-orders/{id}/status", "confirmed", ["order_received", "advance_pending"]),
          st("Start production", "/sales-orders/{id}/status", "in_production", ["confirmed"]),
          st("Ready to dispatch", "/sales-orders/{id}/status", "ready_for_dispatch", ["in_production", "production_done", "confirmed"]),
          { label: "Finish line 1", path: "/sales-orders/{id}/lines/{lines.0.id}/completed", fields: [{ key: "completedQty", label: "How many are finished?", type: "number", required: true }], when: { status: ["confirmed", "in_production"] }, variant: "secondary" },
          { label: "Deliver line 1", path: "/sales-orders/{id}/deliveries", body: { lines: [{ lineId: "{lines.0.id}", quantity: "{lines.0.quantity}" }] }, when: { status: ["confirmed", "in_production", "production_done", "ready_for_dispatch"] }, stamp: "DELIVERED" },
          st("Close", "/sales-orders/{id}/status", "closed", ["delivered"], { variant: "secondary" }),
          { label: "Bill it", path: "/invoicing", body: { sourceType: "sales-order", sourceId: "{id}" }, when: { status: ["confirmed", "in_production", "production_done", "ready_for_dispatch", "delivered"] }, variant: "secondary" },
          st("Cancel", "/sales-orders/{id}/status", "cancelled", ["order_received", "advance_pending", "confirmed", "in_production"], { variant: "danger", stamp: "CANCELLED" }),
        ],
      },
    ],
  },
  {
    module: "invoicing",
    views: [
      {
        key: "invoices",
        title: "Invoices",
        intro: "GST invoices. Bill an order from the Orders screen, or write one directly here. Invoices are cancelled, never edited.",
        art: "receipt",
        list: { path: "/invoicing", empty: "No invoices yet.", columns: [{ key: "invoiceNo", label: "Invoice" }, { key: "customerName", label: "Customer" }, { key: "invoiceDate", label: "Date", type: "date" }, { key: "grandTotal", label: "Total", type: "money" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Write an invoice", path: "/invoicing/direct", fields: [lk.customer as FieldSpec, { key: "lines", label: "Lines", type: "lines", wide: true, required: true, fields: [{ key: "name", label: "What", required: true }, { key: "quantity", label: "Qty", type: "number", default: 1 }, { key: "unitPrice", label: "Price", type: "money" }, { key: "taxRate", label: "GST %", type: "number", default: 18 }] }] },
        detail: "/invoicing/{id}",
        name: "{invoiceNo}",
        actions: [
          { label: "Receive a payment", path: "/payments/receipts", body: { against: { type: "invoice", id: "{id}" } }, fields: [{ key: "amount", label: "Amount", type: "money", required: true }, { key: "mode", label: "How", type: "select", options: modes }, { key: "reference", label: "Reference" }], when: { status: ["issued"] }, stamp: "PAID" },
          { label: "Cancel", path: "/invoicing/{id}/cancel", fields: [{ key: "reason", label: "Why?", required: true }], when: { status: ["issued"] }, variant: "danger", stamp: "CANCELLED" },
        ],
      },
      { key: "aging", title: "Money to collect", intro: "Unpaid invoices by how late they are.", art: "calendar", report: { path: "/invoicing/aging", params: [] } },
    ],
  },
  {
    module: "payments",
    views: [
      {
        key: "payments",
        title: "Payments",
        intro: "Money in and out. Voided payments stay on record.",
        art: "receipt",
        list: { path: "/payments", empty: "No payments yet.", columns: [{ key: "paymentNo", label: "Number" }, { key: "direction", label: "In / out" }, { key: "partyName", label: "Party" }, { key: "amount", label: "Amount", type: "money" }, { key: "mode", label: "Mode" }, { key: "voided", label: "Voided", type: "bool" }] },
        create: { label: "Pay out cash", path: "/payments/payouts", fields: [{ key: "partyName", label: "Paid to", required: true }, { key: "amount", label: "Amount", type: "money", required: true }, { key: "mode", label: "How", type: "select", options: modes }, { key: "reference", label: "Reference" }] },
        detail: "/payments/{id}",
        name: "{paymentNo}",
        actions: [{ label: "Void", path: "/payments/{id}/void", fields: [{ key: "reason", label: "Why?", required: true }], when: { voided: [false] }, variant: "danger", stamp: "VOID" }],
      },
      { key: "ledger", title: "Party ledger", intro: "Everything paid to or received from one party.", art: "ledger", report: { path: "/payments/ledger", params: [{ key: "partyName", label: "Party name" }] } },
    ],
  },
  {
    module: "purchasing",
    views: [
      {
        key: "orders",
        title: "Purchase orders",
        intro: "Order from a vendor, get it approved, send it, and receive the goods (noting any damage).",
        art: "box",
        list: { path: "/purchasing/orders", empty: "No purchase orders yet.", columns: [{ key: "poNo", label: "PO" }, { key: "vendorName", label: "Vendor" }, { key: "poDate", label: "Date", type: "date" }, { key: "grandTotal", label: "Total", type: "money" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Raise a PO", path: "/purchasing/orders", fields: [lk.vendor as FieldSpec, { key: "lines", label: "Lines", type: "lines", wide: true, required: true, fields: [{ key: "name", label: "What", required: true }, { key: "uom", label: "Unit", default: "nos" }, { key: "quantity", label: "Qty", type: "number", default: 1 }, { key: "unitPrice", label: "Price", type: "money" }, { key: "taxRate", label: "GST %", type: "number", default: 18 }] }] },
        detail: "/purchasing/orders/{id}",
        name: "{poNo}",
        steps: [{ key: "draft", label: "Draft" }, { key: "pending_approval", label: "Waiting" }, { key: "approved", label: "Approved" }, { key: "sent", label: "Sent" }, { key: "received", label: "Received" }, { key: "closed", label: "Closed" }],
        actions: [
          { label: "Submit for approval", path: "/purchasing/orders/{id}/submit", when: { status: ["draft"] } },
          { label: "Approve", path: "/purchasing/orders/{id}/approve", when: { status: ["pending_approval"] }, stamp: "APPROVED" },
          { label: "Send back", path: "/purchasing/orders/{id}/send-back", fields: [{ key: "reason", label: "What needs changing?" }], when: { status: ["pending_approval"] }, variant: "secondary" },
          { label: "Sent to vendor", path: "/purchasing/orders/{id}/sent", when: { status: ["approved"] }, variant: "secondary" },
          { label: "Receive line 1", path: "/purchasing/orders/{id}/receive", body: { lines: [{ orderLineId: "{lines.0.id}" }] }, fields: [{ key: "vendorInvoiceNo", label: "Vendor's bill number" }, { key: "lines.0.receivedQty", label: "Received", type: "number", required: true }, { key: "lines.0.damagedQty", label: "Damaged", type: "number" }], when: { status: ["approved", "sent", "partially_received"] } },
          { label: "Pay the vendor", path: "/payments/payouts", body: { against: { type: "purchase-order", id: "{id}" } }, fields: [{ key: "amount", label: "Amount", type: "money", required: true }, { key: "mode", label: "How", type: "select", options: modes }, { key: "reference", label: "Reference" }], when: { status: ["approved", "sent", "partially_received", "received"] }, variant: "secondary" },
          { label: "Copy into a new draft", path: "/purchasing/orders/{id}/duplicate", variant: "secondary" },
          { label: "Cancel", path: "/purchasing/orders/{id}/cancel", fields: [{ key: "reason", label: "Why?", required: true }], when: { status: ["draft", "pending_approval", "approved", "sent"] }, variant: "danger", stamp: "CANCELLED" },
        ],
      },
      { key: "balances", title: "Owed to vendors", intro: "What each vendor has been billed, paid and is still owed.", art: "ledger", report: { path: "/purchasing/vendor-balances", params: [] } },
    ],
  },
  {
    module: "expenses",
    views: [
      {
        key: "expenses",
        title: "Expenses",
        intro: "Bills and spends. Someone else approves them before they're paid.",
        art: "receipt",
        list: { path: "/expenses", empty: "No expenses yet.", columns: [{ key: "expenseNo", label: "Number" }, { key: "payeeName", label: "Paid to" }, { key: "description", label: "For" }, { key: "total", label: "Total", type: "money" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Record an expense", path: "/expenses", fields: [{ key: "payeeName", label: "Paid to", required: true }, { key: "description", label: "For what" }, { key: "lines", label: "Lines", type: "lines", wide: true, required: true, fields: [{ key: "description", label: "What", required: true }, { key: "rate", label: "Amount", type: "money", required: true }] }] },
        detail: "/expenses/{id}",
        name: "{expenseNo}",
        actions: [
          { label: "Approve", path: "/expenses/{id}/approve", fields: [{ key: "note", label: "Note" }], when: { status: ["pending", "submitted"] }, stamp: "APPROVED", note: "You can't approve your own: switch to the manager at the top." },
          { label: "Reject", path: "/expenses/{id}/reject", fields: [{ key: "reason", label: "Why?", required: true }], when: { status: ["pending", "submitted"] }, variant: "danger", stamp: "REJECTED" },
          { label: "Cancel", path: "/expenses/{id}/cancel", when: { status: ["pending", "submitted", "draft"] }, variant: "danger" },
        ],
      },
      { key: "summary", title: "Summary", intro: "Spending by category and month.", art: "search", report: { path: "/expenses/summary", params: [] } },
    ],
  },
  {
    module: "inventory",
    views: [
      { key: "stock", title: "Stock", intro: "How much of each item you have in each place, and what it is worth.", art: "box", list: { path: "/inventory/stock", empty: "No stock yet. Receive some first.", rowKey: "itemId" } },
      { key: "receive", title: "Receive", intro: "Goods coming in: purchases, opening stock.", art: "box", create: { label: "Receive stock", path: "/inventory/receive", fields: [{ ...lk.item(), required: true }, { key: "quantity", label: "Quantity", type: "number", required: true }, { key: "unitCost", label: "Cost each", type: "money", required: true }, { key: "reason", label: "Why", default: "Opening stock" }] }, report: { path: "/inventory/valuation", params: [] } },
      { key: "issue", title: "Issue and adjust", intro: "Stock going out to a job, or corrected after breakage.", art: "box", create: { label: "Issue stock", path: "/inventory/issue", fields: [{ ...lk.item(), required: true }, { key: "quantity", label: "Quantity", type: "number", required: true }, { key: "reason", label: "For" }] }, list: { path: "/inventory/low-stock", empty: "Nothing is below its reorder level.", rowKey: "itemId" } },
      { key: "locations", title: "Locations", intro: "Stores, warehouses and sites that hold stock.", art: "box", list: { path: "/inventory/locations", empty: "Only the main store so far." }, create: { label: "Add a location", path: "/inventory/locations", fields: [{ key: "code", label: "Code", required: true }, { key: "name", label: "Name", required: true }, { key: "kind", label: "Kind", type: "select", options: ["store", "warehouse", "site"] }] } },
    ],
  },
  {
    module: "manufacturing",
    views: [
      {
        key: "orders",
        title: "Production",
        intro: "Making things: plan, start, use materials and report finished units.",
        art: "box",
        list: { path: "/manufacturing/orders", empty: "Nothing in production. Plan an order from a confirmed sales order." },
        detail: "/manufacturing/orders/{id}",
        name: "{moNo}",
        actions: [
          { label: "Start", path: "/manufacturing/orders/{id}/start", when: { status: ["planned"] } },
          { label: "Finish all", path: "/manufacturing/orders/{id}/complete", body: { lines: [{ outputId: "{outputs.0.id}", quantity: "{outputs.0.quantity}" }] }, when: { status: ["in_progress"] }, stamp: "DONE" },
          { label: "Cancel", path: "/manufacturing/orders/{id}/cancel", fields: [{ key: "reason", label: "Why?" }], when: { status: ["planned", "in_progress"] }, variant: "danger" },
        ],
      },
      { key: "board", title: "Board", intro: "Production orders by stage.", art: "search", report: { path: "/manufacturing/board", params: [] } },
      { key: "needs", title: "Materials needed", intro: "What planned production will use, against what is in stock.", art: "box", report: { path: "/manufacturing/requirements", params: [] } },
    ],
  },
  {
    module: "indents",
    views: [
      {
        key: "indents",
        title: "Indents",
        intro: "Requests for material from a site or kitchen. They climb the approval chain, then stores issue them.",
        art: "inbox",
        list: { path: "/indents", empty: "No indents yet." },
        create: { label: "Raise an indent", path: "/indents", fields: [{ key: "requesterUnitName", label: "For (site, kitchen…)", required: true }, { key: "priority", label: "Priority", type: "select", options: ["normal", "urgent"] }, { key: "lines", label: "Lines", type: "lines", wide: true, required: true, fields: [{ key: "name", label: "What", required: true }, { key: "uom", label: "Unit", default: "nos" }, { key: "requestedQty", label: "Qty", type: "number", required: true }] }] },
        detail: "/indents/{id}",
        name: "{indentNo}",
        actions: [
          { label: "Approve", path: "/indents/{id}/approve", when: { status: ["pending_approval", "submitted", "pending"] }, stamp: "APPROVED" },
          { label: "Reject", path: "/indents/{id}/reject", fields: [{ key: "reason", label: "Why?", required: true }], when: { status: ["pending_approval", "submitted", "pending"] }, variant: "danger" },
          { label: "Issue line 1", path: "/indents/{id}/fulfil", body: { lines: [{ lineId: "{lines.0.id}" }] }, fields: [{ key: "lines.0.quantity", label: "Quantity", type: "number", required: true }], when: { status: ["approved", "partially_fulfilled"] } },
          { label: "Close", path: "/indents/{id}/close", fields: [{ key: "note", label: "Note" }], when: { status: ["approved", "partially_fulfilled"] }, variant: "secondary" },
        ],
      },
      { key: "mine", title: "Waiting for me", intro: "Indents at your step of the chain.", art: "inbox", list: { path: "/indents/awaiting-me", empty: "Nothing is waiting for you." } },
    ],
  },
  {
    module: "projects",
    views: [
      {
        key: "projects",
        title: "Projects",
        intro: "Jobs with a budget. See committed and actual cost against it, and tick off tasks.",
        art: "ledger",
        list: { path: "/projects", empty: "No projects yet." },
        create: { label: "Start a project", path: "/projects", fields: [{ key: "name", label: "Name", required: true }, lk.customer as FieldSpec, { key: "budget", label: "Budget", type: "money" }, { key: "contractValue", label: "Contract value", type: "money" }, { key: "status", label: "Status", type: "select", options: ["planning", "active"] }] },
        detail: "/projects/{id}",
        name: "{projectNo} {name}",
        steps: [{ key: "planning", label: "Planning" }, { key: "active", label: "Active" }, { key: "completed", label: "Completed" }],
        actions: [{ label: "Add a task", path: "/projects/{id}/tasks", fields: [{ key: "title", label: "Task", required: true }, { key: "weight", label: "Weight", type: "number", default: 1 }] }],
      },
      { key: "portfolio", title: "Portfolio", intro: "Every project's budget, cost and margin side by side.", art: "search", report: { path: "/projects/portfolio", params: [] } },
    ],
  },
  {
    module: "access",
    views: [
      { key: "roles", title: "Roles", intro: "Named sets of permissions, from admin to view-only.", art: "shield", list: { path: "/access/roles", empty: "No roles yet.", rowKey: "key" }, create: { label: "Add a role", method: "PUT", path: "/access/roles", fields: [{ key: "key", label: "Key", required: true, hint: "lowercase, e.g. site-lead" }, { key: "name", label: "Name", required: true }, { key: "permissions", label: "Permissions", type: "list", hint: "Comma-separated, e.g. leads.view, leads.manage" }] } },
      { key: "permissions", title: "Permissions", intro: "Every permission each module defines.", art: "shield", list: { path: "/access/permissions", empty: "No permissions.", rowKey: "key" } },
      { key: "who", title: "Who can?", intro: "Pick a permission to see every role and person that has it.", art: "search", report: { path: "/access/who-can", params: [{ key: "permission", label: "Permission", required: true, default: "payments.pay", hint: "e.g. payments.pay, purchasing.approve" }] } },
      {
        key: "duties",
        title: "Duty rules",
        intro: "Two things one person must not do alone. Giving roles that break a rule is refused.",
        art: "shield",
        list: { path: "/access/duty-rules", rowKey: "key", empty: "No rules yet. Try “Add vendors and pay them”.", columns: [{ key: "name", label: "Rule" }, { key: "first", label: "One duty" }, { key: "second", label: "The other" }, { key: "note", label: "Why" }] },
        create: { label: "Add a rule", method: "PUT", path: "/access/duty-rules", fields: [{ key: "key", label: "Key", required: true, default: "vendor-and-pay" }, { key: "name", label: "Name", required: true, default: "Add vendors and pay them" }, { key: "first", label: "One permission", required: true, default: "vendors.manage" }, { key: "second", label: "The other permission", required: true, default: "payments.pay" }, { key: "note", label: "Why", default: "Stops someone paying a vendor they made up." }] },
        name: "{name}",
        actions: [{ label: "Remove the rule", method: "DELETE", path: "/access/duty-rules/{key}", variant: "danger", closes: true }],
      },
      { key: "conflicts", title: "Rule breakers", intro: "People whose roles break a duty rule today. Administrators are left out.", art: "people", list: { path: "/access/duty-conflicts", empty: "Nobody breaks a rule.", columns: [{ key: "userId", label: "Person" }, { key: "name", label: "Rule" }, { key: "roles", label: "Roles" }] } },
    ],
  },
  {
    module: "auth",
    views: [
      {
        key: "users",
        title: "People who sign in",
        intro: "Accounts with a password. Lock, switch off, or give someone a one-time reset link.",
        art: "people",
        list: { path: "/auth/users", empty: "No accounts yet.", columns: [{ key: "name", label: "Name" }, { key: "email", label: "Email" }, { key: "state", label: "State", type: "status" }, { key: "lastLoginAt", label: "Last signed in", type: "date" }] },
        create: { label: "Add a person", path: "/auth/users", fields: [{ key: "name", label: "Name", required: true }, { key: "email", label: "Email", type: "email", required: true }, { key: "password", label: "First password", required: true, hint: "8+ characters with a letter and a digit. They change it at first sign-in." }] },
        detail: "/auth/users/{id}",
        name: "{name}",
        actions: [
          { label: "Make a reset link", path: "/auth/users/{id}/reset-link", variant: "secondary" },
          { label: "Unlock", path: "/auth/users/{id}/unlock", when: { state: ["locked"] } },
          { label: "Sign out everywhere", path: "/auth/users/{id}/sign-out", variant: "secondary" },
          { label: "Switch off", path: "/auth/users/{id}/active", body: { active: false }, when: { state: ["active", "locked"] }, variant: "danger" },
          { label: "Switch on", path: "/auth/users/{id}/active", body: { active: true }, when: { state: ["inactive"] } },
        ],
      },
      { key: "logins", title: "Sign-ins", intro: "Recent sign-ins and failed attempts.", art: "shield", list: { path: "/auth/logins", empty: "Nobody has signed in yet." } },
      {
        key: "try",
        title: "Try signing in",
        intro: "Sign in as someone you added, then turn on two-step sign-in with a phone app. Each step fills in the next.",
        art: "shield",
        forms: [
          { label: "Sign in", path: "/auth/login", fields: [{ key: "email", label: "Email", type: "email", required: true }, { key: "password", label: "Password", required: true }], remember: { token: "token", ticket: "ticket" }, note: "If two-step sign-in is on, you get a ticket for the second step instead of a token." },
          { label: "Enter the code", path: "/auth/two-step", fields: [{ key: "ticket", label: "Ticket", required: true, hint: "Filled in after signing in" }, { key: "code", label: "Code from the app, or a recovery code", required: true }], remember: { token: "token" } },
          { label: "Get a secret for my phone", path: "/auth/two-step/setup", fields: [{ key: "token", label: "Session token", required: true, hint: "Filled in after signing in" }], note: "Type the secret into Google Authenticator, Microsoft Authenticator or 1Password." },
          { label: "Turn on two-step sign-in", path: "/auth/two-step/confirm", fields: [{ key: "token", label: "Session token", required: true }, { key: "code", label: "The 6-digit code the app shows", required: true }], note: "You get eight recovery codes. Keep them safe." },
          { label: "Turn it off", path: "/auth/two-step/off", fields: [{ key: "token", label: "Session token", required: true }, { key: "password", label: "Password", required: true }] },
        ],
      },
      {
        key: "keys",
        title: "API keys",
        intro: "Keys let another program act as you. Sign in on “Try signing in” first; the key itself is shown only once.",
        art: "ledger",
        forms: [
          { label: "Make a key", path: "/auth/keys", fields: [{ key: "token", label: "Session token", required: true, hint: "Filled in after signing in" }, { key: "name", label: "What it is for", required: true, default: "Tally sync" }, { key: "days", label: "Works for (days)", type: "number", default: 30 }], remember: { keyId: "id" } },
          { label: "Show my keys", path: "/auth/keys/mine", fields: [{ key: "token", label: "Session token", required: true }] },
          { label: "Revoke a key", path: "/auth/keys/{keyId}/revoke", fields: [{ key: "keyId", label: "Key id", required: true, hint: "From the list above" }, { key: "token", label: "Session token", required: true }] },
        ],
      },
    ],
  },
  {
    module: "settings",
    views: [
      { key: "values", title: "Company settings", intro: "Your company's details. Changes are checked and written to the audit log.", art: "shield", list: { path: "/settings", rows: "company", empty: "No settings.", rowKey: "key", columns: [{ key: "label", label: "Setting" }, { key: "value", label: "Value" }, { key: "group", label: "Group" }] }, create: { label: "Change a setting", method: "PUT", path: "/settings", fields: [{ key: "company.name", label: "Company name" }, { key: "company.gstin", label: "GSTIN" }, { key: "company.state", label: "State" }] } },
    ],
  },
  {
    module: "dashboard",
    views: [{ key: "tiles", title: "My dashboard", intro: "Figures from every module you may see.", art: "search", report: { path: "/dashboard", params: [] } }],
  },
  {
    module: "audit",
    views: [
      { key: "log", title: "Audit log", intro: "Who changed what and when, newest first.", art: "ledger", list: { path: "/audit", rows: "entries", empty: "Nothing has changed yet.", filters: [{ key: "module", label: "Module" }, { key: "search", label: "Search" }], columns: [{ key: "at", label: "When", type: "date" }, { key: "actor", label: "Who" }, { key: "sentence", label: "What" }] } },
      { key: "activity", title: "Activity", intro: "How much was done each day, by whom.", art: "search", report: { path: "/audit/activity", params: [] } },
    ],
  },
  {
    module: "logs",
    views: [
      { key: "problems", title: "Problems", intro: "Failures and reports. Find one by the reference someone quoted, and mark it fixed.", art: "search", list: { path: "/logs/problems", empty: "No problems. Good.", filters: [{ key: "search", label: "Reference or words" }], columns: [{ key: "ref", label: "Reference" }, { key: "message", label: "What" }, { key: "source", label: "From" }, { key: "count", label: "Times", type: "number" }, { key: "state", label: "State", type: "status" }] }, create: { label: "Report a problem", path: "/logs/problems", fields: [{ key: "message", label: "What went wrong?", type: "textarea", required: true, wide: true }] }, detail: "/logs/problems/{id}", name: "{ref}", actions: [{ label: "Mark resolved", method: "PUT", path: "/logs/problems/{id}", body: { resolved: true }, fields: [{ key: "note", label: "What was done?", required: true }], when: { state: ["open"] }, stamp: "FIXED" }] },
      { key: "entries", title: "Logs", intro: "The app's notes, newest first.", art: "ledger", list: { path: "/logs", rows: "entries", empty: "No notes yet.", filters: [{ key: "level", label: "Level", type: "select", options: ["debug", "info", "warn", "error"] }], columns: [{ key: "at", label: "When", type: "date" }, { key: "level", label: "Level", type: "status" }, { key: "source", label: "Where" }, { key: "message", label: "Message" }] } },
    ],
  },

  /* ---------- The newer modules ---------- */

  {
    module: "notifications",
    views: [
      {
        key: "inbox",
        title: "My inbox",
        intro: "Messages for whoever you are acting as (pick at the top). Unread and urgent first.",
        art: "inbox",
        list: { path: "/notifications", rows: "notifications", empty: "No messages. Send yourself one.", columns: [{ key: "title", label: "Message" }, { key: "kind", label: "Kind" }, { key: "sender", label: "From" }, { key: "createdAt", label: "When", type: "date" }, { key: "readAt", label: "Read", type: "bool" }] },
        create: { label: "Send a message", path: "/notifications", fields: [{ key: "to", label: "To", type: "list", required: true, hint: "Sign-in names, comma-separated, e.g. visitor@demo, manager@demo", default: "visitor@demo" }, { key: "title", label: "Title", required: true }, { key: "body", label: "Message", type: "textarea", wide: true }, { key: "kind", label: "Kind", default: "general" }, { key: "link", label: "Link in the app", hint: "Starts with /" }, { key: "urgent", label: "Urgent", type: "checkbox" }] },
        name: "{title}",
        actions: [{ label: "Mark read", path: "/notifications/{id}/read", when: { readAt: [null] } }, { label: "Mark all read", path: "/notifications/read-all", variant: "secondary" }],
      },
      { key: "prefs", title: "My choices", intro: "For each kind of message: show it in the app, and send it by other channels too.", art: "inbox", report: { path: "/notifications/preferences", params: [] }, create: { label: "Set a choice", method: "PUT", path: "/notifications/preferences", fields: [{ key: "kind", label: "Kind of message", required: true, default: "approval" }, { key: "inApp", label: "Show in the app", type: "checkbox", default: true }] } },
    ],
  },
  {
    module: "attachments",
    views: [
      {
        key: "files",
        title: "Files",
        intro: "Pick a record, then attach a photo, PDF or spreadsheet to it. Files are checked to be what they say they are.",
        art: "receipt",
        list: { path: "/attachments", empty: "No files on this record.", filters: [{ key: "entity", label: "Kind of record", default: "expense", required: true }, { key: "entityId", label: "Record", default: "demo-1", required: true }], columns: [{ key: "fileName", label: "File" }, { key: "contentType", label: "Type" }, { key: "size", label: "Bytes", type: "number" }, { key: "createdBy", label: "By" }] },
        create: { label: "Attach a file", path: "/attachments", fields: [{ key: "entity", label: "Kind of record", required: true, default: "expense" }, { key: "entityId", label: "Record", required: true, default: "demo-1" }, { key: "file", label: "File", type: "file", required: true, wide: true, hint: "JPG, PNG, WebP, PDF, XLSX, DOCX, CSV or text, up to 3 MB" }, { key: "note", label: "Note" }] },
        name: "{fileName}",
        actions: [{ label: "Download", method: "GET", path: "/attachments/{id}/download", download: true, variant: "secondary" }, { label: "Remove", method: "DELETE", path: "/attachments/{id}", variant: "danger", closes: true }],
      },
    ],
  },
  {
    module: "import-export",
    views: [
      {
        key: "import",
        title: "Import",
        intro: "Paste rows from a spreadsheet (or upload a CSV). Check first: nothing is saved until every row is right.",
        art: "ledger",
        create: { label: "Check or import", path: "/import-export/{target}/import", fields: [{ key: "target", label: "What", type: "select", options: ["customers", "vendors", "items", "employees"], required: true, default: "customers" }, { key: "csv", label: "CSV", type: "textarea", wide: true, required: true, default: "Name,Mobile,Email,State\nMeera Interiors,98400 12345,meera@example.com,Tamil Nadu\nRavi Traders,98410 00000,ravi@,Kerala", hint: "The first row is the headings. Download a template from the Templates tab." }, { key: "dryRun", label: "Only check, don't save", type: "checkbox", default: true }] },
        list: { path: "/import-export/history", empty: "Nothing imported yet." },
      },
      { key: "templates", title: "Templates and export", intro: "What each list needs, with a template to download and the current data to export.", art: "ledger", list: { path: "/import-export", empty: "Nothing to import.", rowKey: "key", columns: [{ key: "label", label: "List" }, { key: "key", label: "Key" }] }, name: "{label}", actions: [{ label: "Download the template", method: "GET", path: "/import-export/{key}/template", download: true }, { label: "Export what's there now", method: "GET", path: "/import-export/{key}/export", download: true, variant: "secondary" }] },
    ],
  },
  {
    module: "employees",
    views: [
      {
        key: "people",
        title: "Staff",
        intro: "Who works here. Their manager is filled in from the designation above theirs.",
        art: "people",
        list: { path: "/employees", empty: "No staff yet. Add designations first, then people.", columns: [{ key: "code", label: "Code" }, { key: "name", label: "Name" }, { key: "email", label: "Email" }, { key: "joinDate", label: "Joined", type: "date" }, { key: "status", label: "Status", type: "status" }], filters: [{ key: "search", label: "Search" }] },
        create: {
          label: "Add a person",
          path: "/employees",
          fields: [
            { key: "name", label: "Name", required: true },
            { key: "email", label: "Email", type: "email", hint: "Their sign-in name, used for approvals" },
            { key: "phone", label: "Phone" },
            { key: "departmentId", label: "Department", type: "lookup", lookup: { path: "/employees/departments", label: "{name}" } },
            { key: "designationId", label: "Designation", type: "lookup", lookup: { path: "/employees/designations", label: "{name}" } },
            { key: "joinDate", label: "Joined on", type: "date", default: today },
            { key: "pan", label: "PAN", hint: "Private: shown masked to most people" },
          ],
        },
        detail: "/employees/{id}",
        name: "{code} {name}",
        steps: [{ key: "active", label: "Active" }, { key: "on_notice", label: "On notice" }, { key: "exited", label: "Exited" }],
        actions: [
          { label: "Resigned", path: "/employees/{id}/status", body: { status: "on_notice" }, fields: [{ key: "exitDate", label: "Last day", type: "date" }], when: { status: ["active"] }, variant: "secondary" },
          { label: "Exit", path: "/employees/{id}/status", body: { status: "exited" }, fields: [{ key: "exitDate", label: "Last day", type: "date", default: today }], when: { status: ["active", "on_notice"] }, variant: "danger", note: "Their reportees move to their manager." },
          st("Stays", "/employees/{id}/status", "active", ["on_notice"]),
          st("Rejoins", "/employees/{id}/status", "active", ["exited"]),
        ],
      },
      { key: "designations", title: "Designations", intro: "Roles in a tree: Cook reports to Head chef. It decides each person's default manager.", art: "people", list: { path: "/employees/designations", empty: "No designations yet." }, create: { label: "Add a designation", path: "/employees/designations", fields: [{ key: "name", label: "Name", required: true }, { key: "reportsTo", label: "Reports to", type: "lookup", lookup: { path: "/employees/designations", label: "{name}" } }] } },
      { key: "departments", title: "Departments", intro: "Teams people belong to.", art: "people", list: { path: "/employees/departments", empty: "No departments yet." }, create: { label: "Add a department", path: "/employees/departments", fields: [{ key: "name", label: "Name", required: true }] } },
      { key: "chart", title: "Org chart", intro: "Who reports to whom, from the top.", art: "people", report: { path: "/employees/org-chart", params: [] } },
    ],
  },
  {
    module: "approvals",
    views: [
      {
        key: "inbox",
        title: "Waiting for me",
        intro: "Requests at your step. Switch person at the top to act as the manager or the owner.",
        art: "inbox",
        list: { path: "/approvals/inbox", empty: "Nothing is waiting for you." },
        name: "{ref} {title}",
        actions: [
          { label: "Approve", path: "/approvals/{id}/approve", fields: [{ key: "note", label: "Note" }], when: { status: ["pending"] }, stamp: "APPROVED" },
          { label: "Reject", path: "/approvals/{id}/reject", fields: [{ key: "note", label: "Why?", required: true }], when: { status: ["pending"] }, variant: "danger", stamp: "REJECTED" },
        ],
      },
      {
        key: "all",
        title: "All requests",
        intro: "Every request and where it is.",
        art: "inbox",
        list: { path: "/approvals", empty: "No requests yet.", columns: [{ key: "ref", label: "Record" }, { key: "title", label: "What" }, { key: "amount", label: "Amount", type: "money" }, { key: "requester", label: "Asked by" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Ask for approval", path: "/approvals", fields: [{ key: "entity", label: "Kind of record", required: true, default: "purchase-order" }, { key: "entityId", label: "Record id", required: true, default: "po-1" }, { key: "ref", label: "Record number", required: true, default: "PO-0001" }, { key: "title", label: "What", required: true, default: "Coffee beans" }, { key: "amount", label: "Amount", type: "money", default: 80000 }] },
        detail: "/approvals/{id}",
        name: "{ref} {title}",
        steps: [{ key: "pending", label: "Waiting" }, { key: "approved", label: "Approved" }],
        actions: [
          { label: "Approve", path: "/approvals/{id}/approve", fields: [{ key: "note", label: "Note" }], when: { status: ["pending"] }, stamp: "APPROVED" },
          { label: "Reject", path: "/approvals/{id}/reject", fields: [{ key: "note", label: "Why?", required: true }], when: { status: ["pending"] }, variant: "danger", stamp: "REJECTED" },
          { label: "Withdraw", path: "/approvals/{id}/withdraw", when: { status: ["pending"] }, variant: "secondary" },
        ],
      },
      {
        key: "rules",
        title: "Rules",
        intro: "Who approves what, from which amount. The highest rule an amount reaches is used.",
        art: "shield",
        list: { path: "/approvals/rules", empty: "No rules: everything is approved at once.", columns: [{ key: "entity", label: "Kind of record" }, { key: "minAmount", label: "From", type: "money" }, { key: "steps", label: "Steps", type: "count" }] },
        create: { label: "Set a rule", method: "PUT", path: "/approvals/rules", fields: [{ key: "entity", label: "Kind of record", required: true, default: "purchase-order" }, { key: "minAmount", label: "From amount", type: "money", default: 0 }, { key: "steps", label: "Steps, in order", type: "lines", wide: true, required: true, fields: [{ key: "type", label: "Who", type: "select", options: ["role", "person", "manager"], default: "role" }, { key: "role", label: "Role", hint: "for role", default: "accounts" }, { key: "person", label: "Person", hint: "for person" }, { key: "label", label: "Shown as" }] }] },
        actions: [{ label: "Delete rule", method: "DELETE", path: "/approvals/rules/{id}", variant: "danger", closes: true }],
      },
    ],
  },
  {
    module: "accounting",
    views: [
      {
        key: "journals",
        title: "Journals",
        intro: "Entries in the books. Debits must equal credits. Posted entries are reversed, never edited.",
        art: "ledger",
        list: { path: "/accounting/journals", empty: "No entries yet. Set up the chart of accounts first (Accounts tab).", columns: [{ key: "number", label: "Number" }, { key: "date", label: "Date", type: "date" }, { key: "narration", label: "For" }, { key: "total", label: "Amount", type: "money" }, { key: "source", label: "From" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Write a journal", path: "/accounting/journals", fields: [{ key: "date", label: "Date", type: "date", default: today }, { key: "narration", label: "What is it for?", required: true, wide: true }, { key: "lines", label: "Lines", type: "lines", wide: true, required: true, default: [{}, {}], fields: [lk.account(), { key: "debit", label: "Debit", type: "money" }, { key: "credit", label: "Credit", type: "money" }] }, { key: "post", label: "Post it straight away", type: "checkbox" }] },
        detail: "/accounting/journals/{id}",
        name: "{number}",
        steps: [{ key: "draft", label: "Draft" }, { key: "posted", label: "Posted" }],
        actions: [
          { label: "Post", path: "/accounting/journals/{id}/post", when: { status: ["draft"] }, stamp: "POSTED" },
          { label: "Delete draft", method: "DELETE", path: "/accounting/journals/{id}", when: { status: ["draft"] }, variant: "danger", closes: true },
          { label: "Reverse", path: "/accounting/journals/{id}/reverse", fields: [{ key: "reason", label: "Why?" }], when: { status: ["posted"] }, variant: "danger", stamp: "REVERSED" },
        ],
      },
      {
        key: "accounts",
        title: "Accounts",
        intro: "The chart of accounts. Start with the standard Indian chart, then add your own.",
        art: "ledger",
        list: { path: "/accounting/accounts", empty: "No accounts yet: press “Add the standard chart”.", columns: [{ key: "code", label: "Code" }, { key: "name", label: "Name" }, { key: "type", label: "Type" }, { key: "key", label: "Used for" }, { key: "active", label: "Active", type: "bool" }] },
        create: { label: "Add an account", path: "/accounting/accounts", fields: [{ key: "code", label: "Code", required: true }, { key: "name", label: "Name", required: true }, { key: "type", label: "Type", type: "select", options: ["asset", "liability", "equity", "income", "expense"], required: true }] },
        actions: [{ label: "Add the standard chart", path: "/accounting/accounts/standard", variant: "secondary" }],
      },
      { key: "ledger", title: "Ledger", intro: "One account's entries with a running balance.", art: "ledger", report: { path: "/accounting/accounts/{account}/ledger", params: [lk.account(), { key: "from", label: "From", type: "date" }, { key: "to", label: "To", type: "date" }] } },
      { key: "tb", title: "Trial balance", intro: "Every account's balance; the two columns must match.", art: "ledger", report: { path: "/accounting/reports/trial-balance", params: [{ key: "asOf", label: "On", type: "date", default: today }] } },
      { key: "pl", title: "Profit and loss", intro: "Income less expenses between two dates.", art: "ledger", report: { path: "/accounting/reports/profit-and-loss", params: [{ key: "from", label: "From", type: "date", required: true, default: `${new Date().getFullYear()}-04-01` }, { key: "to", label: "To", type: "date", required: true, default: today }] } },
      { key: "bs", title: "Balance sheet", intro: "What the business owns and owes on a day.", art: "ledger", report: { path: "/accounting/reports/balance-sheet", params: [{ key: "asOf", label: "On", type: "date", default: today }] } },
      { key: "lock", title: "Lock date", intro: "Close the books up to a date so nothing is posted into it.", art: "shield", report: { path: "/accounting/lock-date", params: [] }, create: { label: "Set the lock date", method: "PUT", path: "/accounting/lock-date", fields: [{ key: "lockDate", label: "Closed up to", type: "date", hint: "Leave empty to open everything" }] } },
    ],
  },
  {
    module: "warehouse",
    views: [
      {
        key: "stock",
        title: "Stock by bin",
        intro: "Which shelf and which batch, earliest expiry first.",
        art: "box",
        list: { path: "/warehouse/stock", rowKey: "binId", empty: "Nothing on the shelves yet. Add bins, then put stock away.", columns: [{ key: "warehouse", label: "Warehouse" }, { key: "bin", label: "Bin" }, { key: "itemName", label: "Item" }, { key: "batch", label: "Batch" }, { key: "expiry", label: "Expires", type: "date" }, { key: "quantity", label: "Qty", type: "number" }] },
        create: { label: "Put stock away", path: "/warehouse/putaway", fields: [{ key: "binId", label: "Bin", type: "lookup", required: true, lookup: { path: "/warehouse/bins", label: "{warehouse} · {code}" } }, { key: "itemId", label: "Item code", required: true, default: "milk" }, { key: "itemName", label: "Item name", required: true, default: "Milk powder 1kg" }, { key: "batch", label: "Batch" }, { key: "expiry", label: "Expires on", type: "date" }, { key: "quantity", label: "Quantity", type: "number", required: true }] },
      },
      { key: "bins", title: "Bins", intro: "Racks and shelves in each warehouse.", art: "box", list: { path: "/warehouse/bins", empty: "No bins yet." }, create: { label: "Add a bin", path: "/warehouse/bins", fields: [{ key: "warehouse", label: "Warehouse", required: true, default: "Main" }, { key: "code", label: "Bin code", required: true, hint: "e.g. A-01-02" }, { key: "zone", label: "Zone", hint: "Dry, cold…" }] } },
      { key: "move", title: "Move", intro: "Shift stock between bins in the same warehouse.", art: "box", create: { label: "Move stock", path: "/warehouse/move", fields: [{ key: "fromBinId", label: "From bin", type: "lookup", required: true, lookup: { path: "/warehouse/bins", label: "{warehouse} · {code}" } }, { key: "toBinId", label: "To bin", type: "lookup", required: true, lookup: { path: "/warehouse/bins", label: "{warehouse} · {code}" } }, { key: "itemId", label: "Item code", required: true, default: "milk" }, { key: "batch", label: "Batch" }, { key: "quantity", label: "Quantity", type: "number", required: true }] }, list: { path: "/warehouse/moves", empty: "No moves yet.", rowKey: "at" } },
      { key: "expiring", title: "Expiring", intro: "Batches expiring in the next days. Expired ones are marked.", art: "calendar", report: { path: "/warehouse/expiring", params: [{ key: "days", label: "Within days", type: "number", default: 30 }] } },
      {
        key: "picks",
        title: "Pick lists",
        intro: "Lists for orders: earliest expiry first, never expired stock.",
        art: "box",
        list: { path: "/warehouse/picks", empty: "No pick lists yet.", columns: [{ key: "number", label: "Number" }, { key: "ref", label: "For" }, { key: "warehouse", label: "Warehouse" }, { key: "lines", label: "Items", type: "count" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Make a pick list", path: "/warehouse/picks", fields: [{ key: "warehouse", label: "Warehouse", required: true, default: "Main" }, { key: "ref", label: "For order" }, { key: "lines", label: "Items", type: "lines", wide: true, required: true, fields: [{ key: "itemId", label: "Item code", required: true, default: "milk" }, { key: "quantity", label: "Qty", type: "number", required: true }] }] },
        detail: "/warehouse/picks/{id}",
        name: "{number}",
        steps: [{ key: "open", label: "Open" }, { key: "picked", label: "Picked" }],
        actions: [
          { label: "Picked", path: "/warehouse/picks/{id}/confirm", when: { status: ["open"] }, stamp: "PICKED" },
          { label: "Cancel", path: "/warehouse/picks/{id}/cancel", when: { status: ["open"] }, variant: "danger" },
        ],
      },
    ],
  },
  {
    module: "compliance",
    views: [
      {
        key: "calendar",
        title: "Due dates",
        intro: "Returns and payments due. Mark one filed with its acknowledgement number.",
        art: "calendar",
        list: { path: "/compliance/calendar", rowKey: "dueDate", empty: "No due dates. Add the Indian ones from the Filings tab.", filters: [{ key: "status", label: "Show", type: "select", options: ["overdue", "due_soon", "upcoming", "filed", "filed_late"] }], columns: [{ key: "dueDate", label: "Due", type: "date" }, { key: "title", label: "Filing" }, { key: "law", label: "Law" }, { key: "status", label: "Status", type: "status" }, { key: "reference", label: "Acknowledgement" }] },
        name: "{title} · {dueDate}",
        actions: [
          { label: "Mark filed", path: "/compliance/filings", body: { obligationId: "{obligationId}", dueDate: "{dueDate}" }, fields: [{ key: "filedOn", label: "Filed on", type: "date", default: today }, { key: "reference", label: "Acknowledgement number" }], when: { status: ["overdue", "due_soon", "upcoming"] }, stamp: "FILED" },
          { label: "Not filed after all", method: "DELETE", path: "/compliance/filings?obligationId={obligationId}&dueDate={dueDate}", when: { status: ["filed", "filed_late"] }, variant: "danger" },
        ],
      },
      { key: "filings", title: "Filings", intro: "What must be filed and when. Add the common Indian ones in one go.", art: "calendar", list: { path: "/compliance/obligations", empty: "Nothing on the calendar yet.", columns: [{ key: "title", label: "Filing" }, { key: "law", label: "Law" }, { key: "day", label: "Day", type: "number" }, { key: "months", label: "Months", type: "text" }, { key: "active", label: "On", type: "bool" }] }, create: { label: "Add a filing", path: "/compliance/obligations", fields: [{ key: "title", label: "Name", required: true }, { key: "law", label: "Law" }, { key: "day", label: "Due on day", type: "number", required: true }, { key: "months", label: "Months", type: "list", hint: "Numbers 1–12, comma-separated. Empty means every month." }] }, actions: [{ label: "Add the Indian due dates", path: "/compliance/obligations/india", variant: "secondary" }] },
      {
        key: "risks",
        title: "Risks",
        intro: "What could go wrong, scored likelihood × impact. Write a plan before treating or closing one.",
        art: "shield",
        list: { path: "/compliance/risks", empty: "No risks written down yet.", columns: [{ key: "title", label: "Risk" }, { key: "owner", label: "Owner" }, { key: "score", label: "Score", type: "number" }, { key: "level", label: "Level", type: "status" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Add a risk", path: "/compliance/risks", fields: [{ key: "title", label: "What could go wrong?", required: true, wide: true }, { key: "category", label: "Category" }, { key: "owner", label: "Owner" }, { key: "likelihood", label: "Likelihood (1–5)", type: "number", required: true, default: 3 }, { key: "impact", label: "Impact (1–5)", type: "number", required: true, default: 3 }, { key: "plan", label: "Plan", type: "textarea", wide: true }] },
        detail: "/compliance/risks/{id}",
        name: "{title}",
        steps: [{ key: "open", label: "Open" }, { key: "treating", label: "Treating" }, { key: "closed", label: "Closed" }],
        actions: [
          { label: "Edit", method: "PUT", path: "/compliance/risks/{id}", prefill: true, fields: [{ key: "title", label: "Risk", required: true }, { key: "likelihood", label: "Likelihood (1–5)", type: "number", required: true }, { key: "impact", label: "Impact (1–5)", type: "number", required: true }, { key: "plan", label: "Plan", type: "textarea" }], variant: "secondary" },
          st("Start treating", "/compliance/risks/{id}/status", "treating", ["open"]),
          st("Close", "/compliance/risks/{id}/status", "closed", ["open", "treating"], { stamp: "CLOSED" }),
          st("Re-open", "/compliance/risks/{id}/status", "open", ["treating", "closed"], { variant: "secondary" }),
        ],
      },
      { key: "heat", title: "Heat map", intro: "Open risks by likelihood and impact.", art: "shield", report: { path: "/compliance/risks/heat-map", params: [] } },
    ],
  },
  {
    module: "payroll",
    views: [
      {
        key: "runs",
        title: "Salary runs",
        intro: "Work out a month's salaries, check the payslips, approve and mark paid.",
        art: "receipt",
        list: { path: "/payroll/runs", empty: "No salary runs yet. Give people a salary structure first.", columns: [{ key: "month", label: "Month" }, { key: "employees", label: "People", type: "number" }, { key: "gross", label: "Gross", type: "money" }, { key: "net", label: "Take-home", type: "money" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Run a month", path: "/payroll/runs", fields: [{ key: "month", label: "Month", type: "month", required: true }] },
        detail: "/payroll/runs/{id}",
        name: "Salaries for {month}",
        steps: [{ key: "draft", label: "Draft" }, { key: "approved", label: "Approved" }, { key: "paid", label: "Paid" }],
        actions: [
          { label: "Recalculate", path: "/payroll/runs/{id}/recalculate", when: { status: ["draft"] }, variant: "secondary" },
          st("Approve", "/payroll/runs/{id}/status", "approved", ["draft"], { stamp: "APPROVED", note: "Posts the salary journal to accounting and closes the month's attendance." }),
          { label: "Mark paid", path: "/payroll/runs/{id}/status", body: { status: "paid" }, fields: [{ key: "paidOn", label: "Paid on", type: "date", default: today }], when: { status: ["approved"] }, stamp: "PAID" },
          { label: "Throw away", method: "DELETE", path: "/payroll/runs/{id}", when: { status: ["draft"] }, variant: "danger", closes: true },
        ],
      },
      {
        key: "salaries",
        title: "Salaries",
        intro: "Each person's monthly salary. The preview shows a full month's deductions.",
        art: "people",
        list: { path: "/payroll/structures", rowKey: "employeeId", empty: "Nobody has a salary yet.", columns: [{ key: "employeeId", label: "Employee" }, { key: "basic", label: "Basic", type: "money" }, { key: "hra", label: "HRA", type: "money" }, { key: "special", label: "Special", type: "money" }, { key: "ptState", label: "PT state" }] },
        create: { label: "Set a salary", method: "PUT", path: "/payroll/structures", fields: [lk.employee(), { key: "basic", label: "Basic", type: "money", required: true }, { key: "hra", label: "HRA", type: "money" }, { key: "special", label: "Special allowance", type: "money" }, { key: "pf", label: "PF applies", type: "checkbox", default: true }, { key: "esi", label: "ESI applies", type: "checkbox", default: true }, { key: "ptState", label: "Professional tax state", type: "select", options: ["KA", "MH", "WB"] }, { key: "tds", label: "TDS each month", type: "money" }] },
      },
      {
        key: "leave",
        title: "Leave",
        intro: "Leave requests. Paid leave can't go past what is left this year (April to March).",
        art: "calendar",
        list: { path: "/payroll/leaves", empty: "No leave requests.", columns: [{ key: "employeeId", label: "Employee" }, { key: "fromDate", label: "From", type: "date" }, { key: "toDate", label: "To", type: "date" }, { key: "days", label: "Days", type: "number" }, { key: "status", label: "Status", type: "status" }] },
        create: { label: "Ask for leave", path: "/payroll/leaves", fields: [lk.employee(), { key: "leaveTypeId", label: "Leave type", type: "lookup", required: true, lookup: { path: "/payroll/leave-types", label: "{code} {name}" } }, { key: "fromDate", label: "From", type: "date", required: true }, { key: "toDate", label: "To", type: "date", required: true }, { key: "halfDay", label: "Half day", type: "checkbox" }, { key: "reason", label: "Reason" }] },
        name: "Leave {fromDate} to {toDate}",
        actions: [
          st("Approve", "/payroll/leaves/{id}/status", "approved", ["pending"], { stamp: "APPROVED" }),
          st("Reject", "/payroll/leaves/{id}/status", "rejected", ["pending"], { variant: "danger" }),
          st("Cancel", "/payroll/leaves/{id}/status", "cancelled", ["pending", "approved"], { variant: "secondary" }),
        ],
      },
      { key: "types", title: "Leave types", intro: "Kinds of leave and how many days a year.", art: "calendar", list: { path: "/payroll/leave-types", empty: "No leave types yet." }, create: { label: "Add a leave type", path: "/payroll/leave-types", fields: [{ key: "code", label: "Code", required: true, hint: "CL, SL, EL…" }, { key: "name", label: "Name", required: true }, { key: "daysPerYear", label: "Days a year", type: "number", required: true }, { key: "paid", label: "Paid", type: "checkbox", default: true }] } },
      { key: "attendance", title: "Attendance", intro: "Mark a day. Absences and half days are loss of pay.", art: "calendar", create: { label: "Mark attendance", path: "/payroll/attendance", fields: [{ key: "marks", label: "Days", type: "lines", wide: true, required: true, fields: [lk.employee(), { key: "date", label: "Date", type: "date", required: true, default: today }, { key: "mark", label: "Mark", type: "select", options: ["present", "absent", "half_day", "leave", "holiday", "week_off"], default: "present" }] }] }, report: { path: "/payroll/attendance", params: [{ key: "month", label: "Month", type: "month", required: true }] } },
      { key: "balance", title: "Leave balance", intro: "Leave used and left for one person this year.", art: "calendar", report: { path: "/payroll/balances/{employeeId}", params: [lk.employee()] } },
    ],
  },
];

export const screenFor = (module: string) => SCREENS.find((s) => s.module === module) ?? null;
