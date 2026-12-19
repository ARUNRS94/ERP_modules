import type { Ctx } from "./context";
import type { Queryable } from "./db";

/**
 * Ports are the small interfaces modules use to reach each other. A module never reads another
 * module's tables: it asks through a port. The matching module provides an implementation
 * (customers.directory(), vendors.directory()…), and a host app with its own tables can write one instead.
 */

/** A customer or vendor as documents need it, copied onto the document when it is made. */
export interface Party {
  id: string;
  code?: string | null;
  name: string;
  /** GSTIN, VAT or EIN. */
  taxId?: string | null;
  email?: string | null;
  mobile?: string | null;
  /** State or region, used to decide between intra- and inter-state tax. */
  state?: string | null;
  billingAddress?: string | null;
  billingPincode?: string | null;
  shippingAddress?: string | null;
  shippingPincode?: string | null;
  paymentTerms?: string | null;
  active?: boolean;
}

export interface PartyDirectory {
  get(q: Queryable, workspaceId: string, id: string): Promise<Party | null>;
}

/** The workspace's own details. Only the state is needed, to decide intra- or inter-state tax. */
export type CompanyInfo = (workspaceId: string) => { state?: string | null } | Promise<{ state?: string | null }>;

/** A document someone can pay or be paid against (a sales order, an invoice, a PO, a bill). */
export interface PayableDocument {
  no: string;
  partyId: string | null;
  partyName: string;
  /** What the whole document is worth, tax included. */
  total: number;
  /** Null when payments may be recorded; otherwise why not (e.g. "PO-00012 is cancelled."). */
  blocked: string | null;
  /** Whether an invoice has been issued for it (a payment before that counts as an advance). */
  invoiced?: boolean;
}

export interface PayableSource {
  /** Reads the document, locking it when `lock` is set so concurrent payments can't both pass checks. */
  get(q: Queryable, workspaceId: string, id: string, lock: boolean): Promise<PayableDocument | null>;
  /** Runs in the payment's transaction after it is saved, e.g. to confirm an order once the advance arrives. */
  afterPayment?(q: Queryable, ctx: Ctx, id: string, paid: { total: number; paid: number; paymentNo: string }): Promise<void>;
}

/** A line that can be invoiced, with how much of it may be billed so far. */
export interface BillableLine {
  id: string;
  itemId: string | null;
  sku: string | null;
  name: string;
  description: string | null;
  uom: string;
  /** The whole quantity on the source line. */
  quantity: number;
  /** How much may be invoiced in total so far (e.g. only what production has finished). */
  billableQty: number;
  unitPrice: number;
  discountType: "percent" | "amount";
  /** For an "amount" discount, the discount on the whole quantity (it is pro-rated). */
  discountValue: number;
  taxCode: string | null;
  taxRate: number;
  attributes: Record<string, string>;
}

/** A document invoices are made from (a sales order, a delivery, a job card). */
export interface BillableDocument {
  no: string;
  customerId: string;
  isInterState: boolean;
  /** Null when it may be invoiced; otherwise why not. */
  blocked: string | null;
  lines: BillableLine[];
}

export interface BillableSource {
  get(q: Queryable, workspaceId: string, id: string, lock: boolean): Promise<BillableDocument | null>;
}

/** How much of each source line has been invoiced (implemented by the invoicing module). */
export interface InvoicedLookup {
  invoicedQty(q: Queryable, workspaceId: string, sourceType: string, sourceId: string): Promise<Map<string, number>>;
}

/** Tells a module how much has been paid against its documents (implemented by the payments module). */
export interface PaidLookup {
  paidAgainst(q: Queryable, workspaceId: string, type: string, id: string): Promise<number>;
}

/** Item names and units for enriching lists (implemented by the catalog module). */
export interface ItemDirectory {
  describe(q: Queryable, workspaceId: string, ids: readonly string[]): Promise<Map<string, { sku: string; name: string; uom: string }>>;
}

/**
 * A cost booked to a project, reported by the module that owns it (purchasing reports PO commitments,
 * expenses report actual spend). The projects module adds them up without reading those tables.
 */
export interface ProjectCost {
  projectId: string;
  /** Budget head, e.g. "Civil" or "Electrical"; null when not split by head. */
  costHead: string | null;
  /** commitment: ordered but maybe not yet billed (a PO). actual: spent (a bill or expense). */
  kind: "commitment" | "actual";
  amount: number;
  /** The PO an actual cost was billed against, so it is not counted twice with that PO's commitment. */
  poId?: string | null;
  /** Where it came from, e.g. "PO-00012" or "EXP-00031". */
  ref: string;
  date: string;
}

export interface ProjectCostSource {
  costs(q: Queryable, workspaceId: string, projectIds: readonly string[]): Promise<ProjectCost[]>;
}

/** One stock movement asked of the inventory module by another module. */
export interface StockMove {
  itemId: string;
  /** Leave out for the default location. */
  locationId?: string | null;
  quantity: number;
  /** For receipts: the cost of one unit. Issues are costed at the moving average. */
  unitCost?: number;
  refType: string;
  refId: string;
  refNo?: string | null;
  note?: string | null;
}

/** Stock in and out for purchasing (goods receipts) and manufacturing (material use, output). */
export interface StockPort {
  receive(q: Queryable, ctx: Ctx, move: StockMove): Promise<void>;
  /** Takes stock out and returns the cost of what was taken. Fails when there is not enough, unless negative stock is allowed. */
  issue(q: Queryable, ctx: Ctx, move: StockMove): Promise<{ unitCost: number; value: number }>;
  available(q: Queryable, workspaceId: string, itemIds: readonly string[], locationId?: string | null): Promise<Map<string, number>>;
}
