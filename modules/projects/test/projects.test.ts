import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createExpenses, manifest as expensesManifest } from "@erp/expenses";
import { createProjects, manifest, summariseCosts } from "@erp/projects";
import { createPurchasing, manifest as purchasingManifest } from "@erp/purchasing";
import { createVendors, manifest as vendorsManifest } from "@erp/vendors";
import { ctx, rejects, testDb } from "../../../test/db";

describe("projects", () => {
  test("forecast counts a PO once: the larger of its value and what was billed", () => {
    const costs = summariseCosts(
      [
        { projectId: "p", costHead: "Civil", kind: "commitment", amount: 1000, poId: "po1", ref: "PO-1", date: "2026-01-01" },
        { projectId: "p", costHead: "Civil", kind: "actual", amount: 400, poId: "po1", ref: "E-1", date: "2026-01-02" },
        { projectId: "p", costHead: "civil", kind: "commitment", amount: 500, poId: "po2", ref: "PO-2", date: "2026-01-03" },
        { projectId: "p", costHead: "Civil", kind: "actual", amount: 700, poId: "po2", ref: "E-2", date: "2026-01-04" },
        { projectId: "p", costHead: null, kind: "actual", amount: 50, poId: null, ref: "E-3", date: "2026-01-05" },
      ],
      new Map([["Civil", 2000]]),
    );
    expect(costs.byHead).toEqual([
      { costHead: "Civil", budget: 2000, committed: 1500, actual: 1100, forecast: 1700, variance: 300, utilization: 55 },
      { costHead: "Unassigned", budget: 0, committed: 0, actual: 50, forecast: 50, variance: -50, utilization: null },
    ]);
  });

  test("budgets by head, costs from purchasing and expenses, margin, tasks and portfolio", async () => {
    const pool = await testDb([core, customersManifest, vendorsManifest, purchasingManifest, expensesManifest, manifest]);
    const customers = createCustomers({ db: pool });
    const vendors = createVendors({ db: pool });
    const purchasing = createPurchasing({ db: pool, vendors: vendors.directory(), requireApproval: false });
    const expenses = createExpenses({ db: pool, vendors: vendors.directory(), purchaseOrders: purchasing.poLookup(), requireApproval: false });
    const projects = createProjects({ db: pool, customers: customers.directory(), costSources: [purchasing.projectCosts(), expenses.projectCosts()] });

    const client = await customers.create(ctx, { name: "Kumar Residence" });
    await rejects(projects.create(ctx, { name: "Villa", startDate: "2026-05-01", endDate: "2026-04-01" }), /end date/);
    const villa = await projects.create(ctx, { name: "Villa 7", customerId: client.id, status: "active", budget: 100000, startDate: "2026-04-10" });
    expect(villa).toMatchObject({ code: "PRJ-0001", customerName: "Kumar Residence", contractValue: null });
    await projects.setBudget(ctx, villa.id, [{ costHead: "Civil", amount: 60000 }, { costHead: "Electrical", amount: 30000 }]);
    await rejects(projects.setBudget(ctx, villa.id, [{ costHead: "Civil", amount: 1 }, { costHead: "civil", amount: 2 }]), /only once/);

    const vendor = await vendors.create(ctx, { name: "Sparks" });
    const po = await purchasing.create(ctx, { vendorId: vendor.id, projectId: villa.id, costHead: "Electrical", lines: [{ name: "Wiring", quantity: 1, unitPrice: 20000, taxRate: 18 }] });
    await purchasing.submit(ctx, po.id);
    await expenses.create(ctx, { poId: po.id, lines: [{ description: "Wiring bill 1", rate: 12000, taxRate: 18 }] });
    await expenses.create(ctx, { payeeName: "Masons", projectId: villa.id, costHead: "Civil", lines: [{ description: "Labour", quantity: 10, rate: 3500 }] });

    const s = await projects.costSummary(ctx, villa.id);
    expect(s).toMatchObject({ price: 135000, priceIsSuggested: true, budget: 100000, committed: 20000, actual: 47000, forecast: 55000, variance: 45000, utilization: 47, margin: 80000, unallocatedBudget: 10000 });
    expect(s.byHead.map((h) => [h.costHead, h.forecast, h.variance])).toEqual([["Civil", 35000, 25000], ["Electrical", 20000, 10000]]);

    const t1 = await projects.tasks.add(ctx, villa.id, { title: "Foundation", weight: 3 });
    await projects.tasks.add(ctx, villa.id, { title: "Wiring", dueOn: "2026-01-01" });
    await projects.tasks.setStatus(ctx, villa.id, t1.id, "done");
    expect((await projects.get(ctx, villa.id)).progress).toEqual({ tasks: 2, done: 1, percent: 75, overdue: 1 });

    await projects.update(ctx, villa.id, { name: "Villa 7", customerId: client.id, status: "active", budget: 100000, contractValue: 50000 });
    const portfolio = await projects.portfolio(ctx);
    expect(portfolio.totals).toEqual({ budget: 100000, price: 50000, actual: 47000, forecast: 55000, margin: -5000, overBudget: 0 });
    expect(portfolio.projects[0]).toMatchObject({ code: "PRJ-0001", marginPct: -10, progress: { percent: 75 } });
  });
});
