import { z } from "zod";
import {
  assertTransition,
  audit,
  conflict,
  defineTable,
  EPSILON,
  invalid,
  nextNumber,
  notFound,
  round2,
  route,
  today,
  toDb,
  zDate,
  zName,
  zOptDate,
  zOptText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/**
 * Double-entry books: a chart of accounts, journals whose debits equal their credits, a ledger per
 * account, trial balance, profit & loss and balance sheet. Other modules post through `poster()`
 * (an invoice posts receivable / sales / GST output) and never write these tables themselves.
 * Posted journals are never edited: a mistake is undone by a reversing journal. A lock date stops
 * anyone posting into a closed period.
 */
export const ACCOUNT_TYPES = ["asset", "liability", "equity", "income", "expense"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const JOURNAL_STATES = ["draft", "posted", "reversed"] as const;
export type JournalStatus = (typeof JOURNAL_STATES)[number];
export const JOURNAL_FLOW: StatusMachine<JournalStatus> = { draft: ["posted"], posted: ["reversed"], reversed: [] };

/** Debit-side types grow with debits; the rest with credits. */
const DEBIT_NATURE: readonly AccountType[] = ["asset", "expense"];

export interface Account {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  type: AccountType;
  /** A fixed role other modules post to, e.g. "receivables" or "gst_output". */
  key: string | null;
  active: boolean;
}

export interface JournalLine {
  accountId: string;
  account?: string;
  debit: number;
  credit: number;
  note: string | null;
}

export interface Journal {
  id: string;
  workspaceId: string;
  number: string;
  date: string;
  narration: string;
  status: JournalStatus;
  source: string;
  sourceRef: string | null;
  reversalOf: string | null;
  total: number;
  lines: JournalLine[];
  postedBy: string | null;
  createdAt: string;
}

const accounts = defineTable<Account>("gl_accounts", { id: "text", workspaceId: "text", code: "text", name: "text", type: "text", key: "text", active: "bool" });
const journals = defineTable<Omit<Journal, "lines">>("gl_journals", {
  id: "text",
  workspaceId: "text",
  number: "text",
  date: "date",
  narration: "text",
  status: "text",
  source: "text",
  sourceRef: "text",
  reversalOf: "text",
  total: "num",
  postedBy: "text",
  createdAt: "time",
});

export const manifest: ModuleManifest = {
  name: "accounting",
  dependsOn: ["core"],
  permissions: {
    "accounting.view": "See the books and reports",
    "accounting.post": "Write and post journals",
    "accounting.manage": "Change the chart of accounts and the lock date",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table gl_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  name text not null,
  type text not null check (type in ('asset','liability','equity','income','expense')),
  key text,
  active boolean not null default true,
  unique (workspace_id, code)
);
create unique index gl_accounts_key_idx on gl_accounts (workspace_id, key) where key is not null;

create table gl_journals (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  number text not null,
  date date not null,
  narration text not null,
  status text not null default 'draft',
  source text not null default 'manual',
  source_ref text,
  reversal_of uuid references gl_journals(id),
  total numeric(14,2) not null default 0,
  posted_by text,
  created_at timestamptz not null default now(),
  unique (workspace_id, number)
);
create index gl_journals_date_idx on gl_journals (workspace_id, date);

create table gl_lines (
  id bigserial primary key,
  journal_id uuid not null references gl_journals(id) on delete cascade,
  account_id uuid not null references gl_accounts(id),
  debit numeric(14,2) not null default 0 check (debit >= 0),
  credit numeric(14,2) not null default 0 check (credit >= 0),
  note text
);
create index gl_lines_account_idx on gl_lines (account_id);

create table gl_settings (
  workspace_id text primary key,
  lock_date date
);
`,
    },
  ],
};

/** A starting chart for an Indian small business, with the keys other modules post to. */
export const STANDARD_CHART: { code: string; name: string; type: AccountType; key?: string }[] = [
  { code: "1000", name: "Cash in hand", type: "asset", key: "cash" },
  { code: "1010", name: "Bank account", type: "asset", key: "bank" },
  { code: "1100", name: "Customers (receivables)", type: "asset", key: "receivables" },
  { code: "1200", name: "Stock", type: "asset", key: "inventory" },
  { code: "1300", name: "GST input credit", type: "asset", key: "gst_input" },
  { code: "1310", name: "TDS receivable", type: "asset", key: "tds_receivable" },
  { code: "1500", name: "Equipment", type: "asset" },
  { code: "2000", name: "Suppliers (payables)", type: "liability", key: "payables" },
  { code: "2100", name: "GST payable", type: "liability", key: "gst_output" },
  { code: "2110", name: "TDS payable", type: "liability", key: "tds_payable" },
  { code: "2200", name: "Salaries payable", type: "liability", key: "salaries_payable" },
  { code: "2210", name: "PF and ESI payable", type: "liability", key: "statutory_payable" },
  { code: "3000", name: "Owner's capital", type: "equity", key: "capital" },
  { code: "3100", name: "Retained earnings", type: "equity", key: "retained" },
  { code: "4000", name: "Sales", type: "income", key: "sales" },
  { code: "4100", name: "Other income", type: "income" },
  { code: "5000", name: "Purchases", type: "expense", key: "purchases" },
  { code: "5100", name: "Salaries", type: "expense", key: "salaries" },
  { code: "5200", name: "Rent", type: "expense" },
  { code: "5300", name: "Electricity", type: "expense" },
  { code: "5900", name: "Rounding off", type: "expense", key: "round_off" },
];

const zAccount = z.object({
  id: z.uuid().optional(),
  code: z.string().trim().regex(/^[0-9A-Za-z.-]{1,12}$/, "Use a short code such as 5200."),
  name: zName(120),
  type: z.enum(ACCOUNT_TYPES, "Pick asset, liability, equity, income or expense."),
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/).nullish(),
  active: z.boolean().default(true),
});

const zLine = z.object({
  /** An account id, code or key. */
  account: z.string().trim().min(1, "Pick an account."),
  debit: z.number().min(0, "Use 0 or more.").max(1e12).default(0),
  credit: z.number().min(0, "Use 0 or more.").max(1e12).default(0),
  note: zOptText(200),
});
export const zJournal = z.object({
  date: zOptDate,
  narration: z.string().trim().min(1, "Say what this entry is for.").max(300),
  lines: z.array(zLine).min(2, "A journal needs at least two lines."),
});
export type JournalInput = z.input<typeof zJournal>;

export interface PostInput extends JournalInput {
  /** The module posting, e.g. "sales". */
  source: string;
  /** Its record number, e.g. "INV-0042". */
  sourceRef?: string | null;
}

export type Accounting = ReturnType<typeof createAccounting>;

export function createAccounting(options: { db: Pool | Db }) {
  const db = toDb(options.db);

  async function resolve(q: Queryable, ctx: Ctx, ref: string) {
    const { rows } = await q.query(
      `select ${accounts.cols("a")} from gl_accounts a where a.workspace_id = $1 and (a.code = $2 or a.key = $2 or a.id::text = $2) limit 1`,
      [ctx.workspaceId, ref],
    );
    const a = rows[0] ? accounts.map(rows[0]) : null;
    if (!a) throw invalid(`There is no account "${ref}". Set up the chart of accounts first.`, "lines");
    if (!a.active) throw invalid(`${a.name} is switched off.`, "lines");
    return a;
  }

  async function lockDate(q: Queryable, ctx: Ctx): Promise<string | null> {
    const { rows } = await q.query("select lock_date::text as d from gl_settings where workspace_id = $1", [ctx.workspaceId]);
    return rows[0]?.d ?? null;
  }
  async function assertOpen(q: Queryable, ctx: Ctx, date: string) {
    const lock = await lockDate(q, ctx);
    if (lock && date <= lock) throw conflict(`The books are closed up to ${lock}. Use a later date or ask an accountant to move the lock date.`);
  }

  /** Checks the lines and returns them resolved to accounts, with the total. */
  async function prepare(q: Queryable, ctx: Ctx, d: z.output<typeof zJournal>) {
    const lines: JournalLine[] = [];
    for (const [i, l] of d.lines.entries()) {
      const debit = round2(l.debit);
      const credit = round2(l.credit);
      if ((debit > 0) === (credit > 0)) throw invalid(`Line ${i + 1}: put an amount in debit or credit, not both.`, "lines");
      const a = await resolve(q, ctx, l.account);
      lines.push({ accountId: a.id, account: a.name, debit, credit, note: l.note });
    }
    const dr = round2(lines.reduce((s, l) => s + l.debit, 0));
    const cr = round2(lines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(dr - cr) > EPSILON) throw invalid(`Debits (${dr}) and credits (${cr}) must be equal. The difference is ${round2(dr - cr)}.`, "lines");
    return { lines, total: dr };
  }

  async function saveLines(q: Queryable, journalId: string, lines: JournalLine[]) {
    await q.query("delete from gl_lines where journal_id = $1", [journalId]);
    for (const l of lines) await q.query("insert into gl_lines (journal_id, account_id, debit, credit, note) values ($1, $2, $3, $4, $5)", [journalId, l.accountId, l.debit, l.credit, l.note]);
  }

  async function load(q: Queryable, ctx: Ctx, id: string, lock = false): Promise<Journal> {
    const j = z.uuid().safeParse(id).success ? await journals.one(q, { workspaceId: ctx.workspaceId, id }, { lock }) : null;
    if (!j) throw notFound("Journal");
    const { rows } = await q.query(
      `select l.account_id as "accountId", a.code || ' ' || a.name as account, l.debit::float8 as debit, l.credit::float8 as credit, l.note from gl_lines l join gl_accounts a on a.id = l.account_id where l.journal_id = $1 order by l.id`,
      [id],
    );
    return { ...j, lines: rows };
  }

  async function insert(q: Queryable, ctx: Ctx, d: z.output<typeof zJournal>, status: JournalStatus, source: string, sourceRef: string | null, reversalOf: string | null = null) {
    const date = d.date ?? today(ctx);
    if (status === "posted") await assertOpen(q, ctx, date);
    const { lines, total } = await prepare(q, ctx, d);
    const number = await nextNumber(q, ctx, "accounting.journal", "JV-{fy}-{seq:4}", date);
    const j = await journals.insert(q, { workspaceId: ctx.workspaceId, number, date, narration: d.narration, status, source, sourceRef, reversalOf, total, postedBy: status === "posted" ? (ctx.actor ?? null) : null });
    await saveLines(q, j.id, lines);
    await audit(q, ctx, { module: "accounting", entity: "journal", entityId: j.id, ref: number, action: status === "posted" ? "post" : "create", details: { total, source, sourceRef } });
    return load(q, ctx, j.id);
  }

  /** Balances per account up to a date (or between dates), signed so the account's natural side is positive. */
  async function balances(ctx: Ctx, to: string, from?: string) {
    const { rows } = await db.query(
      `select a.id, a.code, a.name, a.type, coalesce(sum(l.debit), 0)::float8 as debit, coalesce(sum(l.credit), 0)::float8 as credit
       from gl_accounts a
       left join gl_lines l on l.account_id = a.id
         and exists (select 1 from gl_journals j where j.id = l.journal_id and j.status <> 'draft' and j.date <= $2 and ($3::date is null or j.date >= $3))
       where a.workspace_id = $1 group by a.id order by a.code`,
      [ctx.workspaceId, to, from ?? null],
    );
    return rows.map((r: { id: string; code: string; name: string; type: AccountType; debit: number; credit: number }) => ({
      ...r,
      balance: round2(DEBIT_NATURE.includes(r.type) ? r.debit - r.credit : r.credit - r.debit),
    }));
  }

  const service = {
    async accounts(ctx: Ctx) {
      return accounts.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "code" });
    },

    /** Adds the standard chart's accounts that are missing (by code or key); safe to run again. */
    async setupChart(ctx: Ctx) {
      return db.tx(async (q) => {
        const have = await accounts.find(q, { workspaceId: ctx.workspaceId });
        const codes = new Set(have.map((a) => a.code));
        const keys = new Set(have.map((a) => a.key).filter(Boolean));
        const missing = STANDARD_CHART.filter((a) => !codes.has(a.code) && !(a.key && keys.has(a.key)));
        for (const a of missing) await accounts.insert(q, { workspaceId: ctx.workspaceId, ...a, key: a.key ?? null, active: true });
        if (missing.length) await audit(q, ctx, { module: "accounting", entity: "chart", action: "create", details: { accounts: missing.length } });
        return accounts.find(q, { workspaceId: ctx.workspaceId }, { orderBy: "code" });
      });
    },

    async saveAccount(ctx: Ctx, input: z.input<typeof zAccount>) {
      const d = zAccount.parse(input);
      return db.tx(async (q) => {
        const same = await accounts.one(q, { workspaceId: ctx.workspaceId, code: d.code });
        if (same && same.id !== d.id) throw conflict(`Account ${d.code} already exists (${same.name}).`);
        if (d.id) {
          const before = await accounts.one(q, { workspaceId: ctx.workspaceId, id: d.id }, { lock: true });
          if (!before) throw notFound("Account");
          if (before.type !== d.type) {
            const { rows } = await q.query("select 1 from gl_lines where account_id = $1 limit 1", [d.id]);
            if (rows.length) throw conflict(`${before.name} already has entries, so its type can't change. Make a new account instead.`);
          }
          const [a] = await accounts.update(q, { id: d.id }, { code: d.code, name: d.name, type: d.type, key: d.key ?? before.key, active: d.active });
          await audit(q, ctx, { module: "accounting", entity: "account", entityId: d.id, ref: d.code, action: "update" });
          return a!;
        }
        const a = await accounts.insert(q, { workspaceId: ctx.workspaceId, code: d.code, name: d.name, type: d.type, key: d.key ?? null, active: d.active });
        await audit(q, ctx, { module: "accounting", entity: "account", entityId: a.id, ref: d.code, action: "create" });
        return a;
      });
    },

    async journals(ctx: Ctx, query: { status?: JournalStatus; from?: string; to?: string } = {}) {
      const { rows } = await db.query(
        `select ${journals.cols("j")} from gl_journals j where j.workspace_id = $1 and ($2::text is null or j.status = $2)
         and ($3::date is null or j.date >= $3) and ($4::date is null or j.date <= $4) order by j.date desc, j.number desc limit 500`,
        [ctx.workspaceId, query.status ?? null, query.from ?? null, query.to ?? null],
      );
      return rows.map(journals.map);
    },

    get: (ctx: Ctx, id: string) => load(db, ctx, id),

    /** Saves a manual journal as a draft (post it later) or posts it straight away. */
    async create(ctx: Ctx, input: JournalInput & { post?: boolean }) {
      const d = zJournal.parse(input);
      return db.tx((q) => insert(q, ctx, d, input.post ? "posted" : "draft", "manual", null));
    },

    async updateDraft(ctx: Ctx, id: string, input: JournalInput) {
      const d = zJournal.parse(input);
      return db.tx(async (q) => {
        const j = await load(q, ctx, id, true);
        if (j.status !== "draft") throw conflict(`${j.number} is ${j.status}; only drafts can be changed. Reverse it instead.`);
        const { lines, total } = await prepare(q, ctx, d);
        await journals.update(q, { id }, { date: d.date ?? j.date, narration: d.narration, total });
        await saveLines(q, id, lines);
        await audit(q, ctx, { module: "accounting", entity: "journal", entityId: id, ref: j.number, action: "update" });
        return load(q, ctx, id);
      });
    },

    async deleteDraft(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const j = await load(q, ctx, id, true);
        if (j.status !== "draft") throw conflict(`${j.number} is ${j.status}; posted journals stay. Reverse it instead.`);
        await journals.remove(q, { id });
        await audit(q, ctx, { module: "accounting", entity: "journal", entityId: id, ref: j.number, action: "delete" });
        return { removed: true };
      });
    },

    async post(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const j = await load(q, ctx, id, true);
        assertTransition(JOURNAL_FLOW, j.status, "posted", "journal");
        await assertOpen(q, ctx, j.date);
        await journals.update(q, { id }, { status: "posted", postedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "accounting", entity: "journal", entityId: id, ref: j.number, action: "post", details: { total: j.total } });
        return load(q, ctx, id);
      });
    },

    /** Undoes a posted journal with an opposite one, dated today unless a date is given. */
    async reverse(ctx: Ctx, id: string, input: { date?: string | null; reason?: string | null } = {}) {
      const date = zOptDate.parse(input.date);
      return db.tx(async (q) => {
        const j = await load(q, ctx, id, true);
        assertTransition(JOURNAL_FLOW, j.status, "reversed", "journal");
        const narration = `Reversal of ${j.number}${input.reason ? `: ${input.reason}` : ""}`.slice(0, 300);
        const back = await insert(q, ctx, { date, narration, lines: j.lines.map((l) => ({ account: l.accountId, debit: l.credit, credit: l.debit, note: l.note })) }, "posted", j.source, j.sourceRef, j.id);
        await journals.update(q, { id }, { status: "reversed" });
        await audit(q, ctx, { module: "accounting", entity: "journal", entityId: id, ref: j.number, action: "reverse", details: { by: back.number } });
        return back;
      });
    },

    /** An account's entries with a running balance; the opening balance is everything before `from`. */
    async ledger(ctx: Ctx, accountId: string, query: { from?: string; to?: string } = {}) {
      const account = await resolve(db, ctx, accountId);
      const to = query.to ?? today(ctx);
      const sign = DEBIT_NATURE.includes(account.type) ? 1 : -1;
      const { rows: o } = await db.query(
        `select coalesce(sum(l.debit - l.credit), 0)::float8 as n from gl_lines l join gl_journals j on j.id = l.journal_id where l.account_id = $1 and j.status <> 'draft' and $2::date is not null and j.date < $2`,
        [account.id, query.from ?? null],
      );
      let running = round2(sign * o[0].n);
      const opening = running;
      const { rows } = await db.query(
        `select j.id as "journalId", j.number, j.date::text as date, j.narration, l.debit::float8 as debit, l.credit::float8 as credit
         from gl_lines l join gl_journals j on j.id = l.journal_id
         where l.account_id = $1 and j.status <> 'draft' and j.date <= $2 and ($3::date is null or j.date >= $3) order by j.date, j.number, l.id`,
        [account.id, to, query.from ?? null],
      );
      const entries = rows.map((r: { debit: number; credit: number }) => ({ ...r, balance: (running = round2(running + sign * (r.debit - r.credit))) }));
      return { account, opening, entries, closing: running };
    },

    /** Every account's balance on a date; debits and credits must agree. */
    async trialBalance(ctx: Ctx, asOf?: string) {
      const rows = (await balances(ctx, asOf ?? today(ctx))).filter((r) => r.debit || r.credit);
      const lines = rows.map((r) => {
        const net = round2(r.debit - r.credit);
        return { code: r.code, name: r.name, type: r.type, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
      });
      const debit = round2(lines.reduce((s, l) => s + l.debit, 0));
      const credit = round2(lines.reduce((s, l) => s + l.credit, 0));
      return { asOf: asOf ?? today(ctx), lines, debit, credit, balanced: Math.abs(debit - credit) <= EPSILON };
    },

    async profitAndLoss(ctx: Ctx, query: { from: string; to: string }) {
      const from = zDate.parse(query.from);
      const to = zDate.parse(query.to);
      const rows = await balances(ctx, to, from);
      const pick = (t: AccountType) => rows.filter((r) => r.type === t && r.balance).map(({ code, name, balance }) => ({ code, name, amount: balance }));
      const income = pick("income");
      const expenses = pick("expense");
      const totalIncome = round2(income.reduce((s, r) => s + r.amount, 0));
      const totalExpenses = round2(expenses.reduce((s, r) => s + r.amount, 0));
      return { from, to, income, expenses, totalIncome, totalExpenses, profit: round2(totalIncome - totalExpenses) };
    },

    /** What the business owns and owes on a date. Profit not yet closed into equity shows as "Profit so far". */
    async balanceSheet(ctx: Ctx, asOf?: string) {
      const on = asOf ?? today(ctx);
      const rows = await balances(ctx, on);
      const pick = (t: AccountType) => rows.filter((r) => r.type === t && r.balance).map(({ code, name, balance }) => ({ code, name, amount: balance }));
      const profit = round2(rows.filter((r) => r.type === "income").reduce((s, r) => s + r.balance, 0) - rows.filter((r) => r.type === "expense").reduce((s, r) => s + r.balance, 0));
      const assets = pick("asset");
      const liabilities = pick("liability");
      const equity = [...pick("equity"), ...(profit ? [{ code: "", name: "Profit so far", amount: profit }] : [])];
      const total = (l: { amount: number }[]) => round2(l.reduce((s, r) => s + r.amount, 0));
      const totalAssets = total(assets);
      const totalClaims = round2(total(liabilities) + total(equity));
      return { asOf: on, assets, liabilities, equity, totalAssets, totalLiabilitiesAndEquity: totalClaims, balanced: Math.abs(totalAssets - totalClaims) <= EPSILON };
    },

    lockDate: (ctx: Ctx) => lockDate(db, ctx).then((lockDate) => ({ lockDate })),

    async setLockDate(ctx: Ctx, input: { lockDate: string | null }) {
      const d = zOptDate.parse(input.lockDate);
      return db.tx(async (q) => {
        const before = await lockDate(q, ctx);
        await q.query("insert into gl_settings (workspace_id, lock_date) values ($1, $2) on conflict (workspace_id) do update set lock_date = excluded.lock_date", [ctx.workspaceId, d]);
        await audit(q, ctx, { module: "accounting", entity: "lock-date", action: "update", details: { from: before, to: d } });
        return { lockDate: d };
      });
    },

    /** For other modules: post a balanced journal inside their own transaction. Accounts may be given by key, e.g. "receivables". */
    poster() {
      return {
        post: (q: Queryable, ctx: Ctx, input: PostInput) => insert(q, ctx, zJournal.parse(input), "posted", input.source, input.sourceRef ?? null),
        /** Reverses whatever a source record posted, e.g. when an invoice is cancelled. */
        async reverseSource(q: Queryable, ctx: Ctx, source: string, sourceRef: string, reason?: string) {
          const list = await journals.find(q, { workspaceId: ctx.workspaceId, source, sourceRef, status: "posted" });
          const out: Journal[] = [];
          for (const j of list.filter((x) => !x.reversalOf)) {
            const full = await load(q, ctx, j.id, true);
            out.push(await insert(q, ctx, { date: null, narration: `Reversal of ${j.number}${reason ? `: ${reason}` : ""}`, lines: full.lines.map((l) => ({ account: l.accountId, debit: l.credit, credit: l.debit, note: l.note })) }, "posted", source, sourceRef, j.id));
            await journals.update(q, { id: j.id }, { status: "reversed" });
          }
          return out;
        },
      };
    },
  };
  return service;
}

export function accountingRoutes(service: Accounting): RouteGroup {
  return {
    prefix: "accounting",
    routes: [
      route.get("accounts", "accounting.view", (ctx) => service.accounts(ctx)),
      route.post("accounts", "accounting.manage", (ctx, { body }) => service.saveAccount(ctx, body as z.input<typeof zAccount>)),
      route.post("accounts/standard", "accounting.manage", (ctx) => service.setupChart(ctx)),
      route.get("accounts/:id/ledger", "accounting.view", (ctx, { params, query }) => service.ledger(ctx, params.id!, { from: query.from || undefined, to: query.to || undefined })),
      route.get("journals", "accounting.view", (ctx, { query }) => service.journals(ctx, { status: (query.status || undefined) as JournalStatus | undefined, from: query.from || undefined, to: query.to || undefined })),
      route.post("journals", "accounting.post", (ctx, { body }) => service.create(ctx, body as JournalInput & { post?: boolean })),
      route.get("journals/:id", "accounting.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put("journals/:id", "accounting.post", (ctx, { params, body }) => service.updateDraft(ctx, params.id!, body as JournalInput)),
      route.del("journals/:id", "accounting.post", (ctx, { params }) => service.deleteDraft(ctx, params.id!)),
      route.post("journals/:id/post", "accounting.post", (ctx, { params }) => service.post(ctx, params.id!)),
      route.post("journals/:id/reverse", "accounting.post", (ctx, { params, body }) => service.reverse(ctx, params.id!, (body ?? {}) as { date?: string; reason?: string })),
      route.get("reports/trial-balance", "accounting.view", (ctx, { query }) => service.trialBalance(ctx, query.asOf || undefined)),
      route.get("reports/profit-and-loss", "accounting.view", (ctx, { query }) => service.profitAndLoss(ctx, { from: query.from ?? "", to: query.to ?? "" })),
      route.get("reports/balance-sheet", "accounting.view", (ctx, { query }) => service.balanceSheet(ctx, query.asOf || undefined)),
      route.get("lock-date", "accounting.view", (ctx) => service.lockDate(ctx)),
      route.put("lock-date", "accounting.manage", (ctx, { body }) => service.setLockDate(ctx, body as { lockDate: string | null })),
    ],
  };
}
