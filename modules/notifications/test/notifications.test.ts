import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createNotifications, manifest } from "@erp/notifications";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("notifications", () => {
  let pool: Pool;
  let mails: string[];
  let n: ReturnType<typeof createNotifications>;
  const ravi = { ...ctx, actor: "ravi@acme.test" };

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    mails = [];
    n = createNotifications({
      db: pool,
      channels: {
        email: { send: (to, m) => void mails.push(`${to.recipient}: ${m.title}`) },
        sms: { send: () => { throw new Error("gateway down"); } },
      },
      defaults: { approval: ["email"] },
    });
  });

  it("shows notifications to their recipient, unread and urgent first", async () => {
    await n.send(ctx, { to: ["Ravi@acme.test"], kind: "stock", title: "Plywood is running low" });
    await n.send(ctx, { to: ["ravi@acme.test"], kind: "approval", title: "PO-00012 is waiting for you", link: "/purchasing/orders/1", urgent: true });
    const box = await n.inbox(ravi);
    expect(box.unread).toBe(2);
    expect(box.notifications.map((x) => x.title)).toEqual(["PO-00012 is waiting for you", "Plywood is running low"]);
    expect(box.notifications[0]!.sender).toBe(ctx.actor);
    expect((await n.inbox(ctx)).notifications).toEqual([]);
    expect((await n.inbox({ ...otherCtx, actor: "ravi@acme.test" })).notifications).toEqual([]);
  });

  it("marks read, one or all, only your own", async () => {
    await n.send(ctx, { to: ["ravi@acme.test"], title: "One" });
    await n.send(ctx, { to: ["ravi@acme.test"], title: "Two" });
    const [first] = (await n.inbox(ravi)).notifications;
    await rejects(n.markRead(ctx, first!.id), /not found/);
    await n.markRead(ravi, first!.id);
    expect((await n.inbox(ravi)).unread).toBe(1);
    expect(await n.markAllRead(ravi)).toEqual({ marked: 1 });
    expect((await n.inbox(ravi, { unread: true })).notifications).toEqual([]);
  });

  it("sends through channels by default and by choice, and notes failures without throwing", async () => {
    const r = await n.send(ctx, { to: ["ravi@acme.test"], kind: "approval", title: "Approve PO-00012" });
    expect(r).toEqual({ sent: 1, shownInApp: 1 });
    expect(mails).toEqual(["ravi@acme.test: Approve PO-00012"]);
    await n.setPreference(ravi, { kind: "approval", inApp: true, channels: { email: false, sms: true } });
    await n.send(ctx, { to: ["ravi@acme.test"], kind: "approval", title: "Approve PO-00013" });
    expect(mails).toHaveLength(1);
    expect((await n.inbox(ravi)).notifications[0]!.delivery).toEqual({ sms: "failed" });
  });

  it("lets people turn a kind off in the app, except required ones and urgent ones", async () => {
    await n.setPreference(ravi, { kind: "stock", inApp: false });
    await rejects(n.setPreference(ravi, { kind: "system", inApp: false }), /always show/);
    await rejects(n.setPreference(ravi, { kind: "stock", channels: { fax: true } }), /no fax channel/);
    expect(await n.send(ctx, { to: ["ravi@acme.test"], kind: "stock", title: "Low" })).toEqual({ sent: 1, shownInApp: 0 });
    expect(await n.send(ctx, { to: ["ravi@acme.test"], kind: "stock", title: "Out!", urgent: true })).toEqual({ sent: 1, shownInApp: 1 });
    expect((await n.inbox(ravi)).unread).toBe(1);
  });

  it("checks what is sent", async () => {
    await rejects(n.send(ctx, { to: [], title: "x" }), /Choose who/);
    await rejects(n.send(ctx, { to: ["a"], title: "x", link: "https://evil.example" }), /inside the app/);
    await rejects(n.send(ctx, { to: ["a"], title: "x", kind: "Not A Kind" }), /lowercase kind/);
  });
});
