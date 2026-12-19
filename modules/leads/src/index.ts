import { z } from "zod";
import {
  audit,
  conflict,
  defineTable,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  route,
  today,
  toDb,
  zDate,
  zEmail,
  zListQuery,
  zName,
  zOptDate,
  zOptRef,
  zOptText,
  zPositive,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

export const LEAD_STATUSES = ["new", "contacted", "qualified", "proposal", "won", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const TEMPERATURES = ["cold", "warm", "hot"] as const;
export type Temperature = (typeof TEMPERATURES)[number];
export const FOLLOW_UP_TYPES = ["call", "meeting", "email", "whatsapp", "visit", "other"] as const;

export interface Lead {
  id: string;
  workspaceId: string;
  leadNo: string;
  leadDate: string;
  /** The person or company the lead is about. */
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  source: string | null;
  /** Who handles the lead (a user id or name from the host app). */
  owner: string | null;
  temperature: Temperature;
  status: LeadStatus;
  expectedValue: number | null;
  /** Expected closing, delivery or event date. */
  expectedDate: string | null;
  requirements: string | null;
  lostReason: string | null;
  /** The customer created or matched when the lead was won. */
  customerId: string | null;
  /** Anything else the business tracks: venue, guests, community, reference… */
  details: Record<string, unknown>;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

export interface FollowUp {
  id: string;
  workspaceId: string;
  leadId: string | null;
  /** Optionally attached to another record, e.g. ("enquiry", id) or ("quotation", id). */
  refType: string | null;
  refId: string | null;
  type: (typeof FOLLOW_UP_TYPES)[number];
  dueOn: string | null;
  notes: string;
  outcome: string | null;
  done: boolean;
  doneOn: string | null;
  assignedTo: string | null;
  createdAt: string;
  createdBy: string | null;
}

const leads = defineTable<Lead>("ld_leads", {
  id: "text",
  workspaceId: "text",
  leadNo: "text",
  leadDate: "date",
  name: "text",
  company: "text",
  phone: "text",
  email: "text",
  source: "text",
  owner: "text",
  temperature: "text",
  status: "text",
  expectedValue: "num",
  expectedDate: "date",
  requirements: "text",
  lostReason: "text",
  customerId: "text",
  details: "json",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
});

const followUps = defineTable<FollowUp>("ld_follow_ups", {
  id: "text",
  workspaceId: "text",
  leadId: "text",
  refType: "text",
  refId: "text",
  type: "text",
  dueOn: "date",
  notes: "text",
  outcome: "text",
  done: "bool",
  doneOn: "date",
  assignedTo: "text",
  createdAt: "time",
  createdBy: "text",
});

export const manifest: ModuleManifest = {
  name: "leads",
  dependsOn: ["core"],
  permissions: { "leads.view": "See leads and follow-ups", "leads.manage": "Add and work leads" },
  migrations: [
    {
      name: "001_init",
      sql: `
create table ld_leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  lead_no text not null,
  lead_date date not null,
  name text not null,
  company text,
  phone text,
  email text,
  source text,
  owner text,
  temperature text not null default 'warm' check (temperature in ('cold', 'warm', 'hot')),
  status text not null default 'new' check (status in ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  expected_value numeric(14,2),
  expected_date date,
  requirements text,
  lost_reason text,
  customer_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  unique (workspace_id, lead_no)
);
create index ld_leads_status_idx on ld_leads (workspace_id, status, lead_date desc);

create table ld_follow_ups (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  lead_id uuid references ld_leads(id) on delete cascade,
  ref_type text,
  ref_id text,
  type text not null default 'call',
  due_on date,
  notes text not null default '',
  outcome text,
  done boolean not null default false,
  done_on date,
  assigned_to text,
  created_at timestamptz not null default now(),
  created_by text,
  check (lead_id is not null or ref_id is not null)
);
create index ld_follow_ups_due_idx on ld_follow_ups (workspace_id, done, due_on);
create index ld_follow_ups_ref_idx on ld_follow_ups (workspace_id, ref_type, ref_id);
`,
    },
  ],
};

export const zLeadInput = z.object({
  leadDate: zDate.optional(),
  name: zName(),
  company: zOptText(200),
  phone: zOptText(20),
  email: zEmail,
  source: zOptText(60),
  owner: zOptText(120),
  temperature: z.enum(TEMPERATURES).default("warm"),
  expectedValue: zPositive.nullish().transform((v) => v ?? null),
  expectedDate: zOptDate,
  requirements: zOptText(4000),
  /** The customer record, when the lead is for an existing customer (needed later to make an order). */
  customerId: zOptRef,
  details: z.record(z.string().max(60), z.unknown()).default({}),
});
export type LeadInput = z.input<typeof zLeadInput>;

export const zFollowUpInput = z
  .object({
    leadId: zOptRef,
    refType: zOptText(40),
    refId: zOptRef,
    type: z.enum(FOLLOW_UP_TYPES).default("call"),
    dueOn: zOptDate,
    notes: z.string().trim().max(4000).default(""),
    assignedTo: zOptText(120),
  })
  .refine((f) => f.leadId || f.refId, "Attach the follow-up to a lead or another record.");
export type FollowUpInput = z.input<typeof zFollowUpInput>;

export interface LeadsOptions {
  db: Pool | Db;
  /** Default "L-{seq:5}". */
  numberPattern?: string;
  yearStartMonth?: number;
}

export type Leads = ReturnType<typeof createLeads>;

export function createLeads(options: LeadsOptions) {
  const db = toDb(options.db);
  const pattern = options.numberPattern ?? "L-{seq:5}";

  async function lock(q: Queryable, ctx: Ctx, id: string) {
    const l = await leads.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
    if (!l) throw notFound("Lead");
    return l;
  }

  return {
    async get(ctx: Ctx, id: string) {
      const l = await leads.one(db, { workspaceId: ctx.workspaceId, id });
      if (!l) throw notFound("Lead");
      return { ...l, followUps: await followUps.find(db, { workspaceId: ctx.workspaceId, leadId: id }, { orderBy: "done, due_on nulls last, created_at desc" }) };
    },

    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { status?: LeadStatus; temperature?: Temperature; owner?: string; open?: boolean } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${leads.cols("l")},
           (select min(f.due_on)::text from ld_follow_ups f where f.lead_id = l.id and not f.done) as "nextFollowUp"
         from ld_leads l
         where l.workspace_id = $1 and ($2::text is null or l.status = $2) and ($3::text is null or l.temperature = $3)
           and ($4::text is null or l.owner = $4) and ($5::boolean is null or (l.status not in ('won', 'lost')) = $5)
           and ($6::text is null or l.name ilike '%' || $6 || '%' or l.company ilike '%' || $6 || '%' or l.phone ilike '%' || $6 || '%' or l.lead_no ilike '%' || $6 || '%')
         order by l.lead_date desc, l.lead_no desc limit $7 offset $8`,
        [ctx.workspaceId, query.status ?? null, query.temperature ?? null, query.owner ?? null, query.open ?? null, search || null, limit, offset],
      );
      return rows.map((r) => ({ ...leads.map(r), nextFollowUp: r.nextFollowUp as string | null }));
    },

    async create(ctx: Ctx, input: LeadInput) {
      const d = zLeadInput.parse(input);
      return db.tx(async (q) => {
        const leadDate = d.leadDate ?? today(ctx);
        const leadNo = await nextNumber(q, ctx, "leads.lead", pattern, leadDate, options);
        const l = await leads.insert(q, { ...d, leadDate, leadNo, workspaceId: ctx.workspaceId, createdBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "leads", entity: "lead", entityId: l.id, ref: leadNo, action: "create" });
        return l;
      });
    },

    async update(ctx: Ctx, id: string, input: Partial<LeadInput>) {
      const d = zLeadInput.partial().parse(input);
      return db.tx(async (q) => {
        const before = await lock(q, ctx, id);
        if (before.status === "won" || before.status === "lost") throw conflict("Re-open the lead before changing it.");
        const [l] = await leads.update(q, { id }, { ...d, updatedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "leads", entity: "lead", entityId: id, ref: before.leadNo, action: "update", details: { changed: Object.keys(d) } });
        return l!;
      });
    },

    /**
     * Moves the lead along. Lost needs a reason; won may record the customer it became.
     * A lost lead can be re-opened (to "contacted"); a won lead is final.
     */
    async setStatus(ctx: Ctx, id: string, to: LeadStatus, extra: { reason?: string | null; customerId?: string | null } = {}) {
      if (!LEAD_STATUSES.includes(to)) throw invalid("Choose a valid status.");
      return db.tx(async (q) => {
        const l = await lock(q, ctx, id);
        if (l.status === to) return l;
        if (l.status === "won") throw conflict("A won lead can't change status.");
        if (l.status === "lost" && to !== "contacted") throw conflict('Re-open a lost lead by moving it to "contacted".');
        if (to === "lost" && !extra.reason?.trim()) throw invalid("Give a reason for losing the lead.", "reason");
        const [updated] = await leads.update(q, { id }, {
          status: to,
          lostReason: to === "lost" ? extra.reason!.trim() : null,
          customerId: to === "won" ? (extra.customerId ?? l.customerId) : l.customerId,
          updatedAt: new Date().toISOString(),
        });
        await audit(q, ctx, { module: "leads", entity: "lead", entityId: id, ref: l.leadNo, action: "status", details: { from: l.status, to, reason: extra.reason ?? null } });
        return updated!;
      });
    },

    async setTemperature(ctx: Ctx, id: string, temperature: Temperature) {
      if (!TEMPERATURES.includes(temperature)) throw invalid("Choose cold, warm or hot.");
      return db.tx(async (q) => {
        const l = await lock(q, ctx, id);
        const [updated] = await leads.update(q, { id }, { temperature, updatedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "leads", entity: "lead", entityId: id, ref: l.leadNo, action: "update", details: { temperature: { from: l.temperature, to: temperature } } });
        return updated!;
      });
    },

    followUps: {
      async add(ctx: Ctx, input: FollowUpInput) {
        const d = zFollowUpInput.parse(input);
        return db.tx(async (q) => {
          if (d.leadId) await lock(q, ctx, d.leadId);
          const f = await followUps.insert(q, { ...d, workspaceId: ctx.workspaceId, createdBy: ctx.actor ?? null });
          await audit(q, ctx, { module: "leads", entity: "follow_up", entityId: f.id, action: "create", details: { leadId: d.leadId, ref: d.refId, dueOn: d.dueOn } });
          return f;
        });
      },
      async complete(ctx: Ctx, id: string, outcome: string, doneOn?: string) {
        const text = z.string().trim().min(1, "Write what happened.").max(4000).parse(outcome);
        return db.tx(async (q) => {
          const f = await followUps.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
          if (!f) throw notFound("Follow-up");
          if (f.done) throw conflict("This follow-up is already done.");
          const [done] = await followUps.update(q, { id }, { done: true, outcome: text, doneOn: doneOn ?? today(ctx) });
          // Contacting a new lead moves it to "contacted".
          if (f.leadId) await q.query("update ld_leads set status = 'contacted', updated_at = now() where id = $1 and status = 'new'", [f.leadId]);
          await audit(q, ctx, { module: "leads", entity: "follow_up", entityId: id, action: "complete", details: { outcome: text } });
          return done!;
        });
      },
      /** Open follow-ups due on or before `on` (default today), for a reminders list. */
      async due(ctx: Ctx, query: { on?: string; assignedTo?: string } = {}) {
        const { rows } = await db.query(
          `select ${followUps.cols("f")}, l.lead_no as "leadNo", l.name as "leadName" from ld_follow_ups f
           left join ld_leads l on l.id = f.lead_id
           where f.workspace_id = $1 and not f.done and f.due_on <= $2 and ($3::text is null or f.assigned_to = $3)
           order by f.due_on, f.created_at`,
          [ctx.workspaceId, query.on ?? today(ctx), query.assignedTo ?? null],
        );
        return rows.map((r) => ({ ...followUps.map(r), leadNo: r.leadNo as string | null, leadName: r.leadName as string | null }));
      },
      forRecord: (ctx: Ctx, refType: string, refId: string) =>
        followUps.find(db, { workspaceId: ctx.workspaceId, refType, refId }, { orderBy: "done, due_on nulls last" }),
    },

    /** Lead counts by status and source, with win rate, for a dashboard. */
    async funnel(ctx: Ctx, range: { from?: string; to?: string } = {}) {
      const { rows } = await db.query(
        `select coalesce(source, 'Unknown') as source, status, count(*)::int as n, coalesce(sum(expected_value), 0)::float8 as value
         from ld_leads where workspace_id = $1 and ($2::date is null or lead_date >= $2) and ($3::date is null or lead_date <= $3)
         group by 1, 2`,
        [ctx.workspaceId, range.from ?? null, range.to ?? null],
      );
      const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>;
      const bySource = new Map<string, { source: string; total: number; won: number; lost: number }>();
      for (const r of rows) {
        byStatus[r.status as LeadStatus] += r.n;
        const s = bySource.get(r.source) ?? { source: r.source, total: 0, won: 0, lost: 0 };
        s.total += r.n;
        if (r.status === "won") s.won += r.n;
        if (r.status === "lost") s.lost += r.n;
        bySource.set(r.source, s);
      }
      const closed = byStatus.won + byStatus.lost;
      return {
        byStatus,
        bySource: [...bySource.values()].sort((a, b) => b.total - a.total),
        winRate: closed ? Math.round((byStatus.won / closed) * 1000) / 10 : null,
        openValue: rows.filter((r) => !["won", "lost"].includes(r.status)).reduce((a, r) => a + Number(r.value), 0),
      };
    },

    /**
     * For the enquiries module (purplerings' flow): a lead splits into enquiries, its first enquiry
     * qualifies it, an order wins it, and it is lost only when every enquiry is lost or cancelled.
     * These moves skip the manual status rules, which are for people changing a lead by hand.
     */
    enquiryLink() {
      const move = async (q: Queryable, ctx: Ctx, id: string, from: readonly LeadStatus[] | "any", to: LeadStatus, reason: string | null = null) => {
        const l = await lock(q, ctx, id);
        if (l.status === to || (from !== "any" && !from.includes(l.status))) return;
        await leads.update(q, { id }, { status: to, lostReason: to === "lost" ? reason : null, updatedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "leads", entity: "lead", entityId: id, ref: l.leadNo, action: "status", details: { from: l.status, to, reason, by: "enquiries" } });
      };
      return {
        async get(q: Queryable, ctx: Ctx, id: string, lockRow = false) {
          const l = lockRow ? await lock(q, ctx, id) : await leads.one(q, { workspaceId: ctx.workspaceId, id });
          return l && { id: l.id, leadNo: l.leadNo, name: l.name, phone: l.phone, email: l.email, customerId: l.customerId, status: l.status };
        },
        qualified: (q: Queryable, ctx: Ctx, id: string) => move(q, ctx, id, ["new", "contacted"], "qualified"),
        won: (q: Queryable, ctx: Ctx, id: string) => move(q, ctx, id, "any", "won"),
        lost: (q: Queryable, ctx: Ctx, id: string, reason: string) => move(q, ctx, id, ["new", "contacted", "qualified", "proposal"], "lost", reason),
        reopened: (q: Queryable, ctx: Ctx, id: string) => move(q, ctx, id, ["lost"], "qualified"),
      };
    },

    withTx: (q: Queryable) => createLeads({ ...options, db: inTransaction(q) }),
  };
}

export function leadRoutes(service: Leads): RouteGroup {
  const listQuery = zListQuery.extend({
    status: z.enum(LEAD_STATUSES).optional(),
    temperature: z.enum(TEMPERATURES).optional(),
    owner: z.string().optional(),
    open: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  });
  return {
    prefix: "leads",
    routes: [
      route.get("", "leads.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "leads.manage", (ctx, { body }) => service.create(ctx, body as LeadInput)),
      route.get("funnel", "leads.view", (ctx, { query }) => service.funnel(ctx, z.object({ from: zDate.optional(), to: zDate.optional() }).parse(query))),
      route.get("follow-ups/due", "leads.view", (ctx, { query }) =>
        service.followUps.due(ctx, z.object({ on: zDate.optional(), assignedTo: z.string().optional() }).parse(query)),
      ),
      route.post("follow-ups", "leads.manage", (ctx, { body }) => service.followUps.add(ctx, body as FollowUpInput)),
      route.post("follow-ups/:id/complete", "leads.manage", (ctx, { params, body }) => {
        const d = z.object({ outcome: z.string(), doneOn: zDate.optional() }).parse(body);
        return service.followUps.complete(ctx, params.id!, d.outcome, d.doneOn);
      }),
      route.get(":id", "leads.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.patch(":id", "leads.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as LeadInput)),
      route.post(":id/status", "leads.manage", (ctx, { params, body }) => {
        const d = z.object({ status: z.enum(LEAD_STATUSES), reason: z.string().max(1000).nullish(), customerId: z.string().nullish() }).parse(body);
        return service.setStatus(ctx, params.id!, d.status, d);
      }),
      route.post(":id/temperature", "leads.manage", (ctx, { params, body }) =>
        service.setTemperature(ctx, params.id!, z.object({ temperature: z.enum(TEMPERATURES) }).parse(body).temperature),
      ),
    ],
  };
}
