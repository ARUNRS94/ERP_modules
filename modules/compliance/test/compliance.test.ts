import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, today, type Pool } from "@erp/core";
import { createCompliance, dueDates, manifest, riskLevel } from "@erp/compliance";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("compliance", () => {
  let pool: Pool;
  let cp: ReturnType<typeof createCompliance>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    cp = createCompliance({ db: pool });
  });

  it("scores risks and moves them through open, treating and closed", async () => {
    expect([riskLevel(4), riskLevel(9), riskLevel(16), riskLevel(25)]).toEqual(["low", "medium", "high", "critical"]);
    const r = await cp.addRisk(ctx, { title: "Only one person knows the GST login", likelihood: 4, impact: 4 });
    expect([r.score, r.level, r.status]).toEqual([16, "high", "open"]);
    await rejects(cp.setRiskStatus(ctx, r.id, "treating"), /plan for this risk/);
    await cp.updateRisk(ctx, r.id, { title: r.title, likelihood: 2, impact: 4, plan: "Share it with the accountant in the password manager" });
    expect((await cp.setRiskStatus(ctx, r.id, "treating")).level).toBe("medium");
    await cp.setRiskStatus(ctx, r.id, "closed");
    await rejects(cp.setRiskStatus(ctx, r.id, "treating"), /can't go from "closed"/);
    await cp.addRisk(ctx, { title: "Fire", likelihood: 1, impact: 5 });
    const map = await cp.heatMap(ctx);
    expect([map.open, map.cells["1x5"], map.byLevel.medium]).toEqual([1, 1, 1]);
  });

  it("works out due dates, clamping to the month's end", () => {
    expect(dueDates({ months: [], day: 20 }, "2026-01-01", "2026-03-31")).toEqual(["2026-01-20", "2026-02-20", "2026-03-20"]);
    expect(dueDates({ months: [7, 10, 1, 5], day: 31 }, "2026-01-01", "2026-12-31")).toEqual(["2026-01-31", "2026-05-31", "2026-07-31", "2026-10-31"]);
    expect(dueDates({ months: [2], day: 31 }, "2028-01-01", "2028-12-31")).toEqual(["2028-02-29"]);
  });

  it("shows the calendar with overdue, late and on-time filings", async () => {
    expect((await cp.addIndiaCalendar(ctx)).added).toBe(9);
    expect((await cp.addIndiaCalendar(ctx)).added).toBe(0);
    const gstr3b = (await cp.obligations(ctx)).find((o) => o.title.startsWith("GSTR-3B"))!;
    await cp.markFiled(ctx, { obligationId: gstr3b.id, dueDate: "2025-04-20", filedOn: "2025-04-19", reference: "AA3304251234" });
    await cp.markFiled(ctx, { obligationId: gstr3b.id, dueDate: "2025-05-20", filedOn: "2025-05-23" });
    await rejects(cp.markFiled(ctx, { obligationId: gstr3b.id, dueDate: "2025-05-20" }), /already marked filed/);
    await rejects(cp.markFiled(ctx, { obligationId: gstr3b.id, dueDate: "2025-05-21" }), /isn't due on 2025-05-21/);
    const cal = (await cp.calendar(ctx, { from: "2025-04-01", to: "2025-06-30" })).filter((i) => i.obligationId === gstr3b.id);
    expect(cal.map((i) => i.status)).toEqual(["filed", "filed_late", "overdue"]);
    expect(cal[0]!.reference).toBe("AA3304251234");
    await cp.unmarkFiled(ctx, { obligationId: gstr3b.id, dueDate: "2025-05-20" });
    expect((await cp.calendar(ctx, { from: "2025-05-01", to: "2025-05-31", status: "overdue" })).some((i) => i.obligationId === gstr3b.id)).toBe(true);
  });

  it("flags what is due soon", async () => {
    const t = today(ctx);
    const day = Number(t.slice(8, 10));
    const o = await cp.saveObligation(ctx, { title: "Shop licence renewal", months: [], day: Math.min(day + 2, 28) });
    const soon = await cp.calendar(ctx, { from: t, to: t.slice(0, 8) + "28", status: "due_soon" });
    if (day + 2 <= 28) expect(soon.map((s) => s.obligationId)).toContain(o.id);
    await rejects(cp.saveObligation(ctx, { title: "Shop licence renewal", day: 3 }), /already on the calendar/);
    expect(await cp.obligations(otherCtx)).toEqual([]);
  });
});
