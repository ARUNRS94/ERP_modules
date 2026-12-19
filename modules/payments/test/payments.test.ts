import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createPayments, manifest } from "@erp/payments";
import { createSalesOrders, manifest as ordersManifest } from "@erp/sales-orders";
import { ctx, rejects, testDb } from "../../../test/db";

async function setup() {
  const pool = await testDb([core, customersManifest, ordersManifest, manifest]);
  const customers = createCustomers({ db: pool });
  // Payments and orders refer to each other through ports, so build the payments lookup lazily.
  let payments!: ReturnType<typeof createPayments>;
  const orders = createSalesOrders({
    db: pool,
    customers: customers.directory(),
    paid: { paidAgainst: (...a) => payments.paidLookup().paidAgainst(...a) },
  });
  payments = createPayments({
    db: pool,
    documents: { "sales-order": { direction: "in", source: orders.payable(), label: "order" } },
    customers: customers.directory(),
  });
  const acme = await customers.create(ctx, { name: "Acme Labs" });
  const order = await orders.create(ctx, { customerId: acme.id, lines: [{ name: "Crib", quantity: 1, unitPrice: 10000 }] });
  return { pool, customers, orders, payments, acme, order };
}

describe("payments", () => {
  test("receipts against an order: balance, advance, auto-confirm, duplicates and voids", async () => {
    const { orders, payments, order, acme } = await setup();
    const advance = await payments.record(ctx, { direction: "in", against: { type: "sales-order", id: order.id }, amount: 4000, mode: "upi", reference: "UTR1" });
    expect(advance).toMatchObject({ paymentNo: "RCPT-00001", partyName: "Acme Labs", againstNo: "SO-00001", isAdvance: true });
    expect((await orders.get(ctx, order.id))).toMatchObject({ status: "confirmed", paid: 4000, outstanding: 6000, paymentState: "advance" });

    await rejects(payments.record(ctx, { direction: "in", against: { type: "sales-order", id: order.id }, amount: 7000, mode: "upi" }), /more than the 6000.00 still due/);
    await rejects(payments.record(ctx, { direction: "in", against: { type: "sales-order", id: order.id }, amount: 1000, mode: "upi", reference: "utr1" }), /looks like RCPT-00001/);
    await rejects(payments.record(ctx, { direction: "out", against: { type: "sales-order", id: order.id }, amount: 1, mode: "upi" }), /takes money in/);
    await rejects(payments.record(ctx, { direction: "in", against: { type: "sales-order", id: order.id }, amount: 1, mode: "barter" }), /Choose one of/);

    await rejects(orders.setStatus(ctx, order.id, "cancelled", "Changed mind"), /Void or refund/);
    await payments.void(ctx, advance.id, "Bounced");
    await rejects(payments.void(ctx, advance.id, "again"), /already voided/);
    await orders.setStatus(ctx, order.id, "cancelled", "Changed mind");
    await rejects(payments.record(ctx, { direction: "in", against: { type: "sales-order", id: order.id }, amount: 10, mode: "cash" }), /cancelled/);

    const onAccount = await payments.record(ctx, { direction: "in", partyId: acme.id, amount: 500, mode: "cash" });
    expect(onAccount).toMatchObject({ againstNo: null, partyName: "Acme Labs" });
    const petty = await payments.record(ctx, { direction: "out", partyName: "Driver Ravi", amount: 300, mode: "cash" });
    expect(petty.paymentNo).toBe("PAY-00001");

    const ledger = await payments.ledger(ctx);
    expect(ledger).toMatchObject({ totalIn: 500, totalOut: 300, net: 200 });
    expect(await payments.partySummary(ctx, acme.id, "in")).toMatchObject({ total: 500, onAccount: 500 });
    const income = await payments.cashflowIncome().list({ workspaceId: "acme", from: "2000-01-01" });
    expect(income.map((i) => i.amount)).toEqual([500]);
  });
});
