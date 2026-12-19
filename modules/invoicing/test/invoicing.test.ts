import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createInvoicing, manifest } from "@erp/invoicing";
import { createPayments, manifest as paymentsManifest } from "@erp/payments";
import { createSalesOrders, manifest as ordersManifest } from "@erp/sales-orders";
import { ctx, rejects, testDb } from "../../../test/db";

async function setup(invoiceOnlyCompleted = false) {
  const pool = await testDb([core, customersManifest, ordersManifest, paymentsManifest, manifest]);
  const customers = createCustomers({ db: pool });
  let invoicing!: ReturnType<typeof createInvoicing>;
  let payments!: ReturnType<typeof createPayments>;
  const orders = createSalesOrders({
    db: pool,
    customers: customers.directory(),
    company: () => ({ state: "Tamil Nadu" }),
    invoiced: { invoicedQty: (...a) => invoicing.invoicedLookup().invoicedQty(...a) },
    paid: { paidAgainst: (...a) => payments.paidLookup().paidAgainst(...a) },
    invoiceOnlyCompleted,
  });
  payments = createPayments({
    db: pool,
    documents: {
      "sales-order": { direction: "in", source: orders.payable() },
      invoice: { direction: "in", source: { get: (...a) => invoicing.payable().get(...a) } },
    },
  });
  invoicing = createInvoicing({
    db: pool,
    customers: customers.directory(),
    sources: { "sales-order": orders.billable() },
    paid: payments.paidLookup(),
    company: () => ({ state: "Tamil Nadu" }),
  });
  const local = await customers.create(ctx, { name: "Chennai Co", state: "Tamil Nadu", billingAddress: "Anna Salai" });
  return { pool, customers, orders, payments, invoicing, local };
}

describe("invoicing", () => {
  test("partial invoices, pro-rated discounts, GST split, advance and cancel/re-issue", async () => {
    const { orders, payments, invoicing, local } = await setup();
    const order = await orders.create(ctx, {
      customerId: local.id,
      lines: [{ name: "Chair", quantity: 4, unitPrice: 1000, discountValue: 400, taxRate: 18 }],
    });
    await payments.record(ctx, { direction: "in", against: { type: "sales-order", id: order.id }, amount: 1000, mode: "upi" });
    const lineId = (await orders.get(ctx, order.id)).lines[0]!.id;

    const first = await invoicing.issue(ctx, { sourceType: "sales-order", sourceId: order.id, lines: [{ sourceLineId: lineId, quantity: 1 }] });
    // 1 of 4 chairs: 1000 less a quarter of the 400 discount = 900 taxable, 18% GST split 81 + 81.
    expect(first).toMatchObject({ invoiceNo: "INV-00001", taxableTotal: 900, cgstTotal: 81, sgstTotal: 81, igstTotal: 0, grandTotal: 1062, advanceApplied: 1000, balanceDue: 62, isInterState: false, billingAddress: "Anna Salai" });

    await rejects(invoicing.issue(ctx, { sourceType: "sales-order", sourceId: order.id, lines: [{ sourceLineId: lineId, quantity: 4 }] }), /Only 3 nos/);
    const rest = await invoicing.issue(ctx, { sourceType: "sales-order", sourceId: order.id, roundOff: true });
    expect(rest).toMatchObject({ taxableTotal: 2700, grandTotal: 3186, advanceApplied: 0 });
    expect((await orders.get(ctx, order.id)).lines[0]!.invoicedQty).toBe(4);
    await rejects(invoicing.issue(ctx, { sourceType: "sales-order", sourceId: order.id }), /Nothing left/);
    await rejects(orders.update(ctx, order.id, { customerId: local.id, lines: [{ name: "x", quantity: 1, unitPrice: 1 }] }), /invoiced/);

    await invoicing.cancel(ctx, rest.id, "Wrong address");
    const again = await invoicing.issue(ctx, { sourceType: "sales-order", sourceId: order.id, invoiceNo: "T3T-191/26-27" });
    expect(again.invoiceNo).toBe("T3T-191/26-27");
    await rejects(invoicing.issueDirect(ctx, { customerId: local.id, invoiceNo: "t3t-191/26-27", lines: [{ name: "x", quantity: 1, unitPrice: 1 }] }), /already used/);
  });

  test("only finished units are invoiced when production must finish first", async () => {
    const { orders, invoicing, local } = await setup(true);
    const order = await orders.create(ctx, { customerId: local.id, lines: [{ name: "Bed", quantity: 3, unitPrice: 100 }] });
    await orders.setStatus(ctx, order.id, "confirmed");
    await rejects(invoicing.issue(ctx, { sourceType: "sales-order", sourceId: order.id }), /Nothing left/);
    const lineId = (await orders.get(ctx, order.id)).lines[0]!.id;
    await orders.setCompleted(ctx, order.id, lineId, 2);
    expect((await invoicing.issue(ctx, { sourceType: "sales-order", sourceId: order.id })).taxableTotal).toBe(200);
    await rejects(orders.setCompleted(ctx, order.id, lineId, 1), /already invoiced/);
  });

  test("direct invoices, inter-state IGST, payments against invoices and aging", async () => {
    const { customers, payments, invoicing } = await setup();
    const far = await customers.create(ctx, { name: "Delhi Co", state: "Delhi" });
    const inv = await invoicing.issueDirect(ctx, { customerId: far.id, invoiceDate: "2026-09-01", dueDate: "2026-09-15", lines: [{ name: "Retainer", quantity: 1, unitPrice: 50000, taxRate: 18 }] });
    expect(inv).toMatchObject({ igstTotal: 9000, cgstTotal: 0, grandTotal: 59000, isInterState: true });
    await payments.record(ctx, { direction: "in", against: { type: "invoice", id: inv.id }, amount: 9000, mode: "bank_transfer" });
    const aging = await invoicing.aging(ctx, "2026-11-01");
    expect(aging.buckets["31-60"]).toBe(50000);
    expect(aging.invoices[0]).toMatchObject({ daysOverdue: 47, outstanding: 50000 });
    await rejects(invoicing.cancel(ctx, inv.id, "x"), /Void them first/);
  });
});
