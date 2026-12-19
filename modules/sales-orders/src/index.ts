import { z } from "zod";
import {
  assertTransition,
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
  lineToInput,
  nextNumber,
  notFound,
  round2,
  round3,
  route,
  today,
  toDb,
  zDate,
  zLineInput,
  zListQuery,
  zOptDate,
  zOptRef,
  zOptText,
  zRef,
  type BillableSource,
  type CompanyInfo,
  type Ctx,
  type Db,
  type DocLine,
  type InvoicedLookup,
  type ModuleManifest,
  type PaidLookup,
  type Party,
  type PartyDirectory,
  type PayableSource,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/* ------------------------------------------------------------------ */
/* Statuses                                                            */
/* ------------------------------------------------------------------ */

export const ORDER_STATUSES = [
  "order_received",
  "advance_pending",
  "confirmed",
  "in_production",
  "production_done",
  "ready_for_dispatch",
  "delivered",
  "closed",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  order_received: "Order Received",
  advance_pending: "Advance Pending",
  confirmed: "Confirmed",
  in_production: "In Production",
  production_done: "Production Done",
  ready_for_dispatch: "Ready for Dispatch",
  delivered: "Delivered",
  closed: "Closed",
  cancelled: "Cancelled",
};

/** The Magu flow: received → advance → confirmed → production → dispatch → delivered → closed. */
export const DEFAULT_FLOW: StatusMachine<OrderStatus> = {
  order_received: ["advance_pending", "confirmed", "cancelled"],
  advance_pending: ["confirmed", "cancelled"],
  confirmed: ["in_production", "ready_for_dispatch", "delivered", "cancelled"],
  in_production: ["production_done", "ready_for_dispatch", "cancelled"],
  production_done: ["ready_for_dispatch", "delivered"],
  ready_for_dispatch: ["delivered"],
  delivered: ["closed"],
  closed: [],
  cancelled: [],
};
/** Orders can change (items, prices) until production starts. */
export const DEFAULT_EDITABLE: OrderStatus[] = ["order_received", "advance_pending", "confirmed"];

/** Payment state of an order from its total and receipts. */
export type PaymentState = "no_charge" | "pending" | "advance" | "partial" | "paid";
export function paymentState(total: number, paid: number, invoiced: boolean): PaymentState {
  if (total <= EPSILON) return "no_charge";
  if (paid <= EPSILON) return "pending";
  if (paid + EPSILON >= total) return "paid";
  return invoiced ? "partial" : "advance";
}

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

export interface Order {
  id: string;
  workspaceId: string;
  orderNo: string;
  orderDate: string;
  /** new_order | amc | service, or your own. */
  type: string;
  /** online | offline | website | marketplace… */
  channel: string | null;
  channelRef: string | null;
  customerId: string;
  customerName: string;
  customerTaxId: string | null;
  customerState: string | null;
  customerEmail: string | null;
  customerMobile: string | null;
  billingAddress: string | null;
  shippingAddress: string | null;
  siteId: string | null;
  expectedDate: string | null;
  status: OrderStatus;
  isInterState: boolean;
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  taxTotal: number;
  grandTotal: number;
  notes: string | null;
  cancelReason: string | null;
  deliveredOn: string | null;
  enquiryId: string | null;
  quotationId: string | null;
  /** For a service order: the order it services. */
  parentOrderId: string | null;
  customerPoNo: string | null;
  customerPoDate: string | null;
  projectId: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface OrderLine extends DocLine {
  id: string;
  orderId: string;
  /** Units production has finished (only these can be invoiced when invoiceOnlyCompleted is on). */
  completedQty: number;
  deliveredQty: number;
}

const orders = defineTable<Order>("so_orders", {
  id: "text",
  workspaceId: "text",
  orderNo: "text",
  orderDate: "date",
  type: "text",
  channel: "text",
  channelRef: "text",
  customerId: "text",
  customerName: "text",
  customerTaxId: "text",
  customerState: "text",
  customerEmail: "text",
  customerMobile: "text",
  billingAddress: "text",
  shippingAddress: "text",
  siteId: "text",
  expectedDate: "date",
  status: "text",
  isInterState: "bool",
  subtotal: "num",
  discountTotal: "num",
  taxableTotal: "num",
  taxTotal: "num",
  grandTotal: "num",
  notes: "text",
  cancelReason: "text",
  deliveredOn: "date",
  enquiryId: "text",
  quotationId: "text",
  parentOrderId: "text",
  customerPoNo: "text",
  customerPoDate: "date",
  projectId: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
  updatedBy: "text",
});

const lines = defineTable<OrderLine>("so_lines", {
  id: "text",
  orderId: "text",
  ...DOC_LINE_COLUMNS,
  completedQty: "num",
  deliveredQty: "num",
});

export const manifest: ModuleManifest = {
  name: "sales-orders",
  dependsOn: ["core"],
  permissions: {
    "sales-orders.view": "See sales orders",
    "sales-orders.manage": "Make and change sales orders",
    "sales-orders.status": "Move orders through their statuses",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table so_orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  order_no text not null,
  order_date date not null,
  type text not null default 'new_order',
  channel text,
  channel_ref text,
  customer_id text not null,
  customer_name text not null,
  customer_tax_id text,
  customer_state text,
  customer_email text,
  customer_mobile text,
  billing_address text,
  shipping_address text,
  site_id text,
  expected_date date,
  status text not null,
  is_inter_state boolean not null default false,
  subtotal numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  taxable_total numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  notes text,
  cancel_reason text,
  delivered_on date,
  enquiry_id text,
  quotation_id text,
  parent_order_id uuid references so_orders(id),
  customer_po_no text,
  customer_po_date date,
  project_id text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  updated_by text,
  unique (workspace_id, order_no)
);
create index so_orders_customer_idx on so_orders (workspace_id, customer_id);
create index so_orders_status_idx on so_orders (workspace_id, status, order_date desc);

create table so_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references so_orders(id) on delete cascade,
  ${DOC_LINE_SQL},
  completed_qty numeric(14,3) not null default 0,
  delivered_qty numeric(14,3) not null default 0
);
create index so_lines_order_idx on so_lines (order_id);
`,
    },
  ],
};

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

export const zOrderInput = z.object({
  orderDate: zDate.optional(),
  type: z.string().trim().min(1).max(30).default("new_order"),
  channel: zOptText(40),
  channelRef: zOptText(100),
  customerId: zRef,
  siteId: zOptRef,
  expectedDate: zOptDate,
  notes: zOptText(4000),
  customerPoNo: zOptText(60),
  customerPoDate: zOptDate,
  projectId: zOptRef,
  lines: z.array(zLineInput).min(1, "Add at least one item.").max(1000),
});
export type OrderInput = z.input<typeof zOrderInput>;

/** Changes allowed when saving an order from a quotation (quantities and prices may be adjusted). */
export const zFromQuotation = z.object({
  orderDate: zDate.optional(),
  expectedDate: zOptDate,
  notes: zOptText(4000),
  channel: zOptText(40),
  projectId: zOptRef,
  lines: z.array(zLineInput).min(1).max(1000).optional(),
});

/* ------------------------------------------------------------------ */
/* Ports                                                               */
/* ------------------------------------------------------------------ */

/** What sales orders need from quotations (implemented by quotations.orderSource()). */
export interface QuotationPort {
  take(
    q: Queryable,
    ctx: Ctx,
    quotationId: string,
  ): Promise<{
    quotation: { id: string; customerId: string; siteId: string | null; enquiryId: string | null; notes: string | null; customerPoNo: string | null; customerPoDate: string | null; quoteNo: string; revision: number };
    lines: DocLine[];
  }>;
  ordered(q: Queryable, ctx: Ctx, quotationId: string, orderId: string): Promise<void>;
}

/** What service orders need from enquiries (implemented by enquiries.link()). */
export interface EnquiryPort {
  forOrder(
    q: Queryable,
    ctx: Ctx,
    enquiryId: string,
  ): Promise<{
    enquiry: { id: string; enquiryNo: string; type: string; customerId: string; siteId: string | null; referenceId: string | null; issue: string | null; requiredBy: string | null };
    items: { itemId: string | null; name: string; specification: string | null; quantity: number; uom: string }[];
  }>;
  converted(q: Queryable, ctx: Ctx, enquiryId: string, orderId: string): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* Service                                                             */
/* ------------------------------------------------------------------ */

export interface SalesOrdersOptions {
  db: Pool | Db;
  customers: PartyDirectory;
  quotations?: QuotationPort;
  enquiries?: EnquiryPort;
  company?: CompanyInfo;
  /** Payments recorded against orders (payments.paidLookup()), for payment status and to stop cancelling paid orders. */
  paid?: PaidLookup;
  /** Quantities already invoiced (invoicing.invoicedLookup()), to stop editing invoiced orders. */
  invoiced?: InvoicedLookup;
  flow?: StatusMachine<OrderStatus>;
  editableStatuses?: OrderStatus[];
  /** Status of a new order. Default "order_received"; use "confirmed" when orders need no advance. */
  initialStatus?: OrderStatus;
  /** Move order_received / advance_pending orders to confirmed when the first payment arrives. Default true. */
  confirmOnPayment?: boolean;
  /** Only finished units (completedQty) can be invoiced. Default false. */
  invoiceOnlyCompleted?: boolean;
  /** Tax rate on service-order lines made from an enquiry. Default 0. */
  serviceTaxRate?: number;
  /** Runs inside the transaction whenever an order changes status (e.g. to start a manufacturing order). */
  onStatusChange?(q: Queryable, ctx: Ctx, order: Order, from: OrderStatus | null, to: OrderStatus): Promise<void>;
  /** Default "SO-{seq:5}". */
  numberPattern?: string;
  yearStartMonth?: number;
}

/** The kind name payments and invoicing use for sales orders. */
export const ORDER_DOC = "sales-order";

export type SalesOrders = ReturnType<typeof createSalesOrders>;

export function createSalesOrders(options: SalesOrdersOptions) {
  const db = toDb(options.db);
  const flow = options.flow ?? DEFAULT_FLOW;
  const editable = options.editableStatuses ?? DEFAULT_EDITABLE;
  const pattern = options.numberPattern ?? "SO-{seq:5}";
  const now = () => new Date().toISOString();

  async function lock(q: Queryable, ctx: Ctx, id: string) {
    const o = await orders.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
    if (!o) throw notFound("Order");
    return o;
  }

  async function party(q: Queryable, ctx: Ctx, customerId: string) {
    const c = await options.customers.get(q, ctx.workspaceId, customerId);
    if (!c) throw notFound("Customer");
    return c;
  }

  async function snapshot(ctx: Ctx, c: Party) {
    const home = options.company ? (await options.company(ctx.workspaceId)).state : null;
    return {
      customerId: c.id,
      customerName: c.name,
      customerTaxId: c.taxId ?? null,
      customerState: c.state ?? null,
      customerEmail: c.email ?? null,
      customerMobile: c.mobile ?? null,
      billingAddress: c.billingAddress ?? null,
      shippingAddress: c.shippingAddress ?? c.billingAddress ?? null,
      isInterState: isInterState(home, c.state),
    };
  }

  async function changed(q: Queryable, ctx: Ctx, order: Order, from: OrderStatus | null, to: OrderStatus) {
    await audit(q, ctx, { module: "sales-orders", entity: "order", entityId: order.id, ref: order.orderNo, action: from ? "status" : "create", details: { from, to } });
    if (options.onStatusChange) await options.onStatusChange(q, ctx, order, from, to);
  }

  async function insertOrder(q: Queryable, ctx: Ctx, values: Partial<Order>, input: z.output<typeof zLineInput>[], orderNo?: string) {
    const { lines: built, totals } = buildLines(input);
    const orderDate = values.orderDate ?? today(ctx);
    const o = await orders.insert(q, {
      ...values,
      ...totals,
      orderDate,
      orderNo: orderNo ?? (await nextNumber(q, ctx, "sales-orders.order", pattern, orderDate, options)),
      status: values.status ?? options.initialStatus ?? "order_received",
      workspaceId: ctx.workspaceId,
      createdBy: ctx.actor ?? null,
      updatedBy: ctx.actor ?? null,
    });
    await lines.insertMany(q, built.map((l) => ({ ...l, orderId: o.id })));
    await changed(q, ctx, o, null, o.status);
    return o;
  }

  async function setStatus(q: Queryable, ctx: Ctx, order: Order, to: OrderStatus, extra: Partial<Order> = {}) {
    assertTransition(flow, order.status, to, "order", ORDER_STATUS_LABELS);
    const [updated] = await orders.update(q, { id: order.id }, { status: to, ...extra, updatedAt: now(), updatedBy: ctx.actor ?? null });
    await changed(q, ctx, updated!, order.status, to);
    return updated!;
  }

  async function get(ctx: Ctx, id: string) {
    const o = await orders.one(db, { workspaceId: ctx.workspaceId, id });
    if (!o) throw notFound("Order");
    const list = await lines.find(db, { orderId: id }, { orderBy: "line_no" });
    const invoiced = options.invoiced ? await options.invoiced.invoicedQty(db, ctx.workspaceId, ORDER_DOC, id) : new Map<string, number>();
    const paid = options.paid ? await options.paid.paidAgainst(db, ctx.workspaceId, ORDER_DOC, id) : null;
    const anyInvoiced = [...invoiced.values()].some((v) => v > 0);
    return {
      ...o,
      lines: list.map((l) => ({ ...l, invoicedQty: invoiced.get(l.id) ?? 0 })),
      paid,
      outstanding: paid === null ? null : round2(o.grandTotal - paid),
      paymentState: paid === null ? null : paymentState(o.grandTotal, paid, anyInvoiced),
      editable: editable.includes(o.status) && !anyInvoiced && !list.some((l) => l.completedQty > 0 || l.deliveredQty > 0),
    };
  }

  return {
    get,

    async list(
      ctx: Ctx,
      query: z.input<typeof zListQuery> & { status?: OrderStatus; type?: string; customerId?: string; from?: string; to?: string; projectId?: string } = {},
    ) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${orders.cols("o")} from so_orders o
         where o.workspace_id = $1 and ($2::text is null or o.status = $2) and ($3::text is null or o.type = $3)
           and ($4::text is null or o.customer_id = $4) and ($5::date is null or o.order_date >= $5) and ($6::date is null or o.order_date <= $6)
           and ($7::text is null or o.project_id = $7)
           and ($8::text is null or o.order_no ilike '%' || $8 || '%' or o.customer_name ilike '%' || $8 || '%' or o.customer_po_no ilike '%' || $8 || '%')
         order by o.order_date desc, o.order_no desc limit $9 offset $10`,
        [ctx.workspaceId, query.status ?? null, query.type ?? null, query.customerId ?? null, query.from ?? null, query.to ?? null, query.projectId ?? null, search || null, limit, offset],
      );
      return rows.map(orders.map);
    },

    async create(ctx: Ctx, input: OrderInput) {
      const d = zOrderInput.parse(input);
      return db.tx(async (q) => {
        const c = await party(q, ctx, d.customerId);
        if (c.active === false) throw conflict(`${c.name} is inactive.`);
        const { lines: lineInput, ...header } = d;
        return insertOrder(q, ctx, { ...header, ...(await snapshot(ctx, c)) }, lineInput);
      });
    },

    /** Items, prices and details can change until production, delivery or invoicing starts. */
    async update(ctx: Ctx, id: string, input: OrderInput) {
      const d = zOrderInput.parse(input);
      return db.tx(async (q) => {
        const before = await lock(q, ctx, id);
        if (!editable.includes(before.status)) throw conflict(`An order that is "${ORDER_STATUS_LABELS[before.status]}" can't be edited.`);
        const old = await lines.find(q, { orderId: id });
        if (old.some((l) => l.completedQty > 0 || l.deliveredQty > 0)) throw conflict("Production or delivery has started on this order, so it can't be edited.");
        if (options.invoiced && [...(await options.invoiced.invoicedQty(q, ctx.workspaceId, ORDER_DOC, id)).values()].some((v) => v > 0)) {
          throw conflict("This order has been invoiced, so it can't be edited. Cancel the invoice first.");
        }
        const c = await party(q, ctx, d.customerId);
        const { lines: lineInput, ...header } = d;
        const { lines: built, totals } = buildLines(lineInput);
        const [o] = await orders.update(q, { id }, { ...header, ...(await snapshot(ctx, c)), ...totals, orderDate: d.orderDate ?? before.orderDate, updatedAt: now(), updatedBy: ctx.actor ?? null });
        await lines.remove(q, { orderId: id });
        await lines.insertMany(q, built.map((l) => ({ ...l, orderId: id })));
        await audit(q, ctx, { module: "sales-orders", entity: "order", entityId: id, ref: before.orderNo, action: "update", details: { total: { from: before.grandTotal, to: totals.grandTotal } } });
        return o!;
      });
    },

    /** Moves an order along its flow. Cancelling needs a reason and an order with no payments. */
    async setStatus(ctx: Ctx, id: string, to: OrderStatus, reason?: string | null) {
      return db.tx(async (q) => {
        const o = await lock(q, ctx, id);
        if (o.status === to) return o;
        if (to === "cancelled") {
          if (!reason?.trim()) throw invalid("Give a reason for cancelling.", "reason");
          if (options.paid && (await options.paid.paidAgainst(q, ctx.workspaceId, ORDER_DOC, id)) > EPSILON) {
            throw conflict("Payments have been received against this order. Void or refund them first.");
          }
        }
        return setStatus(q, ctx, o, to, {
          cancelReason: to === "cancelled" ? reason!.trim() : o.cancelReason,
          deliveredOn: to === "delivered" ? today(ctx) : o.deliveredOn,
        });
      });
    },

    /** Saves the order from a confirmed quotation, optionally with adjusted quantities and prices. */
    async createFromQuotation(ctx: Ctx, quotationId: string, input: z.input<typeof zFromQuotation> = {}) {
      if (!options.quotations) throw new Error("Pass the quotations port (quotations.orderSource()) to createSalesOrders.");
      const d = zFromQuotation.parse(input);
      const port = options.quotations;
      return db.tx(async (q) => {
        const { quotation, lines: quoted } = await port.take(q, ctx, quotationId);
        const c = await party(q, ctx, quotation.customerId);
        const o = await insertOrder(
          q,
          ctx,
          {
            ...(await snapshot(ctx, c)),
            orderDate: d.orderDate,
            expectedDate: d.expectedDate,
            notes: d.notes ?? quotation.notes,
            channel: d.channel ?? "offline",
            siteId: quotation.siteId,
            enquiryId: quotation.enquiryId,
            quotationId: quotation.id,
            customerPoNo: quotation.customerPoNo,
            customerPoDate: quotation.customerPoDate,
            projectId: d.projectId,
            status: options.initialStatus ?? "confirmed",
          },
          d.lines ?? quoted.map(lineToInput),
        );
        await port.ordered(q, ctx, quotationId, o.id);
        return o;
      });
    },

    /**
     * A service order straight from a service enquiry about an earlier order. Its number is the earlier
     * order's with "S" added (SO-00012S, then SO-00012S2…). Lines come from the enquiry at no charge;
     * set prices on the order if the visit is chargeable.
     */
    async createServiceOrder(ctx: Ctx, enquiryId: string) {
      if (!options.enquiries) throw new Error("Pass the enquiries port (enquiries.link()) to createSalesOrders.");
      const port = options.enquiries;
      return db.tx(async (q) => {
        const { enquiry, items } = await port.forOrder(q, ctx, enquiryId);
        if (!enquiry.referenceId) throw invalid("Link the enquiry to the original order first.");
        const parent = await orders.one(q, { workspaceId: ctx.workspaceId, id: enquiry.referenceId });
        if (!parent) throw notFound("Original order");
        if (parent.customerId !== enquiry.customerId) throw invalid("The original order belongs to a different customer.");
        const { rows } = await q.query("select order_no from so_orders where workspace_id = $1 and order_no like $2", [ctx.workspaceId, `${parent.orderNo}S%`]);
        const taken = new Set(rows.map((r) => r.order_no as string));
        let orderNo = `${parent.orderNo}S`;
        for (let n = 2; taken.has(orderNo); n++) orderNo = `${parent.orderNo}S${n}`;
        const lineInput = (items.length ? items : [{ itemId: null, name: "Service visit", specification: enquiry.issue, quantity: 1, uom: "job" }]).map((it) =>
          zLineInput.parse({ itemId: it.itemId, name: it.name, description: it.specification?.slice(0, 4000) ?? null, quantity: it.quantity, uom: it.uom, unitPrice: 0, taxRate: options.serviceTaxRate ?? 0 }),
        );
        const o = await insertOrder(
          q,
          ctx,
          {
            ...(await snapshot(ctx, await party(q, ctx, parent.customerId))),
            type: "service",
            channel: "offline",
            channelRef: enquiry.enquiryNo,
            siteId: enquiry.siteId ?? parent.siteId,
            expectedDate: enquiry.requiredBy,
            enquiryId: enquiry.id,
            parentOrderId: parent.id,
            notes: enquiry.issue ? `Issue: ${enquiry.issue}` : null,
            status: "confirmed",
          },
          lineInput,
          orderNo,
        );
        await port.converted(q, ctx, enquiryId, o.id);
        return o;
      });
    },

    /** Records how many units of a line production has finished (from manufacturing or by hand). */
    async setCompleted(ctx: Ctx, orderId: string, lineId: string, completedQty: number) {
      return db.tx(async (q) => {
        const o = await lock(q, ctx, orderId);
        if (o.status === "cancelled") throw conflict("This order is cancelled.");
        const line = await lines.one(q, { id: lineId, orderId }, { lock: true });
        if (!line) throw notFound("Order line");
        if (completedQty < 0 || completedQty > line.quantity + EPSILON) throw invalid(`Finished quantity must be between 0 and ${line.quantity}.`);
        if (options.invoiced) {
          const inv = (await options.invoiced.invoicedQty(q, ctx.workspaceId, ORDER_DOC, orderId)).get(lineId) ?? 0;
          if (completedQty + EPSILON < inv) throw conflict(`${inv} unit(s) are already invoiced, so finished can't be lower.`);
        }
        const [updated] = await lines.update(q, { id: lineId }, { completedQty: round3(completedQty) });
        await audit(q, ctx, { module: "sales-orders", entity: "order", entityId: orderId, ref: o.orderNo, action: "complete_line", details: { line: line.name, from: line.completedQty, to: completedQty } });
        return updated!;
      });
    },

    /** Records a delivery. When every line is fully delivered the order moves to "delivered" if its flow allows. */
    async deliver(ctx: Ctx, orderId: string, delivered: { lineId: string; quantity: number }[], date?: string) {
      const list = z.array(z.object({ lineId: zRef, quantity: z.number().positive() })).min(1).parse(delivered);
      return db.tx(async (q) => {
        const o = await lock(q, ctx, orderId);
        if (["cancelled", "closed", "order_received", "advance_pending"].includes(o.status)) throw conflict(`An order that is "${ORDER_STATUS_LABELS[o.status]}" can't be delivered.`);
        const all = await lines.find(q, { orderId }, { lock: true });
        for (const d of list) {
          const line = all.find((l) => l.id === d.lineId);
          if (!line) throw notFound("Order line");
          const next = round3(line.deliveredQty + d.quantity);
          if (next > line.quantity + EPSILON) throw invalid(`Only ${round3(line.quantity - line.deliveredQty)} ${line.uom} of ${line.name} is left to deliver.`);
          line.deliveredQty = next;
          await lines.update(q, { id: line.id }, { deliveredQty: next });
        }
        await audit(q, ctx, { module: "sales-orders", entity: "order", entityId: orderId, ref: o.orderNo, action: "deliver", details: { lines: list, date: date ?? today(ctx) } });
        const done = all.every((l) => l.deliveredQty + EPSILON >= l.quantity);
        if (done && flow[o.status]?.includes("delivered")) return setStatus(q, ctx, o, "delivered", { deliveredOn: date ?? today(ctx) });
        return o;
      });
    },

    /** Lets the payments module record receipts against orders, and confirm them when the advance arrives. */
    payable(): PayableSource {
      return {
        async get(q, workspaceId, id, lock) {
          const o = await orders.one(q, { workspaceId, id }, { lock });
          if (!o) return null;
          const invoiced = options.invoiced ? [...(await options.invoiced.invoicedQty(q, workspaceId, ORDER_DOC, id)).values()].some((v) => v > 0) : false;
          return {
            no: o.orderNo,
            partyId: o.customerId,
            partyName: o.customerName,
            total: o.grandTotal,
            invoiced,
            blocked: o.status === "cancelled" ? `${o.orderNo} is cancelled.` : null,
          };
        },
        async afterPayment(q, ctx, id, paid) {
          if (options.confirmOnPayment === false) return;
          const o = await lock(q, ctx, id);
          if ((o.status === "order_received" || o.status === "advance_pending") && flow[o.status].includes("confirmed")) {
            await setStatus(q, ctx, o, "confirmed");
            await audit(q, ctx, { module: "sales-orders", entity: "order", entityId: id, ref: o.orderNo, action: "note", details: { reason: `Payment received (${paid.paymentNo})` } });
          }
        },
      };
    },

    /** Lets the invoicing module bill orders, in parts if needed. */
    billable(): BillableSource {
      return {
        async get(q, workspaceId, id, lock) {
          const o = await orders.one(q, { workspaceId, id }, { lock });
          if (!o) return null;
          const list = await lines.find(q, { orderId: id }, { orderBy: "line_no", lock });
          return {
            no: o.orderNo,
            customerId: o.customerId,
            isInterState: o.isInterState,
            blocked: o.status === "cancelled" ? `${o.orderNo} is cancelled.` : ["order_received"].includes(o.status) ? `Confirm ${o.orderNo} before invoicing it.` : null,
            lines: list.map((l) => ({
              id: l.id,
              itemId: l.itemId,
              sku: l.sku,
              name: l.name,
              description: l.description,
              uom: l.uom,
              quantity: l.quantity,
              billableQty: options.invoiceOnlyCompleted ? l.completedQty : l.quantity,
              unitPrice: l.unitPrice,
              discountType: l.discountType,
              discountValue: l.discountValue,
              taxCode: l.taxCode,
              taxRate: l.taxRate,
              attributes: l.attributes,
            })),
          };
        },
      };
    },

    /** Order lines for manufacturing (what to make) and the hook to report finished units. */
    productionTarget() {
      return {
        async lines(q: Queryable, workspaceId: string, orderId: string) {
          const o = await orders.one(q, { workspaceId, id: orderId });
          if (!o) throw notFound("Order");
          return { orderNo: o.orderNo, status: o.status, lines: await lines.find(q, { orderId }, { orderBy: "line_no" }) };
        },
        async setCompleted(q: Queryable, ctx: Ctx, orderId: string, lineId: string, completedQty: number) {
          await lines.update(q, { id: lineId, orderId }, { completedQty: round3(completedQty) });
        },
        async setStatus(q: Queryable, ctx: Ctx, orderId: string, to: OrderStatus) {
          const o = await lock(q, ctx, orderId);
          if (o.status !== to && flow[o.status]?.includes(to)) await setStatus(q, ctx, o, to);
        },
      };
    },

    withTx: (q: Queryable) => createSalesOrders({ ...options, db: inTransaction(q) }),
  };
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

export function salesOrderRoutes(service: SalesOrders): RouteGroup {
  const listQuery = zListQuery.extend({
    status: z.enum(ORDER_STATUSES).optional(),
    type: z.string().optional(),
    customerId: z.string().optional(),
    projectId: z.string().optional(),
    from: zDate.optional(),
    to: zDate.optional(),
  });
  return {
    prefix: "sales-orders",
    routes: [
      route.get("", "sales-orders.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "sales-orders.manage", (ctx, { body }) => service.create(ctx, body as OrderInput)),
      route.post("from-quotation/:quotationId", "sales-orders.manage", (ctx, { params, body }) =>
        service.createFromQuotation(ctx, params.quotationId!, (body ?? {}) as z.input<typeof zFromQuotation>),
      ),
      route.post("from-enquiry/:enquiryId", "sales-orders.manage", (ctx, { params }) => service.createServiceOrder(ctx, params.enquiryId!)),
      route.get(":id", "sales-orders.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put(":id", "sales-orders.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as OrderInput)),
      route.post(":id/status", "sales-orders.status", (ctx, { params, body }) => {
        const d = z.object({ status: z.enum(ORDER_STATUSES), reason: z.string().max(1000).nullish() }).parse(body);
        return service.setStatus(ctx, params.id!, d.status, d.reason);
      }),
      route.post(":id/lines/:lineId/completed", "sales-orders.status", (ctx, { params, body }) =>
        service.setCompleted(ctx, params.id!, params.lineId!, z.object({ completedQty: z.number().min(0) }).parse(body).completedQty),
      ),
      route.post(":id/deliveries", "sales-orders.status", (ctx, { params, body }) => {
        const d = z.object({ lines: z.array(z.object({ lineId: z.string(), quantity: z.number() })), date: zDate.optional() }).parse(body);
        return service.deliver(ctx, params.id!, d.lines, d.date);
      }),
    ],
  };
}
