import { z } from "zod";
import {
  assertStatus,
  assertTransition,
  audit,
  buildLines,
  conflict,
  DOC_LINE_COLUMNS,
  DOC_LINE_SQL,
  defineTable,
  EPSILON,
  forbidden,
  inTransaction,
  invalid,
  isInterState,
  lineToInput,
  nextNumber,
  notFound,
  round2,
  round3,
  route,
  splitTax,
  sum,
  today,
  toDb,
  zDate,
  zLineInput,
  zListQuery,
  zOptDate,
  zOptRef,
  zOptText,
  zQty,
  zRef,
  zText,
  type CompanyInfo,
  type Ctx,
  type Db,
  type DocLine,
  type ModuleManifest,
  type PaidLookup,
  type PartyDirectory,
  type PayableSource,
  type Pool,
  type ProjectCostSource,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
  type StockPort,
} from "@erp/core";

export type PoStatus = "draft" | "pending_approval" | "approved" | "sent" | "partially_received" | "received" | "closed" | "cancelled";

export const PO_FLOW: StatusMachine<PoStatus> = {
  draft: ["pending_approval", "approved", "cancelled"],
  pending_approval: ["approved", "draft", "cancelled"],
  approved: ["sent", "partially_received", "received", "cancelled"],
  sent: ["partially_received", "received", "cancelled"],
  partially_received: ["received", "closed"],
  received: ["closed"],
  closed: [],
  cancelled: [],
};

/** Statuses in which a PO counts as a commitment and may be paid. */
export const COMMITTED: readonly PoStatus[] = ["approved", "sent", "partially_received", "received", "closed"];

export interface PurchaseOrder {
  id: string;
  workspaceId: string;
  poNo: string;
  /** goods are received into stock with a GRN; service POs are marked done. */
  type: "goods" | "service";
  vendorId: string;
  vendorName: string;
  vendorTaxId: string | null;
  vendorAddress: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /** Job, site or customer reference (required for categories that ask for one). */
  reference: string | null;
  projectId: string | null;
  costHead: string | null;
  orderDate: string;
  expectedDate: string | null;
  deliveryAddress: string | null;
  isInterState: boolean;
  status: PoStatus;
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  grandTotal: number;
  terms: string | null;
  notes: string | null;
  submittedAt: string | null;
  submittedBy: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  sentAt: string | null;
  cancelReason: string | null;
  closeReason: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

export interface PoLine extends DocLine {
  id: string;
  orderId: string;
  receivedQty: number;
  damagedQty: number;
  acceptedQty: number;
}

export interface GoodsReceipt {
  id: string;
  workspaceId: string;
  grnNo: string;
  orderId: string;
  receivedOn: string;
  vendorInvoiceNo: string | null;
  vendorInvoiceDate: string | null;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface GoodsReceiptLine {
  id: string;
  receiptId: string;
  orderLineId: string;
  receivedQty: number;
  damagedQty: number;
  acceptedQty: number;
  note: string | null;
}

const orders = defineTable<PurchaseOrder>("pu_orders", {
  id: "text",
  workspaceId: "text",
  poNo: "text",
  type: "text",
  vendorId: "text",
  vendorName: "text",
  vendorTaxId: "text",
  vendorAddress: "text",
  categoryId: "text",
  categoryName: "text",
  reference: "text",
  projectId: "text",
  costHead: "text",
  orderDate: "date",
  expectedDate: "date",
  deliveryAddress: "text",
  isInterState: "bool",
  status: "text",
  subtotal: "num",
  discountTotal: "num",
  taxableTotal: "num",
  cgstTotal: "num",
  sgstTotal: "num",
  igstTotal: "num",
  taxTotal: "num",
  grandTotal: "num",
  terms: "text",
  notes: "text",
  submittedAt: "time",
  submittedBy: "text",
  approvedAt: "time",
  approvedBy: "text",
  sentAt: "time",
  cancelReason: "text",
  closeReason: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
});

const lines = defineTable<PoLine>("pu_lines", {
  id: "text",
  orderId: "text",
  ...DOC_LINE_COLUMNS,
  receivedQty: "num",
  damagedQty: "num",
  acceptedQty: "num",
});

const receipts = defineTable<GoodsReceipt>("pu_receipts", {
  id: "text",
  workspaceId: "text",
  grnNo: "text",
  orderId: "text",
  receivedOn: "date",
  vendorInvoiceNo: "text",
  vendorInvoiceDate: "date",
  notes: "text",
  createdAt: "time",
  createdBy: "text",
});

const receiptLines = defineTable<GoodsReceiptLine>("pu_receipt_lines", {
  id: "text",
  receiptId: "text",
  orderLineId: "text",
  receivedQty: "num",
  damagedQty: "num",
  acceptedQty: "num",
  note: "text",
});

export const manifest: ModuleManifest = {
  name: "purchasing",
  dependsOn: ["core"],
  permissions: {
    "purchasing.view": "See purchase orders and goods receipts",
    "purchasing.manage": "Create and edit purchase orders",
    "purchasing.approve": "Approve purchase orders",
    "purchasing.receive": "Record goods receipts",
    "purchasing.cancel": "Cancel or short-close purchase orders",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table pu_orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  po_no text not null,
  type text not null default 'goods' check (type in ('goods', 'service')),
  vendor_id text not null,
  vendor_name text not null,
  vendor_tax_id text,
  vendor_address text,
  category_id text,
  category_name text,
  reference text,
  project_id text,
  cost_head text,
  order_date date not null,
  expected_date date,
  delivery_address text,
  is_inter_state boolean not null default false,
  status text not null default 'draft',
  subtotal numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  taxable_total numeric(14,2) not null default 0,
  cgst_total numeric(14,2) not null default 0,
  sgst_total numeric(14,2) not null default 0,
  igst_total numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  terms text,
  notes text,
  submitted_at timestamptz,
  submitted_by text,
  approved_at timestamptz,
  approved_by text,
  sent_at timestamptz,
  cancel_reason text,
  close_reason text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now()
);
create unique index pu_orders_no_uq on pu_orders (workspace_id, po_no);
create index pu_orders_vendor_idx on pu_orders (workspace_id, vendor_id, order_date desc);
create index pu_orders_project_idx on pu_orders (workspace_id, project_id);
create index pu_orders_status_idx on pu_orders (workspace_id, status);

create table pu_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references pu_orders(id) on delete cascade,
  ${DOC_LINE_SQL},
  received_qty numeric(14,3) not null default 0,
  damaged_qty numeric(14,3) not null default 0,
  accepted_qty numeric(14,3) not null default 0
);
create index pu_lines_order_idx on pu_lines (order_id);

create table pu_receipts (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  grn_no text not null,
  order_id uuid not null references pu_orders(id),
  received_on date not null,
  vendor_invoice_no text,
  vendor_invoice_date date,
  notes text,
  created_at timestamptz not null default now(),
  created_by text
);
create unique index pu_receipts_no_uq on pu_receipts (workspace_id, grn_no);
create index pu_receipts_order_idx on pu_receipts (order_id);

create table pu_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references pu_receipts(id) on delete cascade,
  order_line_id uuid not null references pu_lines(id),
  received_qty numeric(14,3) not null check (received_qty >= 0),
  damaged_qty numeric(14,3) not null default 0 check (damaged_qty >= 0),
  accepted_qty numeric(14,3) not null check (accepted_qty >= 0),
  note text
);
create index pu_receipt_lines_receipt_idx on pu_receipt_lines (receipt_id);
`,
    },
  ],
};

export const zPoInput = z.object({
  type: z.enum(["goods", "service"]).default("goods"),
  vendorId: zRef,
  categoryId: zOptRef,
  reference: zOptText(200),
  projectId: zOptRef,
  costHead: zOptText(80),
  orderDate: zDate.optional(),
  expectedDate: zOptDate,
  deliveryAddress: zOptText(1000),
  terms: zOptText(4000),
  notes: zOptText(4000),
  lines: z.array(zLineInput).min(1, "Add at least one line.").max(500),
});
export type PoInput = z.input<typeof zPoInput>;

export const zReceiptInput = z.object({
  receivedOn: zDate.optional(),
  vendorInvoiceNo: zOptText(60),
  vendorInvoiceDate: zOptDate,
  notes: zOptText(2000),
  lines: z
    .array(
      z.object({
        orderLineId: zRef,
        receivedQty: zQty,
        damagedQty: zQty.default(0),
        note: zOptText(500),
      }),
    )
    .min(1, "Enter what arrived."),
});
export type ReceiptInput = z.input<typeof zReceiptInput>;

/** A category as purchasing needs it (catalog.categoryDirectory() provides one). */
export interface CategoryLookup {
  get(q: Queryable, workspaceId: string, id: string): Promise<{ id: string; name: string; requiresReference: boolean; active?: boolean } | null>;
}

export interface PurchasingOptions {
  db: Pool | Db;
  vendors: PartyDirectory;
  categories?: CategoryLookup;
  /** Payments made against POs (payments.paidLookup()). */
  paid?: PaidLookup;
  /** Accepted quantities of goods lines with an item go into stock. */
  stock?: StockPort;
  company?: CompanyInfo;
  /** POs must be approved by someone with purchasing.approve before they can be sent. Default true. */
  requireApproval?: boolean;
  /** Stop people approving POs they raised. Default false. */
  noSelfApproval?: boolean;
  /** POs at or below this grand total are approved when submitted. Default 0 (none). */
  autoApproveUpTo?: number;
  /** Allow receiving more than was ordered. Default false. */
  allowExcess?: boolean;
  numberPattern?: string;
  grnPattern?: string;
  yearStartMonth?: number;
  /** Runs in the receipt's transaction (e.g. to notify, or post to a stock system you own). */
  onReceived?(q: Queryable, ctx: Ctx, order: PurchaseOrder, receipt: GoodsReceipt, lines: Array<GoodsReceiptLine & { line: PoLine }>): Promise<void>;
}

/** What other modules may read about a PO. */
export interface PoLookup {
  get(
    q: Queryable,
    workspaceId: string,
    id: string,
  ): Promise<{ id: string; poNo: string; vendorId: string; projectId: string | null; costHead: string | null; total: number; open: boolean } | null>;
}

/** The kind name payments use for purchase orders. */
export const PO_DOC = "purchase-order";

export type Purchasing = ReturnType<typeof createPurchasing>;

export function createPurchasing(options: PurchasingOptions) {
  const db = toDb(options.db);
  const requireApproval = options.requireApproval ?? true;

  async function load(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const po = await orders.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!po) throw notFound("Purchase order");
    return po;
  }

  async function paidOn(q: Queryable, ctx: Ctx, id: string) {
    return options.paid ? options.paid.paidAgainst(q, ctx.workspaceId, PO_DOC, id) : 0;
  }

  /** Vendor, category and priced lines → the columns stored on the PO. */
  async function prepare(q: Queryable, ctx: Ctx, d: z.output<typeof zPoInput>) {
    const vendor = await options.vendors.get(q, ctx.workspaceId, d.vendorId);
    if (!vendor) throw notFound("Vendor");
    if (vendor.active === false) throw conflict(`${vendor.name} is inactive.`);
    let categoryName: string | null = null;
    if (d.categoryId) {
      if (!options.categories) throw invalid("Categories are not set up.", "categoryId");
      const category = await options.categories.get(q, ctx.workspaceId, d.categoryId);
      if (!category) throw notFound("Category");
      if (category.requiresReference && !d.reference) throw invalid(`${category.name} purchases need a reference (job, site or customer).`, "reference");
      categoryName = category.name;
    }
    const home = options.company ? (await options.company(ctx.workspaceId)).state : null;
    const inter = isInterState(home, vendor.state);
    const { lines: built, totals } = buildLines(d.lines);
    const split = built.map((l) => splitTax(l.taxAmount, inter));
    return {
      header: {
        type: d.type,
        vendorId: vendor.id,
        vendorName: vendor.name,
        vendorTaxId: vendor.taxId ?? null,
        vendorAddress: vendor.billingAddress ?? null,
        categoryId: d.categoryId,
        categoryName,
        reference: d.reference,
        projectId: d.projectId,
        costHead: d.costHead,
        expectedDate: d.expectedDate,
        deliveryAddress: d.deliveryAddress,
        isInterState: inter,
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxableTotal: totals.taxableTotal,
        cgstTotal: sum(split.map((s) => s.cgst)),
        sgstTotal: sum(split.map((s) => s.sgst)),
        igstTotal: sum(split.map((s) => s.igst)),
        taxTotal: totals.taxTotal,
        grandTotal: totals.grandTotal,
        terms: d.terms ?? vendor.paymentTerms ?? null,
        notes: d.notes,
      } satisfies Partial<PurchaseOrder>,
      lines: built,
    };
  }

  async function setStatus(q: Queryable, ctx: Ctx, po: PurchaseOrder, to: PoStatus, extra: Partial<PurchaseOrder> = {}, details: Record<string, unknown> = {}) {
    assertTransition(PO_FLOW, po.status, to, "purchase order");
    const [updated] = await orders.update(q, { id: po.id }, { status: to, updatedAt: new Date().toISOString(), ...extra });
    await audit(q, ctx, { module: "purchasing", entity: "purchase_order", entityId: po.id, ref: po.poNo, action: "status", details: { from: po.status, to, ...details } });
    return updated!;
  }

  async function approve(q: Queryable, ctx: Ctx, po: PurchaseOrder, auto: boolean) {
    if (!auto && options.noSelfApproval && po.createdBy && po.createdBy === ctx.actor) throw forbidden("Someone else has to approve a PO you raised.");
    return setStatus(q, ctx, po, "approved", { approvedAt: new Date().toISOString(), approvedBy: auto ? "auto" : ctx.actor ?? null });
  }

  const service = {
    async get(ctx: Ctx, id: string) {
      const po = await load(db, ctx, id);
      const [poLines, grns, paid] = await Promise.all([
        lines.find(db, { orderId: id }, { orderBy: "line_no" }),
        receipts.find(db, { orderId: id }, { orderBy: "received_on, created_at" }),
        paidOn(db, ctx, id),
      ]);
      return {
        ...po,
        lines: poLines.map((l) => ({ ...l, pendingQty: Math.max(0, round3(l.quantity - l.receivedQty)), excessQty: Math.max(0, round3(l.receivedQty - l.quantity)) })),
        receipts: grns,
        paid,
        outstanding: po.status === "cancelled" ? 0 : round2(po.grandTotal - paid),
        editable: po.status === "draft",
      };
    },

    async list(
      ctx: Ctx,
      query: z.input<typeof zListQuery> & { status?: PoStatus; vendorId?: string; projectId?: string; type?: "goods" | "service"; pendingReceipt?: boolean } = {},
    ) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${orders.cols("o")} from pu_orders o
         where o.workspace_id = $1 and ($2::text is null or o.status = $2) and ($3::text is null or o.vendor_id = $3)
           and ($4::text is null or o.project_id = $4) and ($5::text is null or o.type = $5)
           and (not $6::boolean or (o.type = 'goods' and o.status in ('approved', 'sent', 'partially_received')))
           and ($7::text is null or o.po_no ilike '%' || $7 || '%' or o.vendor_name ilike '%' || $7 || '%' or o.reference ilike '%' || $7 || '%')
         order by o.order_date desc, o.created_at desc limit $8 offset $9`,
        [ctx.workspaceId, query.status ?? null, query.vendorId ?? null, query.projectId ?? null, query.type ?? null, query.pendingReceipt ?? false, search || null, limit, offset],
      );
      return rows.map(orders.map);
    },

    async create(ctx: Ctx, input: PoInput) {
      const d = zPoInput.parse(input);
      return db.tx(async (q) => {
        const { header, lines: built } = await prepare(q, ctx, d);
        const orderDate = d.orderDate ?? today(ctx);
        const poNo = await nextNumber(q, ctx, "purchasing.order", options.numberPattern ?? "PO-{seq:5}", orderDate, options);
        const po = await orders.insert(q, { ...header, workspaceId: ctx.workspaceId, poNo, orderDate, status: "draft", createdBy: ctx.actor ?? null });
        await lines.insertMany(q, built.map((l) => ({ ...l, orderId: po.id })));
        await audit(q, ctx, { module: "purchasing", entity: "purchase_order", entityId: po.id, ref: poNo, action: "create", details: { vendor: po.vendorName, total: po.grandTotal } });
        return po;
      });
    },

    /** Drafts only: once submitted, send it back to draft to change it. */
    async update(ctx: Ctx, id: string, input: PoInput) {
      const d = zPoInput.parse(input);
      return db.tx(async (q) => {
        const po = await load(q, ctx, id, true);
        assertStatus(po.status, ["draft"], `${po.poNo} is ${po.status.replace(/_/g, " ")}: only drafts can be changed.`);
        const { header, lines: built } = await prepare(q, ctx, d);
        const [updated] = await orders.update(q, { id }, { ...header, orderDate: d.orderDate ?? po.orderDate, updatedAt: new Date().toISOString() });
        await lines.remove(q, { orderId: id });
        await lines.insertMany(q, built.map((l) => ({ ...l, orderId: id })));
        await audit(q, ctx, { module: "purchasing", entity: "purchase_order", entityId: id, ref: po.poNo, action: "update", details: { total: updated!.grandTotal } });
        return updated!;
      });
    },

    /** Sends a draft for approval, or approves it straight away when approval is off or it is small enough. */
    async submit(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const po = await load(q, ctx, id, true);
        const auto = !requireApproval || po.grandTotal <= (options.autoApproveUpTo ?? 0) + EPSILON;
        const submitted = await setStatus(q, ctx, po, "pending_approval", { submittedAt: new Date().toISOString(), submittedBy: ctx.actor ?? null });
        return auto ? approve(q, ctx, submitted, true) : submitted;
      });
    },

    approve: (ctx: Ctx, id: string) => db.tx(async (q) => approve(q, ctx, await load(q, ctx, id, true), false)),

    /** Returns a submitted PO to draft with a note on what to fix. */
    async sendBack(ctx: Ctx, id: string, reason: string) {
      const why = z.string().trim().min(1, "Say what needs changing.").max(1000).parse(reason);
      return db.tx(async (q) => setStatus(q, ctx, await load(q, ctx, id, true), "draft", { submittedAt: null, submittedBy: null }, { reason: why }));
    },

    markSent: (ctx: Ctx, id: string) => db.tx(async (q) => setStatus(q, ctx, await load(q, ctx, id, true), "sent", { sentAt: new Date().toISOString() })),

    async cancel(ctx: Ctx, id: string, reason: string) {
      const why = z.string().trim().min(1, "Give a reason for cancelling.").max(1000).parse(reason);
      return db.tx(async (q) => {
        const po = await load(q, ctx, id, true);
        if ((await paidOn(q, ctx, id)) > EPSILON) throw conflict(`Payments are recorded against ${po.poNo}. Void them before cancelling.`);
        const { rows } = await q.query("select 1 from pu_receipts where order_id = $1 limit 1", [id]);
        if (rows.length) throw conflict(`Goods were received on ${po.poNo}: short-close it instead.`);
        return setStatus(q, ctx, po, "cancelled", { cancelReason: why }, { reason: why });
      });
    },

    /** Closes a partly received PO: nothing more will come. Its commitment drops to what was received. */
    async close(ctx: Ctx, id: string, reason?: string) {
      return db.tx(async (q) => {
        const po = await load(q, ctx, id, true);
        if (po.status === "partially_received" && !reason?.trim()) throw invalid("Say why the rest won't come.", "reason");
        return setStatus(q, ctx, po, "closed", { closeReason: reason?.trim() || null }, { reason: reason ?? null });
      });
    },

    /** Records a goods receipt (GRN). Damaged units are received but not accepted into stock. */
    async receive(ctx: Ctx, id: string, input: ReceiptInput) {
      const d = zReceiptInput.parse(input);
      return db.tx(async (q) => {
        const po = await load(q, ctx, id, true);
        assertStatus(po.status, ["approved", "sent", "partially_received"], `${po.poNo} is ${po.status.replace(/_/g, " ")}: goods can't be received on it.`);
        const poLines = await lines.find(q, { orderId: id }, { orderBy: "line_no", lock: true });
        const entered = d.lines.filter((l) => l.receivedQty > 0);
        if (!entered.length) throw invalid("Enter what arrived.");
        const receivedOn = d.receivedOn ?? today(ctx);
        const grnNo = await nextNumber(q, ctx, "purchasing.grn", options.grnPattern ?? "GRN-{seq:5}", receivedOn, options);
        const grn = await receipts.insert(q, {
          workspaceId: ctx.workspaceId,
          grnNo,
          orderId: id,
          receivedOn,
          vendorInvoiceNo: d.vendorInvoiceNo,
          vendorInvoiceDate: d.vendorInvoiceDate,
          notes: d.notes,
          createdBy: ctx.actor ?? null,
        });
        const saved: Array<GoodsReceiptLine & { line: PoLine }> = [];
        for (const e of entered) {
          const line = poLines.find((l) => l.id === e.orderLineId);
          if (!line) throw notFound("PO line");
          if (e.damagedQty > e.receivedQty + EPSILON) throw invalid(`Damaged ${line.name} can't be more than what arrived.`);
          const total = round3(line.receivedQty + e.receivedQty);
          if (!options.allowExcess && total > line.quantity + EPSILON) {
            throw invalid(`Only ${round3(line.quantity - line.receivedQty)} ${line.uom} of ${line.name} is still due on ${po.poNo}.`);
          }
          const accepted = round3(e.receivedQty - e.damagedQty);
          const [rl] = await receiptLines.insertMany(q, [{ receiptId: grn.id, orderLineId: line.id, receivedQty: e.receivedQty, damagedQty: e.damagedQty, acceptedQty: accepted, note: e.note }]);
          const [updated] = await lines.update(q, { id: line.id }, { receivedQty: total, damagedQty: round3(line.damagedQty + e.damagedQty), acceptedQty: round3(line.acceptedQty + accepted) });
          saved.push({ ...rl!, line: updated! });
          if (options.stock && po.type === "goods" && line.itemId && accepted > 0) {
            // Stock is valued at the taxable unit cost (after discount, before GST).
            await options.stock.receive(q, ctx, {
              itemId: line.itemId,
              quantity: accepted,
              unitCost: line.quantity ? round2(line.taxableValue / line.quantity) : line.unitPrice,
              refType: "goods-receipt",
              refId: grn.id,
              refNo: `${grnNo} / ${po.poNo}`,
            });
          }
        }
        const after = await lines.find(q, { orderId: id });
        const complete = after.every((l) => l.receivedQty + EPSILON >= l.quantity);
        const next: PoStatus = complete ? "received" : "partially_received";
        const updated = next === po.status ? po : await setStatus(q, ctx, po, next, {}, { grn: grnNo });
        await audit(q, ctx, { module: "purchasing", entity: "goods_receipt", entityId: grn.id, ref: grnNo, action: "create", details: { po: po.poNo, lines: saved.map((s) => ({ name: s.line.name, received: s.receivedQty, damaged: s.damagedQty })) } });
        await options.onReceived?.(q, ctx, updated, grn, saved);
        return { ...grn, lines: saved, orderStatus: updated.status };
      });
    },

    async receipt(ctx: Ctx, receiptId: string) {
      const grn = await receipts.one(db, { workspaceId: ctx.workspaceId, id: receiptId });
      if (!grn) throw notFound("Goods receipt");
      return { ...grn, lines: await receiptLines.find(db, { receiptId }) };
    },

    /** Copies a PO into a new draft (repeat orders). */
    async duplicate(ctx: Ctx, id: string) {
      const po = await load(db, ctx, id);
      const poLines = await lines.find(db, { orderId: id }, { orderBy: "line_no" });
      return service.create(ctx, {
        type: po.type,
        vendorId: po.vendorId,
        categoryId: po.categoryId,
        reference: po.reference,
        projectId: po.projectId,
        costHead: po.costHead,
        deliveryAddress: po.deliveryAddress,
        terms: po.terms,
        notes: po.notes,
        lines: poLines.map(lineToInput),
      });
    },

    /** What is owed to each vendor on approved POs: ordered (closed POs count only what was received), paid, outstanding. */
    async vendorBalances(ctx: Ctx, vendorId?: string) {
      const { rows } = await db.query(
        `select o.id, o.vendor_id, o.vendor_name, o.status, o.grand_total::float8 as total,
                (select coalesce(sum(case when l.quantity > 0 then l.line_total * least(l.received_qty, l.quantity) / l.quantity else 0 end), 0)
                   from pu_lines l where l.order_id = o.id)::float8 as received_value
         from pu_orders o where o.workspace_id = $1 and o.status = any($2) and ($3::text is null or o.vendor_id = $3)`,
        [ctx.workspaceId, COMMITTED, vendorId ?? null],
      );
      const byVendor = new Map<string, { vendorId: string; vendorName: string; orders: number; ordered: number; paid: number; outstanding: number }>();
      for (const r of rows) {
        const worth = r.status === "closed" ? round2(Number(r.received_value)) : Number(r.total);
        const paid = await paidOn(db, ctx, r.id);
        const v = byVendor.get(r.vendor_id) ?? { vendorId: r.vendor_id, vendorName: r.vendor_name, orders: 0, ordered: 0, paid: 0, outstanding: 0 };
        v.orders += 1;
        v.ordered = round2(v.ordered + worth);
        v.paid = round2(v.paid + paid);
        v.outstanding = round2(v.ordered - v.paid);
        byVendor.set(r.vendor_id, v);
      }
      return [...byVendor.values()].sort((a, b) => b.outstanding - a.outstanding);
    },

    /** Lets the payments module record payouts against POs. */
    payable(): PayableSource {
      return {
        async get(q, workspaceId, id, lock) {
          const po = await orders.one(q, { workspaceId, id }, { lock });
          if (!po) return null;
          return {
            no: po.poNo,
            partyId: po.vendorId,
            partyName: po.vendorName,
            total: po.grandTotal,
            blocked: COMMITTED.includes(po.status) ? null : `${po.poNo} is ${po.status.replace(/_/g, " ")}: it must be approved before paying.`,
          };
        },
      };
    },

    /** A PO's vendor, project and status, for modules that book bills against POs (expenses). */
    poLookup(): PoLookup {
      return {
        async get(q, workspaceId, id) {
          const po = await orders.one(q, { workspaceId, id });
          return po && { id: po.id, poNo: po.poNo, vendorId: po.vendorId, projectId: po.projectId, costHead: po.costHead, total: po.taxableTotal, open: COMMITTED.includes(po.status) };
        },
      };
    },

    /** PO commitments for the projects module. A closed PO commits only what was received. */
    projectCosts(): ProjectCostSource {
      return {
        async costs(q, workspaceId, projectIds) {
          if (!projectIds.length) return [];
          const { rows } = await q.query(
            `select o.id, o.po_no, o.project_id, o.cost_head, o.order_date::text as order_date, o.status, o.taxable_total::float8 as total,
                    (select coalesce(sum(case when l.quantity > 0 then l.taxable_value * least(l.received_qty, l.quantity) / l.quantity else 0 end), 0)
                       from pu_lines l where l.order_id = o.id)::float8 as received_value
             from pu_orders o where o.workspace_id = $1 and o.project_id = any($2) and o.status = any($3)`,
            [workspaceId, projectIds, COMMITTED],
          );
          return rows.map((r) => ({
            projectId: r.project_id,
            costHead: r.cost_head,
            kind: "commitment" as const,
            amount: r.status === "closed" ? round2(Number(r.received_value)) : Number(r.total),
            poId: r.id,
            ref: r.po_no,
            date: r.order_date,
          }));
        },
      };
    },

    withTx: (q: Queryable) => createPurchasing({ ...options, db: inTransaction(q) }),
  };
  return service;
}

export function purchasingRoutes(service: Purchasing): RouteGroup {
  const reason = z.object({ reason: z.string() });
  const listQuery = zListQuery.extend({
    status: z.enum(Object.keys(PO_FLOW) as [PoStatus, ...PoStatus[]]).optional(),
    vendorId: z.string().optional(),
    projectId: z.string().optional(),
    type: z.enum(["goods", "service"]).optional(),
    pendingReceipt: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  });
  return {
    prefix: "purchasing",
    routes: [
      route.get("orders", "purchasing.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("orders", "purchasing.manage", (ctx, { body }) => service.create(ctx, body as PoInput)),
      route.get("vendor-balances", "purchasing.view", (ctx, { query }) => service.vendorBalances(ctx, z.object({ vendorId: z.string().optional() }).parse(query).vendorId)),
      route.get("receipts/:id", "purchasing.view", (ctx, { params }) => service.receipt(ctx, params.id!)),
      route.get("orders/:id", "purchasing.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put("orders/:id", "purchasing.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as PoInput)),
      route.post("orders/:id/submit", "purchasing.manage", (ctx, { params }) => service.submit(ctx, params.id!)),
      route.post("orders/:id/approve", "purchasing.approve", (ctx, { params }) => service.approve(ctx, params.id!)),
      route.post("orders/:id/send-back", "purchasing.approve", (ctx, { params, body }) => service.sendBack(ctx, params.id!, reason.parse(body).reason)),
      route.post("orders/:id/sent", "purchasing.manage", (ctx, { params }) => service.markSent(ctx, params.id!)),
      route.post("orders/:id/receive", "purchasing.receive", (ctx, { params, body }) => service.receive(ctx, params.id!, body as ReceiptInput)),
      route.post("orders/:id/duplicate", "purchasing.manage", (ctx, { params }) => service.duplicate(ctx, params.id!)),
      route.post("orders/:id/close", "purchasing.cancel", (ctx, { params, body }) => service.close(ctx, params.id!, z.object({ reason: z.string().optional() }).parse(body).reason)),
      route.post("orders/:id/cancel", "purchasing.cancel", (ctx, { params, body }) => service.cancel(ctx, params.id!, reason.parse(body).reason)),
    ],
  };
}
