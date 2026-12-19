import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createLeads, manifest } from "@erp/leads";
import { ctx, rejects, testDb } from "../../../test/db";

describe("leads", () => {
  test("statuses, follow-ups and the funnel", async () => {
    const pool = await testDb([core, manifest]);
    const leads = createLeads({ db: pool, numberPattern: "PR-L-{seq}" });
    const a = await leads.create(ctx, { name: "Priya & Karan", source: "Instagram", expectedValue: 800000, leadDate: "2026-11-01", details: { guests: 300 } });
    const b = await leads.create(ctx, { name: "Mehta family", source: "Referral", leadDate: "2026-11-02" });
    expect(a.leadNo).toBe("PR-L-1");

    const f = await leads.followUps.add(ctx, { leadId: a.id, dueOn: "2026-11-03", notes: "Call back" });
    expect((await leads.followUps.due(ctx, { on: "2026-11-05" })).map((x) => x.leadName)).toEqual(["Priya & Karan"]);
    await leads.followUps.complete(ctx, f.id, "Wants a quote");
    expect((await leads.get(ctx, a.id)).status).toBe("contacted");

    await rejects(leads.setStatus(ctx, b.id, "lost"), /reason/);
    await leads.setStatus(ctx, b.id, "lost", { reason: "Budget" });
    await rejects(leads.setStatus(ctx, b.id, "won"), /Re-open/);
    await leads.setStatus(ctx, a.id, "won", { customerId: "cust-1" });
    await rejects(leads.update(ctx, a.id, { name: "x" }), /Re-open/);

    const funnel = await leads.funnel(ctx);
    expect(funnel.byStatus).toMatchObject({ won: 1, lost: 1 });
    expect(funnel.winRate).toBe(50);
  });
});
