import { z } from "zod";
import {
  audit,
  buildLines,
  conflict,
  DOC_LINE_COLUMNS,
  DOC_LINE_SQL,
  defineTable,
  EPSILON,
  inTransaction,
  invalid,
  isInterState,
  nextNumber,
  notFound,
  priceLine,
  round2,
  round3,
  roundOff,
  route,
  splitTax,
  sum,
  today,
  toDb,
  zDate,
  zLineInput,
  zListQuery,
  zOptDate,
  zOptText,
  zRef,
  zText,
  type BillableSource,
  type CompanyInfo,
  type Ctx,
  type Db,
  type DocLine,
  type InvoicedLookup,
  type ModuleManifest,
  type PaidLookup,
  type PartyDirectory,
  type PayableSource,
  type Pool,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

export interface Invoice {
  id: string;
  workspaceId: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string | null;
  /** What it bills, e.g. ("sales-order", id, "SO-00012"); null for a direct invoice. */
  sourceType: string | null;
  sourceId: string | null;
  sourceNo: string | null;
  customerId: string;
  customerName: string;
  customerTaxId: string | null;
  customerMobile: string | null;
  customerEmail: string | null;
  billingAddress: string | null;
  billingPincode: string | null;
  shippingAddress: string | null;
  shippingPincode: string | null;
  placeOfSupply: string | null;
  isInterState: boolean;
  status: "issued" | "cancelled";
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  roundOff: number;
  grandTotal: number;
  /** Payments on the source made before this invoice, applied to it. */
  advanceApplied: number;
  /** Grand total less the advance, when issued. */
  balanceDue: number;
  paymentTerms: string | null;
  notes: string | null;
  /** Anything else to print (delivery time, e-way bill no., PO reference…). */
  fields: Record<string, string>;
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface InvoiceLine extends DocLine {
  id: string;
  invoiceId: string;
  sourceLineId: string | null;
  cgst: number;
  sgst: number;
  igst: number;
}

const invoices = defineTable<Invoice>("iv_invoices", {
  id: "text",
  workspaceId: "text",
  invoiceNo: "text",
  invoiceDate: "date",
  dueDate: "date",
  sourceType: "text",
  sourceId: "text",
  sourceNo: "text",
  customerId: "text",
  customerName: "text",
  customerTaxId: "text",
  customerMobile: "text",
  customerEmail: "text",
  billingAddress: "text",
  billingPincode: "text",
  shippingAddress: "text",
  shippingPincode: "text",
  placeOfSupply: "text",
  isInterState: "bool",
  status: "text",
  subtotal: "num",
  discountTotal: "num",
  taxableTotal: "num",
  cgstTotal: "num",
  sgstTotal: "num",
  igstTotal: "num",
  taxTotal: "num",
  roundOff: "num",
  grandTotal: "num",
  advanceApplied: "num",
  balanceDue: "num",
  paymentTerms: "text",
  notes: "text",
  fields: "json",
  cancelReason: "text",
  cancelledAt: "time",
  cancelledBy: "text",
  createdAt: "time",
  createdBy: "text",
});

const lines = defineTable<InvoiceLine>("iv_lines", {
  id: "text",
  invoiceId: "text",
  ...DOC_LINE_COLUMNS,
  sourceLineId: "text",
  cgst: "num",
  sgst: "num",
  igst: "num",
});

export const manifest: ModuleManifest = {
  name: "invoicing",
  dependsOn: ["core"],
  permissions: {
    "invoicing.view": "See invoices",
    "invoicing.manage": "Issue invoices",
    "invoicing.cancel": "Cancel invoices",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
-- Issued invoices never change: a wrong invoice is cancelled (kept) and a new one issued.
create table iv_invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  invoice_no text not null,
  invoice_date date not null,
  due_date date,
  source_type text,
  source_id text,
  source_no text,
  customer_id text not null,
  customer_name text not null,
  customer_tax_id text,
  customer_mobile text,
  customer_email text,
  billing_address text,
  billing_pincode text,
  shipping_address text,
  shipping_pincode text,
  place_of_supply text,
  is_inter_state boolean not null default false,
  status text not null default 'issued' check (status in ('issued', 'cancelled')),
  subtotal numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  taxable_total numeric(14,2) not null default 0,
  cgst_total numeric(14,2) not null default 0,
  sgst_total numeric(14,2) not null default 0,
  igst_total numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  round_off numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  advance_applied numeric(14,2) not null default 0,
  balance_due numeric(14,2) not null default 0,
  payment_terms text,
  notes text,
  fields jsonb not null default '{}'::jsonb,
  cancel_reason text,
  cancelled_at timestamptz,
  cancelled_by text,
  created_at timestamptz not null default now(),
  created_by text
);
create unique index iv_invoices_no_uq on iv_invoices (workspace_id, lower(invoice_no));
create index iv_invoices_source_idx on iv_invoices (workspace_id, source_type, source_id);
create index iv_invoices_customer_idx on iv_invoices (workspace_id, customer_id, invoice_date desc);

create table iv_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references iv_invoices(id) on delete cascade,
  ${DOC_LINE_SQL},
  source_line_id text,
  cgst numeric(14,2) not null default 0,
  sgst numeric(14,2) not null default 0,
  igst numeric(14,2) not null default 0
);
create index iv_lines_invoice_idx on iv_lines (invoice_id);
`,
    },
  ],
};

const zHeader = z.object({
  /** Leave out to number it automatically (unless manual numbers are required). */
  invoiceNo: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/_.\-]{1,30}$/, "Use letters, digits and / - _ . (30 characters at most).")
    .nullish()
    .transform((v) => v || null),
  invoiceDate: zDate.optional(),
  dueDate: zOptDate,
  paymentTerms: zOptText(2000),
  notes: zOptText(4000),
  fields: z.record(z.string().max(60), z.string().max(500)).default({}),
  /** Round the grand total to whole units. */
  roundOff: z.boolean().default(false),
});

export const zIssueInput = zHeader.extend({
  sourceType: zText(40).min(1),
  sourceId: zRef,
  /** Bill only these quantities; leave out to bill everything not yet invoiced. */
  lines: z.array(z.object({ sourceLineId: zRef, quantity: z.number().positive() })).max(1000).optional(),
});
export type IssueInput = z.input<typeof zIssueInput>;

export const zDirectInput = zHeader.extend({
  customerId: zRef,
  lines: z.array(zLineInput).min(1, "Add at least one line.").max(1000),
});
export type DirectInput = z.input<typeof zDirectInput>;

export interface InvoicingOptions {
  db: Pool | Db;
  customers: PartyDirectory;
  /** What can be invoiced, e.g. { "sales-order": salesOrders.billable() }. */
  sources?: Record<string, BillableSource>;
  /** Payments on sources (payments.paidLookup()), applied to invoices as advance. */
  paid?: PaidLookup;
  company?: CompanyInfo;
  /** Require a typed invoice number on every invoice (some businesses keep their own series). Default false. */
  manualNumbers?: boolean;
  /** Default "INV-{seq:5}". */
  numberPattern?: string;
  yearStartMonth?: number;
  /** Days from invoice to due date when none is given. Default: no due date. */
  defaultDueDays?: number;
}

/** The kind name payments use for invoices. */
export const INVOICE_DOC = "invoice";

type Priced = { input: Omit<DocLine, "lineNo">; sourceLineId: string | null };

export type Invoicing = ReturnType<typeof createInvoicing>;

export function createInvoicing(options: InvoicingOptions) {
  const db = toDb(options.db);
  const sources = options.sources ?? {};
  const pattern = options.numberPattern ?? "INV-{seq:5}";

  async function invoicedQty(q: Queryable, workspaceId: string, sourceType: string, sourceId: string) {
    const { rows } = await q.query(
      `select l.source_line_id, sum(l.quantity)::float8 as qty from iv_lines l join iv_invoices i on i.id = l.invoice_id
       where i.workspace_id = $1 and i.source_type = $2 and i.source_id = $3 and i.status = 'issued' and l.source_line_id is not null
       group by l.source_line_id`,
      [workspaceId, sourceType, sourceId],
    );
    return new Map(rows.map((r) => [r.source_line_id as string, Number(r.qty)]));
  }

  const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  /** Saves an invoice from priced lines: splits tax, rounds, applies the advance and numbers it. */
  async function save(
    q: Queryable,
    ctx: Ctx,
    h: z.output<typeof zHeader>,
    customerId: string,
    interState: boolean | null,
    priced: Priced[],
    source: { type: string; id: string; no: string } | null,
  ) {
    const customer = await options.customers.get(q, ctx.workspaceId, customerId);
    if (!customer) throw notFound("Customer");
    const home = options.company ? (await options.company(ctx.workspaceId)).state : null;
    const inter = interState ?? isInterState(home, customer.state);
    const withTax = priced.map((p, i) => ({ ...p.input, ...splitTax(p.input.taxAmount, inter), lineNo: i + 1, sourceLineId: p.sourceLineId }));
    const taxableTotal = sum(withTax.map((l) => l.taxableValue));
    const cgstTotal = sum(withTax.map((l) => l.cgst));
    const sgstTotal = sum(withTax.map((l) => l.sgst));
    const igstTotal = sum(withTax.map((l) => l.igst));
    const taxTotal = round2(cgstTotal + sgstTotal + igstTotal);
    const exact = round2(taxableTotal + taxTotal);
    const rounded = h.roundOff ? roundOff(exact) : { rounded: exact, adjustment: 0 };

    let advance = 0;
    if (source && options.paid) {
      // Money paid on the source and not yet used by its earlier invoices is applied here.
      const paid = await options.paid.paidAgainst(q, ctx.workspaceId, source.type, source.id);
      const { rows } = await q.query(
        `select coalesce(sum(advance_applied), 0)::float8 as used from iv_invoices where workspace_id = $1 and source_type = $2 and source_id = $3 and status = 'issued'`,
        [ctx.workspaceId, source.type, source.id],
      );
      advance = round2(Math.min(rounded.rounded, Math.max(0, paid - Number(rows[0].used))));
    }

    const invoiceDate = h.invoiceDate ?? today(ctx);
    let invoiceNo = h.invoiceNo;
    if (!invoiceNo) {
      if (options.manualNumbers) throw invalid("Enter the invoice number.", "invoiceNo");
      invoiceNo = await nextNumber(q, ctx, "invoicing.invoice", pattern, invoiceDate, options);
    }
    const { rows: dupe } = await q.query("select 1 from iv_invoices where workspace_id = $1 and lower(invoice_no) = lower($2)", [ctx.workspaceId, invoiceNo]);
    if (dupe.length) throw conflict(`Invoice number ${invoiceNo} is already used.`);

    const inv = await invoices.insert(q, {
      workspaceId: ctx.workspaceId,
      invoiceNo,
      invoiceDate,
      dueDate: h.dueDate ?? (options.defaultDueDays !== undefined ? addDays(invoiceDate, options.defaultDueDays) : null),
      sourceType: source?.type ?? null,
      sourceId: source?.id ?? null,
      sourceNo: source?.no ?? null,
      customerId: customer.id,
      customerName: customer.name,
      customerTaxId: customer.taxId ?? null,
      customerMobile: customer.mobile ?? null,
      customerEmail: customer.email ?? null,
      billingAddress: customer.billingAddress ?? null,
      billingPincode: customer.billingPincode ?? null,
      shippingAddress: customer.shippingAddress ?? customer.billingAddress ?? null,
      shippingPincode: customer.shippingPincode ?? customer.billingPincode ?? null,
      placeOfSupply: customer.state ?? home ?? null,
      isInterState: inter,
      status: "issued",
      subtotal: sum(withTax.map((l) => round2(l.quantity * l.unitPrice))),
      discountTotal: sum(withTax.map((l) => l.discountAmount)),
      taxableTotal,
      cgstTotal,
      sgstTotal,
      igstTotal,
      taxTotal,
      roundOff: rounded.adjustment,
      grandTotal: rounded.rounded,
      advanceApplied: advance,
      balanceDue: round2(rounded.rounded - advance),
      paymentTerms: h.paymentTerms ?? customer.paymentTerms ?? null,
      notes: h.notes,
      fields: h.fields,
      createdBy: ctx.actor ?? null,
    });
    await lines.insertMany(q, withTax.map((l) => ({ ...l, invoiceId: inv.id })));
    await audit(q, ctx, {
      module: "invoicing",
      entity: "invoice",
      entityId: inv.id,
      ref: invoiceNo,
      action: "create",
      details: { source: source?.no ?? null, total: inv.grandTotal, lines: withTax.map((l) => ({ name: l.name, qty: l.quantity })) },
    });
    return inv;
  }

  /** What is left to invoice on a source, line by line. */
  async function remaining(q: Queryable, ctx: Ctx, sourceType: string, sourceId: string, lock: boolean) {
    const source = sources[sourceType];
    if (!source) throw invalid(`Invoices can't be made from "${sourceType}".`, "sourceType");
    const doc = await source.get(q, ctx.workspaceId, sourceId, lock);
    if (!doc) throw notFound("Document to invoice");
    const done = await invoicedQty(q, ctx.workspaceId, sourceType, sourceId);
    return {
      doc,
      lines: doc.lines.map((l) => ({ ...l, invoicedQty: done.get(l.id) ?? 0, remainingQty: Math.max(0, round3(l.billableQty - (done.get(l.id) ?? 0))) })),
    };
  }

  return {
    /** Lines still to invoice on a source (for the "new invoice" screen). */
    preview: (ctx: Ctx, sourceType: string, sourceId: string) => db.tx((q) => remaining(q, ctx, sourceType, sourceId, false)),

    /** Invoices what is left on a source (or the chosen quantities). Prices, discounts and tax come from the source. */
    async issue(ctx: Ctx, input: IssueInput) {
      const d = zIssueInput.parse(input);
      return db.tx(async (q) => {
        const { doc, lines: open } = await remaining(q, ctx, d.sourceType, d.sourceId, true);
        if (doc.blocked) throw conflict(doc.blocked);
        const wanted = d.lines
          ? d.lines.map((w) => {
              const l = open.find((x) => x.id === w.sourceLineId);
              if (!l) throw notFound("Line to invoice");
              if (w.quantity > l.remainingQty + EPSILON) throw invalid(`Only ${l.remainingQty} ${l.uom} of ${l.name} can be invoiced now.`);
              return { l, qty: round3(w.quantity) };
            })
          : open.filter((l) => l.remainingQty > EPSILON).map((l) => ({ l, qty: l.remainingQty }));
        if (!wanted.length) throw conflict(`Nothing left to invoice on ${doc.no}.`);
        // Each part keeps the line's price, tax rate and percentage discount; a flat discount is shared pro rata.
        const priced: Priced[] = wanted.map(({ l, qty }) => {
          const whole = Math.abs(qty - l.quantity) < EPSILON;
          const discountValue = l.discountType === "percent" || whole ? l.discountValue : round2((l.discountValue * qty) / l.quantity);
          const r = priceLine({ quantity: qty, unitPrice: l.unitPrice, discountType: l.discountType, discountValue, taxRate: l.taxRate });
          return {
            sourceLineId: l.id,
            input: {
              itemId: l.itemId, sku: l.sku, name: l.name, description: l.description, uom: l.uom, quantity: qty, unitPrice: l.unitPrice,
              discountType: l.discountType, discountValue, discountAmount: r.discountAmount, taxCode: l.taxCode, taxRate: l.taxRate,
              taxableValue: r.taxableValue, taxAmount: r.taxAmount, lineTotal: r.lineTotal, attributes: l.attributes,
            },
          };
        });
        return save(q, ctx, d, doc.customerId, doc.isInterState, priced, { type: d.sourceType, id: d.sourceId, no: doc.no });
      });
    },

    /** An invoice typed in directly, not made from another document (fees, retainers, one-off sales). */
    async issueDirect(ctx: Ctx, input: DirectInput) {
      const d = zDirectInput.parse(input);
      const { lines: built } = buildLines(d.lines);
      return db.tx((q) => save(q, ctx, d, d.customerId, null, built.map(({ lineNo: _n, ...l }) => ({ input: l, sourceLineId: null })), null));
    },

    /** Cancels an issued invoice (it is kept). Its quantities can then be invoiced again. */
    async cancel(ctx: Ctx, id: string, reason: string) {
      const why = z.string().trim().min(1, "Give a reason for cancelling.").max(1000).parse(reason);
      return db.tx(async (q) => {
        const inv = await invoices.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
        if (!inv) throw notFound("Invoice");
        if (inv.status === "cancelled") throw conflict(`${inv.invoiceNo} is already cancelled.`);
        if (options.paid && (await options.paid.paidAgainst(q, ctx.workspaceId, INVOICE_DOC, id)) > EPSILON) {
          throw conflict(`Payments are recorded against ${inv.invoiceNo}. Void them first.`);
        }
        const [cancelled] = await invoices.update(q, { id }, { status: "cancelled", cancelReason: why, cancelledAt: new Date().toISOString(), cancelledBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "invoicing", entity: "invoice", entityId: id, ref: inv.invoiceNo, action: "cancel", details: { reason: why } });
        return cancelled!;
      });
    },

    async get(ctx: Ctx, id: string) {
      const inv = await invoices.one(db, { workspaceId: ctx.workspaceId, id });
      if (!inv) throw notFound("Invoice");
      const paid = options.paid ? await options.paid.paidAgainst(db, ctx.workspaceId, INVOICE_DOC, id) : 0;
      return { ...inv, lines: await lines.find(db, { invoiceId: id }, { orderBy: "line_no" }), paidSince: paid, outstanding: inv.status === "issued" ? round2(inv.balanceDue - paid) : 0 };
    },

    async list(
      ctx: Ctx,
      query: z.input<typeof zListQuery> & { status?: "issued" | "cancelled"; customerId?: string; sourceType?: string; sourceId?: string; from?: string; to?: string } = {},
    ) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${invoices.cols("i")} from iv_invoices i
         where i.workspace_id = $1 and ($2::text is null or i.status = $2) and ($3::text is null or i.customer_id = $3)
           and ($4::text is null or i.source_type = $4) and ($5::text is null or i.source_id = $5)
           and ($6::date is null or i.invoice_date >= $6) and ($7::date is null or i.invoice_date <= $7)
           and ($8::text is null or i.invoice_no ilike '%' || $8 || '%' or i.customer_name ilike '%' || $8 || '%' or i.source_no ilike '%' || $8 || '%')
         order by i.invoice_date desc, i.created_at desc limit $9 offset $10`,
        [ctx.workspaceId, query.status ?? null, query.customerId ?? null, query.sourceType ?? null, query.sourceId ?? null, query.from ?? null, query.to ?? null, search || null, limit, offset],
      );
      return rows.map(invoices.map);
    },

    /**
     * Unpaid issued invoices in age buckets by days past due (or past the invoice date when there is
     * no due date). Outstanding is the balance due less payments recorded against the invoice itself.
     */
    async aging(ctx: Ctx, asOf?: string) {
      const on = asOf ?? today(ctx);
      const { rows } = await db.query(
        `select i.id, i.invoice_no, i.customer_id, i.customer_name, i.invoice_date::text as invoice_date, coalesce(i.due_date, i.invoice_date)::text as due,
                (i.balance_due - coalesce((select sum(p.amount) from pm_payments p where p.workspace_id = i.workspace_id
                   and p.against_type = 'invoice' and p.against_id = i.id::text and not p.voided), 0))::float8 as outstanding,
                ($2::date - coalesce(i.due_date, i.invoice_date))::int as days
         from iv_invoices i where i.workspace_id = $1 and i.status = 'issued' and i.invoice_date <= $2`,
        [ctx.workspaceId, on],
      ).catch(async (error) => {
        // Without the payments module there is no pm_payments table: fall back to the balance due.
        if ((error as { code?: string }).code !== "42P01") throw error;
        return db.query(
          `select i.id, i.invoice_no, i.customer_id, i.customer_name, i.invoice_date::text as invoice_date, coalesce(i.due_date, i.invoice_date)::text as due,
                  i.balance_due::float8 as outstanding, ($2::date - coalesce(i.due_date, i.invoice_date))::int as days
           from iv_invoices i where i.workspace_id = $1 and i.status = 'issued' and i.invoice_date <= $2`,
          [ctx.workspaceId, on],
        );
      });
      const open = rows.filter((r) => Number(r.outstanding) > EPSILON);
      const bucket = (days: number) => (days <= 0 ? "current" : days <= 30 ? "1-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+");
      const buckets: Record<string, number> = { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
      for (const r of open) buckets[bucket(r.days)] = round2(buckets[bucket(r.days)]! + Number(r.outstanding));
      return {
        asOf: on,
        buckets,
        total: sum(open.map((r) => Number(r.outstanding))),
        invoices: open.map((r) => ({ id: r.id, invoiceNo: r.invoice_no, customerId: r.customer_id, customerName: r.customer_name, invoiceDate: r.invoice_date, dueDate: r.due, daysOverdue: Math.max(0, r.days), outstanding: Number(r.outstanding) })),
      };
    },

    /** For sales orders (and other sources): how much of each line is invoiced. */
    invoicedLookup(): InvoicedLookup {
      return { invoicedQty };
    },

    /** Lets the payments module record receipts against invoices. */
    payable(): PayableSource {
      return {
        async get(q, workspaceId, id, lock) {
          const inv = await invoices.one(q, { workspaceId, id }, { lock });
          if (!inv) return null;
          return {
            no: inv.invoiceNo,
            partyId: inv.customerId,
            partyName: inv.customerName,
            total: inv.balanceDue,
            invoiced: true,
            blocked: inv.status === "cancelled" ? `${inv.invoiceNo} is cancelled.` : null,
          };
        },
      };
    },

    withTx: (q: Queryable) => createInvoicing({ ...options, db: inTransaction(q) }),
  };
}

export function invoiceRoutes(service: Invoicing): RouteGroup {
  const listQuery = zListQuery.extend({
    status: z.enum(["issued", "cancelled"]).optional(),
    customerId: z.string().optional(),
    sourceType: z.string().optional(),
    sourceId: z.string().optional(),
    from: zDate.optional(),
    to: zDate.optional(),
  });
  return {
    prefix: "invoicing",
    routes: [
      route.get("", "invoicing.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "invoicing.manage", (ctx, { body }) => service.issue(ctx, body as IssueInput)),
      route.post("direct", "invoicing.manage", (ctx, { body }) => service.issueDirect(ctx, body as DirectInput)),
      route.get("aging", "invoicing.view", (ctx, { query }) => service.aging(ctx, z.object({ asOf: zDate.optional() }).parse(query).asOf)),
      route.get("preview/:sourceType/:sourceId", "invoicing.view", (ctx, { params }) => service.preview(ctx, params.sourceType!, params.sourceId!)),
      route.get(":id", "invoicing.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.post(":id/cancel", "invoicing.cancel", (ctx, { params, body }) => service.cancel(ctx, params.id!, z.object({ reason: z.string() }).parse(body).reason)),
    ],
  };
}
