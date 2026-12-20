import type { RequestContext } from "@erp/core";
import { demoCtx, erp, serial } from "./erp";

export interface Step {
  /** What the document is, in plain words. */
  kind: string;
  no: string;
  detail: string;
}

export interface DemoResult {
  sell: Step[];
  buy: Step[];
  /** Ids of what was made, for trying the API on them. */
  records: { label: string; id: string; path: string }[];
  ms: number;
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Runs a sale and a purchase through the real services, as a person would in the app. */
export function runDemo(ctx: RequestContext = demoCtx): Promise<DemoResult> {
  return serial(async () => {
    const started = performance.now();
    const { services: s } = await erp();

    const customer = await s.customers.create(ctx, { name: "Meera Interiors", state: "Tamil Nadu", mobile: null, billingAddress: "12 Anna Salai, Chennai" });
    const lead = await s.leads.create(ctx, { name: "Meera Interiors", source: "Instagram", customerId: customer.id });
    const enquiry = await s.enquiries.create(ctx, {
      leadId: lead.id,
      type: "Bedroom",
      aspects: ["Wardrobes"],
      scope: "Two sliding wardrobes",
      budget: 55000,
      seriousness: "S75",
    });
    // Rev 0 goes out at list price; the client pushes back and Rev 1 comes off ₹5,000.
    const quote = await s.quotations.create(ctx, { enquiryId: enquiry.id });
    const rev0 = (await s.quotations.get(ctx, quote.id)).draft!;
    const sent0 = await s.quotations.saveRevision(ctx, rev0.id, {
      items: [{ aspect: "Wardrobes", element: "Sliding wardrobe", size: "7 ft", qty: 2, rate: 25000, cost: 16000 }],
    });
    await s.quotations.send(ctx, rev0.id);
    const rev1 = await s.quotations.revise(ctx, quote.id, "Client asked for a better price");
    const sent1 = await s.quotations.saveRevision(ctx, rev1.id, {
      items: rev1.items,
      discountType: "amount",
      discountValue: 5000,
    });
    await s.quotations.send(ctx, rev1.id);
    const order = await s.orders.createFromQuotation(ctx, quote.id, { revisionId: rev1.id });
    const receipt = await s.payments.record(ctx, { direction: "in", against: { type: "sales-order", id: order.id }, amount: 20000, mode: "upi", reference: `UPI-${Date.now() % 1_000_000}` });
    const invoice = await s.invoicing.issue(ctx, { sourceType: "sales-order", sourceId: order.id });

    const vendor = await s.vendors.create(ctx, { name: "Plywood House", state: "Karnataka" });
    const po = await s.purchasing.create(ctx, { vendorId: vendor.id, lines: [{ itemId: "ply-18mm", name: "Plywood 18 mm", uom: "sheet", quantity: 10, unitPrice: 2200, taxRate: 18 }] });
    await s.purchasing.submit(ctx, po.id);
    await s.purchasing.approve(ctx, po.id);
    const line = (await s.purchasing.get(ctx, po.id)).lines[0]!;
    const grn = await s.purchasing.receive(ctx, po.id, { vendorInvoiceNo: "PH/2291", lines: [{ orderLineId: line.id, receivedQty: 10, damagedQty: 1 }] });
    const stock = (await s.inventory.balances(ctx, { itemIds: ["ply-18mm"] })).reduce((n, b) => n + b.quantity, 0);
    const payout = await s.payments.record(ctx, { direction: "out", against: { type: "purchase-order", id: po.id }, amount: 15000, mode: "bank_transfer", reference: `NEFT-${Date.now() % 1_000_000}` });

    return {
      sell: [
        { kind: "Lead", no: lead.leadNo, detail: "Meera Interiors, from Instagram" },
        { kind: "Enquiry", no: enquiry.enquiryNo, detail: "2 wardrobes, numbered from the lead" },
        { kind: "Quotation", no: `Rev ${sent0.revNo}`, detail: `${inr(sent0.total)} sent` },
        { kind: "Revision", no: `Rev ${sent1.revNo}`, detail: `${inr(sent1.total)} after ${inr(sent1.discountAmount)} off, accepted` },
        { kind: "Sales order", no: order.orderNo, detail: `Made from ${sent1.label}` },
        { kind: "Receipt", no: receipt.paymentNo, detail: `${inr(receipt.amount)} advance by UPI` },
        { kind: "Invoice", no: invoice.invoiceNo, detail: `CGST ${inr(invoice.cgstTotal)} + SGST ${inr(invoice.sgstTotal)}, ${inr(invoice.balanceDue)} still due` },
      ],
      buy: [
        { kind: "Purchase order", no: po.poNo, detail: `10 plywood sheets, ${inr(po.grandTotal)} with IGST` },
        { kind: "Goods receipt", no: grn.grnNo, detail: "10 arrived, 1 damaged" },
        { kind: "In stock", no: `${stock} sheets`, detail: "Damaged sheets stay out of stock" },
        { kind: "Payout", no: payout.paymentNo, detail: `${inr(payout.amount)} to Plywood House` },
      ],
      records: [
        { label: `Customer ${customer.code}`, id: customer.id, path: `/api/erp/customers/${customer.id}` },
        { label: `Quotation ${quote.quoteNo}`, id: quote.id, path: `/api/erp/quotations/${quote.id}` },
        { label: `Order ${order.orderNo}`, id: order.id, path: `/api/erp/sales-orders/${order.id}` },
        { label: `Invoice ${invoice.invoiceNo}`, id: invoice.id, path: `/api/erp/invoicing/${invoice.id}` },
        { label: `PO ${po.poNo}`, id: po.id, path: `/api/erp/purchasing/orders/${po.id}` },
      ],
      ms: Math.round(performance.now() - started),
    };
  });
}
