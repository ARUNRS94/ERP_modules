import { z } from "zod";
import {
  assertStatus,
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
  zListQuery,
  zMoney,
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
} from "@erp/core";

/*
 * Enquiries, as purplerings runs them: a lead (one client) splits into one enquiry per event or job
 * (Reception, Mehendi, Cocktail… or Kitchen, Wardrobes…). Each is quoted, revised and converted to an
 * order on its own, or lost with a reason. Enquiry numbers come from the lead: PR-L-500 → PR-E-500-1.
 */

export const ENQUIRY_STATUSES = ["ongoing", "quoted", "on_hold", "converted", "lost", "cancelled"] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

/** How likely it is to close: 25, 50, 75 or 100 per cent. */
export const SERIOUSNESS = ["S25", "S50", "S75", "S100"] as const;
export type Seriousness = (typeof SERIOUSNESS)[number];

export const CONTACT_MODES = ["call", "mail", "meet", "whatsapp", "video"] as const;
export type ContactMode = (typeof CONTACT_MODES)[number];

/** Statuses that still count as alive: the lead isn't lost while one of these remains. */
const ALIVE: readonly EnquiryStatus[] = ["ongoing", "quoted", "on_hold", "converted"];
/** Statuses in which an enquiry can be quoted, revised or converted. */
export const OPEN: readonly EnquiryStatus[] = ["ongoing", "quoted", "on_hold"];

export interface Enquiry {
  id: string;
  workspaceId: string;
  enquiryNo: string;
  leadId: string | null;
  /** Position within the lead: the 1 in PR-E-500-1. */
  idx: number | null;
  customerId: string | null;
  /** The client's name, copied from the customer or lead. */
  clientName: string;
  /** What the enquiry is for: an event type (Reception, Mehendi) or a job (Kitchen, Wardrobes). */
  type: string;
  category: string | null;
  scope: string | null;
  /** What the client needs, e.g. Decor, Flowers, Stage, Sound, Light. Quotation items are grouped by these. */
  aspects: string[];
  /** The event, delivery or need-by date. */
  eventDate: string | null;
  /** "Dates are not finalised." */
  dateTentative: boolean;
  eventTime: string | null;
  venue: string | null;
  guests: string | null;
  budget: number | null;
  budgetApprox: boolean;
  seriousness: Seriousness;
  contactMode: ContactMode;
  expectedMeet: string | null;
  actualMeet: string | null;
  handledBy: string | null;
  status: EnquiryStatus;
  lostReason: string | null;
  lostRemarks: string | null;
  lostOn: string | null;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

const enquiries = defineTable<Enquiry>("eq_enquiries", {
  id: "text",
  workspaceId: "text",
  enquiryNo: "text",
  leadId: "text",
  idx: "int",
  customerId: "text",
  clientName: "text",
  type: "text",
  category: "text",
  scope: "text",
  aspects: "json",
  eventDate: "date",
  dateTentative: "bool",
  eventTime: "text",
  venue: "text",
  guests: "text",
  budget: "num",
  budgetApprox: "bool",
  seriousness: "text",
  contactMode: "text",
  expectedMeet: "date",
  actualMeet: "date",
  handledBy: "text",
  status: "text",
  lostReason: "text",
  lostRemarks: "text",
  lostOn: "date",
  notes: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
});

export const manifest: ModuleManifest = {
  name: "enquiries",
  dependsOn: ["core"],
  permissions: {
    "enquiries.view": "See enquiries",
    "enquiries.manage": "Add and change enquiries, put them on hold, mark them lost or cancelled",
    "enquiries.reopen": "Re-open lost, cancelled or on-hold enquiries",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
-- One enquiry per event or job of a lead (purplerings). Numbers never change once issued.
create table eq_enquiries (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  enquiry_no text not null,
  lead_id text,
  idx int,
  customer_id text,
  client_name text not null,
  type text not null,
  category text,
  scope text,
  aspects jsonb not null default '[]'::jsonb,
  event_date date,
  date_tentative boolean not null default false,
  event_time text,
  venue text,
  guests text,
  budget numeric(14,2),
  budget_approx boolean not null default true,
  seriousness text not null default 'S25' check (seriousness in ('S25', 'S50', 'S75', 'S100')),
  contact_mode text not null default 'call' check (contact_mode in ('call', 'mail', 'meet', 'whatsapp', 'video')),
  expected_meet date,
  actual_meet date,
  handled_by text,
  status text not null default 'ongoing' check (status in ('ongoing', 'quoted', 'on_hold', 'converted', 'lost', 'cancelled')),
  lost_reason text,
  lost_remarks text,
  lost_on date,
  notes text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  check (lead_id is not null or customer_id is not null)
);
create unique index eq_enquiries_no_uq on eq_enquiries (workspace_id, enquiry_no);
create unique index eq_enquiries_lead_idx_uq on eq_enquiries (workspace_id, lead_id, idx) where lead_id is not null;
create index eq_enquiries_status_idx on eq_enquiries (workspace_id, status);
create index eq_enquiries_date_idx on eq_enquiries (workspace_id, event_date);
`,
    },
  ],
};

export const zEnquiryInput = z.object({
  /** The lead it belongs to. Give a lead, a customer, or both. */
  leadId: zOptRef,
  customerId: zOptRef,
  type: zText(80).min(1, "Choose what the enquiry is for (e.g. Reception)."),
  category: zOptText(80),
  scope: zOptText(200),
  aspects: z.array(zText(60).min(1)).max(50).default([]),
  eventDate: zOptDate,
  dateTentative: z.boolean().default(false),
  eventTime: zOptText(60),
  venue: zOptText(300),
  guests: zOptText(60),
  budget: zMoney.min(0).nullish().transform((v) => v ?? null),
  budgetApprox: z.boolean().default(true),
  seriousness: z.enum(SERIOUSNESS).default("S25"),
  contactMode: z.enum(CONTACT_MODES).default("call"),
  expectedMeet: zOptDate,
  actualMeet: zOptDate,
  handledBy: zOptText(120),
  notes: zOptText(4000),
});
export type EnquiryInput = z.input<typeof zEnquiryInput>;

/** A lead as enquiries need it (leads.enquiryLink() provides one). */
export interface LeadPort {
  get(
    q: Queryable,
    ctx: Ctx,
    id: string,
    lock?: boolean,
  ): Promise<{ id: string; leadNo: string; name: string; customerId: string | null; status: string } | null>;
  /** The lead's first enquiry: a new or contacted lead becomes qualified. */
  qualified(q: Queryable, ctx: Ctx, id: string): Promise<void>;
  /** An enquiry became an order. */
  won(q: Queryable, ctx: Ctx, id: string): Promise<void>;
  /** Every enquiry of the lead is lost or cancelled. */
  lost(q: Queryable, ctx: Ctx, id: string, reason: string): Promise<void>;
  /** A lost enquiry was re-opened. */
  reopened(q: Queryable, ctx: Ctx, id: string): Promise<void>;
}

/** What enquiries tell the quotations module (quotations.enquiryHooks() provides it). */
export interface QuotationHooks {
  /** The enquiry was lost or cancelled: its draft and sent revisions are rejected. */
  closed(q: Queryable, ctx: Ctx, enquiryId: string): Promise<void>;
}

/** What quotations need from an enquiry (enquiries.link() provides it). */
export interface EnquiryLink {
  forQuote(
    q: Queryable,
    ctx: Ctx,
    id: string,
    lock?: boolean,
  ): Promise<{ id: string; enquiryNo: string; status: EnquiryStatus; customerId: string | null; clientName: string; leadId: string | null; aspects: string[] }>;
  /** A revision was sent: an ongoing or on-hold enquiry becomes quoted. */
  quoted(q: Queryable, ctx: Ctx, id: string): Promise<void>;
  /** A revision became an order: the enquiry is converted and its lead won. */
  converted(q: Queryable, ctx: Ctx, id: string): Promise<void>;
}

export interface EnquiriesOptions {
  db: Pool | Db;
  leads?: LeadPort;
  customers?: PartyDirectory;
  quotations?: QuotationHooks;
  /**
   * The enquiry number for a lead's nth enquiry. Default: the lead number with "L-" turned into "E-",
   * then "-n" (L-00001 → E-00001-1, PR-L-500 → PR-E-500-1).
   */
  numberFromLead?: (leadNo: string, idx: number) => string;
  /** For enquiries without a lead. Default "ENQ-{seq:5}". */
  numberPattern?: string;
  yearStartMonth?: number;
}

export const enquiryNumberFromLead = (leadNo: string, idx: number) => `${/(^|-)L-/.test(leadNo) ? leadNo.replace(/(^|-)L-/, "$1E-") : leadNo}-${idx}`;

export type Enquiries = ReturnType<typeof createEnquiries>;

export function createEnquiries(options: EnquiriesOptions) {
  const db = toDb(options.db);
  const numberFromLead = options.numberFromLead ?? enquiryNumberFromLead;

  async function load(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const e = await enquiries.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!e) throw notFound("Enquiry");
    return e;
  }

  const leadPort = () => {
    if (!options.leads) throw invalid("Leads are not set up.", "leadId");
    return options.leads;
  };

  /** The client's name and customer, from the customer record or the lead. */
  async function client(q: Queryable, ctx: Ctx, d: { leadId: string | null; customerId: string | null }) {
    if (!d.leadId && !d.customerId) throw invalid("Choose the lead or the customer this enquiry is for.", "leadId");
    const lead = d.leadId ? await leadPort().get(q, ctx, d.leadId) : null;
    if (d.leadId && !lead) throw notFound("Lead");
    const customerId = d.customerId ?? lead?.customerId ?? null;
    let name = lead?.name ?? null;
    if (customerId && options.customers) {
      const c = await options.customers.get(q, ctx.workspaceId, customerId);
      if (!c) throw notFound("Customer");
      name = c.name;
    }
    if (!name) throw invalid("Set up the customers module to make enquiries without a lead.", "customerId");
    return { lead, customerId, clientName: name };
  }

  async function setStatus(q: Queryable, ctx: Ctx, e: Enquiry, values: Partial<Enquiry>, action: string, details: Record<string, unknown> = {}) {
    const [updated] = await enquiries.update(q, { id: e.id }, { ...values, updatedAt: new Date().toISOString() });
    await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: e.id, ref: e.enquiryNo, action, details: { from: e.status, to: updated!.status, ...details } });
    return updated!;
  }

  /** Lost or cancelled: open revisions are rejected, and the lead is lost once nothing else is alive. */
  async function close(q: Queryable, ctx: Ctx, e: Enquiry, to: "lost" | "cancelled", reason: string, remarks: string | null) {
    const updated = await setStatus(q, ctx, e, { status: to, lostReason: reason, lostRemarks: remarks, lostOn: today(ctx) }, to === "lost" ? "lost" : "cancel", { reason, remarks });
    await options.quotations?.closed(q, ctx, e.id);
    if (e.leadId) {
      const { rows } = await q.query("select 1 from eq_enquiries where workspace_id = $1 and lead_id = $2 and status = any($3) limit 1", [ctx.workspaceId, e.leadId, ALIVE]);
      if (!rows.length) await leadPort().lost(q, ctx, e.leadId, reason);
    }
    return updated;
  }

  const zReason = z.object({ reason: zText(200).min(1, "Give a reason."), remarks: zOptText(2000) });

  return {
    async get(ctx: Ctx, id: string) {
      const e = await load(db, ctx, id);
      const siblings = e.leadId
        ? await enquiries.find(db, { workspaceId: ctx.workspaceId, leadId: e.leadId }, { orderBy: "idx" }).then((all) => all.filter((x) => x.id !== id).map((x) => ({ id: x.id, enquiryNo: x.enquiryNo, type: x.type, status: x.status })))
        : [];
      return { ...e, siblings };
    },

    async list(
      ctx: Ctx,
      query: z.input<typeof zListQuery> & { status?: EnquiryStatus; type?: string; leadId?: string; customerId?: string; seriousness?: Seriousness; from?: string; to?: string } = {},
    ) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${enquiries.cols("e")} from eq_enquiries e
         where e.workspace_id = $1 and ($2::text is null or e.status = $2) and ($3::text is null or e.type = $3)
           and ($4::text is null or e.lead_id = $4) and ($5::text is null or e.customer_id = $5) and ($6::text is null or e.seriousness = $6)
           and ($7::date is null or e.event_date >= $7) and ($8::date is null or e.event_date <= $8)
           and ($9::text is null or e.enquiry_no ilike '%' || $9 || '%' or e.client_name ilike '%' || $9 || '%' or e.venue ilike '%' || $9 || '%')
         order by e.created_at desc limit $10 offset $11`,
        [ctx.workspaceId, query.status ?? null, query.type ?? null, query.leadId ?? null, query.customerId ?? null, query.seriousness ?? null, query.from ?? null, query.to ?? null, search || null, limit, offset],
      );
      return rows.map(enquiries.map);
    },

    async create(ctx: Ctx, input: EnquiryInput) {
      const d = zEnquiryInput.parse(input);
      return db.tx(async (q) => {
        const { lead, customerId, clientName } = await client(q, ctx, d);
        let enquiryNo: string;
        let idx: number | null = null;
        if (lead) {
          // Lock the lead so two enquiries made at once get different suffixes.
          await leadPort().get(q, ctx, lead.id, true);
          const { rows } = await q.query("select coalesce(max(idx), 0) + 1 as next from eq_enquiries where workspace_id = $1 and lead_id = $2", [ctx.workspaceId, lead.id]);
          idx = Number(rows[0].next);
          enquiryNo = numberFromLead(lead.leadNo, idx);
        } else {
          enquiryNo = await nextNumber(q, ctx, "enquiries.enquiry", options.numberPattern ?? "ENQ-{seq:5}", today(ctx), options);
        }
        const e = await enquiries.insert(q, { ...d, workspaceId: ctx.workspaceId, enquiryNo, idx, customerId, clientName, status: "ongoing", createdBy: ctx.actor ?? null });
        if (lead) await leadPort().qualified(q, ctx, lead.id);
        await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: e.id, ref: enquiryNo, action: "create", details: { type: e.type, client: clientName, eventDate: e.eventDate } });
        return e;
      });
    },

    /** Details can change while the enquiry is open. The lead, and so the number, never changes. */
    async update(ctx: Ctx, id: string, input: EnquiryInput) {
      const d = zEnquiryInput.parse(input);
      return db.tx(async (q) => {
        const e = await load(q, ctx, id, true);
        assertStatus(e.status, OPEN, `${e.enquiryNo} is ${e.status.replace("_", " ")}: re-open it to make changes.`);
        if (d.leadId && d.leadId !== e.leadId) throw invalid("An enquiry can't move to another lead. Make a new enquiry there instead.", "leadId");
        const { customerId, clientName } = await client(q, ctx, { leadId: e.leadId, customerId: d.customerId });
        const [updated] = await enquiries.update(q, { id }, { ...d, leadId: e.leadId, customerId, clientName, updatedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: id, ref: e.enquiryNo, action: "update", details: { seriousness: updated!.seriousness, eventDate: updated!.eventDate } });
        return updated!;
      });
    },

    async hold(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const e = await load(q, ctx, id, true);
        assertStatus(e.status, ["ongoing", "quoted"], `${e.enquiryNo} is ${e.status.replace("_", " ")}.`);
        return setStatus(q, ctx, e, { status: "on_hold" }, "hold");
      });
    },

    /** "Enquiry lost": the reason (e.g. Budget, Date clash, Went with another vendor) and remarks are kept. */
    async markLost(ctx: Ctx, id: string, input: { reason: string; remarks?: string | null }) {
      const d = zReason.parse(input);
      return db.tx(async (q) => {
        const e = await load(q, ctx, id, true);
        if (e.status === "converted") throw conflict(`${e.enquiryNo} is already an order: cancel the order instead.`);
        if (e.status === "lost") return e;
        return close(q, ctx, e, "lost", d.reason, d.remarks);
      });
    },

    /** The client called it off (the event was cancelled), as opposed to choosing someone else. */
    async cancel(ctx: Ctx, id: string, input: { reason: string; remarks?: string | null }) {
      const d = zReason.parse(input);
      return db.tx(async (q) => {
        const e = await load(q, ctx, id, true);
        assertStatus(e.status, OPEN, `${e.enquiryNo} is ${e.status.replace("_", " ")}: it can't be cancelled.`);
        return close(q, ctx, e, "cancelled", d.reason, d.remarks);
      });
    },

    /** Lost, cancelled or on-hold enquiries go back to ongoing, and a lost lead to qualified. */
    async reopen(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const e = await load(q, ctx, id, true);
        assertStatus(e.status, ["lost", "cancelled", "on_hold"], `${e.enquiryNo} is ${e.status.replace("_", " ")}: only lost, cancelled or on-hold enquiries can be re-opened.`);
        const updated = await setStatus(q, ctx, e, { status: "ongoing", lostReason: null, lostRemarks: null, lostOn: null }, "reopen");
        if (e.leadId) await leadPort().reopened(q, ctx, e.leadId);
        return updated;
      });
    },

    /** Enquiries by type with how many were converted and lost (purplerings' "Data" sheet), and by seriousness. */
    async summary(ctx: Ctx, range: { from?: string; to?: string } = {}) {
      const { rows } = await db.query(
        `select type, status, seriousness, count(*)::int as n from eq_enquiries
         where workspace_id = $1 and ($2::date is null or created_at::date >= $2) and ($3::date is null or created_at::date <= $3)
         group by type, status, seriousness`,
        [ctx.workspaceId, range.from ?? null, range.to ?? null],
      );
      const byType = new Map<string, { type: string; total: number; open: number; converted: number; lost: number; cancelled: number }>();
      const bySeriousness = Object.fromEntries(SERIOUSNESS.map((s) => [s, 0])) as Record<Seriousness, number>;
      for (const r of rows) {
        const t = byType.get(r.type) ?? { type: r.type, total: 0, open: 0, converted: 0, lost: 0, cancelled: 0 };
        t.total += r.n;
        if (OPEN.includes(r.status)) {
          t.open += r.n;
          bySeriousness[r.seriousness as Seriousness] += r.n;
        } else t[r.status as "converted" | "lost" | "cancelled"] += r.n;
        byType.set(r.type, t);
      }
      const types = [...byType.values()]
        .map((t) => ({ ...t, lostPct: t.total ? round2(((t.lost + t.cancelled) / t.total) * 100) : 0, conversionPct: t.total ? round2((t.converted / t.total) * 100) : 0 }))
        .sort((a, b) => b.total - a.total);
      return { byType: types, openBySeriousness: bySeriousness, total: types.reduce((n, t) => n + t.total, 0) };
    },

    /** For the quotations module. */
    link(): EnquiryLink {
      return {
        async forQuote(q, ctx, id, lock = false) {
          const e = await load(q, ctx, id, lock);
          return { id: e.id, enquiryNo: e.enquiryNo, status: e.status, customerId: e.customerId, clientName: e.clientName, leadId: e.leadId, aspects: e.aspects };
        },
        async quoted(q, ctx, id) {
          const e = await load(q, ctx, id, true);
          if (e.status === "ongoing" || e.status === "on_hold") await setStatus(q, ctx, e, { status: "quoted" }, "quoted");
        },
        async converted(q, ctx, id) {
          const e = await load(q, ctx, id, true);
          if (e.status === "converted") return;
          assertStatus(e.status, OPEN, `${e.enquiryNo} is ${e.status.replace("_", " ")}.`);
          await setStatus(q, ctx, e, { status: "converted" }, "converted");
          if (e.leadId) await leadPort().won(q, ctx, e.leadId);
        },
      };
    },

    withTx: (q: Queryable) => createEnquiries({ ...options, db: inTransaction(q) }),
  };
}

export function enquiryRoutes(service: Enquiries): RouteGroup {
  const listQuery = zListQuery.extend({
    status: z.enum(ENQUIRY_STATUSES).optional(),
    type: z.string().optional(),
    leadId: z.string().optional(),
    customerId: z.string().optional(),
    seriousness: z.enum(SERIOUSNESS).optional(),
    from: zDate.optional(),
    to: zDate.optional(),
  });
  const reason = z.object({ reason: z.string(), remarks: z.string().nullish() });
  return {
    prefix: "enquiries",
    routes: [
      route.get("", "enquiries.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "enquiries.manage", (ctx, { body }) => service.create(ctx, body as EnquiryInput)),
      route.get("summary", "enquiries.view", (ctx, { query }) => service.summary(ctx, z.object({ from: zDate.optional(), to: zDate.optional() }).parse(query))),
      route.get(":id", "enquiries.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put(":id", "enquiries.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as EnquiryInput)),
      route.post(":id/hold", "enquiries.manage", (ctx, { params }) => service.hold(ctx, params.id!)),
      route.post(":id/lost", "enquiries.manage", (ctx, { params, body }) => service.markLost(ctx, params.id!, reason.parse(body))),
      route.post(":id/cancel", "enquiries.manage", (ctx, { params, body }) => service.cancel(ctx, params.id!, reason.parse(body))),
      route.post(":id/reopen", "enquiries.reopen", (ctx, { params }) => service.reopen(ctx, params.id!)),
    ],
  };
}

