import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCatalog, manifest as catalogManifest } from "@erp/catalog";
import { createExpenses, manifest } from "@erp/expenses";
import { createPayments, manifest as paymentsManifest } from "@erp/payments";
import { createPurchasing, manifest as purchasingManifest } from "@erp/purchasing";
import { createVendors, manifest as vendorsManifest } from "@erp/vendors";
import { ctx, rejects, testDb } from "../../../test/db";

const boss = { ...ctx, actor: "boss@acme.test" };

describe("expenses", () => {
  test("approval, PO links, duplicate bills, payments, summary and project costs", async () => {
    const pool = await testDb([core, vendorsManifest, catalogManifest, purchasingManifest, paymentsManifest, manifest]);
    const vendors = createVendors({ db: pool });
    const catalog = createCatalog({ db: pool });
    const purchasing = createPurchasing({ db: pool, vendors: vendors.directory(), requireApproval: false });
    let payments!: ReturnType<typeof createPayments>;
    const expenses = createExpenses({
      db: pool,
      vendors: vendors.directory(),
      categories: catalog.categoryDirectory(),
      purchaseOrders: purchasing.poLookup(),
      paid: { paidAgainst: (...a) => payments.paidLookup().paidAgainst(...a) },
      autoApproveUpTo: 500,
    });
    payments = createPayments({ db: pool, documents: { expense: { direction: "out", source: expenses.payable() } } });

    const vendor = await vendors.create(ctx, { name: "Sparks Electricals" });
    const travel = await catalog.categories.create(ctx, { type: "expense", name: "Travel" });
    const labour = await catalog.categories.create(ctx, { type: "expense", name: "Labour", requiresReference: true });

    const tea = await expenses.create(ctx, { payeeName: "Tea stall", categoryId: travel.id, expenseDate: "2026-11-02", lines: [{ description: "Tea", quantity: 10, rate: 15 }] });
    expect(tea).toMatchObject({ expenseNo: "EXP-00001", status: "approved", reviewedBy: "auto", total: 150 });
    await rejects(expenses.create(ctx, { lines: [{ description: "x", rate: 1 }] }), /who was paid/);
    await rejects(expenses.create(ctx, { payeeName: "Ravi", categoryId: labour.id, lines: [{ description: "Wages", rate: 900 }] }), /need a project/);

    const po = await purchasing.create(ctx, { vendorId: vendor.id, projectId: "villa", costHead: "Electrical", lines: [{ name: "Wiring", quantity: 1, unitPrice: 10000 }] });
    await rejects(expenses.create(ctx, { poId: po.id, lines: [{ description: "x", rate: 1 }] }), /not approved/);
    await purchasing.submit(ctx, po.id);

    const bill = await expenses.create(ctx, {
      poId: po.id,
      billNo: "SE-101",
      categoryId: labour.id,
      expenseDate: "2026-11-05",
      lines: [{ description: "Wiring, first floor", quantity: 1, rate: 6000, taxRate: 18 }],
    });
    expect(bill).toMatchObject({ status: "submitted", vendorId: vendor.id, payeeName: "Sparks Electricals", projectId: "villa", costHead: "Electrical", poNo: "PO-00001", total: 7080 });
    await rejects(expenses.create(ctx, { vendorId: vendor.id, billNo: "se-101", lines: [{ description: "x", rate: 1 }] }), /already recorded as EXP-00002/);

    await rejects(payments.record(ctx, { direction: "out", against: { type: "expense", id: bill.id }, amount: 100, mode: "cash" }), /only approved/);
    await rejects(expenses.approve(ctx, bill.id), /Someone else/);
    await expenses.reject(boss, bill.id, "Attach the bill");
    await expenses.update(ctx, bill.id, { poId: po.id, billNo: "SE-101", categoryId: labour.id, expenseDate: "2026-11-05", attachmentUrl: "https://files/se-101.pdf", lines: [{ description: "Wiring", quantity: 1, rate: 6000, taxRate: 18 }] });
    expect((await expenses.approve(boss, bill.id)).status).toBe("approved");

    await payments.record(ctx, { direction: "out", against: { type: "expense", id: bill.id }, amount: 5000, mode: "bank_transfer" });
    expect(await expenses.get(ctx, bill.id)).toMatchObject({ paid: 5000, outstanding: 2080 });
    await rejects(expenses.cancel(ctx, bill.id, "Duplicate"), /Void them/);

    const summary = await expenses.summary(ctx, { from: "2026-11-01", to: "2026-11-30" });
    expect(summary).toMatchObject({ total: 7230, tax: 1080, count: 2, byCategory: [{ category: "Labour", total: 7080 }, { category: "Travel", total: 150 }], byMonth: [{ month: "2026-11", total: 7230 }] });

    expect(await expenses.projectCosts().costs(pool, "acme", ["villa"])).toEqual([
      { projectId: "villa", costHead: "Electrical", kind: "actual", amount: 6000, poId: po.id, ref: "EXP-00002", date: "2026-11-05" },
    ]);
  });
});
