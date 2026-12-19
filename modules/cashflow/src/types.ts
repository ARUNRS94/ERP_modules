export type Kind = "income" | "expense";
export type View = "week" | "month";

/** Dates are ISO strings (YYYY-MM-DD); amounts are decimals in the workspace currency. */
export interface Period {
  from: string;
  to: string;
}

export interface Settings {
  currency: string;
  /** 0 = Sunday, 1 = Monday ... */
  weekStart: number;
  /** 1 = January, 4 = April ... */
  yearStartMonth: number;
  openingBalance: number;
  openingDate: string;
  /** The balance people want to stay above. */
  minimumBalance: number;
}

export interface ReportItem {
  id: string;
  name: string;
  archived: boolean;
  planned: number[];
  actual: number[];
  /** The part of `planned` that is commitments, which are changed one by one rather than here. */
  committed: number[];
}

export interface ReportCategory {
  id: string;
  name: string;
  kind: Kind;
  archived: boolean;
  items: ReportItem[];
}

export interface IncomeSource {
  source: string;
  label: string;
  itemId: string;
  counted: boolean;
}

export interface Report {
  client: { id: string; name: string; archived: boolean };
  view: View;
  periods: Period[];
  categories: ReportCategory[];
  /** Closing balance per period; null before the opening date. */
  closing: ({ amount: number; projected: boolean } | null)[];
  balanceToday: number;
  /** The next 12 months, whichever periods are on screen. */
  outlook: {
    /** The week with the lowest projected closing balance. */
    lowest: Period & { amount: number };
    /** The first week projected to close below the minimum balance. */
    firstBelow: (Period & { amount: number }) | null;
  };
  settings: Settings;
  sources: IncomeSource[];
  /** True when the host app registered sources that can be pulled. */
  canSync: boolean;
  readOnly: boolean;
}

export interface Entry {
  id: string;
  itemId: string;
  date: string;
  amount: number;
  note: string;
  source: string | null;
  counted: boolean;
}

export interface EntryInput {
  itemId: string;
  date: string;
  amount: number;
  note: string;
}

export interface EntryList {
  /** Newest first, up to the requested limit. */
  entries: Entry[];
  /** How many match in total. */
  count: number;
  income: number;
  expense: number;
}

/** Which period a plan sits in: the week or month that starts on `start`. */
export interface PeriodRef {
  view: View;
  start: string;
}

export interface AuditEvent {
  id: number;
  /** ISO timestamp. */
  at: string;
  /** Who did it, if the host app says so. */
  actor: string | null;
  /** For example "plan.move" or "entry.delete". */
  action: string;
  itemId: string | null;
  details: Record<string, any>;
}

export interface AuditPage {
  events: AuditEvent[];
  /** True if there are older events. Ask again with `before` set to the last id. */
  more: boolean;
}

export interface PlanVersion {
  version: number;
  event: AuditEvent;
  /** The item's whole plan at this version, per month (YYYY-MM). */
  months: Record<string, number>;
  /** The same, per date. */
  dates: Record<string, number>;
}

export interface Commitment {
  id: string;
  itemId: string;
  /** Such as "PO 123" or "INV-2041". */
  reference: string;
  /** Who pays or gets paid. */
  party: string;
  amount: number;
  /** When it was first planned for. Never changes. */
  originalDate: string;
  /** When it is planned for now. */
  dueDate: string;
  cancelled: boolean;
  note: string;
  paid: number;
  /** Date of the latest payment, if any. */
  paidDate: string | null;
  /** How many times the due date has changed. */
  moves: number;
}

export interface CommitmentHistory {
  moves: { at: string; actor: string | null; from: string; to: string; reason: string }[];
  payments: Entry[];
}

export type ClientStatus = "attention" | "watch" | "ok";

export interface ClientSummary {
  id: string;
  name: string;
  archived: boolean;
  currency: string;
  /** Null while the figures are being worked out. */
  figures: {
    balanceToday: number;
    minimumBalance: number;
    month: { incomePlanned: number; incomeActual: number; expensePlanned: number; expenseActual: number };
    lowest: Period & { amount: number };
    firstBelow: (Period & { amount: number }) | null;
    overdue: { count: number; amount: number };
    /** Commitments whose due date was pushed later this month. */
    pushed: number;
    lastChange: string | null;
    status: ClientStatus;
  } | null;
}

export interface ClientList {
  clients: ClientSummary[];
  /** How many still need their figures worked out. Ask again to continue. */
  pending: number;
}

/** An invoice, payment, order... from a host app, to be counted as income. */
export interface IncomeRecord {
  /** What kind of record this is, e.g. "invoice" or "payment". */
  source: string;
  /** The record's id in the host app. Sending it again updates the same entry. */
  externalId: string;
  date: string;
  amount: number;
  description?: string;
  /** If given, must match the workspace currency. */
  currency?: string;
  /** "void" removes the entry (cancelled invoice, reversed payment). */
  status?: "active" | "void";
}
