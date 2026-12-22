import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createCrm, manifest } from "@erp/crm";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("crm", () => {
  let pool: Pool;
  let crm: ReturnType<typeof createCrm>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    crm = createCrm({ db: pool });
  });

  const asha = () => crm.saveContact(ctx, { name: "Asha Rao", email: "asha@kaveri.test", company: "Kaveri Foods", tags: ["decision-maker"] });

  it("keeps contacts with unique emails, searchable by tag and company", async () => {
    const c = await asha();
    expect(c.owner).toBe("asha@acme.test");
    await rejects(crm.saveContact(ctx, { name: "Someone", email: "ASHA@kaveri.test" }), /already Asha Rao's email/);
    expect((await crm.saveContact(ctx, { id: c.id, name: "Asha R.", email: "asha@kaveri.test" })).name).toBe("Asha R.");
    expect((await crm.contacts(ctx, { search: "kaveri" })).map((x) => x.name)).toEqual(["Asha R."]);
    expect(await crm.contacts(ctx, { tag: "nobody" })).toEqual([]);
    await rejects(crm.contact(otherCtx, c.id), /Contact not found/);
  });

  it("moves deals through stages, asks why one was lost, and reopens", async () => {
    const c = await asha();
    const deal = await crm.createDeal(ctx, { title: "Packing line AMC", contactId: c.id, amount: 240000, expectedClose: "2026-03-15" });
    expect(deal).toMatchObject({ number: "D-0001", stage: "new", probability: 10, status: "open", company: "Kaveri Foods" });
    await rejects(crm.createDeal(ctx, { title: "x", amount: 1, stage: "won" }), /open stage/);

    await crm.move(ctx, deal.id, { stage: "proposal" });
    await rejects(crm.move(ctx, deal.id, { stage: "proposal" }), /already at Proposal sent/);
    await rejects(crm.move(ctx, deal.id, { stage: "lost" }), /Say why/);
    const lost = await crm.move(ctx, deal.id, { stage: "lost", reason: "Went with a cheaper vendor", date: "2026-02-01" });
    expect(lost).toMatchObject({ status: "lost", probability: 0, closedOn: "2026-02-01" });
    await rejects(crm.updateDeal(ctx, deal.id, { amount: 1 }), /Reopen it/);
    await rejects(crm.move(ctx, deal.id, { stage: "won" }), /can't go from "lost" to "won"/);
    const back = await crm.move(ctx, deal.id, { stage: "negotiation" });
    expect(back).toMatchObject({ status: "open", closedOn: null, lostReason: null, probability: 75 });
    await crm.move(ctx, deal.id, { stage: "won", date: "2026-03-10" });
    const full = await crm.deal(ctx, deal.id);
    expect(full.history.map((h) => h.to)).toEqual(["new", "proposal", "lost", "negotiation", "won"]);
    expect(full.contact?.name).toBe("Asha Rao");
  });

  it("logs activities, plans tasks and lists the agenda", async () => {
    const c = await asha();
    const deal = await crm.createDeal(ctx, { title: "Cold room", contactId: c.id, amount: 500000 });
    await rejects(crm.logActivity(ctx, { kind: "call", subject: "Hello" }), /contact or deal/);
    await rejects(crm.logActivity(ctx, { kind: "task", subject: "Send quote", dealId: deal.id }), /a date/);
    const call = await crm.logActivity(ctx, { kind: "call", subject: "Discussed capacity", dealId: deal.id });
    expect(call.contactId).toBe(c.id);
    expect(call.doneAt).toBeTruthy();
    expect((await crm.deal(ctx, deal.id)).lastActivityAt).toBe(call.doneAt);

    const late = await crm.logActivity(ctx, { kind: "task", subject: "Send drawings", dealId: deal.id, dueOn: "2026-01-05" });
    await crm.logActivity(ctx, { kind: "task", subject: "Site visit", contactId: c.id, dueOn: "2026-01-10" });
    await crm.logActivity(ctx, { kind: "task", subject: "Follow up", contactId: c.id, dueOn: "2026-01-20" });
    const agenda = await crm.agenda(ctx, { date: "2026-01-10" });
    expect([agenda.overdue.length, agenda.today.length, agenda.upcoming.length]).toEqual([1, 1, 1]);
    expect(agenda.overdue[0]).toMatchObject({ subject: "Send drawings", dealNumber: deal.number });
    await crm.complete(ctx, late.id);
    expect((await crm.agenda(ctx, { date: "2026-01-10" })).overdue).toEqual([]);
    expect((await crm.contact(ctx, c.id)).activities).toHaveLength(4);
  });

  it("weighs the pipeline and forecast by stage probability", async () => {
    const a = await crm.createDeal(ctx, { title: "A", amount: 100000, stage: "qualified", expectedClose: "2026-02-10" });
    await crm.createDeal(ctx, { title: "B", amount: 200000, stage: "negotiation", expectedClose: "2026-03-05" });
    const c = await crm.createDeal(ctx, { title: "C", amount: 50000, expectedClose: "2025-12-01" });
    const d = await crm.createDeal(ctx, { title: "D", amount: 80000 });
    await crm.move(ctx, d.id, { stage: "won", date: "2026-02-03" });
    await crm.move(ctx, c.id, { stage: "lost", reason: "No budget" });

    const p = await crm.pipeline(ctx);
    expect(p.open).toEqual({ deals: 2, amount: 300000, weighted: 175000 });
    expect(p.won).toEqual({ deals: 1, amount: 80000 });
    expect(p.winRate).toBe(50);

    // Changing a stage's probability re-weighs the deals in it.
    await crm.saveStage(ctx, { key: "qualified", name: "Qualified", probability: 40, position: 2 });
    expect((await crm.deal(ctx, a.id)).weighted).toBe(40000);
    const f = await crm.forecast(ctx, { from: "2026-02-01", months: 2 });
    expect(f.months).toEqual([
      { month: "2026-02", deals: 1, amount: 100000, weighted: 40000, won: 80000 },
      { month: "2026-03", deals: 1, amount: 200000, weighted: 150000, won: 0 },
    ]);

    await rejects(crm.deleteStage(ctx, "qualified"), /Move them first/);
    await rejects(crm.saveStage(ctx, { key: "won", name: "Won", probability: 100, position: 5, kind: "open" }), /Move them/);
    await crm.saveStage(ctx, { key: "demo", name: "Demo given", probability: 60, position: 3 });
    await crm.deleteStage(ctx, "demo");
    expect(await crm.stale(ctx, { days: 1 })).toEqual([]);
  });
});
