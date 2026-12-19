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
  zOptDate,
  zOptRef,
  zOptText,
  zRef,
  zText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type PartyDirectory,
  type Pool,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

export const ENQUIRY_STATUSES = ["open", "quoted", "converted", "lost", "closed"] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export const TEMPERATURES = ["cold", "warm", "hot"] as const;
export type Temperature = (typeof TEMPERATURES)[number];

/** A kind of enquiry and what it must carry. */
export interface EnquiryType {
  key: string;
  label: string;
  /** Needs at least one item. */
  requiresItems?: boolean;
  /** Needs a reference to an existing record, e.g. the order a service call is about. */
  requiresReference?: boolean;
  /** Needs a description of the issue (complaints, service calls). */
  requiresIssue?: boolean;
  /** Has a from–to period (AMC, rentals, subscriptions). */
  hasPeriod?: boolean;
  /** Goes through a quotation. Types that don't (service calls) become orders directly. Default true. */
  quotable?: boolean;
}

/** New order, AMC and service, as in the T3Test portal. */
export const DEFAULT_TYPES: EnquiryType[] = [
  { key: "new_order", label: "New Order", requiresItems: true },
  { key: "amc", label: "AMC", hasPeriod: true },
  { key: "service", label: "Service", requiresReference: true, requiresIssue: true, quotable: false },
];

export interface Enquiry {
  id: string;
  workspaceId: string;
  enquiryNo: string;
  enquiryDate: string;
  type: string;
  customerId: string;
  customerName: string;
  siteId: string | null;
  leadId: string | null;
  contactPerson: string | null;
  contactMobile: string | null;
  contactEmail: string | null;
  /** How it came in: phone, email, website, visit, reference… */
  source: string | null;
  subject: string | null;
  specification: string | null;
  requiredBy: string | null;
  issue: string | null;
  /** The record it is about, e.g. ("sales-order", id, "SO-00012"). */
  referenceType: string | null;
  referenceId: string | null;
  referenceNo: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  temperature: Temperature;
  status: EnquiryStatus;
  closeReason: string | null;
  /** The order made from it (via a quotation, or directly). */
  orderId: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface EnquiryItem {
  id: string;
  enquiryId: string;
  lineNo: number;
  itemId: string | null;
  name: string;
  specification: string | null;
  quantity: number;
  uom: string;
}

export interface EnquiryComment {
  id: string;
  enquiryId: string;
  comment: string;
  at: string;
  actor: string | null;
}

const enquiries = defineTable<Enquiry>("eq_enquiries", {
  id: "text",
  workspaceId: "text",
  enquiryNo: "text",
  enquiryDate: "date",
  type: "text",
  customerId: "text",
  customerName: "text",
  siteId: "text",
  leadId: "text",
  contactPerson: "text",
  contactMobile: "text",
  contactEmail: "text",
  source: "text",
  subject: "text",
  specification: "text",
  requiredBy: "date",
  issue: "text",
  referenceType: "text",
  referenceId: "text",
  referenceNo: "text",
  periodFrom: "date",
  periodTo: "date",
  temperature: "text",
  status: "text",
  closeReason: "text",
  orderId: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
  updatedBy: "text",
});
const items = defineTable<EnquiryItem>("eq_items", {
  id: "text",
  enquiryId: "text",
  lineNo: "int",
  itemId: "text",
  name: "text",
  specification: "text",
  quantity: "num",
  uom: "text",
});
const comments = defineTable<EnquiryComment>("eq_comments", {
  id: "text",
  enquiryId: "text",
  comment: "text",
  at: "time",
  actor: "text",
});

export const manifest: ModuleManifest = {
  name: "enquiries",
  dependsOn: ["core"],
  permissions: { "enquiries.view": "See enquiries", "enquiries.manage": "Add and work enquiries" },
  migrations: [
    {
      name: "001_init",
      sql: `
create table eq_enquiries (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  enquiry_no text not null,
  enquiry_date date not null,
  type text not null,
  customer_id text not null,
  customer_name text not null,
  site_id text,
  lead_id text,
  contact_person text,
  contact_mobile text,
  contact_email text,
  source text,
  subject text,
  specification text,
  required_by date,
  issue text,
  reference_type text,
  reference_id text,
  reference_no text,
  period_from date,
  period_to date,
  temperature text not null default 'warm' check (temperature in ('cold', 'warm', 'hot')),
  status text not null default 'open' check (status in ('open', 'quoted', 'converted', 'lost', 'closed')),
  close_reason text,
  order_id text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  updated_by text,
  unique (workspace_id, enquiry_no)
);
create index eq_enquiries_status_idx on eq_enquiries (workspace_id, status, enquiry_date desc);
create index eq_enquiries_customer_idx on eq_enquiries (workspace_id, customer_id);

create table eq_items (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references eq_enquiries(id) on delete cascade,
  line_no int not null,
  item_id text,
  name text not null,
  specification text,
  quantity numeric(14,3) not null check (quantity > 0),
  uom text not null default 'nos'
);
create index eq_items_enquiry_idx on eq_items (enquiry_id);

create table eq_comments (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references eq_enquiries(id) on delete cascade,
  comment text not null,
  at timestamptz not null default now(),
  actor text
);
create index eq_comments_enquiry_idx on eq_comments (enquiry_id, at);
`,
    },
  ],
};

export const zEnquiryItem = z.object({
  itemId: zOptRef,
  name: zText(200).min(1, "Enter the item name."),
  specification: zOptText(4000),
  quantity: z.number().positive("Quantity must be above 0."),
  uom: zText(16).default("nos"),
});
export const zEnquiryInput = z.object({
  enquiryDate: zDate.optional(),
  type: z.string().min(1, "Choose the enquiry type."),
  customerId: zRef,
  siteId: zOptRef,
  leadId: zOptRef,
  contactPerson: zOptText(120),
  contactMobile: zOptText(20),
  contactEmail: zEmail,
  source: zOptText(60),
  subject: zOptText(250),
  specification: zOptText(8000),
  requiredBy: zOptDate,
  issue: zOptText(4000),
  referenceType: zOptText(40),
  referenceId: zOptRef,
  referenceNo: zOptText(60),
  periodFrom: zOptDate,
  periodTo: zOptDate,
  temperature: z.enum(TEMPERATURES).default("warm"),
  items: z.array(zEnquiryItem).max(500).default([]),
  /** First comment, saved with a new enquiry. */
  comment: zOptText(4000),
});
export type EnquiryInput = z.input<typeof zEnquiryInput>;

/**
 * What quotations and sales orders use to work with enquiries, inside their own transaction.
 * Implemented by `enquiries.link()`.
 */
export interface EnquiryLink {
  /** Checks a quotation may be made for the enquiry and marks it quoted. */
  quote(q: Queryable, ctx: Ctx, enquiryId: string, customerId: string): Promise<{ enquiryNo: string }>;
  /** Reads an enquiry that becomes an order directly (e.g. a service call), with its items. */
  forOrder(q: Queryable, ctx: Ctx, enquiryId: string): Promise<{ enquiry: Enquiry; items: EnquiryItem[] }>;
  converted(q: Queryable, ctx: Ctx, enquiryId: string, orderId: string): Promise<void>;
  lost(q: Queryable, ctx: Ctx, enquiryId: string, reason: string | null): Promise<void>;
  comment(q: Queryable, ctx: Ctx, enquiryId: string, text: string): Promise<void>;
}

export interface EnquiriesOptions {
  db: Pool | Db;
  /** Resolves the customer's name (customers.directory(), or your own). */
  customers: PartyDirectory;
  types?: EnquiryType[];
  /** Default "ENQ-{seq:5}". */
  numberPattern?: string;
  yearStartMonth?: number;
}

export type Enquiries = ReturnType<typeof createEnquiries>;

export function createEnquiries(options: EnquiriesOptions) {
  const db = toDb(options.db);
  const types = options.types ?? DEFAULT_TYPES;
  const pattern = options.numberPattern ?? "ENQ-{seq:5}";

  const typeOf = (key: string) => {
    const t = types.find((x) => x.key === key);
    if (!t) throw invalid(`Choose one of: ${types.map((x) => x.label).join(", ")}.`, "type");
    return t;
  };

  async function lock(q: Queryable, ctx: Ctx, id: string) {
    const e = await enquiries.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
    if (!e) throw notFound("Enquiry");
    return e;
  }

  const addComment = (q: Queryable, ctx: Ctx, enquiryId: string, comment: string) =>
    comments.insert(q, { enquiryId, comment, actor: ctx.actor ?? null });

  function validate(d: z.output<typeof zEnquiryInput>) {
    const t = typeOf(d.type);
    if (t.requiresItems && !d.items.length) throw invalid(`Add at least one item to a ${t.label} enquiry.`, "items");
    if (t.requiresReference && !d.referenceId) throw invalid(`Choose the record this ${t.label} enquiry is about.`, "referenceId");
    if (t.requiresIssue && !d.issue) throw invalid("Describe the issue.", "issue");
    if (d.periodFrom && d.periodTo && d.periodTo < d.periodFrom) throw invalid("The period ends before it starts.", "periodTo");
    return t;
  }

  async function header(q: Queryable, ctx: Ctx, d: z.output<typeof zEnquiryInput>, t: EnquiryType) {
    const customer = await options.customers.get(q, ctx.workspaceId, d.customerId);
    if (!customer) throw notFound("Customer");
    return {
      type: d.type,
      customerId: customer.id,
      customerName: customer.name,
      siteId: d.siteId,
      leadId: d.leadId,
      contactPerson: d.contactPerson,
      contactMobile: d.contactMobile,
      contactEmail: d.contactEmail,
      source: d.source,
      subject: d.subject,
      specification: d.specification,
      requiredBy: d.requiredBy,
      issue: t.requiresIssue ? d.issue : null,
      referenceType: d.referenceId ? d.referenceType : null,
      referenceId: d.referenceId,
      referenceNo: d.referenceId ? d.referenceNo : null,
      periodFrom: t.hasPeriod ? d.periodFrom : null,
      periodTo: t.hasPeriod ? d.periodTo : null,
      temperature: d.temperature,
      updatedAt: new Date().toISOString(),
      updatedBy: ctx.actor ?? null,
    };
  }

  const saveItems = (q: Queryable, enquiryId: string, list: z.output<typeof zEnquiryItem>[]) =>
    items.insertMany(q, list.map((it, i) => ({ ...it, enquiryId, lineNo: i + 1 })));

  async function get(ctx: Ctx, id: string) {
    const e = await enquiries.one(db, { workspaceId: ctx.workspaceId, id });
    if (!e) throw notFound("Enquiry");
    return {
      ...e,
      items: await items.find(db, { enquiryId: id }, { orderBy: "line_no" }),
      comments: await comments.find(db, { enquiryId: id }, { orderBy: "at" }),
    };
  }

  return {
    types: () => types,
    get,

    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { status?: EnquiryStatus; type?: string; temperature?: Temperature; customerId?: string } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${enquiries.cols("e")} from eq_enquiries e
         where e.workspace_id = $1 and ($2::text is null or e.status = $2) and ($3::text is null or e.type = $3)
           and ($4::text is null or e.temperature = $4) and ($5::text is null or e.customer_id = $5)
           and ($6::text is null or e.enquiry_no ilike '%' || $6 || '%' or e.customer_name ilike '%' || $6 || '%' or e.subject ilike '%' || $6 || '%')
         order by e.enquiry_date desc, e.enquiry_no desc limit $7 offset $8`,
        [ctx.workspaceId, query.status ?? null, query.type ?? null, query.temperature ?? null, query.customerId ?? null, search || null, limit, offset],
      );
      return rows.map(enquiries.map);
    },

    async create(ctx: Ctx, input: EnquiryInput) {
      const d = zEnquiryInput.parse(input);
      const t = validate(d);
      return db.tx(async (q) => {
        const enquiryDate = d.enquiryDate ?? today(ctx);
        const enquiryNo = await nextNumber(q, ctx, "enquiries.enquiry", pattern, enquiryDate, options);
        const e = await enquiries.insert(q, {
          ...(await header(q, ctx, d, t)),
          enquiryNo,
          enquiryDate,
          workspaceId: ctx.workspaceId,
          createdBy: ctx.actor ?? null,
        });
        await saveItems(q, e.id, d.items);
        if (d.comment) await addComment(q, ctx, e.id, d.comment);
        await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: e.id, ref: enquiryNo, action: "create", details: { type: d.type, items: d.items.length } });
        return e;
      });
    },

    /** Open and quoted enquiries can be edited; the items are replaced. */
    async update(ctx: Ctx, id: string, input: EnquiryInput) {
      const d = zEnquiryInput.parse(input);
      const t = validate(d);
      return db.tx(async (q) => {
        const before = await lock(q, ctx, id);
        if (!["open", "quoted"].includes(before.status)) throw conflict("Only open enquiries can be edited.");
        const [e] = await enquiries.update(q, { id }, { ...(await header(q, ctx, d, t)), enquiryDate: d.enquiryDate ?? before.enquiryDate });
        await items.remove(q, { enquiryId: id });
        await saveItems(q, id, d.items);
        await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: id, ref: before.enquiryNo, action: "update", details: { items: d.items.length } });
        return e!;
      });
    },

    async comment(ctx: Ctx, id: string, text: string) {
      const comment = z.string().trim().min(1, "Write a comment first.").max(4000, "Keep the comment to 4000 characters.").parse(text);
      return db.tx(async (q) => {
        await lock(q, ctx, id);
        return addComment(q, ctx, id, comment);
      });
    },

    async setTemperature(ctx: Ctx, id: string, temperature: Temperature) {
      if (!TEMPERATURES.includes(temperature)) throw invalid("Choose cold, warm or hot.");
      return db.tx(async (q) => {
        const e = await lock(q, ctx, id);
        if (e.temperature === temperature) return e;
        const [updated] = await enquiries.update(q, { id }, { temperature, updatedAt: new Date().toISOString(), updatedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: id, ref: e.enquiryNo, action: "update", details: { temperature: { from: e.temperature, to: temperature } } });
        return updated!;
      });
    },

    /** Lost or closed (with a reason), or re-opened. An enquiry that became an order can't change. */
    async setStatus(ctx: Ctx, id: string, to: "lost" | "closed" | "open", reason?: string | null) {
      return db.tx(async (q) => {
        const e = await lock(q, ctx, id);
        if (e.status === "converted") throw conflict("An order has already been made from this enquiry.");
        if (to === "open" && !["lost", "closed"].includes(e.status)) throw conflict("Only lost or closed enquiries can be re-opened.");
        if (to !== "open" && !reason?.trim()) throw invalid("Give a reason.", "reason");
        const [updated] = await enquiries.update(q, { id }, { status: to, closeReason: to === "open" ? null : reason!.trim(), updatedAt: new Date().toISOString(), updatedBy: ctx.actor ?? null });
        await addComment(q, ctx, id, to === "open" ? "Re-opened." : `Marked ${to}: ${reason!.trim()}`);
        await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: id, ref: e.enquiryNo, action: "status", details: { from: e.status, to, reason } });
        return updated!;
      });
    },

    link(): EnquiryLink {
      return {
        async quote(q, ctx, enquiryId, customerId) {
          const e = await lock(q, ctx, enquiryId);
          if (typeOf(e.type).quotable === false) throw conflict(`${typeOf(e.type).label} enquiries become orders directly, not quotations.`);
          if (!["open", "quoted"].includes(e.status)) throw conflict("This enquiry is closed.");
          if (e.customerId !== customerId) throw invalid("The quotation's customer must be the enquiry's customer.", "customerId");
          if (e.status === "open") await enquiries.update(q, { id: enquiryId }, { status: "quoted", updatedAt: new Date().toISOString() });
          return { enquiryNo: e.enquiryNo };
        },
        async forOrder(q, ctx, enquiryId) {
          const e = await lock(q, ctx, enquiryId);
          if (e.orderId) throw conflict("An order has already been made from this enquiry.");
          if (!["open", "quoted"].includes(e.status)) throw conflict("This enquiry is closed.");
          return { enquiry: e, items: await items.find(q, { enquiryId }, { orderBy: "line_no" }) };
        },
        async converted(q, ctx, enquiryId, orderId) {
          const e = await lock(q, ctx, enquiryId);
          await enquiries.update(q, { id: enquiryId }, { status: "converted", orderId, updatedAt: new Date().toISOString() });
          await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: enquiryId, ref: e.enquiryNo, action: "status", details: { from: e.status, to: "converted", orderId } });
        },
        async lost(q, ctx, enquiryId, reason) {
          const e = await lock(q, ctx, enquiryId);
          if (e.status === "converted") return;
          await enquiries.update(q, { id: enquiryId }, { status: "lost", closeReason: reason, updatedAt: new Date().toISOString() });
          await audit(q, ctx, { module: "enquiries", entity: "enquiry", entityId: enquiryId, ref: e.enquiryNo, action: "status", details: { from: e.status, to: "lost", reason } });
        },
        async comment(q, ctx, enquiryId, text) {
          await addComment(q, ctx, enquiryId, text);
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
    temperature: z.enum(TEMPERATURES).optional(),
    customerId: z.string().optional(),
  });
  return {
    prefix: "enquiries",
    routes: [
      route.get("", "enquiries.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "enquiries.manage", (ctx, { body }) => service.create(ctx, body as EnquiryInput)),
      route.get("types", "enquiries.view", () => service.types()),
      route.get(":id", "enquiries.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put(":id", "enquiries.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as EnquiryInput)),
      route.post(":id/comments", "enquiries.manage", (ctx, { params, body }) =>
        service.comment(ctx, params.id!, z.object({ comment: z.string() }).parse(body).comment),
      ),
      route.post(":id/temperature", "enquiries.manage", (ctx, { params, body }) =>
        service.setTemperature(ctx, params.id!, z.object({ temperature: z.enum(TEMPERATURES) }).parse(body).temperature),
      ),
      route.post(":id/status", "enquiries.manage", (ctx, { params, body }) => {
        const d = z.object({ status: z.enum(["lost", "closed", "open"]), reason: z.string().max(1000).nullish() }).parse(body);
        return service.setStatus(ctx, params.id!, d.status, d.reason);
      }),
    ],
  };
}
