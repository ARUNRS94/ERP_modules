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
 * CRM: the people you deal with (contacts), the sales you are working on (deals) moving through
 * stages you choose, and everything you did with them (calls, emails, meetings, notes, tasks), so a
 * forecast can say what is likely to close and when. Leads stay in the leads module: a qualified lead
 * becomes a contact and a deal here.
 */

export const DEAL_STATUSES = ["open", "won", "lost"] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];
export const DEAL_FLOW: StatusMachine<DealStatus> = { open: ["won", "lost"], won: ["open"], lost: ["open"] };

export const ACTIVITY_KINDS = ["call", "email", "meeting", "note", "task"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface Stage {
  workspaceId: string;
  key: string;
  name: string;
  /** Chance of winning a deal at this stage, 0–100: the forecast weighs amounts by it. */
  probability: number;
  position: number;
  /** "open" stages are steps on the way; a deal moved to a "won" or "lost" stage is closed. */
  kind: DealStatus;
}

export const DEFAULT_STAGES: Omit<Stage, "workspaceId">[] = [
  { key: "new", name: "New", probability: 10, position: 1, kind: "open" },
  { key: "qualified", name: "Qualified", probability: 25, position: 2, kind: "open" },
  { key: "proposal", name: "Proposal sent", probability: 50, position: 3, kind: "open" },
  { key: "negotiation", name: "Negotiation", probability: 75, position: 4, kind: "open" },
  { key: "won", name: "Won", probability: 100, position: 5, kind: "won" },
  { key: "lost", name: "Lost", probability: 0, position: 6, kind: "lost" },
];

export interface Contact {
  id: string;
  workspaceId: string;
  name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  customerId: string | null;
  company: string | null;
  owner: string | null;
  tags: string[];
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Deal {
  id: string;
  workspaceId: string;
  number: string;
  title: string;
  contactId: string | null;
  customerId: string | null;
  company: string | null;
  amount: number;
  stage: string;
  status: DealStatus;
  probability: number;
  expectedClose: string | null;
  owner: string | null;
  lostReason: string | null;
  closedOn: string | null;
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  workspaceId: string;
  kind: ActivityKind;
  subject: string;
  body: string | null;
  contactId: string | null;
  dealId: string | null;
  /** For tasks: when it should be done. */
  dueOn: string | null;
  doneAt: string | null;
  owner: string | null;
  createdBy: string | null;
  createdAt: string;
}

const stages = defineTable<Stage>("cr_stages", { workspaceId: "text", key: "text", name: "text", probability: "int", position: "int", kind: "text" });
const contacts = defineTable<Contact>("cr_contacts", {
  id: "text", workspaceId: "text", name: "text", email: "text", phone: "text", title: "text", customerId: "text", company: "text",
  owner: "text", tags: "json", notes: "text", createdAt: "time", updatedAt: "time",
});
const deals = defineTable<Deal>("cr_deals", {
  id: "text", workspaceId: "text", number: "text", title: "text", contactId: "text", customerId: "text", company: "text", amount: "num",
  stage: "text", status: "text", probability: "int", expectedClose: "date", owner: "text", lostReason: "text", closedOn: "date",
  lastActivityAt: "time", createdAt: "time", updatedAt: "time",
});
const activities = defineTable<Activity>("cr_activities", {
  id: "text", workspaceId: "text", kind: "text", subject: "text", body: "text", contactId: "text", dealId: "text", dueOn: "date",
  doneAt: "time", owner: "text", createdBy: "text", createdAt: "time",
});

export const manifest: ModuleManifest = {
  name: "crm",
  dependsOn: ["core"],
  permissions: {
    "crm.view": "See contacts, deals and activities",
    "crm.manage": "Add and change contacts, deals and activities",
    "crm.stages": "Change the deal stages",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table cr_stages (
  workspace_id text not null,
  key text not null,
  name text not null,
  probability int not null,
  position int not null,
  kind text not null,
  primary key (workspace_id, key)
);

create table cr_contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  name text not null,
  email text,
  phone text,
  title text,
  customer_id text,
  company text,
  owner text,
  tags jsonb not null default '[]'::jsonb,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index cr_contacts_email_idx on cr_contacts (workspace_id, lower(email)) where email is not null;

create table cr_deals (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  number text not null,
  title text not null,
  contact_id uuid references cr_contacts(id),
  customer_id text,
  company text,
  amount numeric(14,2) not null default 0,
  stage text not null,
  status text not null default 'open',
  probability int not null,
  expected_close date,
  owner text,
  lost_reason text,
  closed_on date,
  last_activity_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, number)
);
create index cr_deals_open_idx on cr_deals (workspace_id, stage) where status = 'open';

create table cr_deal_history (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references cr_deals(id),
  from_stage text,
  to_stage text not null,
  at timestamptz not null default now(),
  by_actor text
);
create index cr_deal_history_idx on cr_deal_history (deal_id, at);

create table cr_activities (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  kind text not null,
  subject text not null,
  body text,
  contact_id uuid references cr_contacts(id),
  deal_id uuid references cr_deals(id),
  due_on date,
  done_at timestamptz,
  owner text,
  created_by text,
  created_at timestamptz not null default now()
);
create index cr_activities_contact_idx on cr_activities (contact_id, created_at desc);
create index cr_activities_deal_idx on cr_activities (deal_id, created_at desc);
create index cr_activities_open_idx on cr_activities (workspace_id, due_on) where done_at is null;
`,
    },
  ],
};

const zKey = z.string().trim().regex(/^[a-z][a-z0-9_-]{0,29}$/, "Use lowercase letters, digits, - or _ for the key.");

export const zStage = z.object({
  key: zKey,
  name: zName(60),
  probability: z.number().int().min(0, "Use 0 to 100.").max(100, "Use 0 to 100."),
  position: z.number().int().min(0).max(100),
  kind: z.enum(DEAL_STATUSES).default("open"),
});

export const zContact = z.object({
  id: z.uuid().optional(),
  name: zName(120),
  email: zEmail,
  phone: zOptText(30),
  title: zOptText(80),
  customerId: zOptRef,
  company: zOptText(160),
  owner: zOptText(160),
  tags: z.array(zText(40).min(1)).max(20).default([]),
  notes: zOptText(2000),
});
export type ContactInput = z.input<typeof zContact>;

export const zDeal = z.object({
  title: zName(200),
  contactId: z.uuid().nullish(),
  customerId: zOptRef,
  company: zOptText(160),
  amount: z.number("Enter an amount.").finite().min(0, "An amount can't be negative.").max(1e12),
  stage: zKey.optional(),
  expectedClose: zOptDate,
  owner: zOptText(160),
});
export type DealInput = z.input<typeof zDeal>;

export const zActivity = z.object({
  kind: z.enum(ACTIVITY_KINDS),
  subject: zName(200),
  body: zOptText(5000),
  contactId: z.uuid().nullish(),
  dealId: z.uuid().nullish(),
  /** For tasks. */
  dueOn: zOptDate,
  /** Calls, emails, meetings and notes are logged as done unless this says otherwise; tasks start open. */
  done: z.boolean().optional(),
  owner: zOptText(160),
});
export type ActivityInput = z.input<typeof zActivity>;

export interface CrmOptions {
  db: Pool | Db;
  /** Looks up customers by id, to fill in the company name. */
  customers?: PartyDirectory;
  /** Stages a workspace starts with. Default DEFAULT_STAGES. */
  stages?: Omit<Stage, "workspaceId">[];
}

export type Crm = ReturnType<typeof createCrm>;

const monthOf = (d: string) => d.slice(0, 7);

export function createCrm(options: CrmOptions) {
  const db = toDb(options.db);
  const templates = options.stages ?? DEFAULT_STAGES;

  async function ensureStages(q: Queryable, ctx: Ctx) {
    const { rows } = await q.query("select 1 from cr_stages where workspace_id = $1 limit 1", [ctx.workspaceId]);
    if (rows.length) return;
    for (const s of templates) await stages.insert(q, { ...s, workspaceId: ctx.workspaceId });
  }
  const stageList = async (q: Queryable, ctx: Ctx) => {
    await ensureStages(q, ctx);
    return stages.find(q, { workspaceId: ctx.workspaceId }, { orderBy: "position, name" });
  };
  const stageOf = async (q: Queryable, ctx: Ctx, key: string) => {
    const s = (await stageList(q, ctx)).find((x) => x.key === key);
    if (!s) throw notFound(`Stage ${key}`);
    return s;
  };
  const getContact = async (q: Queryable, ctx: Ctx, id: string, lock = false) => {
    if (!z.uuid().safeParse(id).success) throw notFound("Contact");
    const c = await contacts.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!c) throw notFound("Contact");
    return c;
  };
  const getDeal = async (q: Queryable, ctx: Ctx, id: string, lock = false) => {
    if (!z.uuid().safeParse(id).success) throw notFound("Deal");
    const d = await deals.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!d) throw notFound("Deal");
    return d;
  };
  const company = async (q: Queryable, ctx: Ctx, customerId: string | null, given: string | null) => {
    if (!customerId || !options.customers) return given;
    const c = await options.customers.get(q, ctx.workspaceId, customerId);
    if (!c) throw notFound("Customer");
    return given ?? c.name;
  };
  const log = (q: Queryable, ctx: Ctx, entity: string, id: string, ref: string, action: string, details?: Record<string, unknown>) =>
    audit(q, ctx, { module: "crm", entity, entityId: id, ref, action, details });

  const service = {
    /* Stages. */

    stages: (ctx: Ctx) => db.tx((q) => stageList(q, ctx)),

    /** Adds or changes a stage. A stage with deals in it keeps its kind (open, won or lost). */
    async saveStage(ctx: Ctx, input: z.input<typeof zStage>) {
      const d = zStage.parse(input);
      return db.tx(async (q) => {
        const list = await stageList(q, ctx);
        const before = list.find((s) => s.key === d.key);
        if (before && before.kind !== d.kind) {
          const { rows } = await q.query("select count(*)::int as n from cr_deals where workspace_id = $1 and stage = $2", [ctx.workspaceId, d.key]);
          if (rows[0].n) throw conflict(`${rows[0].n} deals are in ${before.name}. Move them before changing whether it is open, won or lost.`);
          if (list.filter((s) => s.kind === before.kind).length === 1) throw conflict(`There must always be one ${before.kind} stage.`);
        }
        const row = before
          ? (await stages.update(q, { workspaceId: ctx.workspaceId, key: d.key }, d))[0]!
          : await stages.insert(q, { ...d, workspaceId: ctx.workspaceId });
        // Open deals at this stage follow its new probability.
        if (before && before.probability !== d.probability) {
          await q.query("update cr_deals set probability = $3, updated_at = now() where workspace_id = $1 and stage = $2 and status = 'open'", [ctx.workspaceId, d.key, d.probability]);
        }
        await log(q, ctx, "stage", d.key, d.name, before ? "update" : "create", { probability: d.probability, kind: d.kind });
        return row;
      });
    },

    async deleteStage(ctx: Ctx, key: string) {
      return db.tx(async (q) => {
        const list = await stageList(q, ctx);
        const s = list.find((x) => x.key === key);
        if (!s) throw notFound("Stage");
        const { rows } = await q.query("select count(*)::int as n from cr_deals where workspace_id = $1 and stage = $2", [ctx.workspaceId, key]);
        if (rows[0].n) throw conflict(`${rows[0].n} deals are in ${s.name}. Move them first.`);
        if (list.filter((x) => x.kind === s.kind).length === 1) throw conflict(`There must always be one ${s.kind} stage.`);
        await stages.remove(q, { workspaceId: ctx.workspaceId, key });
        await log(q, ctx, "stage", key, s.name, "delete");
        return { deleted: key };
      });
    },

    /* Contacts. */

    async contacts(ctx: Ctx, query: { search?: string; customerId?: string; tag?: string } = {}) {
      const { rows } = await db.query(
        `select ${contacts.cols("c")},
           (select count(*)::int from cr_deals d where d.contact_id = c.id and d.status = 'open') as "openDeals",
           (select max(a.created_at) from cr_activities a where a.contact_id = c.id) as "lastActivityAt"
         from cr_contacts c where c.workspace_id = $1
           and ($2::text is null or c.name ilike '%' || $2 || '%' or c.email ilike '%' || $2 || '%' or c.company ilike '%' || $2 || '%' or c.phone ilike '%' || $2 || '%')
           and ($3::text is null or c.customer_id = $3)
           and ($4::text is null or c.tags ? $4)
         order by c.name limit 500`,
        [ctx.workspaceId, query.search || null, query.customerId || null, query.tag || null],
      );
      return rows.map((r) => ({ ...contacts.map(r), openDeals: Number(r.openDeals), lastActivityAt: r.lastActivityAt ? new Date(r.lastActivityAt).toISOString() : null }));
    },

    /** Adds a contact, or changes one when an id is given. Emails are unique in any letter case. */
    async saveContact(ctx: Ctx, input: ContactInput) {
      const d = zContact.parse(input);
      return db.tx(async (q) => {
        if (d.email) {
          const { rows } = await q.query("select id, name from cr_contacts where workspace_id = $1 and lower(email) = lower($2)", [ctx.workspaceId, d.email]);
          if (rows[0] && rows[0].id !== d.id) throw conflict(`${d.email} is already ${rows[0].name}'s email.`);
        }
        const { id: _id, ...rest } = d;
        const values = { ...rest, company: await company(q, ctx, d.customerId, d.company), owner: d.owner ?? ctx.actor ?? null };
        if (d.id) {
          await getContact(q, ctx, d.id, true);
          const [row] = await contacts.update(q, { id: d.id }, { ...values, updatedAt: new Date().toISOString() });
          await log(q, ctx, "contact", d.id, row!.name, "update");
          return row!;
        }
        const c = await contacts.insert(q, { ...values, workspaceId: ctx.workspaceId });
        await log(q, ctx, "contact", c.id, c.name, "create");
        return c;
      });
    },

    /** A contact with their deals and everything done with them, newest first. */
    async contact(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const c = await getContact(q, ctx, id);
        const theirDeals = await deals.find(q, { workspaceId: ctx.workspaceId, contactId: id }, { orderBy: "created_at desc" });
        const timeline = await activities.find(q, { workspaceId: ctx.workspaceId, contactId: id }, { orderBy: "created_at desc", limit: 100 });
        return { ...c, deals: theirDeals, activities: timeline };
      });
    },

    /* Deals. */

    async deals(ctx: Ctx, query: { status?: DealStatus; stage?: string; owner?: string; search?: string } = {}) {
      const { rows } = await db.query(
        `select ${deals.cols("d")}, c.name as "contactName" from cr_deals d left join cr_contacts c on c.id = d.contact_id
         where d.workspace_id = $1 and ($2::text is null or d.status = $2) and ($3::text is null or d.stage = $3) and ($4::text is null or d.owner = $4)
           and ($5::text is null or d.title ilike '%' || $5 || '%' or d.company ilike '%' || $5 || '%' or d.number ilike '%' || $5 || '%')
         order by d.status = 'open' desc, d.expected_close nulls last, d.created_at desc limit 500`,
        [ctx.workspaceId, query.status ?? null, query.stage || null, query.owner || null, query.search || null],
      );
      return rows.map((r) => ({ ...deals.map(r), contactName: (r.contactName as string | null) ?? null, weighted: round2((Number(r.amount) * Number(r.probability)) / 100) }));
    },

    async createDeal(ctx: Ctx, input: DealInput) {
      const d = zDeal.parse(input);
      return db.tx(async (q) => {
        const list = await stageList(q, ctx);
        const stage = d.stage ? list.find((s) => s.key === d.stage) : list.find((s) => s.kind === "open");
        if (!stage) throw notFound(`Stage ${d.stage}`);
        if (stage.kind !== "open") throw invalid("A new deal starts at an open stage.", "stage");
        const contact = d.contactId ? await getContact(q, ctx, d.contactId) : null;
        const customerId = d.customerId ?? contact?.customerId ?? null;
        const number = await nextNumber(q, ctx, "crm.deal", "D-{seq:4}", today(ctx));
        const deal = await deals.insert(q, {
          workspaceId: ctx.workspaceId, number, title: d.title, contactId: d.contactId ?? null, customerId,
          company: await company(q, ctx, customerId, d.company ?? contact?.company ?? null), amount: round2(d.amount), stage: stage.key,
          status: "open", probability: stage.probability, expectedClose: d.expectedClose, owner: d.owner ?? ctx.actor ?? null,
        });
        await q.query("insert into cr_deal_history (deal_id, to_stage, by_actor) values ($1, $2, $3)", [deal.id, stage.key, ctx.actor ?? null]);
        await log(q, ctx, "deal", deal.id, number, "create", { amount: deal.amount, stage: stage.key });
        return deal;
      });
    },

    /** Changes an open deal's details. Moving it between stages is `move`. */
    async updateDeal(ctx: Ctx, id: string, input: Partial<Pick<DealInput, "title" | "amount" | "expectedClose" | "owner" | "contactId">>) {
      const d = zDeal.pick({ title: true, amount: true, expectedClose: true, owner: true, contactId: true }).partial().parse(input);
      return db.tx(async (q) => {
        const deal = await getDeal(q, ctx, id, true);
        if (deal.status !== "open") throw conflict(`${deal.number} is ${deal.status}. Reopen it to change it.`);
        if (d.contactId) await getContact(q, ctx, d.contactId);
        const [row] = await deals.update(q, { id }, { ...d, ...(d.amount === undefined ? {} : { amount: round2(d.amount) }), updatedAt: new Date().toISOString() });
        await log(q, ctx, "deal", id, deal.number, "update", { from: { amount: deal.amount, expectedClose: deal.expectedClose }, to: d });
        return row!;
      });
    },

    /** Moves a deal to another stage. A lost stage needs the reason; a won or lost deal can be moved back to an open stage. */
    async move(ctx: Ctx, id: string, input: { stage: string; reason?: string | null; date?: string }) {
      const d = z.object({ stage: zKey, reason: zOptText(300), date: zDate.optional() }).parse(input);
      return db.tx(async (q) => {
        const deal = await getDeal(q, ctx, id, true);
        const to = await stageOf(q, ctx, d.stage);
        if (to.key === deal.stage) throw invalid(`${deal.number} is already at ${to.name}.`, "stage");
        if (to.kind !== deal.status) assertTransition(DEAL_FLOW, deal.status, to.kind, "deal");
        if (to.kind === "lost" && !d.reason) throw invalid("Say why it was lost, so the next one goes better.", "reason");
        const closing = to.kind !== "open";
        const [row] = await deals.update(q, { id }, {
          stage: to.key, status: to.kind, probability: to.probability,
          closedOn: closing ? d.date ?? today(ctx) : null, lostReason: to.kind === "lost" ? d.reason : null, updatedAt: new Date().toISOString(),
        });
        await q.query("insert into cr_deal_history (deal_id, from_stage, to_stage, by_actor) values ($1, $2, $3, $4)", [id, deal.stage, to.key, ctx.actor ?? null]);
        await log(q, ctx, "deal", id, deal.number, closing ? to.kind : deal.status !== "open" ? "reopen" : "stage", { from: deal.stage, to: to.key, reason: d.reason });
        return row!;
      });
    },

    /** A deal with its contact, stage history and activities. */
    async deal(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const deal = await getDeal(q, ctx, id);
        const contact = deal.contactId ? await contacts.one(q, { id: deal.contactId }) : null;
        const { rows } = await q.query(`select from_stage as "from", to_stage as "to", at, by_actor as "by" from cr_deal_history where deal_id = $1 order by at, id`, [id]);
        const timeline = await activities.find(q, { workspaceId: ctx.workspaceId, dealId: id }, { orderBy: "created_at desc", limit: 100 });
        return { ...deal, weighted: round2((deal.amount * deal.probability) / 100), contact, history: rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() })), activities: timeline };
      });
    },

    /* Activities. */

    /** Logs a call, email, meeting or note (done now), or plans a task. It must be about a contact or a deal. */
    async logActivity(ctx: Ctx, input: ActivityInput) {
      const d = zActivity.parse(input);
      if (!d.contactId && !d.dealId) throw invalid("Choose the contact or deal it is about.", "contactId");
      if (d.kind === "task" && !d.dueOn) throw invalid("Give the task a date.", "dueOn");
      return db.tx(async (q) => {
        const deal = d.dealId ? await getDeal(q, ctx, d.dealId, true) : null;
        if (d.contactId) await getContact(q, ctx, d.contactId);
        const done = d.done ?? d.kind !== "task";
        const a = await activities.insert(q, {
          workspaceId: ctx.workspaceId, kind: d.kind, subject: d.subject, body: d.body, contactId: d.contactId ?? deal?.contactId ?? null,
          dealId: d.dealId ?? null, dueOn: d.dueOn, doneAt: done ? new Date().toISOString() : null, owner: d.owner ?? ctx.actor ?? null, createdBy: ctx.actor ?? null,
        });
        if (deal && done) await deals.update(q, { id: deal.id }, { lastActivityAt: a.doneAt });
        return a;
      });
    },

    /** Ticks off a task (or undoes it). */
    async complete(ctx: Ctx, id: string, done = true) {
      if (!z.uuid().safeParse(id).success) throw notFound("Activity");
      return db.tx(async (q) => {
        const a = await activities.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
        if (!a) throw notFound("Activity");
        const [row] = await activities.update(q, { id }, { doneAt: done ? a.doneAt ?? new Date().toISOString() : null });
        if (done && a.dealId) await deals.update(q, { id: a.dealId }, { lastActivityAt: row!.doneAt });
        return row!;
      });
    },

    /** Open tasks: overdue, today, and coming up. */
    async agenda(ctx: Ctx, query: { owner?: string; date?: string } = {}) {
      const date = zDate.optional().parse(query.date) ?? today(ctx);
      const { rows } = await db.query(
        `select ${activities.cols("a")}, d.number as "dealNumber", d.title as "dealTitle", c.name as "contactName"
         from cr_activities a left join cr_deals d on d.id = a.deal_id left join cr_contacts c on c.id = a.contact_id
         where a.workspace_id = $1 and a.done_at is null and ($2::text is null or a.owner = $2) order by a.due_on nulls last, a.created_at`,
        [ctx.workspaceId, query.owner || null],
      );
      const list = rows.map((r) => ({ ...activities.map(r), dealNumber: r.dealNumber ?? null, dealTitle: r.dealTitle ?? null, contactName: r.contactName ?? null }));
      return {
        date,
        overdue: list.filter((a) => a.dueOn && a.dueOn < date),
        today: list.filter((a) => a.dueOn === date),
        upcoming: list.filter((a) => !a.dueOn || a.dueOn > date),
      };
    },

    /* Reports. */

    /** Deals by stage, with amounts weighed by each stage's probability, and the win rate. */
    async pipeline(ctx: Ctx) {
      return db.tx(async (q) => {
        const list = await stageList(q, ctx);
        const { rows } = await q.query(
          "select stage, count(*)::int as n, coalesce(sum(amount), 0)::float8 as amount, coalesce(sum(amount * probability / 100.0), 0)::float8 as weighted from cr_deals where workspace_id = $1 group by stage",
          [ctx.workspaceId],
        );
        const at = (key: string) => rows.find((r) => r.stage === key);
        const byStage = list.map((s) => ({ key: s.key, name: s.name, kind: s.kind, probability: s.probability, deals: at(s.key)?.n ?? 0, amount: round2(at(s.key)?.amount ?? 0), weighted: round2(s.kind === "open" ? at(s.key)?.weighted ?? 0 : 0) }));
        const sum = (kind: DealStatus, f: "deals" | "amount" | "weighted") => byStage.filter((s) => s.kind === kind).reduce((t, s) => t + s[f], 0);
        const won = sum("won", "deals");
        const lost = sum("lost", "deals");
        return {
          stages: byStage,
          open: { deals: sum("open", "deals"), amount: round2(sum("open", "amount")), weighted: round2(sum("open", "weighted")) },
          won: { deals: won, amount: round2(sum("won", "amount")) },
          lost: { deals: lost },
          winRate: won + lost ? round2((won * 100) / (won + lost)) : null,
        };
      });
    },

    /** What is expected to close each month (weighted), and what was won. */
    async forecast(ctx: Ctx, query: { from?: string; months?: number } = {}) {
      const from = zDate.optional().parse(query.from) ?? today(ctx);
      const months = z.number().int().min(1).max(24).default(6).parse(query.months ?? 6);
      const start = new Date(`${monthOf(from)}-01T00:00:00Z`);
      const keys = Array.from({ length: months }, (_, i) => new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)).toISOString().slice(0, 7));
      const list = await deals.find(db, { workspaceId: ctx.workspaceId });
      const rows = keys.map((month) => {
        const open = list.filter((d) => d.status === "open" && d.expectedClose && monthOf(d.expectedClose) === month);
        const won = list.filter((d) => d.status === "won" && d.closedOn && monthOf(d.closedOn) === month);
        return {
          month,
          deals: open.length,
          amount: round2(open.reduce((t, d) => t + d.amount, 0)),
          weighted: round2(open.reduce((t, d) => t + (d.amount * d.probability) / 100, 0)),
          won: round2(won.reduce((t, d) => t + d.amount, 0)),
        };
      });
      const overdue = list.filter((d) => d.status === "open" && d.expectedClose && d.expectedClose < `${keys[0]}-01`);
      return { from: keys[0], months: rows, pastDue: { deals: overdue.length, amount: round2(overdue.reduce((t, d) => t + d.amount, 0)) } };
    },

    /** Open deals nobody has done anything with for a while. */
    async stale(ctx: Ctx, query: { days?: number } = {}) {
      const days = z.number().int().min(1).max(365).default(14).parse(query.days ?? 14);
      const { rows } = await db.query(
        `select ${deals.cols("d")}, coalesce(d.last_activity_at, d.created_at) as "since" from cr_deals d
         where d.workspace_id = $1 and d.status = 'open' and coalesce(d.last_activity_at, d.created_at) < now() - make_interval(days => $2)
         order by coalesce(d.last_activity_at, d.created_at)`,
        [ctx.workspaceId, days],
      );
      return rows.map((r) => ({ ...deals.map(r), quietDays: Math.floor((Date.now() - new Date(r.since).getTime()) / 86_400_000) }));
    },

    withTx: (q: Queryable) => createCrm({ ...options, db: inTransaction(q) }),
  };
  return service;
}

export function crmRoutes(service: Crm): RouteGroup {
  const num = (v: string | undefined) => (v ? Number(v) : undefined);
  return {
    prefix: "crm",
    routes: [
      route.get("stages", "crm.view", (ctx) => service.stages(ctx)),
      route.put("stages", "crm.stages", (ctx, { body }) => service.saveStage(ctx, body as z.input<typeof zStage>)),
      route.del("stages/:key", "crm.stages", (ctx, { params }) => service.deleteStage(ctx, params.key!)),
      route.get("contacts", "crm.view", (ctx, { query }) => service.contacts(ctx, { search: query.search, customerId: query.customerId, tag: query.tag })),
      route.post("contacts", "crm.manage", (ctx, { body }) => service.saveContact(ctx, body as ContactInput)),
      route.get("contacts/:id", "crm.view", (ctx, { params }) => service.contact(ctx, params.id!)),
      route.put("contacts/:id", "crm.manage", (ctx, { params, body }) => service.saveContact(ctx, { ...(body as ContactInput), id: params.id! })),
      route.get("deals", "crm.view", (ctx, { query }) =>
        service.deals(ctx, { status: query.status ? z.enum(DEAL_STATUSES).parse(query.status) : undefined, stage: query.stage, owner: query.owner, search: query.search }),
      ),
      route.post("deals", "crm.manage", (ctx, { body }) => service.createDeal(ctx, body as DealInput)),
      route.get("deals/:id", "crm.view", (ctx, { params }) => service.deal(ctx, params.id!)),
      route.patch("deals/:id", "crm.manage", (ctx, { params, body }) => service.updateDeal(ctx, params.id!, body as DealInput)),
      route.post("deals/:id/move", "crm.manage", (ctx, { params, body }) => service.move(ctx, params.id!, body as { stage: string })),
      route.post("activities", "crm.manage", (ctx, { body }) => service.logActivity(ctx, body as ActivityInput)),
      route.post("activities/:id/done", "crm.manage", (ctx, { params, body }) => service.complete(ctx, params.id!, (body as { done?: boolean } | undefined)?.done !== false)),
      route.get("agenda", "crm.view", (ctx, { query }) => service.agenda(ctx, { owner: query.owner, date: query.date || undefined })),
      route.get("pipeline", "crm.view", (ctx) => service.pipeline(ctx)),
      route.get("forecast", "crm.view", (ctx, { query }) => service.forecast(ctx, { from: query.from || undefined, months: num(query.months) })),
      route.get("stale", "crm.view", (ctx, { query }) => service.stale(ctx, { days: num(query.days) })),
    ],
  };
}
