import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { addMonths, createBilling, manifest } from "@erp/billing";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("billing", () => {
  let pool: Pool;
  let b: ReturnType<typeof createBilling>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    b = createBilling({ db: pool });
    await b.savePlan(ctx, { code: "pro", name: "Pro", price: 1000, interval: "month", trialDays: 14, limits: { invoices: 100 }, features: ["Up to 100 invoices a month"] });
    await b.savePlan(ctx, { code: "team", name: "Team", price: 2500, interval: "month" });
    await b.savePlan(ctx, { code: "pro-yearly", name: "Pro yearly", price: 10000, interval: "year" });
  });

  it("keeps the renewal day, using the month's last day when it is shorter", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-02-28", 1, 31)).toBe("2026-03-31");
    expect(addMonths("2026-11-15", 12)).toBe("2027-11-15");
  });

  it("runs a trial, renews with one bill per period, and chases an overdue bill", async () => {
    const s = await b.subscribe(ctx, { customerName: "Kaveri Foods", email: "accounts@kaveri.test", plan: "pro", quantity: 2, startDate: "2026-01-10" });
    expect(s).toMatchObject({ number: "SUB-00001", status: "trialing", trialEnds: "2026-01-24", periodEnd: "2026-01-24", firstBill: null });
    await rejects(b.subscribe(ctx, { customerName: "Kaveri", email: "ACCOUNTS@kaveri.test", plan: "pro" }), /already has Pro/);

    expect((await b.run(ctx, { date: "2026-01-23" })).bills).toEqual([]);
    const first = await b.run(ctx, { date: "2026-01-24" });
    expect(first.bills).toEqual(["SB-00001"]);
    expect((await b.run(ctx, { date: "2026-01-24" })).bills).toEqual([]);
    const after = await b.get(ctx, s.id);
    expect(after).toMatchObject({ status: "active", periodStart: "2026-01-24", periodEnd: "2026-02-24" });
    expect(after.bills[0]).toMatchObject({ subtotal: 2000, tax: 360, total: 2360, dueDate: "2026-01-31", status: "open" });

    expect((await b.run(ctx, { date: "2026-02-05" })).pastDue).toEqual(["SUB-00001"]);
    await b.pay(ctx, after.bills[0]!.id, { date: "2026-02-05", ref: "UPI 4471" });
    expect((await b.get(ctx, s.id)).status).toBe("active");
    await rejects(b.pay(ctx, after.bills[0]!.id), /can't go from "paid" to "paid"/);

    // Running late catches up, one bill per missed period.
    expect((await b.run(ctx, { date: "2026-03-24" })).bills).toEqual(["SB-00002", "SB-00003"]);
    await rejects(b.get(otherCtx, s.id), /not found/);
  });

  it("charges an upgrade for the days left, keeps a downgrade as credit, and switches to yearly", async () => {
    const s = await b.subscribe(ctx, { customerName: "Asha Stores", plan: "pro", trial: false, startDate: "2026-04-01" });
    expect(s.firstBill).toMatchObject({ subtotal: 1000, tax: 180, total: 1180 });

    const up = await b.change(ctx, s.id, { plan: "team", date: "2026-04-16" });
    expect(up.bill).toMatchObject({ kind: "change", subtotal: 750, tax: 135, total: 885 });
    const down = await b.change(ctx, s.id, { plan: "pro", date: "2026-04-16" });
    expect(down).toMatchObject({ bill: null, credit: 750, subscription: { credit: 750, planCode: "pro" } });
    await rejects(b.change(ctx, s.id, { plan: "pro", date: "2026-04-16" }), /already has/);
    await rejects(b.change(ctx, s.id, { plan: "team", date: "2026-05-02" }), /current period/);

    await b.run(ctx, { date: "2026-05-01" });
    const may = (await b.bills(ctx, { subscriptionId: s.id }))[0]!;
    expect(may).toMatchObject({ subtotal: 1000, creditUsed: 750, tax: 45, total: 295 });
    expect((await b.get(ctx, s.id)).credit).toBe(0);

    const yearly = await b.change(ctx, s.id, { plan: "pro-yearly", date: "2026-05-11" });
    expect(yearly.credit).toBe(677.42);
    expect(yearly.subscription).toMatchObject({ interval: "year", periodStart: "2026-05-11", periodEnd: "2027-05-11", credit: 0 });
    expect(yearly.bill).toMatchObject({ subtotal: 10000, creditUsed: 677.42, tax: 1678.06, total: 11000.64 });
    expect((await b.summary(ctx, { date: "2026-05-11" })).mrr).toBe(833.33);
  });

  it("cancels, keeps, pauses and resumes, tracks usage, and cancels after long-unpaid bills", async () => {
    const s = await b.subscribe(ctx, { customerName: "Meena Traders", plan: "pro", trial: false, startDate: "2026-01-01" });
    expect(await b.recordUsage(ctx, s.id, { metric: "invoices", quantity: 60 })).toMatchObject({ used: 60, limit: 100, over: false });
    expect(await b.allows(ctx, s.id, "invoices", 40)).toBe(true);
    expect(await b.recordUsage(ctx, s.id, { metric: "invoices", quantity: 50 })).toMatchObject({ used: 110, over: true });
    expect(await b.allows(ctx, s.id, "invoices")).toBe(false);

    expect((await b.cancel(ctx, s.id, { reason: "Too costly" })).cancelAtPeriodEnd).toBe(true);
    expect((await b.keep(ctx, s.id)).cancelAtPeriodEnd).toBe(false);
    await rejects(b.keep(ctx, s.id), /isn't set to cancel/);

    await b.pause(ctx, s.id);
    await rejects(b.change(ctx, s.id, { plan: "team" }), /Resume it first/);
    const resumed = await b.resume(ctx, s.id, { date: "2026-01-15" });
    expect(resumed.subscription).toMatchObject({ status: "active", periodStart: "2026-01-15", periodEnd: "2026-02-15" });
    await b.voidBill(ctx, resumed.bill.id, { reason: "Raised by mistake" });
    await rejects(b.voidBill(ctx, resumed.bill.id, { reason: "Again" }), /can't go from "void"/);

    // The first bill (due 8 Jan) is still unpaid 33 days later.
    expect((await b.run(ctx, { date: "2026-02-10" })).cancelled).toEqual([s.number]);
    expect((await b.get(ctx, s.id))).toMatchObject({ status: "cancelled", cancelReason: "Unpaid bills" });
    await rejects(b.pause(ctx, s.id), /can't go from "cancelled"/);
  });

  it("ends a trial at once when cancelled, and refuses retired plans", async () => {
    const s = await b.subscribe(ctx, { customerName: "Trial Co", plan: "pro", startDate: "2026-06-01" });
    expect((await b.cancel(ctx, s.id, { date: "2026-06-03" }))).toMatchObject({ status: "cancelled", cancelledOn: "2026-06-03" });
    await b.savePlan(ctx, { code: "team", name: "Team", price: 2500, interval: "month", active: false });
    await rejects(b.subscribe(ctx, { customerName: "Late Co", plan: "team" }), /no longer offered/);
    await rejects(b.subscribe(ctx, { plan: "pro" }), /customer's name/);
    expect((await b.plans(ctx, { active: true })).map((p) => p.code)).toEqual(["pro", "pro-yearly"]);
  });
});
