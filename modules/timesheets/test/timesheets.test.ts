import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Ctx, type Pool } from "@erp/core";
import { createTimesheets, manifest, weekOf, workingDays } from "@erp/timesheets";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("timesheets", () => {
  let pool: Pool;
  let ts: ReturnType<typeof createTimesheets>;
  let clock: number;
  const ravi: Ctx = { ...ctx, actor: "ravi@acme.test" };
  const projects: Record<string, { id: string; name: string; open: boolean }> = {
    p1: { id: "p1", name: "Kaveri cold room", open: true },
    p2: { id: "p2", name: "Old fit-out", open: false },
  };

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    clock = Date.parse("2026-03-06T06:30:00Z"); // Friday noon in India
    ts = createTimesheets({ db: pool, now: () => new Date(clock), projects: { get: async (_q, ws, id) => (ws === "acme" ? projects[id] ?? null : null) } });
  });

  it("works out weeks and working days", () => {
    expect(weekOf("2026-03-08")).toBe("2026-03-02");
    expect(weekOf("2026-03-02")).toBe("2026-03-02");
    expect(workingDays("2026-03-02", "2026-03-08")).toBe(5);
  });

  it("logs time in quarter hours, never more than 24 a day, only to open projects and days that have come", async () => {
    await ts.logTime(ctx, { date: "2026-03-02", projectId: "p1", task: "Design", hours: 4 });
    await ts.logTime(ctx, { date: "2026-03-02", projectId: "p1", task: "Site visit", hours: 4.5, billable: false });
    await rejects(ts.logTime(ctx, { date: "2026-03-03", projectId: "p1", hours: 1.1 }), /quarter hours/);
    await rejects(ts.logTime(ctx, { date: "2026-03-02", projectId: "p1", hours: 16 }), /more than 24 hours on 2026-03-02 \(8.5 already/);
    await rejects(ts.logTime(ctx, { date: "2026-03-03", projectId: "p2", hours: 1 }), /Old fit-out is closed/);
    await rejects(ts.logTime(ctx, { date: "2026-03-03", projectId: "nope", hours: 1 }), /Project not found/);
    await rejects(ts.logTime(ctx, { date: "2026-03-07", projectId: "p1", hours: 1 }), /hasn't come yet/);
    await rejects(ts.logTime(otherCtx, { date: "2026-03-02", projectId: "p1", hours: 1 }), /Project not found/);

    const w = await ts.week(ctx, { weekStart: "2026-03-04" });
    expect(w).toMatchObject({ weekStart: "2026-03-02", status: "draft", total: 8.5, billable: 4 });
    expect(w.dayTotals).toEqual([8.5, 0, 0, 0, 0, 0, 0]);
    expect(w.rows.map((r) => [r.task, r.total])).toEqual([["Design", 4], ["Site visit", 4.5]]);
    const other = await ts.logTime(ravi, { date: "2026-03-02", projectId: "p1", hours: 2 });
    await rejects(ts.deleteEntry(ctx, other.id), /only change your own/);
  });

  it("sends a week for approval, which someone else approves or sends back", async () => {
    await ts.logTime(ctx, { date: "2026-03-02", projectId: "p1", hours: 8 });
    await rejects(ts.submit(ctx, { weekStart: "2026-02-23" }), /no time logged/);
    const sent = await ts.submit(ctx, { weekStart: "2026-03-05" });
    expect(sent.status).toBe("submitted");
    await rejects(ts.logTime(ctx, { date: "2026-03-03", projectId: "p1", hours: 1 }), /Withdraw it/);
    await ts.withdraw(ctx, { weekStart: "2026-03-02" });
    await ts.logTime(ctx, { date: "2026-03-03", projectId: "p1", hours: 1 });
    await ts.submit(ctx, { weekStart: "2026-03-02" });

    const [sheet] = await ts.sheets(ctx, { status: "submitted" });
    expect(sheet).toMatchObject({ person: "asha@acme.test", hours: 9 });
    await rejects(ts.decide(ctx, sheet!.id, { approve: true }), /Someone else/);
    await rejects(ts.decide(ravi, sheet!.id, { approve: false }), /what needs changing/);
    expect((await ts.decide(ravi, sheet!.id, { approve: false, note: "Tuesday is missing the task" })).status).toBe("rejected");
    const fix = (await ts.week(ctx, { weekStart: "2026-03-02" })).entries[1]!;
    await ts.updateEntry(ctx, fix.id, { task: "Drawings" });
    await ts.submit(ctx, { weekStart: "2026-03-02" });
    expect((await ts.decide(ravi, sheet!.id, { approve: true })).status).toBe("approved");
    await rejects(ts.deleteEntry(ctx, fix.id), /approved\. Ask your approver/);
    await rejects(ts.reopen(ravi, sheet!.id, { note: "" }), /Say why/);
    expect((await ts.reopen(ravi, sheet!.id, { note: "Wrong project" })).status).toBe("draft");
  });

  it("costs approved hours for the project and measures utilization", async () => {
    await ts.logTime(ctx, { date: "2026-03-02", projectId: "p1", task: "Design", hours: 8 });
    await ts.logTime(ctx, { date: "2026-03-03", projectId: "p1", task: "Travel", hours: 2, billable: false });
    await ts.setRate(ctx, { person: "asha@acme.test", costRate: 500, billRate: 1500 });
    expect((await ts.projectHours(ctx, "p1")).hours).toBe(0);
    expect(await ts.projectHours(ctx, "p1", { all: true })).toMatchObject({ hours: 10, billable: 8, cost: 5000, value: 12000 });

    await ts.submit(ctx, { weekStart: "2026-03-02" });
    await ts.decide(ravi, (await ts.sheets(ctx))[0]!.id, { approve: true });
    expect(await ts.projectCosts().costs(pool, "acme", ["p1"])).toEqual([
      { projectId: "p1", costHead: "Labour", kind: "actual", amount: 5000, ref: "Time asha@acme.test w/c 2026-03-02", date: "2026-03-02" },
    ]);
    const u = await ts.utilization(ctx, { from: "2026-03-02", to: "2026-03-06" });
    expect(u.expectedHours).toBe(40);
    expect(u.people).toEqual([{ person: "asha@acme.test", hours: 10, billable: 8, billableShare: 80, utilization: 20 }]);
  });

  it("runs one timer at a time and logs it rounded up to the quarter hour", async () => {
    await ts.start(ctx, { projectId: "p1", task: "Call with client" });
    await rejects(ts.start(ctx, { projectId: "p1" }), /already running on Kaveri cold room/);
    clock += 50 * 60_000;
    expect((await ts.timer(ctx))?.minutes).toBe(50);
    const e = await ts.stop(ctx, { note: "Agreed the layout" });
    expect(e).toMatchObject({ date: "2026-03-06", hours: 1, task: "Call with client", note: "Agreed the layout" });
    expect(await ts.timer(ctx)).toBeNull();
    await rejects(ts.stop(ctx), /No timer/);
  });
});
