import { z } from "zod";
import {
  assertTransition,
  audit,
  buildLines,
  can,
  conflict,
  DOC_LINE_COLUMNS,
  DOC_LINE_SQL,
  defineTable,
  inTransaction,
  invalid,
  isInterState,
  lineToInput,
  nextNumber,
  notFound,
  round2,
  route,
  today,
  toDb,
  zDate,
  zLineInput,
  zListQuery,
  zMoney,
  zOptDate,
  zOptRef,
  zOptText,
  zRef,
  zText,
  type CompanyInfo,
  type Ctx,
  type Db,
  type DocLine,
  type ModuleManifest,
  type PartyDirectory,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

export const QUOTE_STATUSES = ["draft", "sent", "confirmed", "order_confirmed", "ordered", "revised", "lost", "cancelled"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  confirmed: "Confirmed",
  order_confirmed: "Order Confirmed",
  ordered: "Order Saved",
  revised: "Revised (superseded)",
  lost: "Lost",
  cancelled: "Cancelled",
};

/** "revised" is set only by revise(), and "ordered" only when a sales order is saved. */
export const QUOTE_FLOW: StatusMachine<QuoteStatus> = {
  draft: ["sent", "lost", "cancelled"],
  sent: ["confirmed", "order_confirmed", "lost", "revised"],
  confirmed: ["order_confirmed", "lost", "revised"],
  order_confirmed: ["ordered"],
  ordered: [],
  revised: [],
  lost: [],
  cancelled: [],
};

/** Statuses a sales order can be made from. */
export const QUOTE_ORDERABLE: QuoteStatus[] = ["confirmed", "order_confirmed"];

export interface Quotation {
  id: string;
  workspaceId: string;
  /** Shared by every revision, e.g. QT-00012 (revision 1 shows as QT-00012-R1). */
  quoteNo: string;
  revision: number;
  revisedFromId: string | null;
  revisionReason: string | null;
  enquiryId: string | null;
  customerId: string;
  customerName: string;
  customerTaxId: string | null;
  customerState: string | null;
  customerEmail: string | null;
  customerAddress: string | null;
  siteId: string | null;
  quoteDate: string;
  validUntil: string | null;
  kindAttn: string | null;
  subject: string | null;
  status: QuoteStatus;
  isInterState: boolean;
  currency: string | null;
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  taxTotal: number;
  grandTotal: number;
  /** Internal cost of the lines (never printed), for margin. */
  costTotal: number;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  warranty: string | null;
  terms: string | null;
  notes: string | null;
  /** How to print it, e.g. which columns to show: { showDiscount: false, showImages: true }. */
  display: Record<string, unknown>;
  sentAt: string | null;
  confirmedAt: string | null;
  closeReason: string | null;
  customerPoNo: string | null;
  customerPoDate: string | null;
  attachmentName: string | null;
  attachmentType: string | null;
  poAttachedAt: string | null;
  orderId: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface QuotationLine extends DocLine {
  id: string;
  quotationId: string;
  /** Internal cost per unit, for margin. */
  costPrice: number;
  /** A heading the line is printed under (an aspect, room or phase). */
  section: string | null;
  imageUrl: string | null;
}

const quotations = defineTable<Quotation>("qt_quotations", {
  id: "text",
  workspaceId: "text",
  quoteNo: "text",
  revision: "int",
  revisedFromId: "text",
  revisionReason: "text",
  enquiryId: "text",
  customerId: "text",
  customerName: "text",
  customerTaxId: "text",
  customerState: "text",
  customerEmail: "text",
  customerAddress: "text",
  siteId: "text",
  quoteDate: "date",
  validUntil: "date",
  kindAttn: "text",
  subject: "text",
  status: "text",
  isInterState: "bool",
  currency: "text",
  subtotal: "num",
  discountTotal: "num",
  taxableTotal: "num",
  taxTotal: "num",
  grandTotal: "num",
  costTotal: "num",
  paymentTerms: "text",
  deliveryTerms: "text",
  warranty: "text",
  terms: "text",
  notes: "text",
  display: "json",
  sentAt: "time",
  confirmedAt: "time",
  closeReason: "text",
  customerPoNo: "text",
  customerPoDate: "date",
  attachmentName: "text",
  attachmentType: "text",
  poAttachedAt: "time",
  orderId: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
  updatedBy: "text",
});

const lines = defineTable<QuotationLine>("qt_lines", {
  id: "text",
  quotationId: "text",
  ...DOC_LINE_COLUMNS,
  costPrice: "num",
  section: "text",
  imageUrl: "text",
});

export const manifest: ModuleManifest = {
  name: "quotations",
  dependsOn: ["core"],
  permissions: {
    "quotations.view": "See quotations",
    "quotations.manage": "Make, send, revise and confirm quotations",
    "quotations.cost": "See internal cost and margin",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table qt_quotations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  quote_no text not null,
  revision int not null default 0,
  revised_from_id uuid references qt_quotations(id),
  revision_reason text,
  enquiry_id text,
  customer_id text not null,
  customer_name text not null,
  customer_tax_id text,
  customer_state text,
  customer_email text,
  customer_address text,
  site_id text,
  quote_date date not null,
  valid_until date,
  kind_attn text,
  subject text,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'confirmed', 'order_confirmed', 'ordered', 'revised', 'lost', 'cancelled')),
  is_inter_state boolean not null default false,
  currency text,
  subtotal numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  taxable_total numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  cost_total numeric(14,2) not null default 0,
  payment_terms text,
  delivery_terms text,
  warranty text,
  terms text,
  notes text,
  display jsonb not null default '{}'::jsonb,
  sent_at timestamptz,
  confirmed_at timestamptz,
  close_reason text,
  customer_po_no text,
  customer_po_date date,
  attachment_name text,
  attachment_type text,
  -- base64 content, kept in the database because serverless hosts have no disk
  attachment text,
  po_attached_at timestamptz,
  order_id text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  updated_by text,
  unique (workspace_id, quote_no, revision)
);
create index qt_quotations_enquiry_idx on qt_quotations (workspace_id, enquiry_id);
create index qt_quotations_customer_idx on qt_quotations (workspace_id, customer_id);

create table qt_lines (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references qt_quotations(id) on delete cascade,
  ${DOC_LINE_SQL},
  cost_price numeric(14,4) not null default 0,
  section text,
  image_url text
);
create index qt_lines_quotation_idx on qt_lines (quotation_id);
`,
    },
  ],
};

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

export const zQuoteLine = zLineInput.extend({
  costPrice: zMoney.min(0).default(0),
  section: zOptText(120),
  imageUrl: zOptText(2000),
});
export const zQuotationInput = z.object({
  enquiryId: zOptRef,
  customerId: zRef,
  siteId: zOptRef,
  quoteDate: zDate.optional(),
  validUntil: zOptDate,
  kindAttn: zOptText(120),
  subject: zOptText(250),
  currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code.").nullish().transform((v) => v ?? null),
  paymentTerms: zOptText(4000),
  deliveryTerms: zOptText(4000),
  warranty: zOptText(4000),
  terms: zOptText(8000),
  notes: zOptText(4000),
  display: z.record(z.string().max(40), z.unknown()).default({}),
  lines: z.array(zQuoteLine).min(1, "Add at least one line.").max(1000),
});
export type QuotationInput = z.input<typeof zQuotationInput>;

export const zCustomerPo = z.object({
  poNo: zText(60).min(1, "Enter the customer's PO number."),
  poDate: zDate.optional(),
  file: z
    .object({
      name: zText(200).min(1),
      type: zText(100).min(1),
      /** File content as base64. */
      base64: z.string().min(1),
    })
    .nullish(),
});
export type CustomerPoInput = z.input<typeof zCustomerPo>;

/* ------------------------------------------------------------------ */
/* Ports                                                               */
/* ------------------------------------------------------------------ */

/** The part of the enquiries module quotations need (implemented by enquiries.link()). */
export interface EnquiryPort {
  quote(q: Queryable, ctx: Ctx, enquiryId: string, customerId: string): Promise<{ enquiryNo: string }>;
  converted(q: Queryable, ctx: Ctx, enquiryId: string, orderId: string): Promise<void>;
  lost(q: Queryable, ctx: Ctx, enquiryId: string, reason: string | null): Promise<void>;
  comment(q: Queryable, ctx: Ctx, enquiryId: string, text: string): Promise<void>;
}

/** What sales orders read from a quotation to make an order (implemented by quotations.orderSource()). */
export interface QuotationSource {
  take(q: Queryable, ctx: Ctx, quotationId: string): Promise<{ quotation: Quotation; lines: QuotationLine[] }>;
  ordered(q: Queryable, ctx: Ctx, quotationId: string, orderId: string): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** QT-00012 for revision 0, QT-00012-R1 after. */
export const quoteLabel = (q: Pick<Quotation, "quoteNo" | "revision">) => (q.revision > 0 ? `${q.quoteNo}-R${q.revision}` : q.quoteNo);

export interface LineChange {
  key: string;
  name: string;
  change: "added" | "removed" | "changed";
  before?: Pick<QuotationLine, "quantity" | "unitPrice" | "discountAmount" | "taxRate" | "lineTotal">;
  after?: Pick<QuotationLine, "quantity" | "unitPrice" | "discountAmount" | "taxRate" | "lineTotal">;
}

/** Line-by-line differences between two versions, matched by item (or by name when there is no item). */
export function diffLines(before: QuotationLine[], after: QuotationLine[]): LineChange[] {
  const key = (l: QuotationLine) => `${l.itemId ?? l.name.toLowerCase()}|${JSON.stringify(l.attributes ?? {})}`;
  const pick = (l: QuotationLine) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount, taxRate: l.taxRate, lineTotal: l.lineTotal });
  const old = new Map(before.map((l) => [key(l), l]));
  const changes: LineChange[] = [];
  for (const l of after) {
    const k = key(l);
    const b = old.get(k);
    old.delete(k);
    if (!b) changes.push({ key: k, name: l.name, change: "added", after: pick(l) });
    else if (JSON.stringify(pick(b)) !== JSON.stringify(pick(l))) changes.push({ key: k, name: l.name, change: "changed", before: pick(b), after: pick(l) });
  }
  for (const [k, b] of old) changes.push({ key: k, name: b.name, change: "removed", before: pick(b) });
  return changes;
}

export function margin(q: Pick<Quotation, "taxableTotal" | "costTotal">) {
  const amount = round2(q.taxableTotal - q.costTotal);
  return { amount, percent: q.taxableTotal > 0 ? round2((amount / q.taxableTotal) * 100) : null };
}

/* ------------------------------------------------------------------ */
/* Service                                                             */
/* ------------------------------------------------------------------ */

export interface QuotationsOptions {
  db: Pool | Db;
  /** Resolves the customer (customers.directory(), or your own). */
  customers: PartyDirectory;
  /** Keeps enquiries in step (enquiries.link()). Leave out if you don't use enquiries. */
  enquiries?: EnquiryPort;
  /** The workspace's state, to decide intra- or inter-state tax. */
  company?: CompanyInfo;
  /** Default "QT-{seq:5}". */
  numberPattern?: string;
  yearStartMonth?: number;
  /** Largest customer PO attachment, in bytes. Default 3 MB. */
  maxAttachmentBytes?: number;
}

const ATTACHMENT_TYPES =
  /^(application\/pdf|image\/(png|jpe?g|webp)|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))|application\/vnd\.ms-excel)$/;

export type Quotations = ReturnType<typeof createQuotations>;

export function createQuotations(options: QuotationsOptions) {
  const db = toDb(options.db);
  const pattern = options.numberPattern ?? "QT-{seq:5}";
  const maxBytes = options.maxAttachmentBytes ?? 3 * 1024 * 1024;
  const now = () => new Date().toISOString();

  async function lock(q: Queryable, ctx: Ctx, id: string) {
    const row = await quotations.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
    if (!row) throw notFound("Quotation");
    return row;
  }

  async function priced(q: Queryable, ctx: Ctx, d: z.output<typeof zQuotationInput>) {
    const customer = await options.customers.get(q, ctx.workspaceId, d.customerId);
    if (!customer) throw notFound("Customer");
    const { lines: built, totals } = buildLines(d.lines);
    const rows = built.map((l, i) => ({ ...l, costPrice: d.lines[i]!.costPrice, section: d.lines[i]!.section, imageUrl: d.lines[i]!.imageUrl }));
    const costTotal = round2(rows.reduce((a, l) => a + l.costPrice * l.quantity, 0));
    const home = options.company ? (await options.company(ctx.workspaceId)).state : null;
    const header = {
      customerId: customer.id,
      customerName: customer.name,
      customerTaxId: customer.taxId ?? null,
      customerState: customer.state ?? null,
      customerEmail: customer.email ?? null,
      customerAddress: customer.billingAddress ?? null,
      siteId: d.siteId,
      validUntil: d.validUntil,
      kindAttn: d.kindAttn,
      subject: d.subject,
      currency: d.currency,
      paymentTerms: d.paymentTerms,
      deliveryTerms: d.deliveryTerms,
      warranty: d.warranty,
      terms: d.terms,
      notes: d.notes,
      display: d.display,
      isInterState: isInterState(home, customer.state),
      ...totals,
      costTotal,
      updatedAt: now(),
      updatedBy: ctx.actor ?? null,
    };
    return { header, rows };
  }

  const comment = (q: Queryable, ctx: Ctx, quote: Quotation, text: string) =>
    quote.enquiryId && options.enquiries ? options.enquiries.comment(q, ctx, quote.enquiryId, text) : Promise.resolve();

  async function changeStatus(ctx: Ctx, id: string, to: QuoteStatus, extra: Partial<Quotation> = {}, reason?: string | null) {
    return db.tx(async (q) => {
      const quote = await lock(q, ctx, id);
      if (quote.status === to) return quote;
      assertTransition(QUOTE_FLOW, quote.status, to, "quotation", QUOTE_STATUS_LABELS);
      const [updated] = await quotations.update(q, { id }, { status: to, ...extra, updatedAt: now(), updatedBy: ctx.actor ?? null });
      await comment(q, ctx, quote, `Quotation ${quoteLabel(quote)} → ${QUOTE_STATUS_LABELS[to]}${reason ? `: ${reason}` : ""}`);
      if (to === "lost" && quote.enquiryId && options.enquiries) await options.enquiries.lost(q, ctx, quote.enquiryId, reason ?? null);
      await audit(q, ctx, { module: "quotations", entity: "quotation", entityId: id, ref: quoteLabel(quote), action: "status", details: { from: quote.status, to, reason: reason ?? null } });
      return updated!;
    });
  }

  async function get(ctx: Ctx, id: string) {
    const quote = await quotations.one(db, { workspaceId: ctx.workspaceId, id });
    if (!quote) throw notFound("Quotation");
    const versions = await quotations.find(db, { workspaceId: ctx.workspaceId, quoteNo: quote.quoteNo }, { orderBy: "revision" });
    return {
      ...quote,
      label: quoteLabel(quote),
      lines: await lines.find(db, { quotationId: id }, { orderBy: "line_no" }),
      margin: margin(quote),
      versions: versions.map((v) => ({ id: v.id, revision: v.revision, label: quoteLabel(v), status: v.status, grandTotal: v.grandTotal, quoteDate: v.quoteDate })),
    };
  }

  return {
    get,

    async list(
      ctx: Ctx,
      query: z.input<typeof zListQuery> & { status?: QuoteStatus; customerId?: string; enquiryId?: string; latestOnly?: boolean } = {},
    ) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${quotations.cols("t")} from qt_quotations t
         where t.workspace_id = $1 and ($2::text is null or t.status = $2) and ($3::text is null or t.customer_id = $3)
           and ($4::text is null or t.enquiry_id = $4)
           and (not $5::boolean or t.revision = (select max(r.revision) from qt_quotations r where r.workspace_id = t.workspace_id and r.quote_no = t.quote_no))
           and ($6::text is null or t.quote_no ilike '%' || $6 || '%' or t.customer_name ilike '%' || $6 || '%' or t.subject ilike '%' || $6 || '%')
         order by t.quote_date desc, t.quote_no desc, t.revision desc limit $7 offset $8`,
        [ctx.workspaceId, query.status ?? null, query.customerId ?? null, query.enquiryId ?? null, query.latestOnly ?? true, search || null, limit, offset],
      );
      return rows.map((r) => {
        const quote = quotations.map(r);
        return { ...quote, label: quoteLabel(quote) };
      });
    },

    /** Makes a draft, usually from an enquiry (which then shows as quoted). */
    async create(ctx: Ctx, input: QuotationInput) {
      const d = zQuotationInput.parse(input);
      return db.tx(async (q) => {
        if (d.enquiryId) {
          const { rows } = await q.query(
            `select quote_no, revision from qt_quotations where workspace_id = $1 and enquiry_id = $2
             and status not in ('revised', 'lost', 'cancelled') limit 1`,
            [ctx.workspaceId, d.enquiryId],
          );
          if (rows[0]) throw conflict(`This enquiry already has quotation ${quoteLabel({ quoteNo: rows[0].quote_no, revision: rows[0].revision })}. Revise that one instead.`);
          if (options.enquiries) await options.enquiries.quote(q, ctx, d.enquiryId, d.customerId);
        }
        const { header, rows } = await priced(q, ctx, d);
        const quoteDate = d.quoteDate ?? today(ctx);
        const quoteNo = await nextNumber(q, ctx, "quotations.quotation", pattern, quoteDate, options);
        const quote = await quotations.insert(q, {
          ...header,
          quoteNo,
          revision: 0,
          quoteDate,
          enquiryId: d.enquiryId,
          status: "draft",
          workspaceId: ctx.workspaceId,
          createdBy: ctx.actor ?? null,
        });
        await lines.insertMany(q, rows.map((l) => ({ ...l, quotationId: quote.id })));
        await comment(q, ctx, quote, `Quotation ${quoteNo} created.`);
        await audit(q, ctx, { module: "quotations", entity: "quotation", entityId: quote.id, ref: quoteNo, action: "create", details: { total: quote.grandTotal } });
        return quote;
      });
    },

    /** Only drafts can be changed. A sent quotation is revised instead, so what the customer saw stays on record. */
    async update(ctx: Ctx, id: string, input: QuotationInput) {
      const d = zQuotationInput.parse(input);
      return db.tx(async (q) => {
        const before = await lock(q, ctx, id);
        if (before.status !== "draft") {
          throw conflict(`A quotation that is "${QUOTE_STATUS_LABELS[before.status]}" can't be edited. Revise it to make a new version.`);
        }
        if (d.customerId !== before.customerId && before.enquiryId) throw invalid("The customer must stay the enquiry's customer.", "customerId");
        const { header, rows } = await priced(q, ctx, d);
        const [quote] = await quotations.update(q, { id }, { ...header, quoteDate: d.quoteDate ?? before.quoteDate });
        await lines.remove(q, { quotationId: id });
        await lines.insertMany(q, rows.map((l) => ({ ...l, quotationId: id })));
        await audit(q, ctx, { module: "quotations", entity: "quotation", entityId: id, ref: quoteLabel(before), action: "update", details: { total: quote!.grandTotal } });
        return quote!;
      });
    },

    /** Marks a draft as sent. Call it when the PDF is generated or emailed, or when it is handed over. */
    markSent: (ctx: Ctx, id: string) => changeStatus(ctx, id, "sent", { sentAt: now() }),
    confirm: (ctx: Ctx, id: string) => changeStatus(ctx, id, "confirmed", { confirmedAt: now() }),
    async markLost(ctx: Ctx, id: string, reason: string) {
      if (!reason?.trim()) throw invalid("Give a reason.", "reason");
      return changeStatus(ctx, id, "lost", { closeReason: reason.trim() }, reason.trim());
    },
    async cancel(ctx: Ctx, id: string, reason: string) {
      if (!reason?.trim()) throw invalid("Give a reason.", "reason");
      return changeStatus(ctx, id, "cancelled", { closeReason: reason.trim() }, reason.trim());
    },

    /** Makes the next version (revision + 1) as an editable draft. The current version becomes "Revised". */
    async revise(ctx: Ctx, id: string, reason?: string | null) {
      return db.tx(async (q) => {
        const quote = await lock(q, ctx, id);
        if (quote.status === "draft") throw conflict("This version is still a draft. Edit it directly.");
        assertTransition(QUOTE_FLOW, quote.status, "revised", "quotation", QUOTE_STATUS_LABELS);
        const { rows } = await q.query("select max(revision)::int as latest from qt_quotations where workspace_id = $1 and quote_no = $2", [ctx.workspaceId, quote.quoteNo]);
        if (rows[0].latest !== quote.revision) throw conflict("Only the latest version can be revised.");
        const {
          id: _id, status: _s, sentAt: _sa, confirmedAt: _ca, createdAt: _cr, updatedAt: _up, customerPoNo: _a, customerPoDate: _b,
          attachmentName: _c, attachmentType: _d, poAttachedAt: _e, orderId: _f, closeReason: _g, ...copy
        } = quote;
        const next = await quotations.insert(q, {
          ...copy,
          revision: quote.revision + 1,
          status: "draft",
          quoteDate: today(ctx),
          revisedFromId: quote.id,
          revisionReason: reason?.trim() || null,
          createdBy: ctx.actor ?? null,
          updatedBy: ctx.actor ?? null,
        });
        const old = await lines.find(q, { quotationId: id }, { orderBy: "line_no" });
        await lines.insertMany(q, old.map(({ id: _lid, quotationId: _qid, ...l }) => ({ ...l, quotationId: next.id })));
        await quotations.update(q, { id }, { status: "revised", updatedAt: now(), updatedBy: ctx.actor ?? null });
        await comment(q, ctx, quote, `Quotation revised: ${quoteLabel(quote)} → ${quoteLabel(next)}${reason ? ` (${reason})` : ""}`);
        await audit(q, ctx, { module: "quotations", entity: "quotation", entityId: next.id, ref: quoteLabel(next), action: "revise", details: { from: quoteLabel(quote), reason: reason ?? null } });
        return next;
      });
    },

    /** Records the customer's purchase order (optionally with the file) on a sent or confirmed quotation. */
    async attachCustomerPo(ctx: Ctx, id: string, input: CustomerPoInput) {
      const d = zCustomerPo.parse(input);
      if (d.file) {
        if (!ATTACHMENT_TYPES.test(d.file.type)) throw invalid("Attach the PO as a PDF, an image (JPG, PNG, WebP) or a Word or Excel file.", "file");
        if (Math.floor((d.file.base64.length * 3) / 4) > maxBytes) throw invalid(`The file must be ${Math.round(maxBytes / 1024 / 1024)} MB or smaller.`, "file");
      }
      return db.tx(async (q) => {
        const quote = await lock(q, ctx, id);
        if (!["sent", "confirmed", "order_confirmed"].includes(quote.status)) throw conflict("A customer PO can be attached once the quotation has been sent.");
        if (quote.orderId) throw conflict("The order has already been saved for this quotation.");
        const fileName = d.file?.name.replace(/[^\w.\- ()]/g, "_").slice(0, 200) ?? null;
        await q.query(
          `update qt_quotations set status = 'order_confirmed', confirmed_at = coalesce(confirmed_at, now()), customer_po_no = $2,
             customer_po_date = $3, attachment_name = coalesce($4, attachment_name), attachment_type = coalesce($5, attachment_type),
             attachment = coalesce($6, attachment), po_attached_at = now(), updated_at = now(), updated_by = $7
           where id = $1`,
          [id, d.poNo, d.poDate ?? today(ctx), fileName, d.file?.type ?? null, d.file?.base64 ?? null, ctx.actor ?? null],
        );
        await comment(q, ctx, quote, `Customer PO ${d.poNo} attached to ${quoteLabel(quote)}. Order confirmed.`);
        await audit(q, ctx, { module: "quotations", entity: "quotation", entityId: id, ref: quoteLabel(quote), action: "status", details: { from: quote.status, to: "order_confirmed", customerPoNo: d.poNo } });
        return (await quotations.one(q, { id }))!;
      });
    },

    /** The attached customer PO file, or null. */
    async attachment(ctx: Ctx, id: string) {
      const { rows } = await db.query(
        "select attachment_name as name, attachment_type as type, attachment as base64 from qt_quotations where workspace_id = $1 and id = $2",
        [ctx.workspaceId, id],
      );
      if (!rows[0]) throw notFound("Quotation");
      return rows[0].base64 ? (rows[0] as { name: string; type: string; base64: string }) : null;
    },

    /** What changed from the previous version (or from `otherId`). */
    async diff(ctx: Ctx, id: string, otherId?: string) {
      const quote = await quotations.one(db, { workspaceId: ctx.workspaceId, id });
      if (!quote) throw notFound("Quotation");
      const baseId = otherId ?? quote.revisedFromId;
      if (!baseId) return { from: null, to: quoteLabel(quote), changes: [], totals: null };
      const base = await quotations.one(db, { workspaceId: ctx.workspaceId, id: baseId });
      if (!base) throw notFound("Earlier version");
      const [a, b] = await Promise.all([lines.find(db, { quotationId: base.id }), lines.find(db, { quotationId: id })]);
      return {
        from: quoteLabel(base),
        to: quoteLabel(quote),
        changes: diffLines(a, b),
        totals: { before: base.grandTotal, after: quote.grandTotal, change: round2(quote.grandTotal - base.grandTotal) },
      };
    },

    /** The port sales orders use to make an order from a confirmed quotation. */
    orderSource(): QuotationSource {
      return {
        async take(q, ctx, quotationId) {
          const quote = await lock(q, ctx, quotationId);
          if (quote.orderId) throw conflict(`An order has already been saved for ${quoteLabel(quote)}.`);
          if (!QUOTE_ORDERABLE.includes(quote.status)) throw conflict(`Confirm ${quoteLabel(quote)} before making an order from it.`);
          return { quotation: quote, lines: await lines.find(q, { quotationId }, { orderBy: "line_no" }) };
        },
        async ordered(q, ctx, quotationId, orderId) {
          const quote = await lock(q, ctx, quotationId);
          await quotations.update(q, { id: quotationId }, { status: "ordered", orderId, updatedAt: now(), updatedBy: ctx.actor ?? null });
          if (quote.enquiryId && options.enquiries) await options.enquiries.converted(q, ctx, quote.enquiryId, orderId);
          await comment(q, ctx, quote, `Order saved from ${quoteLabel(quote)}.`);
          await audit(q, ctx, { module: "quotations", entity: "quotation", entityId: quotationId, ref: quoteLabel(quote), action: "status", details: { from: quote.status, to: "ordered", orderId } });
        },
      };
    },

    /** Copies a quotation's lines into input shape (for "duplicate" or "make a similar one"). */
    async linesAsInput(ctx: Ctx, id: string) {
      const quote = await quotations.one(db, { workspaceId: ctx.workspaceId, id });
      if (!quote) throw notFound("Quotation");
      return (await lines.find(db, { quotationId: id }, { orderBy: "line_no" })).map((l) => ({ ...lineToInput(l), costPrice: l.costPrice, section: l.section, imageUrl: l.imageUrl }));
    },

    withTx: (q: Queryable) => createQuotations({ ...options, db: inTransaction(q) }),
  };
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

export function quotationRoutes(service: Quotations): RouteGroup {
  const reason = z.object({ reason: z.string().max(1000) });
  const listQuery = zListQuery.extend({
    status: z.enum(QUOTE_STATUSES).optional(),
    customerId: z.string().optional(),
    enquiryId: z.string().optional(),
    latestOnly: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  });
  return {
    prefix: "quotations",
    routes: [
      route.get("", "quotations.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "quotations.manage", (ctx, { body }) => service.create(ctx, body as QuotationInput)),
      route.get(":id", "quotations.view", async (ctx, { params }) => {
        const quote = await service.get(ctx, params.id!);
        // People without quotations.cost don't see internal cost or margin.
        if (can(ctx.permissions, "quotations.cost")) return quote;
        return { ...quote, costTotal: undefined, margin: undefined, lines: quote.lines.map((l) => ({ ...l, costPrice: undefined })) };
      }),
      route.put(":id", "quotations.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as QuotationInput)),
      route.get(":id/diff", "quotations.view", (ctx, { params, query }) => service.diff(ctx, params.id!, query.against)),
      route.post(":id/send", "quotations.manage", (ctx, { params }) => service.markSent(ctx, params.id!)),
      route.post(":id/confirm", "quotations.manage", (ctx, { params }) => service.confirm(ctx, params.id!)),
      route.post(":id/lost", "quotations.manage", (ctx, { params, body }) => service.markLost(ctx, params.id!, reason.parse(body).reason)),
      route.post(":id/cancel", "quotations.manage", (ctx, { params, body }) => service.cancel(ctx, params.id!, reason.parse(body).reason)),
      route.post(":id/revise", "quotations.manage", (ctx, { params, body }) =>
        service.revise(ctx, params.id!, z.object({ reason: z.string().max(1000).nullish() }).parse(body ?? {}).reason),
      ),
      route.post(":id/customer-po", "quotations.manage", (ctx, { params, body }) => service.attachCustomerPo(ctx, params.id!, body as CustomerPoInput)),
      route.get(":id/customer-po/file", "quotations.view", async (ctx, { params }) => {
        const file = await service.attachment(ctx, params.id!);
        if (!file) throw notFound("Attachment");
        return new Response(Buffer.from(file.base64, "base64"), {
          headers: {
            "content-type": file.type,
            "content-disposition": `attachment; filename="${file.name.replace(/"/g, "")}"`,
            "cache-control": "private, no-store",
            "x-content-type-options": "nosniff",
          },
        });
      }),
    ],
  };
}
