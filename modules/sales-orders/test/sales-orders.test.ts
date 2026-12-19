import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createEnquiries, manifest as enquiriesManifest } from "@erp/enquiries";
import { createQuotations, manifest as quotationsManifest } from "@erp/quotations";
import { createSalesOrders, manifest, paymentState } from "@erp/sales-orders";
import { ctx, rejects, testDb } from "../../../test/db";

async function setup(extra: Partial<Parameters<typeof createSalesOrders>[0]> = {}) {
  const pool = await testDb([core, customersManifest, enquiriesManifest, quotationsManifest, manifest]);
  const customers = createCustomers({ db: pool });
  const enquiries = createEnquiries({ db: pool, customers: customers.directory() });
  const quotations = createQuotations({ db: pool, customers: customers.directory(), enquiries: enquiries.link() });
  const statusLog: string[] = [];
  const orders = createSalesOrders({
    db: pool,
    customers: customers.directory(),
    quotations: quotations.orderSource(),
    onStatusChange: async (_q, _c, o, from, to) => void statusLog.push(`${o.orderNo}:${from ?? "new"}→${to}`),
    ...extra,
  });
  const acme = await customers.create(ctx, { name: "Acme Labs", mobile: "9840000001" });
  return { pool, customers, enquiries, quotations, orders, acme, statusLog };
}

const crib = { name: "Crib", quantity: 2, unitPrice: 15000, taxRate: 18, attributes: { Colour: "White" } };

describe("sales orders", () => {
  test("status flow, editing rules and deliveries", async () => {
    const { orders, acme, statusLog } = await setup();
    const o = await orders.create(ctx, { customerId: acme.id, channel: "online", lines: [crib] });
    expect(o).toMatchObject({ orderNo: "SO-00001", status: "order_received", grandTotal: 35400, customerMobile: "9840000001" });

    await rejects(orders.setStatus(ctx, o.id, "delivered"), /can't go from "Order Received" to "Delivered"/);
    await rejects(orders.deliver(ctx, o.id, [{ lineId: "x", quantity: 1 }]), /can't be delivered/);
    await orders.setStatus(ctx, o.id, "confirmed");
    const lineId = (await orders.get(ctx, o.id)).lines[0]!.id;
    await orders.setCompleted(ctx, o.id, lineId, 1);
    await rejects(orders.update(ctx, o.id, { customerId: acme.id, lines: [crib] }), /Production or delivery has started/);

    await rejects(orders.deliver(ctx, o.id, [{ lineId, quantity: 3 }]), /Only 2 nos/);
    await orders.deliver(ctx, o.id, [{ lineId, quantity: 2 }]);
    expect((await orders.get(ctx, o.id)).status).toBe("delivered");
    await rejects(orders.setStatus(ctx, o.id, "cancelled", "x"), /can't go from "Delivered"/);
    expect(statusLog).toEqual(["SO-00001:new→order_received", "SO-00001:order_received→confirmed", "SO-00001:confirmed→delivered"]);
  });

  test("saved from a quotation revision with adjusted quantities", async () => {
    const { orders, quotations, enquiries, acme } = await setup();
    const e = await enquiries.create(ctx, { type: "Nursery", customerId: acme.id });
    const qt = await quotations.create(ctx, { enquiryId: e.id });
    const rev0 = (await quotations.get(ctx, qt.id)).draft!;
    await quotations.saveRevision(ctx, rev0.id, { items: [{ element: "Crib", subItem: "White", qty: 2, rate: 15000 }] });
    await quotations.send(ctx, rev0.id);
    const o = await orders.createFromQuotation(ctx, qt.id, { revisionId: rev0.id, lines: [{ ...crib, quantity: 3 }] });
    expect(o).toMatchObject({ status: "confirmed", quotationId: qt.id, enquiryId: e.id, channelRef: "ENQ-00001 Rev 0", grandTotal: 53100 });
    expect((await quotations.get(ctx, qt.id))).toMatchObject({ status: "accepted", orderId: o.id });
    expect((await enquiries.get(ctx, e.id)).status).toBe("converted");
    await rejects(orders.createFromQuotation(ctx, qt.id), /already an order/);

    const e2 = await enquiries.create(ctx, { type: "Nursery", customerId: acme.id });
    const qt2 = await quotations.create(ctx, { enquiryId: e2.id });
    await quotations.saveRevision(ctx, (await quotations.get(ctx, qt2.id)).draft!.id, { items: [{ element: "Crib", qty: 1, rate: 15000 }] });
    const o2 = await orders.createFromQuotation(ctx, qt2.id);
    expect((await orders.get(ctx, o2.id)).lines[0]).toMatchObject({ name: "Crib", quantity: 1, taxRate: 18, lineTotal: 17700 });
  });

  test("service orders are numbered after the order they service", async () => {
    const { orders, acme } = await setup({ serviceTaxRate: 18 });
    const parent = await orders.create(ctx, { customerId: acme.id, lines: [crib] });
    const s1 = await orders.createServiceOrder(ctx, parent.id, { issue: "Wobbly leg" });
    const s2 = await orders.createServiceOrder(ctx, parent.id, { lines: [{ name: "Replace mattress", quantity: 1, unitPrice: 2000, taxRate: 18 }] });
    expect([s1.orderNo, s2.orderNo]).toEqual(["SO-00001S", "SO-00001S2"]);
    const full = await orders.get(ctx, s1.id);
    expect(full).toMatchObject({ type: "service", parentOrderId: parent.id, grandTotal: 0, status: "confirmed", notes: "Issue: Wobbly leg" });
    expect(full.lines[0]).toMatchObject({ name: "Service visit", description: "Wobbly leg", taxRate: 18 });
    expect(s2.grandTotal).toBe(2360);
  });

  test("payment state", () => {
    expect(paymentState(0, 0, false)).toBe("no_charge");
    expect(paymentState(100, 0, false)).toBe("pending");
    expect(paymentState(100, 30, false)).toBe("advance");
    expect(paymentState(100, 30, true)).toBe("partial");
    expect(paymentState(100, 100, true)).toBe("paid");
  });
});
