import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createHelpdesk, manifest } from "@erp/helpdesk";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("helpdesk", () => {
  let pool: Pool;
  let hd: ReturnType<typeof createHelpdesk>;
  let clock: number;
  const T0 = Date.parse("2026-03-02T09:00:00Z");
  const later = (hours: number) => void (clock += hours * 3_600_000);
  const at = (hours: number) => new Date(T0 + hours * 3_600_000).toISOString();

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    clock = T0;
    hd = createHelpdesk({ db: pool, now: () => new Date(clock) });
  });

  const raise = (priority: "low" | "normal" | "high" | "urgent" = "normal") =>
    hd.create(ctx, { subject: "Invoice PDF shows the wrong GSTIN", body: "Our GSTIN changed last month.", requesterName: "Asha Rao", requesterEmail: "asha@kaveri.test", priority });

  it("sets deadlines by priority and stops the first-response clock on the first public answer", async () => {
    const t = await raise();
    expect(t).toMatchObject({ number: "HD-00001", status: "new", firstResponseDue: at(8), resolveDue: at(48) });
    expect(t.sla.firstResponse).toEqual({ state: "due", minutesLeft: 480 });

    later(9);
    expect((await hd.list(ctx, { breached: true })).map((x) => x.number)).toEqual(["HD-00001"]);
    const noted = await hd.reply(ctx, t.id, { body: "Checking with accounts.", internal: true });
    expect(noted.firstRespondedAt).toBeNull();
    const answered = await hd.reply(ctx, t.id, { body: "Fixed in settings, please download it again." });
    expect(answered).toMatchObject({ status: "open", assignee: "asha@acme.test", firstRespondedAt: at(9) });
    expect(answered.sla.firstResponse.state).toBe("missed");
    expect((await hd.get(ctx, t.id)).messages.map((m) => [m.fromCustomer, m.internal])).toEqual([[true, false], [false, true], [false, false]]);
    expect((await hd.customerView(ctx, t.id)).messages).toHaveLength(2);
    await rejects(hd.get(otherCtx, t.id), /Ticket not found/);
  });

  it("stops the solve clock while waiting on the customer, reopens on their reply, and closes quiet solved tickets", async () => {
    const t = await raise("urgent");
    expect(t.resolveDue).toBe(at(4));
    later(1);
    await hd.reply(ctx, t.id, { body: "Can you send a screenshot?", status: "pending" });
    later(10);
    expect((await hd.get(ctx, t.id)).sla.resolve.state).toBe("paused");
    const back = await hd.customerReply(ctx, t.id, { body: "Attached." });
    expect(back).toMatchObject({ status: "open", resolveDue: at(14), pausedAt: null });
    later(2);
    expect(back.sla.resolve.state).toBe("due");
    expect((await hd.setStatus(ctx, t.id, { status: "resolved" })).sla.resolve.state).toBe("met");

    const again = await hd.customerReply(ctx, t.id, { body: "Still wrong on page 2." });
    expect(again).toMatchObject({ status: "open", reopened: 1, resolvedAt: null });
    await hd.setStatus(ctx, t.id, { status: "resolved" });
    await rejects(hd.rate(ctx, (await raise()).id, { score: 5 }), /once it is solved/);
    expect((await hd.rate(ctx, t.id, { score: 4, note: "Quick" })).satisfaction).toBe(4);
    await rejects(hd.rate(ctx, t.id, { score: 5 }), /already been rated/);

    later(2 * 24);
    expect((await hd.run(ctx)).closed).toEqual([]);
    later(2 * 24);
    expect((await hd.run(ctx)).closed).toEqual(["HD-00001"]);
    await rejects(hd.customerReply(ctx, t.id, { body: "Hello?" }), /raise a new ticket/);
    await rejects(hd.setStatus(ctx, t.id, { status: "open" }), /can't go from "closed"/);
  });

  it("sends canned replies, closes spam with a reason, and lets each workspace set its hours", async () => {
    await hd.saveMacro(ctx, { key: "fixed", name: "Fixed", body: "Hi {requester}, {number} is fixed. — {agent}", setStatus: "resolved" });
    const t = await raise();
    const done = await hd.useMacro(ctx, t.id, "fixed");
    expect(done.message.body).toBe("Hi Asha, HD-00001 is fixed. — asha@acme.test");
    expect(done).toMatchObject({ status: "resolved", firstRespondedAt: at(0) });

    const spam = await raise("low");
    await rejects(hd.setStatus(ctx, spam.id, { status: "closed" }), /Say why/);
    expect((await hd.setStatus(ctx, spam.id, { status: "closed", reason: "Spam" })).closeReason).toBe("Spam");

    await rejects(hd.setSla(ctx, { priority: "normal", firstHours: 10, resolveHours: 5 }), /before the first answer/);
    await hd.setSla(ctx, { priority: "normal", firstHours: 2, resolveHours: 24 });
    const fast = await raise();
    expect(fast.firstResponseDue).toBe(at(2));
    expect((await hd.setPriority(ctx, fast.id, { priority: "urgent" })).firstResponseDue).toBe(at(1));
    expect((await createHelpdesk({ db: pool }).sla(otherCtx)).find((s) => s.priority === "normal")).toEqual({ priority: "normal", firstHours: 8, resolveHours: 48 });

    const s = await hd.summary(ctx);
    expect(s.byStatus).toMatchObject({ new: 1, resolved: 1, closed: 1 });
    expect(s.firstResponseMet).toBe(100);
    expect(s.activeByAgent).toEqual([{ agent: "(nobody)", open: 1 }]);
  });
});
