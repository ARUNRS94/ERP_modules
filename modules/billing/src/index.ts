import { z } from "zod";
import {
  assertTransition,
  audit,
  conflict,
  defineTable,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  round2,
  route,
  today,
  toDb,
  zDate,
  zEmail,
  zName,
  zOptDate,
  zOptRef,
  zOptText,
  zText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type PartyDirectory,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/**
 * Subscriptions: plans billed every month or year (software, maintenance contracts, memberships),
 * free trials, renewals that raise their own bills, plan changes charged for the days left,
 * usage limits, and overdue bills that pause the account and finally cancel it.
 */

export const INTERVALS = ["month", "year"] as const;
export type Interval = (typeof INTERVALS)[number];

export const SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due", "paused", "cancelled"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const SUBSCRIPTION_FLOW: StatusMachine<SubscriptionStatus> = {
  trialing: ["active", "cancelled"],
  active: ["past_due", "paused", "cancelled"],
  past_due: ["active", "cancelled"],
  paused: ["active", "cancelled"],
  cancelled: [],
};
const LIVE: SubscriptionStatus[] = ["trialing", "active", "past_due", "paused"];

export const BILL_STATUSES = ["open", "paid", "void"] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];
export const BILL_FLOW: StatusMachine<BillStatus> = { open: ["paid", "void"], paid: [], void: [] };

export interface Plan {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  description: string | null;
  /** Price for one seat (or unit) for one interval, before tax. */
  price: number;
  interval: Interval;
  trialDays: number;
  taxRate: number;
  /** What it includes, in words: "Up to 5 users", "Email support". */
  features: string[];
  /** Usage limits per period, e.g. { invoices: 100, storage_gb: 5 }. */
  limits: Record<string, number>;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Subscription {
  id: string;
  workspaceId: string;
  number: string;
  customerId: string | null;
  customerName: string;
  email: string | null;
  planId: string;
  /** The plan as it was when subscribed or last changed. */
  planCode: string;
  planName: string;
  price: number;
  interval: Interval;
  taxRate: number;
  quantity: number;
  status: SubscriptionStatus;
  startedOn: string;
  trialEnds: string | null;
  /** The current period: from periodStart up to (not including) periodEnd, the next renewal. */
  periodStart: string;
  periodEnd: string;
  /** Day of the month renewals fall on (shorter months use their last day). */
  anchorDay: number;
  cancelAtPeriodEnd: boolean;
  cancelledOn: string | null;
  cancelReason: string | null;
  /** Money owed to the customer (after a downgrade), taken off their next bills. */
  credit: number;
  createdAt: string;
  updatedAt: string;
}

export interface BillLine {
  description: string;
  quantity: number;
  rate: number;
  amount: number;
}

export interface Bill {
  id: string;
  workspaceId: string;
  number: string;
  subscriptionId: string;
  customerName: string;
  email: string | null;
  date: string;
  dueDate: string;
  periodStart: string;
  periodEnd: string;
  /** "period" for a renewal, "change" for a plan change part-way through. */
  kind: "period" | "change";
  lines: BillLine[];
  subtotal: number;
  creditUsed: number;
  tax: number;
  total: number;
  status: BillStatus;
  paidOn: string | null;
  paymentRef: string | null;
  createdAt: string;
}

const plans = defineTable<Plan>("bl_plans", {
  id: "text", workspaceId: "text", code: "text", name: "text", description: "text", price: "num", interval: "text",
  trialDays: "int", taxRate: "num", features: "json", limits: "json", active: "bool", createdAt: "time", updatedAt: "time",
});

const subs = defineTable<Subscription>("bl_subscriptions", {
  id: "text", workspaceId: "text", number: "text", customerId: "text", customerName: "text", email: "text", planId: "text",
  planCode: "text", planName: "text", price: "num", interval: "text", taxRate: "num", quantity: "int", status: "text",
  startedOn: "date", trialEnds: "date", periodStart: "date", periodEnd: "date", anchorDay: "int", cancelAtPeriodEnd: "bool",
  cancelledOn: "date", cancelReason: "text", credit: "num", createdAt: "time", updatedAt: "time",
});

const bills = defineTable<Bill>("bl_invoices", {
  id: "text", workspaceId: "text", number: "text", subscriptionId: "text", customerName: "text", email: "text", date: "date",
  dueDate: "date", periodStart: "date", periodEnd: "date", kind: "text", lines: "json", subtotal: "num", creditUsed: "num",
  tax: "num", total: "num", status: "text", paidOn: "date", paymentRef: "text", createdAt: "time",
});

export const manifest: ModuleManifest = {
  name: "billing",
  dependsOn: ["core"],
  permissions: {
    "billing.view": "See plans, subscriptions and their bills",
    "billing.manage": "Change plans and subscriptions",
    "billing.collect": "Mark subscription bills paid or void",
    "billing.run": "Run renewals and overdue checks",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table bl_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  name text not null,
  description text,
  price numeric(14,2) not null,
  interval text not null,
  trial_days int not null default 0,
  tax_rate numeric(5,2) not null default 18,
  features jsonb not null default '[]'::jsonb,
  limits jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, code)
);

create table bl_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  number text not null,
  customer_id text,
  customer_name text not null,
  email text,
  plan_id uuid not null references bl_plans(id),
  plan_code text not null,
  plan_name text not null,
  price numeric(14,2) not null,
  interval text not null,
  tax_rate numeric(5,2) not null,
  quantity int not null default 1,
  status text not null,
  started_on date not null,
  trial_ends date,
  period_start date not null,
  period_end date not null,
  anchor_day int not null,
  cancel_at_period_end boolean not null default false,
  cancelled_on date,
  cancel_reason text,
  credit numeric(14,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, number)
);
create index bl_subscriptions_due_idx on bl_subscriptions (workspace_id, period_end) where status <> 'cancelled';

create table bl_invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  number text not null,
  subscription_id uuid not null references bl_subscriptions(id),
  customer_name text not null,
  email text,
  date date not null,
  due_date date not null,
  period_start date not null,
  period_end date not null,
  kind text not null,
  lines jsonb not null,
  subtotal numeric(14,2) not null,
  credit_used numeric(14,2) not null default 0,
  tax numeric(14,2) not null,
  total numeric(14,2) not null,
  status text not null default 'open',
  paid_on date,
  payment_ref text,
  created_at timestamptz not null default now(),
  unique (workspace_id, number)
);
-- A renewal is billed once, however often renewals are run.
create unique index bl_invoices_period_idx on bl_invoices (subscription_id, period_start) where kind = 'period';

create table bl_usage (
  workspace_id text not null,
  subscription_id uuid not null references bl_subscriptions(id),
  metric text not null,
  period_start date not null,
  quantity numeric(14,3) not null default 0,
  primary key (subscription_id, metric, period_start)
);
`,
    },
  ],
};

/* Dates, as YYYY-MM-DD text. */

const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => fmt(new Date(toDate(s).getTime() + n * 86_400_000));
export const daysBetween = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);

/** The same day `months` later, on the anchor day or the month's last day if shorter. */
export function addMonths(s: string, months: number, anchorDay = toDate(s).getUTCDate()) {
  const d = toDate(s);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(anchorDay, last));
  return fmt(first);
}

export const nextRenewal = (from: string, interval: Interval, anchorDay?: number) => addMonths(from, interval === "year" ? 12 : 1, anchorDay);

/** What a subscription brings in per month, before tax. Yearly plans count a twelfth. */
export const monthlyValue = (s: Pick<Subscription, "price" | "quantity" | "interval">) => round2((s.price * s.quantity) / (s.interval === "year" ? 12 : 1));

/* Input. */

const zCode = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Use lowercase letters, digits, - or _ for the code.");

export const zPlan = z.object({
  code: zCode,
  name: zName(120),
  description: zOptText(500),
  price: z.number("Enter a price.").finite().min(0, "A price can't be negative.").max(1e9),
  interval: z.enum(INTERVALS, "Choose month or year."),
  trialDays: z.number().int().min(0).max(90, "A trial can last up to 90 days.").default(0),
  taxRate: z.number().min(0).max(40).default(18),
  features: z.array(zText(120)).max(30).default([]),
  limits: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lowercase names like invoices or storage_gb."), z.number().min(0)).default({}),
  active: z.boolean().default(true),
});
export type PlanInput = z.input<typeof zPlan>;

export const zSubscribe = z.object({
  customerId: zOptRef,
  customerName: zText(200).optional(),
  email: zEmail,
  plan: zCode,
  quantity: z.number().int().min(1, "At least 1 seat.").max(100_000).default(1),
  startDate: zOptDate,
  /** Start with the plan's free trial. Default true when the plan has one. */
  trial: z.boolean().optional(),
});
export type SubscribeInput = z.input<typeof zSubscribe>;

export interface BillingOptions {
  db: Pool | Db;
  /** Looks up customers by id, to fill in their name and email. */
  customers?: PartyDirectory;
  /** Days to pay a bill. Default 7. */
  dueDays?: number;
  /** Days after the due date that an unpaid bill cancels the subscription. Default 30. */
  cancelAfterDays?: number;
}

export type Billing = ReturnType<typeof createBilling>;

export function createBilling(options: BillingOptions) {
  const db = toDb(options.db);
  const dueDays = options.dueDays ?? 7;
  const cancelAfterDays = options.cancelAfterDays ?? 30;

  const planByCode = async (q: Queryable, ctx: Ctx, code: string) => {
    const p = await plans.one(q, { workspaceId: ctx.workspaceId, code });
    if (!p) throw notFound(`Plan ${code}`);
    return p;
  };
  const getSub = async (q: Queryable, ctx: Ctx, id: string, lock = false) => {
    if (!z.uuid().safeParse(id).success) throw notFound("Subscription");
    const s = await subs.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!s) throw notFound("Subscription");
    return s;
  };
  const getBill = async (q: Queryable, ctx: Ctx, id: string, lock = false) => {
    if (!z.uuid().safeParse(id).success) throw notFound("Bill");
    const b = await bills.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!b) throw notFound("Bill");
    return b;
  };
  const setSub = async (q: Queryable, id: string, values: Partial<Subscription>) =>
    (await subs.update(q, { id }, { ...values, updatedAt: new Date().toISOString() }))[0]!;
  const move = (s: Subscription, to: SubscriptionStatus) => assertTransition(SUBSCRIPTION_FLOW, s.status, to, "subscription");
  const seatWord = (n: number) => `${n} seat${n === 1 ? "" : "s"}`;

  /** Raises a bill, taking any credit off first. A bill that comes to nothing is paid at once. */
  async function bill(q: Queryable, ctx: Ctx, s: Subscription, kind: Bill["kind"], date: string, periodStart: string, periodEnd: string, lines: BillLine[]) {
    const subtotal = round2(lines.reduce((t, l) => t + l.amount, 0));
    const creditUsed = round2(Math.min(s.credit, subtotal));
    const taxable = round2(subtotal - creditUsed);
    const tax = round2((taxable * s.taxRate) / 100);
    const total = round2(taxable + tax);
    const number = await nextNumber(q, ctx, "billing.invoice", "SB-{seq:5}", date);
    const b = await bills.insert(q, {
      workspaceId: ctx.workspaceId, number, subscriptionId: s.id, customerName: s.customerName, email: s.email, date,
      dueDate: addDays(date, dueDays), periodStart, periodEnd, kind, lines, subtotal, creditUsed, tax, total,
      status: total === 0 ? "paid" : "open", paidOn: total === 0 ? date : null,
    });
    if (creditUsed) await setSub(q, s.id, { credit: round2(s.credit - creditUsed) });
    await audit(q, ctx, { module: "billing", entity: "bill", entityId: b.id, ref: number, action: "create", details: { subscription: s.number, total } });
    return b;
  }

  const periodLine = (s: Pick<Subscription, "planName" | "price" | "quantity">, from: string, to: string): BillLine => ({
    description: `${s.planName}, ${seatWord(s.quantity)}, ${from} to ${addDays(to, -1)}`,
    quantity: s.quantity,
    rate: s.price,
    amount: round2(s.price * s.quantity),
  });

  /** Renews one subscription up to `date`: ends trials, rolls periods, bills each one, and ends cancelled ones. */
  async function renew(q: Queryable, ctx: Ctx, start: Subscription, date: string) {
    let s = start;
    const raised: string[] = [];
    for (let i = 0; i < 36 && s.periodEnd <= date && (s.status === "trialing" || s.status === "active" || s.status === "past_due"); i++) {
      if (s.cancelAtPeriodEnd) {
        s = await setSub(q, s.id, { status: "cancelled", cancelledOn: s.periodEnd });
        await audit(q, ctx, { module: "billing", entity: "subscription", entityId: s.id, ref: s.number, action: "cancelled", details: { reason: s.cancelReason ?? "at period end" } });
        break;
      }
      const from = s.periodEnd;
      const to = nextRenewal(from, s.interval, s.anchorDay);
      s = await setSub(q, s.id, { status: s.status === "trialing" ? "active" : s.status, periodStart: from, periodEnd: to });
      const exists = await bills.one(q, { subscriptionId: s.id, periodStart: from, kind: "period" });
      if (!exists) raised.push((await bill(q, ctx, s, "period", from, from, to, [periodLine(s, from, to)])).number);
      s = await getSub(q, ctx, s.id);
    }
    return { s, raised };
  }

  /** Marks subscriptions with overdue bills past due, and cancels those overdue too long. */
  async function chase(q: Queryable, ctx: Ctx, s: Subscription, date: string) {
    if (s.status !== "active" && s.status !== "past_due") return null;
    const { rows } = await q.query("select min(due_date)::text as due from bl_invoices where subscription_id = $1 and status = 'open' and due_date < $2", [s.id, date]);
    const due = rows[0]?.due as string | null;
    if (!due) return null;
    if (daysBetween(due, date) > cancelAfterDays) {
      await setSub(q, s.id, { status: "cancelled", cancelledOn: date, cancelReason: "Unpaid bills" });
      await audit(q, ctx, { module: "billing", entity: "subscription", entityId: s.id, ref: s.number, action: "cancelled", details: { reason: "unpaid", dueSince: due } });
      return "cancelled" as const;
    }
    if (s.status === "active") {
      await setSub(q, s.id, { status: "past_due" });
      await audit(q, ctx, { module: "billing", entity: "subscription", entityId: s.id, ref: s.number, action: "past_due", details: { dueSince: due } });
      return "past_due" as const;
    }
    return null;
  }

  async function usageOf(q: Queryable, s: Subscription) {
    const plan = await plans.one(q, { id: s.planId });
    const limits = plan?.limits ?? {};
    const { rows } = await q.query("select metric, quantity::float8 as used from bl_usage where subscription_id = $1 and period_start = $2 order by metric", [s.id, s.periodStart]);
    const metrics = [...new Set([...Object.keys(limits), ...rows.map((r) => r.metric as string)])].sort();
    return metrics.map((metric) => {
      const used = Number(rows.find((r) => r.metric === metric)?.used ?? 0);
      const limit = limits[metric] ?? null;
      return { metric, used, limit, over: limit !== null && used > limit };
    });
  }

  const service = {
    /* Plans. */

    plans: (ctx: Ctx, query: { active?: boolean } = {}) =>
      plans.find(db, { workspaceId: ctx.workspaceId, ...(query.active === undefined ? {} : { active: query.active }) }, { orderBy: "price, name" }),

    /** Adds a plan, or changes the one with the same code. Existing subscriptions keep their price until they change plan. */
    async savePlan(ctx: Ctx, input: PlanInput) {
      const d = zPlan.parse(input);
      return db.tx(async (q) => {
        const before = await plans.one(q, { workspaceId: ctx.workspaceId, code: d.code }, { lock: true });
        const p = before
          ? (await plans.update(q, { id: before.id }, { ...d, updatedAt: new Date().toISOString() }))[0]!
          : await plans.insert(q, { ...d, workspaceId: ctx.workspaceId });
        await audit(q, ctx, { module: "billing", entity: "plan", entityId: p.id, ref: p.code, action: before ? "update" : "create", details: { price: p.price, interval: p.interval } });
        return p;
      });
    },

    /* Subscriptions. */

    async subscriptions(ctx: Ctx, query: { status?: SubscriptionStatus; search?: string; limit?: number } = {}) {
      const { rows } = await db.query(
        `select ${subs.cols("s")} from bl_subscriptions s where s.workspace_id = $1
           and ($2::text is null or s.status = $2)
           and ($3::text is null or s.customer_name ilike '%' || $3 || '%' or s.number ilike '%' || $3 || '%' or s.email ilike '%' || $3 || '%')
         order by s.created_at desc limit $4`,
        [ctx.workspaceId, query.status ?? null, query.search || null, Math.min(query.limit ?? 100, 500)],
      );
      return rows.map((r) => {
        const s = subs.map(r);
        return { ...s, monthlyValue: s.status === "active" || s.status === "past_due" ? monthlyValue(s) : 0 };
      });
    },

    async get(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const s = await getSub(q, ctx, id);
        const list = await bills.find(q, { subscriptionId: id }, { orderBy: "date desc, created_at desc" });
        return { ...s, monthlyValue: monthlyValue(s), bills: list, usage: await usageOf(q, s) };
      });
    },

    /** Starts a subscription: on a free trial if the plan has one, otherwise active with its first bill. */
    async subscribe(ctx: Ctx, input: SubscribeInput) {
      const d = zSubscribe.parse(input);
      return db.tx(async (q) => {
        const plan = await planByCode(q, ctx, d.plan);
        if (!plan.active) throw conflict(`${plan.name} is no longer offered. Choose another plan.`);
        let name = d.customerName ?? null;
        let email = d.email;
        if (d.customerId && options.customers) {
          const c = await options.customers.get(q, ctx.workspaceId, d.customerId);
          if (!c) throw notFound("Customer");
          name ??= c.name;
          email ??= c.email ?? null;
        }
        if (!name) throw invalid("Enter the customer's name.", "customerName");
        if (email) {
          const { rows } = await q.query(
            "select number from bl_subscriptions where workspace_id = $1 and lower(email) = lower($2) and plan_id = $3 and status <> 'cancelled' limit 1",
            [ctx.workspaceId, email, plan.id],
          );
          if (rows[0]) throw conflict(`${email} already has ${plan.name} (${rows[0].number}). Change that subscription instead.`);
        }
        const start = d.startDate ?? today(ctx);
        const trial = (d.trial ?? plan.trialDays > 0) && plan.trialDays > 0;
        const trialEnds = trial ? addDays(start, plan.trialDays) : null;
        const periodEnd = trialEnds ?? nextRenewal(start, plan.interval);
        const anchorDay = toDate(trialEnds ?? start).getUTCDate();
        const number = await nextNumber(q, ctx, "billing.subscription", "SUB-{seq:5}", start);
        const s = await subs.insert(q, {
          workspaceId: ctx.workspaceId, number, customerId: d.customerId, customerName: name, email, planId: plan.id,
          planCode: plan.code, planName: plan.name, price: plan.price, interval: plan.interval, taxRate: plan.taxRate,
          quantity: d.quantity, status: trial ? "trialing" : "active", startedOn: start, trialEnds, periodStart: start,
          periodEnd, anchorDay, credit: 0,
        });
        await audit(q, ctx, { module: "billing", entity: "subscription", entityId: s.id, ref: number, action: "create", details: { plan: plan.code, quantity: d.quantity, trial } });
        const first = trial ? null : await bill(q, ctx, s, "period", start, start, periodEnd, [periodLine(s, start, periodEnd)]);
        return { ...(await getSub(q, ctx, s.id)), firstBill: first };
      });
    },

    /**
     * Moves to another plan or number of seats. On the same billing interval the difference for the
     * days left is billed now (an upgrade) or kept as credit (a downgrade). Switching between monthly
     * and yearly credits the unused days and starts a new period today.
     */
    async change(ctx: Ctx, id: string, input: { plan?: string; quantity?: number; date?: string }) {
      const d = z.object({ plan: zCode.optional(), quantity: z.number().int().min(1).max(100_000).optional(), date: zDate.optional() }).parse(input);
      return db.tx(async (q) => {
        const s = await getSub(q, ctx, id, true);
        if (s.status === "cancelled" || s.status === "paused") throw conflict(`A ${s.status} subscription can't change plan. ${s.status === "paused" ? "Resume it first." : "Start a new one."}`);
        const plan = d.plan ? await planByCode(q, ctx, d.plan) : await plans.one(q, { id: s.planId });
        if (!plan) throw notFound("Plan");
        if (d.plan && !plan.active) throw conflict(`${plan.name} is no longer offered.`);
        const quantity = d.quantity ?? s.quantity;
        if (plan.id === s.planId && quantity === s.quantity && plan.price === s.price) throw invalid("That is the plan and number of seats it already has.");
        const date = d.date ?? today(ctx);
        if (date < s.periodStart || date >= s.periodEnd) throw invalid(`Choose a date in the current period, ${s.periodStart} to ${addDays(s.periodEnd, -1)}.`, "date");
        const snapshot = { planId: plan.id, planCode: plan.code, planName: plan.name, price: plan.price, interval: plan.interval, taxRate: plan.taxRate, quantity };
        const details = { from: { plan: s.planCode, quantity: s.quantity }, to: { plan: plan.code, quantity } };

        if (s.status === "trialing") {
          const row = await setSub(q, id, snapshot);
          await audit(q, ctx, { module: "billing", entity: "subscription", entityId: id, ref: s.number, action: "change", details });
          return { subscription: row, bill: null, credit: 0 };
        }

        const left = daysBetween(date, s.periodEnd);
        const share = left / daysBetween(s.periodStart, s.periodEnd);
        const oldValue = round2(s.price * s.quantity * share);
        if (plan.interval !== s.interval) {
          const end = nextRenewal(date, plan.interval);
          let row = await setSub(q, id, { ...snapshot, credit: round2(s.credit + oldValue), periodStart: date, periodEnd: end, anchorDay: toDate(date).getUTCDate() });
          const b = await bill(q, ctx, row, "period", date, date, end, [periodLine(row, date, end)]);
          row = await getSub(q, ctx, id);
          await audit(q, ctx, { module: "billing", entity: "subscription", entityId: id, ref: s.number, action: "change", details: { ...details, credited: oldValue } });
          return { subscription: row, bill: b, credit: oldValue };
        }

        const newValue = round2(plan.price * quantity * share);
        const diff = round2(newValue - oldValue);
        let row = await setSub(q, id, { ...snapshot, credit: diff < 0 ? round2(s.credit - diff) : s.credit });
        let b: Bill | null = null;
        if (diff > 0) {
          b = await bill(q, ctx, row, "change", date, date, s.periodEnd, [
            { description: `${plan.name}, ${seatWord(quantity)}, for the ${left} days left (${date} to ${addDays(s.periodEnd, -1)})`, quantity: 1, rate: newValue, amount: newValue },
            { description: `Less ${s.planName}, ${seatWord(s.quantity)}, unused for those days`, quantity: 1, rate: -oldValue, amount: -oldValue },
          ]);
          row = await getSub(q, ctx, id);
        }
        await audit(q, ctx, { module: "billing", entity: "subscription", entityId: id, ref: s.number, action: "change", details: { ...details, difference: diff } });
        return { subscription: row, bill: b, credit: diff < 0 ? -diff : 0 };
      });
    },

    /** Cancels now, or (the default) at the end of the period already paid for. A trial ends at once. */
    async cancel(ctx: Ctx, id: string, input: { atPeriodEnd?: boolean; reason?: string | null; date?: string } = {}) {
      const d = z.object({ atPeriodEnd: z.boolean().default(true), reason: zOptText(300), date: zDate.optional() }).parse(input);
      return db.tx(async (q) => {
        const s = await getSub(q, ctx, id, true);
        move(s, "cancelled");
        const now = d.atPeriodEnd && s.status !== "trialing" && s.status !== "paused" ? null : d.date ?? today(ctx);
        const row = now
          ? await setSub(q, id, { status: "cancelled", cancelledOn: now, cancelReason: d.reason, cancelAtPeriodEnd: false })
          : await setSub(q, id, { cancelAtPeriodEnd: true, cancelReason: d.reason });
        await audit(q, ctx, { module: "billing", entity: "subscription", entityId: id, ref: s.number, action: now ? "cancelled" : "cancel_at_period_end", details: { reason: d.reason } });
        return row;
      });
    },

    /** Takes back a cancellation planned for the end of the period. */
    async keep(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const s = await getSub(q, ctx, id, true);
        if (!s.cancelAtPeriodEnd) throw conflict("This subscription isn't set to cancel.");
        const row = await setSub(q, id, { cancelAtPeriodEnd: false, cancelReason: null });
        await audit(q, ctx, { module: "billing", entity: "subscription", entityId: id, ref: s.number, action: "kept" });
        return row;
      });
    },

    /** Stops billing for a while (a seasonal business). Resuming starts a new period. */
    async pause(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const s = await getSub(q, ctx, id, true);
        move(s, "paused");
        const row = await setSub(q, id, { status: "paused" });
        await audit(q, ctx, { module: "billing", entity: "subscription", entityId: id, ref: s.number, action: "paused" });
        return row;
      });
    },

    async resume(ctx: Ctx, id: string, input: { date?: string } = {}) {
      const d = z.object({ date: zDate.optional() }).parse(input);
      return db.tx(async (q) => {
        const s = await getSub(q, ctx, id, true);
        if (s.status !== "paused") throw conflict("Only a paused subscription can be resumed.");
        const date = d.date ?? today(ctx);
        const end = nextRenewal(date, s.interval);
        let row = await setSub(q, id, { status: "active", periodStart: date, periodEnd: end, anchorDay: toDate(date).getUTCDate() });
        const b = await bill(q, ctx, row, "period", date, date, end, [periodLine(row, date, end)]);
        row = await getSub(q, ctx, id);
        await audit(q, ctx, { module: "billing", entity: "subscription", entityId: id, ref: s.number, action: "resumed" });
        return { subscription: row, bill: b };
      });
    },

    /** Adds usage for the current period (invoices sent, GB stored…) and says whether it is over the plan's limit. */
    async recordUsage(ctx: Ctx, id: string, input: { metric: string; quantity: number }) {
      const d = z.object({ metric: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lowercase names like invoices."), quantity: z.number().finite().min(0, "Use 0 or more.").max(1e9) }).parse(input);
      return db.tx(async (q) => {
        const s = await getSub(q, ctx, id, true);
        if (s.status === "cancelled") throw conflict("This subscription is cancelled.");
        await q.query(
          `insert into bl_usage (workspace_id, subscription_id, metric, period_start, quantity) values ($1, $2, $3, $4, $5)
           on conflict (subscription_id, metric, period_start) do update set quantity = bl_usage.quantity + excluded.quantity`,
          [ctx.workspaceId, id, d.metric, s.periodStart, d.quantity],
        );
        return (await usageOf(q, s)).find((u) => u.metric === d.metric)!;
      });
    },

    usage: (ctx: Ctx, id: string) => db.tx(async (q) => usageOf(q, await getSub(q, ctx, id))),

    /** Whether one more of something fits in the plan: call before letting the customer add it. */
    async allows(ctx: Ctx, id: string, metric: string, more = 1) {
      const u = (await service.usage(ctx, id)).find((x) => x.metric === metric);
      return !u || u.limit === null || u.used + more <= u.limit;
    },

    /**
     * Run daily (or by hand): renews everything due by `date`, raising one bill per period (running it
     * twice raises nothing new), then marks overdue subscriptions past due and cancels long-unpaid ones.
     */
    async run(ctx: Ctx, input: { date?: string; subscriptionId?: string } = {}) {
      const d = z.object({ date: zDate.optional(), subscriptionId: z.uuid().optional() }).parse(input);
      const date = d.date ?? today(ctx);
      return db.tx(async (q) => {
        const { rows } = await q.query(
          `select id from bl_subscriptions where workspace_id = $1 and status in ('trialing', 'active', 'past_due') and ($2::uuid is null or id = $2) order by number`,
          [ctx.workspaceId, d.subscriptionId ?? null],
        );
        const out = { date, renewed: 0, bills: [] as string[], pastDue: [] as string[], cancelled: [] as string[] };
        for (const { id } of rows) {
          const before = await getSub(q, ctx, id, true);
          const { s, raised } = await renew(q, ctx, before, date);
          if (raised.length) out.renewed++;
          out.bills.push(...raised);
          if (s.status === "cancelled" && before.status !== "cancelled") {
            out.cancelled.push(s.number);
            continue;
          }
          const chased = await chase(q, ctx, s, date);
          if (chased === "past_due") out.pastDue.push(s.number);
          if (chased === "cancelled") out.cancelled.push(s.number);
        }
        return out;
      });
    },

    /* Bills. */

    async bills(ctx: Ctx, query: { status?: BillStatus; subscriptionId?: string; limit?: number } = {}) {
      return bills.find(db, { workspaceId: ctx.workspaceId, ...(query.status ? { status: query.status } : {}), ...(query.subscriptionId ? { subscriptionId: query.subscriptionId } : {}) }, { orderBy: "date desc, number desc", limit: Math.min(query.limit ?? 100, 500) });
    },

    getBill: (ctx: Ctx, id: string) => getBill(db, ctx, id),

    /** Records a bill as paid in full. A past-due subscription with nothing else overdue becomes active again. */
    async pay(ctx: Ctx, id: string, input: { date?: string; ref?: string | null } = {}) {
      const d = z.object({ date: zDate.optional(), ref: zOptText(100) }).parse(input);
      return db.tx(async (q) => {
        const b = await getBill(q, ctx, id, true);
        assertTransition(BILL_FLOW, b.status, "paid", "bill");
        const date = d.date ?? today(ctx);
        const [row] = await bills.update(q, { id }, { status: "paid", paidOn: date, paymentRef: d.ref });
        await audit(q, ctx, { module: "billing", entity: "bill", entityId: id, ref: b.number, action: "paid", details: { total: b.total, ref: d.ref } });
        const s = await getSub(q, ctx, b.subscriptionId, true);
        if (s.status === "past_due") {
          const { rows } = await q.query("select 1 from bl_invoices where subscription_id = $1 and status = 'open' and due_date < $2 limit 1", [s.id, date]);
          if (!rows.length) {
            await setSub(q, s.id, { status: "active" });
            await audit(q, ctx, { module: "billing", entity: "subscription", entityId: s.id, ref: s.number, action: "reactivated" });
          }
        }
        return row!;
      });
    },

    /** Cancels a bill raised by mistake. */
    async voidBill(ctx: Ctx, id: string, input: { reason: string }) {
      const d = z.object({ reason: zText(300).min(1, "Say why the bill is void.") }).parse(input);
      return db.tx(async (q) => {
        const b = await getBill(q, ctx, id, true);
        assertTransition(BILL_FLOW, b.status, "void", "bill");
        const [row] = await bills.update(q, { id }, { status: "void" });
        // Credit taken off this bill goes back to the subscription.
        if (b.creditUsed) {
          const s = await getSub(q, ctx, b.subscriptionId, true);
          await setSub(q, s.id, { credit: round2(s.credit + b.creditUsed) });
        }
        await audit(q, ctx, { module: "billing", entity: "bill", entityId: id, ref: b.number, action: "void", details: { reason: d.reason } });
        return row!;
      });
    },

    /** Monthly recurring revenue and the state of every subscription. */
    async summary(ctx: Ctx, input: { date?: string } = {}) {
      const date = zDate.optional().parse(input.date) ?? today(ctx);
      const monthStart = `${date.slice(0, 8)}01`;
      const all = await subs.find(db, { workspaceId: ctx.workspaceId });
      const paying = all.filter((s) => s.status === "active" || s.status === "past_due");
      const mrr = round2(paying.reduce((t, s) => t + monthlyValue(s), 0));
      const count = Object.fromEntries(SUBSCRIPTION_STATUSES.map((st) => [st, all.filter((s) => s.status === st).length]));
      const { rows } = await db.query(
        `select coalesce(sum(total), 0)::float8 as open, coalesce(sum(total) filter (where due_date < $2), 0)::float8 as overdue
         from bl_invoices where workspace_id = $1 and status = 'open'`,
        [ctx.workspaceId, date],
      );
      return {
        date,
        mrr,
        arr: round2(mrr * 12),
        subscriptions: count,
        cancelledThisMonth: all.filter((s) => s.cancelledOn && s.cancelledOn >= monthStart && s.cancelledOn <= date).length,
        cancellingAtPeriodEnd: all.filter((s) => s.cancelAtPeriodEnd && s.status !== "cancelled").length,
        openBills: round2(rows[0].open),
        overdueBills: round2(rows[0].overdue),
      };
    },

    withTx: (q: Queryable) => createBilling({ ...options, db: inTransaction(q) }),
  };
  return service;
}

export function billingRoutes(service: Billing): RouteGroup {
  const status = <T extends readonly string[]>(list: T, v: string | undefined) => (v ? z.enum(list).parse(v) : undefined);
  return {
    prefix: "billing",
    routes: [
      route.get("plans", "billing.view", (ctx, { query }) => service.plans(ctx, { active: query.active ? query.active === "true" : undefined })),
      route.put("plans", "billing.manage", (ctx, { body }) => service.savePlan(ctx, body as PlanInput)),
      route.get("subscriptions", "billing.view", (ctx, { query }) => service.subscriptions(ctx, { status: status(SUBSCRIPTION_STATUSES, query.status), search: query.search })),
      route.post("subscriptions", "billing.manage", (ctx, { body }) => service.subscribe(ctx, body as SubscribeInput)),
      route.get("subscriptions/:id", "billing.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.post("subscriptions/:id/change", "billing.manage", (ctx, { params, body }) => service.change(ctx, params.id!, body as { plan?: string })),
      route.post("subscriptions/:id/cancel", "billing.manage", (ctx, { params, body }) => service.cancel(ctx, params.id!, body as { atPeriodEnd?: boolean })),
      route.post("subscriptions/:id/keep", "billing.manage", (ctx, { params }) => service.keep(ctx, params.id!)),
      route.post("subscriptions/:id/pause", "billing.manage", (ctx, { params }) => service.pause(ctx, params.id!)),
      route.post("subscriptions/:id/resume", "billing.manage", (ctx, { params, body }) => service.resume(ctx, params.id!, body as { date?: string })),
      route.post("subscriptions/:id/usage", "billing.manage", (ctx, { params, body }) => service.recordUsage(ctx, params.id!, body as { metric: string; quantity: number })),
      route.get("subscriptions/:id/usage", "billing.view", (ctx, { params }) => service.usage(ctx, params.id!)),
      route.get("bills", "billing.view", (ctx, { query }) => service.bills(ctx, { status: status(BILL_STATUSES, query.status), subscriptionId: query.subscriptionId || undefined })),
      route.get("bills/:id", "billing.view", (ctx, { params }) => service.getBill(ctx, params.id!)),
      route.post("bills/:id/pay", "billing.collect", (ctx, { params, body }) => service.pay(ctx, params.id!, body as { date?: string })),
      route.post("bills/:id/void", "billing.collect", (ctx, { params, body }) => service.voidBill(ctx, params.id!, body as { reason: string })),
      route.post("run", "billing.run", (ctx, { body }) => service.run(ctx, body as { date?: string })),
      route.get("summary", "billing.view", (ctx, { query }) => service.summary(ctx, { date: query.date || undefined })),
    ],
  };
}
