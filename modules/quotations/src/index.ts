import { z } from "zod";
import {
  assertStatus,
  audit,
  can,
  conflict,
  defineTable,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  priceLine,
  round2,
  route,
  sum,
  today,
  toDb,
  zDate,
  zListQuery,
  zMoney,
  zOptDate,
  zOptRef,
  zOptText,
  zPercent,
  zText,
  type Ctx,
  type Db,
  type DocLine,
  type ModuleManifest,
  type PartyDirectory,
  type Pool,
  type Queryable,
  type RequestContext,
  type RouteGroup,
} from "@erp/core";

/*
 * Quotations, as purplerings runs them: one quotation per enquiry (same number), made of revisions.
 * Rev 0 is the first; a sent revision is locked, and any change makes Rev 1, Rev 2… copied from the
 * latest with a reason. Items are grouped by aspect (Decor, Flowers, Stage…) and carry an internal
 * cost for margin. Discount and GST apply to the whole revision. Converting accepts one revision.
 */

export const REVISION_STATUSES = ["draft", "sent", "accepted", "rejected", "superseded"] as const;
export type RevisionStatus = (typeof REVISION_STATUSES)[number];

export interface Quotation {
  id: string;
  workspaceId: string;
  /** The enquiry's number (PR-E-500-1), or its own number when there is no enquiry. */
  quoteNo: string;
  enquiryId: string | null;
  customerId: string | null;
  clientName: string;
  /** The order made from it. */
  orderId: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

export interface Revision {
  id: string;
  quotationId: string;
  revNo: number;
  status: RevisionStatus;
  quoteDate: string;
  validUntil: string | null;
  discountType: "amount" | "percent";
  discountValue: number;
  taxRate: number;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  total: number;
  costTotal: number;
  /** Why this revision was made ("Initial quotation", "Client cut the flower budget"). */
  changeSummary: string | null;
  notes: string | null;
  terms: string | null;
  sentOn: string | null;
  decidedOn: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

export interface QuoteItem {
  id: string;
  revisionId: string;
  sortOrder: number;
  /** The group it prints under: Decor, Flowers, Stage… */
  aspect: string | null;
  itemId: string | null;
  element: string;
  subItem: string | null;
  details: string | null;
  size: string | null;
  unit: string;
  qty: number;
  rate: number;
  /** Internal cost of one unit, for margin. Hidden from people without quotations.cost. */
  cost: number;
  amount: number;
}

const quotations = defineTable<Quotation>("qt_quotations", {
  id: "text",
  workspaceId: "text",
  quoteNo: "text",
  enquiryId: "text",
  customerId: "text",
  clientName: "text",
  orderId: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
});

const revisions = defineTable<Revision>("qt_revisions", {
  id: "text",
  quotationId: "text",
  revNo: "int",
  status: "text",
  quoteDate: "date",
  validUntil: "date",
  discountType: "text",
  discountValue: "num",
  taxRate: "num",
  subtotal: "num",
  discountAmount: "num",
  taxAmount: "num",
  total: "num",
  costTotal: "num",
  changeSummary: "text",
  notes: "text",
  terms: "text",
  sentOn: "date",
  decidedOn: "date",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
});

const items = defineTable<QuoteItem>("qt_items", {
  id: "text",
  revisionId: "text",
  sortOrder: "int",
  aspect: "text",
  itemId: "text",
  element: "text",
  subItem: "text",
  details: "text",
  size: "text",
  unit: "text",
  qty: "num",
  rate: "num",
  cost: "num",
  amount: "num",
});

export const manifest: ModuleManifest = {
  name: "quotations",
  dependsOn: ["core"],
  permissions: {
    "quotations.view": "See quotations",
    "quotations.manage": "Make, revise and send quotations",
    "quotations.cost": "See internal costs and margins",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table qt_quotations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  quote_no text not null,
  enquiry_id text,
  customer_id text,
  client_name text not null,
  order_id text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now()
);
create unique index qt_quotations_no_uq on qt_quotations (workspace_id, quote_no);
create unique index qt_quotations_enquiry_uq on qt_quotations (workspace_id, enquiry_id) where enquiry_id is not null;

create table qt_revisions (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references qt_quotations(id) on delete cascade,
  rev_no int not null,
  status text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'rejected', 'superseded')),
  quote_date date not null,
  valid_until date,
  discount_type text not null default 'amount' check (discount_type in ('amount', 'percent')),
  discount_value numeric(14,2) not null default 0,
  tax_rate numeric(5,2) not null default 18,
  subtotal numeric(14,2) not null default 0,
  discount_amount numeric(14,2) not null default 0,
  tax_amount numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  cost_total numeric(14,2) not null default 0,
  change_summary text,
  notes text,
  terms text,
  sent_on date,
  decided_on date,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  unique (quotation_id, rev_no)
);
-- At most one draft revision per quotation.
create unique index qt_revisions_one_draft on qt_revisions (quotation_id) where status = 'draft';

create table qt_items (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references qt_revisions(id) on delete cascade,
  sort_order int not null default 0,
  aspect text,
  item_id text,
  element text not null,
  sub_item text,
  details text,
  size text,
  unit text not null default 'nos',
  qty numeric(12,3) not null default 1 check (qty >= 0),
  rate numeric(14,2) not null default 0 check (rate >= 0),
  cost numeric(14,2) not null default 0 check (cost >= 0),
  amount numeric(14,2) not null default 0
);
create index qt_items_revision_idx on qt_items (revision_id, sort_order);
`,
    },
  ],
};

export const zItemInput = z.object({
  aspect: zOptText(60),
  itemId: zOptRef,
  element: zText(200).min(1, "Enter the item."),
  subItem: zOptText(200),
  details: zOptText(2000),
  size: zOptText(60),
  unit: zText(16).min(1).default("nos"),
  qty: z.number().min(0, "A quantity can't be negative.").max(1e9).default(1),
  rate: zMoney.min(0, "A rate can't be negative.").default(0),
  cost: zMoney.min(0, "A cost can't be negative.").default(0),
});
export type ItemInput = z.input<typeof zItemInput>;

export const zRevisionInput = z.object({
  quoteDate: zDate.optional(),
  validUntil: zOptDate,
  discountType: z.enum(["amount", "percent"]).default("amount"),
  discountValue: zMoney.min(0, "A discount can't be negative.").default(0),
  taxRate: zPercent.optional(),
  changeSummary: zOptText(500),
  notes: zOptText(4000),
  terms: zOptText(8000),
  items: z.array(zItemInput).max(1000),
});
export type RevisionInput = z.input<typeof zRevisionInput>;

export const zQuotationInput = z
  .object({
    enquiryId: zOptRef,
    /** For a quotation without an enquiry. */
    customerId: zOptRef,
  })
  .refine((d) => d.enquiryId || d.customerId, { message: "Choose the enquiry (or the customer) to quote.", path: ["enquiryId"] });

/** What quotations need from enquiries (enquiries.link() provides it). */
export interface EnquiryPort {
  forQuote(
    q: Queryable,
    ctx: Ctx,
    id: string,
    lock?: boolean,
  ): Promise<{ id: string; enquiryNo: string; status: string; customerId: string | null; clientName: string; leadId: string | null }>;
  quoted(q: Queryable, ctx: Ctx, id: string): Promise<void>;
  converted(q: Queryable, ctx: Ctx, id: string): Promise<void>;
}

/** What sales orders get when converting (matches sales-orders' QuotationPort). */
export interface QuotationSource {
  take(
    q: Queryable,
    ctx: Ctx,
    quotationId: string,
    revisionId?: string | null,
  ): Promise<{ quotation: { id: string; customerId: string; enquiryId: string | null; notes: string | null; quoteNo: string; revision: number }; lines: DocLine[] }>;
  ordered(q: Queryable, ctx: Ctx, quotationId: string, orderId: string): Promise<void>;
}

export interface QuotationsOptions {
  db: Pool | Db;
  enquiries?: EnquiryPort;
  /** For quotations without an enquiry. */
  customers?: PartyDirectory;
  /** GST on a new quotation. Default 18. */
  taxRate?: number;
  /** Days a quotation is valid. Default 15. */
  validityDays?: number;
  /** Terms printed on new quotations. */
  terms?: string | null;
  /** For quotations without an enquiry. Default "QT-{seq:5}". */
  numberPattern?: string;
  yearStartMonth?: number;
}

const OPEN_ENQUIRY = ["ongoing", "quoted", "on_hold"];

/** "PR-E-500-1 Rev 2". */
export const revisionLabel = (quoteNo: string, revNo: number) => `${quoteNo} Rev ${revNo}`;

/** Totals as purplerings works them out: discount on the subtotal (never more than it), GST on the rest. */
export function totals(
  rows: readonly { qty: number; rate: number; cost: number }[],
  header: { discountType: "amount" | "percent"; discountValue: number; taxRate: number },
) {
  const subtotal = sum(rows.map((r) => round2(r.qty * r.rate)));
  const costTotal = sum(rows.map((r) => round2(r.qty * r.cost)));
  const raw = header.discountType === "percent" ? round2((subtotal * header.discountValue) / 100) : header.discountValue;
  const discountAmount = Math.min(Math.max(raw, 0), subtotal);
  const taxAmount = round2(((subtotal - discountAmount) * header.taxRate) / 100);
  return { subtotal, discountAmount, taxAmount, total: round2(subtotal - discountAmount + taxAmount), costTotal };
}

type ItemLike = Pick<QuoteItem, "aspect" | "element" | "subItem" | "details" | "size" | "qty" | "unit" | "rate">;
export type DiffRow<T extends ItemLike = QuoteItem> =
  | { kind: "added"; item: T }
  | { kind: "removed"; item: T }
  | { kind: "changed"; item: T; before: T; fields: string[] };

const itemKey = (i: ItemLike) => [i.aspect ?? "", i.element, i.subItem ?? ""].join("|").toLowerCase().trim();

/** Line-by-line comparison of two revisions, matched on aspect + element + sub item (as purplerings does). */
export function diffItems<T extends ItemLike>(before: readonly T[], after: readonly T[]): DiffRow<T>[] {
  const pool = new Map<string, T[]>();
  for (const b of before) pool.set(itemKey(b), [...(pool.get(itemKey(b)) ?? []), b]);
  const out: DiffRow<T>[] = [];
  for (const a of after) {
    const b = pool.get(itemKey(a))?.shift();
    if (!b) {
      out.push({ kind: "added", item: a });
      continue;
    }
    const fields = (["details", "size", "qty", "unit", "rate"] as const).filter((f) =>
      f === "qty" || f === "rate" ? Number(a[f]) !== Number(b[f]) : (a[f] ?? "") !== (b[f] ?? ""),
    );
    if (fields.length) out.push({ kind: "changed", item: a, before: b, fields });
  }
  for (const list of pool.values()) for (const b of list) out.push({ kind: "removed", item: b });
  return out;
}

export type Quotations = ReturnType<typeof createQuotations>;

export function createQuotations(options: QuotationsOptions) {
  const db = toDb(options.db);
  const defaultTax = options.taxRate ?? 18;
  const validity = options.validityDays ?? 15;
  const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const touch = () => new Date().toISOString();

  async function loadQuotation(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const qt = await quotations.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!qt) throw notFound("Quotation");
    return qt;
  }

  /** A revision with its quotation, checked to belong to the workspace. */
  async function loadRevision(q: Queryable, ctx: Ctx, revId: string, lock = false) {
    const { rows } = await q.query(
      `select r.id from qt_revisions r join qt_quotations q on q.id = r.quotation_id where r.id::text = $1 and q.workspace_id = $2`,
      [revId, ctx.workspaceId],
    );
    if (!rows.length) throw notFound("Revision");
    const rev = (await revisions.one(q, { id: revId }, { lock }))!;
    const qt = await loadQuotation(q, ctx, rev.quotationId, lock);
    return { rev, qt };
  }

  const enquiryPort = () => {
    if (!options.enquiries) throw invalid("Enquiries are not set up.", "enquiryId");
    return options.enquiries;
  };

  /** Quoting, revising and converting need the enquiry to be open. */
  async function assertEnquiryOpen(q: Queryable, ctx: Ctx, qt: Quotation, lock = false) {
    if (!qt.enquiryId) return;
    const e = await enquiryPort().forQuote(q, ctx, qt.enquiryId, lock);
    if (!OPEN_ENQUIRY.includes(e.status)) throw conflict(`Enquiry ${e.enquiryNo} is ${e.status.replace("_", " ")}: re-open it first.`);
  }

  async function recalc(q: Queryable, rev: Revision) {
    const rows = await items.find(q, { revisionId: rev.id });
    const [updated] = await revisions.update(q, { id: rev.id }, { ...totals(rows, rev), updatedAt: touch() });
    return updated!;
  }

  const event = (q: Queryable, ctx: Ctx, qt: Quotation, rev: Pick<Revision, "id" | "revNo">, action: string, details: Record<string, unknown> = {}) =>
    audit(q, ctx, { module: "quotations", entity: "revision", entityId: rev.id, ref: revisionLabel(qt.quoteNo, rev.revNo), action, details });

  async function full(q: Queryable, qt: Quotation, rev: Revision) {
    const list = await items.find(q, { revisionId: rev.id }, { orderBy: "sort_order" });
    const net = round2(rev.subtotal - rev.discountAmount);
    return {
      ...rev,
      label: revisionLabel(qt.quoteNo, rev.revNo),
      items: list,
      margin: round2(net - rev.costTotal),
      marginPct: net > 0 ? round2(((net - rev.costTotal) / net) * 100) : null,
    };
  }

  const service = {
    /** Starts the quotation for an enquiry with a draft Rev 0. Asking again returns the same quotation. */
    async create(ctx: Ctx, input: z.input<typeof zQuotationInput>) {
      const d = zQuotationInput.parse(input);
      return db.tx(async (q) => {
        let quoteNo: string;
        let customerId = d.customerId;
        let clientName: string;
        if (d.enquiryId) {
          const existing = await quotations.one(q, { workspaceId: ctx.workspaceId, enquiryId: d.enquiryId });
          if (existing) return existing;
          const e = await enquiryPort().forQuote(q, ctx, d.enquiryId, true);
          if (!OPEN_ENQUIRY.includes(e.status)) throw conflict(`Enquiry ${e.enquiryNo} is ${e.status.replace("_", " ")}.`);
          quoteNo = e.enquiryNo;
          customerId = customerId ?? e.customerId;
          clientName = e.clientName;
        } else {
          if (!options.customers) throw invalid("Set up customers to quote without an enquiry.", "customerId");
          const c = await options.customers.get(q, ctx.workspaceId, customerId!);
          if (!c) throw notFound("Customer");
          clientName = c.name;
          quoteNo = await nextNumber(q, ctx, "quotations.quotation", options.numberPattern ?? "QT-{seq:5}", today(ctx), options);
        }
        const qt = await quotations.insert(q, {
          workspaceId: ctx.workspaceId,
          quoteNo,
          enquiryId: d.enquiryId,
          customerId,
          clientName,
          createdBy: ctx.actor ?? null,
        });
        const date = today(ctx);
        const rev = await revisions.insert(q, {
          quotationId: qt.id,
          revNo: 0,
          status: "draft",
          quoteDate: date,
          validUntil: addDays(date, validity),
          taxRate: defaultTax,
          terms: options.terms ?? null,
          changeSummary: "Initial quotation",
          createdBy: ctx.actor ?? null,
        });
        await event(q, ctx, qt, rev, "create", { client: clientName });
        return qt;
      });
    },

    /** The quotation with every revision (newest first) and its items. */
    async get(ctx: Ctx, id: string) {
      const qt = await loadQuotation(db, ctx, id);
      const revs = await revisions.find(db, { quotationId: id }, { orderBy: "rev_no desc" });
      const all = await Promise.all(revs.map((r) => full(db, qt, r)));
      const accepted = all.find((r) => r.status === "accepted") ?? null;
      return {
        ...qt,
        status: accepted ? "accepted" : (all[0]?.status ?? "draft"),
        current: accepted ?? all[0] ?? null,
        draft: all.find((r) => r.status === "draft") ?? null,
        revisions: all,
      };
    },

    async getByEnquiry(ctx: Ctx, enquiryId: string) {
      const qt = await quotations.one(db, { workspaceId: ctx.workspaceId, enquiryId });
      return qt ? service.get(ctx, qt.id) : null;
    },

    async revision(ctx: Ctx, revId: string) {
      const { rev, qt } = await loadRevision(db, ctx, revId);
      return { ...(await full(db, qt, rev)), quotation: qt };
    },

    /** Quotations with their latest (or accepted) revision. */
    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { status?: RevisionStatus; enquiryId?: string; customerId?: string } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${quotations.cols("q")}, r.id as "revisionId", r.rev_no as "revNo", r.status, r.total::float8 as total,
                r.quote_date::text as "quoteDate", r.valid_until::text as "validUntil"
         from qt_quotations q
         join lateral (select * from qt_revisions r where r.quotation_id = q.id order by (r.status = 'accepted') desc, r.rev_no desc limit 1) r on true
         where q.workspace_id = $1 and ($2::text is null or r.status = $2) and ($3::text is null or q.enquiry_id = $3)
           and ($4::text is null or q.customer_id = $4)
           and ($5::text is null or q.quote_no ilike '%' || $5 || '%' or q.client_name ilike '%' || $5 || '%')
         order by q.updated_at desc limit $6 offset $7`,
        [ctx.workspaceId, query.status ?? null, query.enquiryId ?? null, query.customerId ?? null, search || null, limit, offset],
      );
      return rows.map((r) => ({
        ...quotations.map(r),
        revisionId: r.revisionId as string,
        revNo: r.revNo as number,
        status: r.status as RevisionStatus,
        total: Number(r.total),
        quoteDate: r.quoteDate as string,
        validUntil: r.validUntil as string | null,
      }));
    },

    /**
     * Saves a draft revision's header and its whole item list, then works out the totals.
     * An amount discount larger than the subtotal is capped at the subtotal.
     */
    async saveRevision(ctx: Ctx, revId: string, input: RevisionInput) {
      const d = zRevisionInput.parse(input);
      return db.tx(async (q) => {
        const { rev, qt } = await loadRevision(q, ctx, revId, true);
        assertStatus(rev.status, ["draft"], `${revisionLabel(qt.quoteNo, rev.revNo)} is ${rev.status} and locked. Make a new revision to change it.`);
        await assertEnquiryOpen(q, ctx, qt);
        const [header] = await revisions.update(q, { id: revId }, {
          quoteDate: d.quoteDate ?? rev.quoteDate,
          validUntil: d.validUntil,
          discountType: d.discountType,
          discountValue: d.discountValue,
          taxRate: d.taxRate ?? rev.taxRate,
          changeSummary: d.changeSummary ?? rev.changeSummary,
          notes: d.notes,
          terms: d.terms,
        });
        await items.remove(q, { revisionId: revId });
        if (d.items.length) {
          await items.insertMany(q, d.items.map((r, i) => ({ ...r, revisionId: revId, sortOrder: i, amount: round2(r.qty * r.rate) })));
        }
        const saved = await recalc(q, header!);
        await quotations.update(q, { id: qt.id }, { updatedAt: touch() });
        await event(q, ctx, qt, rev, "save", { items: d.items.length, oldTotal: rev.total, newTotal: saved.total });
        return full(q, qt, saved);
      });
    },

    /** Sends a draft to the client. It is locked from now on, and an earlier sent revision is superseded. */
    async send(ctx: Ctx, revId: string) {
      return db.tx(async (q) => {
        const { rev, qt } = await loadRevision(q, ctx, revId, true);
        assertStatus(rev.status, ["draft"], "Only a draft revision can be sent.");
        await assertEnquiryOpen(q, ctx, qt, true);
        const { rows } = await q.query("select 1 from qt_items where revision_id = $1 limit 1", [revId]);
        if (!rows.length) throw invalid("Add at least one item before sending.");
        await q.query(
          "update qt_revisions set status = 'superseded', updated_at = now() where quotation_id = $1 and id <> $2 and status = 'sent'",
          [qt.id, revId],
        );
        const [sent] = await revisions.update(q, { id: revId }, { status: "sent", sentOn: today(ctx), updatedAt: touch() });
        if (qt.enquiryId) await enquiryPort().quoted(q, ctx, qt.enquiryId);
        await quotations.update(q, { id: qt.id }, { updatedAt: touch() });
        await event(q, ctx, qt, rev, "send", { total: rev.total });
        return sent!;
      });
    },

    /** Starts the next revision, copied from the latest, with why it is being made. */
    async revise(ctx: Ctx, quotationId: string, summary?: string | null) {
      const why = z.string().trim().max(500).nullish().parse(summary);
      return db.tx(async (q) => {
        const qt = await loadQuotation(q, ctx, quotationId, true);
        await assertEnquiryOpen(q, ctx, qt);
        const revs = await revisions.find(q, { quotationId }, { orderBy: "rev_no desc" });
        if (revs.some((r) => r.status === "draft")) throw conflict("A draft revision already exists. Edit or send it first.");
        if (revs.some((r) => r.status === "accepted")) throw conflict("This quotation has already been accepted.");
        const last = revs[0]!;
        const date = today(ctx);
        const next = await revisions.insert(q, {
          quotationId,
          revNo: last.revNo + 1,
          status: "draft",
          quoteDate: date,
          validUntil: addDays(date, validity),
          discountType: last.discountType,
          discountValue: last.discountValue,
          taxRate: last.taxRate,
          notes: last.notes,
          terms: last.terms,
          changeSummary: why || `Revision ${last.revNo + 1}`,
          createdBy: ctx.actor ?? null,
        });
        const copied = await items.find(q, { revisionId: last.id }, { orderBy: "sort_order" });
        if (copied.length) await items.insertMany(q, copied.map(({ id: _id, revisionId: _rev, ...it }) => ({ ...it, revisionId: next.id })));
        const saved = await recalc(q, next);
        await quotations.update(q, { id: quotationId }, { updatedAt: touch() });
        await event(q, ctx, qt, next, "revise", { fromRev: last.revNo, summary: why ?? null });
        return full(q, qt, saved);
      });
    },

    /** Throws away a draft revision after Rev 0 (the revisions before it stay as they were). */
    async discardDraft(ctx: Ctx, revId: string) {
      return db.tx(async (q) => {
        const { rev, qt } = await loadRevision(q, ctx, revId, true);
        assertStatus(rev.status, ["draft"], "Only a draft revision can be discarded.");
        if (rev.revNo === 0) throw conflict("Rev 0 is the quotation itself: mark the enquiry lost or cancelled instead.");
        await revisions.remove(q, { id: revId });
        await event(q, ctx, qt, rev, "discard");
        return { ok: true };
      });
    },

    /** What changed between a revision and another one (by default the one before it). */
    async diff(ctx: Ctx, revId: string, againstRevId?: string) {
      const { rev, qt } = await loadRevision(db, ctx, revId);
      const before = againstRevId
        ? (await loadRevision(db, ctx, againstRevId)).rev
        : await revisions.one(db, { quotationId: qt.id, revNo: rev.revNo - 1 });
      if (!before || before.quotationId !== qt.id) throw notFound("Earlier revision");
      const [a, b] = await Promise.all([
        items.find(db, { revisionId: before.id }, { orderBy: "sort_order" }),
        items.find(db, { revisionId: rev.id }, { orderBy: "sort_order" }),
      ]);
      return {
        from: revisionLabel(qt.quoteNo, before.revNo),
        to: revisionLabel(qt.quoteNo, rev.revNo),
        totalBefore: before.total,
        totalAfter: rev.total,
        change: round2(rev.total - before.total),
        rows: diffItems(a, b),
      };
    },

    /** Rev 0 against the accepted (or latest sent) value: how much negotiation took off. */
    async negotiation(ctx: Ctx, range: { from?: string; to?: string } = {}) {
      const { rows } = await db.query(
        `select q.id, q.quote_no, q.client_name,
                (select total from qt_revisions where quotation_id = q.id and rev_no = 0)::float8 as first,
                f.total::float8 as final, f.rev_no as final_rev, f.status as final_status
         from qt_quotations q
         join lateral (select * from qt_revisions r where r.quotation_id = q.id and r.status <> 'draft'
                       order by (r.status = 'accepted') desc, r.rev_no desc limit 1) f on true
         where q.workspace_id = $1 and ($2::date is null or q.created_at::date >= $2) and ($3::date is null or q.created_at::date <= $3)
         order by q.created_at desc`,
        [ctx.workspaceId, range.from ?? null, range.to ?? null],
      );
      const list = rows.map((r) => {
        const first = Number(r.first);
        const final = Number(r.final);
        return {
          quotationId: r.id as string,
          quoteNo: r.quote_no as string,
          clientName: r.client_name as string,
          firstValue: first,
          finalValue: final,
          finalRev: r.final_rev as number,
          accepted: r.final_status === "accepted",
          change: round2(final - first),
          changePct: first ? round2(((final - first) / first) * 100) : 0,
        };
      });
      const acc = list.filter((l) => l.accepted);
      return {
        quotations: list,
        accepted: {
          count: acc.length,
          firstValue: sum(acc.map((l) => l.firstValue)),
          finalValue: sum(acc.map((l) => l.finalValue)),
          averageChangePct: acc.length ? round2(acc.reduce((n, l) => n + l.changePct, 0) / acc.length) : 0,
        },
      };
    },

    /** For the enquiries module: a lost or cancelled enquiry's draft and sent revisions are rejected. */
    enquiryHooks() {
      return {
        async closed(q: Queryable, ctx: Ctx, enquiryId: string) {
          const qt = await quotations.one(q, { workspaceId: ctx.workspaceId, enquiryId });
          if (!qt) return;
          const { rows } = await q.query(
            `update qt_revisions set status = 'rejected', decided_on = $2, updated_at = now()
             where quotation_id = $1 and status in ('draft', 'sent') returning id, rev_no`,
            [qt.id, today(ctx)],
          );
          for (const r of rows) await event(q, ctx, qt, { id: r.id, revNo: r.rev_no }, "reject", { reason: "enquiry closed" });
        },
      };
    },

    /**
     * For sales orders: accepts a revision (the one given, else the latest sent, else the draft),
     * supersedes the other sent ones and returns its items as order lines. The revision discount is
     * shared across the lines by value, and the revision's GST rate goes on every line.
     */
    orderSource(): QuotationSource {
      return {
        async take(q, ctx, quotationId, revisionId) {
          const qt = await loadQuotation(q, ctx, quotationId, true);
          if (qt.orderId) throw conflict(`${qt.quoteNo} is already an order.`);
          const revs = await revisions.find(q, { quotationId }, { orderBy: "rev_no desc", lock: true });
          const rev = revisionId
            ? revs.find((r) => r.id === revisionId)
            : (revs.find((r) => r.status === "sent") ?? revs.find((r) => r.status === "draft"));
          if (!rev && revisionId) throw notFound("Revision");
          if (!rev) throw conflict(`${qt.quoteNo} has no draft or sent revision to convert.`);
          const label = revisionLabel(qt.quoteNo, rev.revNo);
          assertStatus(rev.status, ["draft", "sent"], `${label} is ${rev.status} and can't be converted.`);
          await assertEnquiryOpen(q, ctx, qt, true);
          if (!qt.customerId) {
            throw invalid(`Link ${qt.clientName} to a customer (on the enquiry or its lead) before making the order.`, "customerId");
          }
          const billable = (await items.find(q, { revisionId: rev.id }, { orderBy: "sort_order" })).filter((i) => i.qty > 0);
          if (!billable.length) throw invalid(`${label} has no items.`);

          await q.query(
            "update qt_revisions set status = 'superseded', updated_at = now() where quotation_id = $1 and id <> $2 and status = 'sent'",
            [quotationId, rev.id],
          );
          await revisions.update(q, { id: rev.id }, { status: "accepted", decidedOn: today(ctx), sentOn: rev.sentOn ?? today(ctx), updatedAt: touch() });
          await event(q, ctx, qt, rev, "accept", { total: rev.total });

          let left = rev.discountAmount;
          const lines: DocLine[] = billable.map((it, i) => {
            const share = i === billable.length - 1 ? left : round2((rev.discountAmount * it.amount) / (rev.subtotal || 1));
            left = round2(left - share);
            const r = priceLine({ quantity: it.qty, unitPrice: it.rate, discountType: "amount", discountValue: share, taxRate: rev.taxRate });
            const attributes: Record<string, string> = {};
            if (it.aspect) attributes.Aspect = it.aspect;
            if (it.size) attributes.Size = it.size;
            return {
              lineNo: i + 1,
              itemId: it.itemId,
              sku: null,
              name: it.subItem ? `${it.element} – ${it.subItem}` : it.element,
              description: it.details,
              uom: it.unit,
              quantity: it.qty,
              unitPrice: it.rate,
              discountType: "amount",
              discountValue: share,
              discountAmount: r.discountAmount,
              taxCode: null,
              taxRate: rev.taxRate,
              taxableValue: r.taxableValue,
              taxAmount: r.taxAmount,
              lineTotal: r.lineTotal,
              attributes,
            };
          });
          return {
            quotation: { id: qt.id, customerId: qt.customerId, enquiryId: qt.enquiryId, notes: rev.notes, quoteNo: label, revision: rev.revNo },
            lines,
          };
        },
        async ordered(q, ctx, quotationId, orderId) {
          const qt = await loadQuotation(q, ctx, quotationId, true);
          await quotations.update(q, { id: quotationId }, { orderId, updatedAt: touch() });
          if (qt.enquiryId) await enquiryPort().converted(q, ctx, qt.enquiryId);
        },
      };
    },

    withTx: (q: Queryable) => createQuotations({ ...options, db: inTransaction(q) }),
  };
  return service;
}

const COST_KEYS = new Set(["cost", "costTotal", "margin", "marginPct"]);

/** Removes internal costs and margins for people without quotations.cost. */
function hideCost<T>(ctx: RequestContext, value: T): T {
  if (can(ctx.permissions, "quotations.cost")) return value;
  return JSON.parse(JSON.stringify(value, (key, v) => (COST_KEYS.has(key) ? undefined : v)));
}

export function quotationRoutes(service: Quotations): RouteGroup {
  const listQuery = zListQuery.extend({
    status: z.enum(REVISION_STATUSES).optional(),
    enquiryId: z.string().optional(),
    customerId: z.string().optional(),
  });
  return {
    prefix: "quotations",
    routes: [
      route.get("", "quotations.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "quotations.manage", (ctx, { body }) => service.create(ctx, body as z.input<typeof zQuotationInput>)),
      route.get("negotiation", "quotations.view", (ctx, { query }) =>
        service.negotiation(ctx, z.object({ from: zDate.optional(), to: zDate.optional() }).parse(query)),
      ),
      route.get("revisions/:revId", "quotations.view", async (ctx, { params }) => hideCost(ctx, await service.revision(ctx, params.revId!))),
      route.put("revisions/:revId", "quotations.manage", async (ctx, { params, body }) =>
        hideCost(ctx, await service.saveRevision(ctx, params.revId!, body as RevisionInput)),
      ),
      route.post("revisions/:revId/send", "quotations.manage", (ctx, { params }) => service.send(ctx, params.revId!)),
      route.del("revisions/:revId", "quotations.manage", (ctx, { params }) => service.discardDraft(ctx, params.revId!)),
      route.get("revisions/:revId/diff", "quotations.view", (ctx, { params, query }) => service.diff(ctx, params.revId!, query.against)),
      route.get(":id", "quotations.view", async (ctx, { params }) => hideCost(ctx, await service.get(ctx, params.id!))),
      route.post(":id/revise", "quotations.manage", async (ctx, { params, body }) =>
        hideCost(ctx, await service.revise(ctx, params.id!, z.object({ summary: z.string().nullish() }).parse(body ?? {}).summary)),
      ),
    ],
  };
}
