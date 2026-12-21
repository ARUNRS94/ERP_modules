import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createApprovals, manifest, type ApprovalRequest } from "@erp/approvals";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

const as = (actor: string, roles: string[] = []) => ({ ...ctx, actor, roles, permissions: [] as string[] });
const ravi = as("ravi@acme.test");
const meena = as("meena@acme.test", ["accounts"]);
const boss = as("boss@acme.test");

describe("approvals", () => {
  let pool: Pool;
  let ap: ReturnType<typeof createApprovals>;
  let heard: ApprovalRequest[];
  let told: string[];

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    heard = [];
    told = [];
    ap = createApprovals({
      db: pool,
      hooks: { "purchase-order": { decided: async (_q, _c, r) => void heard.push(r) } },
      managerOf: async (_q, _w, who) => (who === "ravi@acme.test" ? "boss@acme.test" : null),
      notify: (_c, to) => void told.push(to.person ?? `role:${to.role}`),
    });
    await ap.saveRule(ctx, { entity: "purchase-order", minAmount: 0, steps: [{ type: "manager" }] });
    await ap.saveRule(ctx, { entity: "purchase-order", minAmount: 50000, steps: [{ type: "manager" }, { type: "role", role: "accounts", label: "Accounts" }] });
  });

  const po = (amount: number, id = "po-1") => ({ entity: "purchase-order", entityId: id, ref: "PO-0001", title: "Coffee beans", amount });

  it("picks the rule by amount and walks the steps in order", async () => {
    const r = await ap.submit(ravi, po(80000));
    expect(r.steps.map((s) => s.label)).toEqual(["Requester's manager", "Accounts"]);
    expect(told).toEqual(["boss@acme.test"]);
    expect((await ap.inbox(boss)).map((x) => x.id)).toEqual([r.id]);
    expect(await ap.inbox(meena)).toEqual([]);
    await rejects(ap.decide(meena, r.id, { decision: "approve" }), /waiting for Requester's manager/);
    const one = await ap.decide(boss, r.id, { decision: "approve" });
    expect([one.status, one.currentStep]).toEqual(["pending", 1]);
    expect(told).toEqual(["boss@acme.test", "role:accounts"]);
    expect((await ap.inbox(meena)).length).toBe(1);
    const done = await ap.decide(meena, r.id, { decision: "approve", note: "Budget ok" });
    expect(done.status).toBe("approved");
    expect(heard.map((h) => h.status)).toEqual(["approved"]);
    await rejects(ap.decide(meena, r.id, { decision: "approve" }), /already approved/);
  });

  it("small amounts need one step; no rule means approved at once", async () => {
    expect((await ap.submit(ravi, po(1000))).steps.length).toBe(1);
    const leave = await ap.submit(ravi, { entity: "leave", entityId: "l1", ref: "LV-1", title: "Leave" });
    expect(leave.status).toBe("approved");
  });

  it("refuses self-approval, a second open request and rejecting without a reason", async () => {
    const r = await ap.submit(ravi, po(1000));
    await rejects(ap.submit(ravi, po(1000)), /already waiting/);
    await rejects(ap.decide({ ...ravi, permissions: ["approvals.override"] }, r.id, { decision: "approve" }), /your own request/);
    await rejects(ap.decide(boss, r.id, { decision: "reject" }), /Say why/);
    const no = await ap.decide(boss, r.id, { decision: "reject", note: "Too dear" });
    expect(no.status).toBe("rejected");
    expect(heard[0]!.status).toBe("rejected");
    // Once decided, it can be asked again.
    expect((await ap.submit(ravi, po(900))).status).toBe("pending");
  });

  it("lets the requester withdraw, and needs a manager for manager steps", async () => {
    const r = await ap.submit(ravi, po(1000));
    await rejects(ap.withdraw(boss, r.id), /Only the person who asked/);
    expect((await ap.withdraw(ravi, r.id)).status).toBe("withdrawn");
    await rejects(ap.submit(meena, po(1000, "po-2")), /no manager set/);
  });

  it("keeps workspaces apart", async () => {
    const r = await ap.submit(ravi, po(1000));
    await rejects(ap.get(otherCtx, r.id), /not found/i);
    expect(await ap.listRules(otherCtx)).toEqual([]);
  });
});
