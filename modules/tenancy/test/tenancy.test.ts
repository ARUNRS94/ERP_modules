import { beforeEach, describe, expect, it } from "vitest";
import { listAudit, manifest as core, type Ctx, type Pool } from "@erp/core";
import { createTenancy, manifest, slugFromHost, slugify } from "@erp/tenancy";
import { ctx, rejects, testDb } from "../../../test/db";

describe("tenancy", () => {
  let pool: Pool;
  let t: ReturnType<typeof createTenancy>;
  let sent: { email: string; token: string }[];
  const as = (actor: string): Ctx => ({ ...ctx, actor });
  const asha = as("asha@acme.test");
  const ravi = as("ravi@acme.test");
  const meena = as("meena@acme.test");

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    sent = [];
    t = createTenancy({ db: pool, maxOwned: 3, deliverInvite: (to, token) => void sent.push({ email: to.email, token }) });
  });

  it("makes web addresses from names and host names", () => {
    expect(slugify("Kaveri Foods Pvt. Ltd.")).toBe("kaveri-foods-pvt-ltd");
    expect(slugFromHost("Acme.YourApp.com:443", "yourapp.com")).toBe("acme");
    expect(slugFromHost("yourapp.com", "yourapp.com")).toBeNull();
    expect(slugFromHost("acme.other.com", "yourapp.com")).toBeNull();
  });

  it("starts organizations with unique addresses, and the creator owns them", async () => {
    const a = await t.create(asha, { name: "Kaveri Foods" });
    expect(a).toMatchObject({ slug: "kaveri-foods", role: "owner", status: "active" });
    expect((await t.create(ravi, { name: "Kaveri Foods" })).slug).toBe("kaveri-foods-2");
    await rejects(t.create(ravi, { name: "Mine", slug: "kaveri-foods" }), /is taken/);
    await rejects(t.create(ravi, { name: "Admin", slug: "admin" }), /is taken/);
    await rejects(t.create(ravi, { name: "Bad", slug: "-bad" }), /lowercase letters/);
    await t.create(asha, { name: "Two" });
    await t.create(asha, { name: "Three" });
    await rejects(t.create(asha, { name: "Four" }), /already started 3/);
    expect((await t.mine(asha)).map((o) => o.name)).toEqual(["Kaveri Foods", "Three", "Two"]);
    // Someone who isn't a member is told it doesn't exist.
    await rejects(t.get(ravi, a.id), /Organization not found/);
    expect(await t.resolve(ctx, { host: "kaveri-foods.yourapp.com", baseDomain: "yourapp.com" })).toMatchObject({ id: a.id, name: "Kaveri Foods" });
    // Each realm is separate.
    const other = createTenancy({ db: pool, realmOf: () => "other" });
    await rejects(other.resolve(ctx, { slug: "kaveri-foods" }), /not found/);
    expect((await listAudit(pool as never, { workspaceId: a.id })).map((e) => e.action)).toEqual(["create"]);
  });

  it("invites by link, only for the address it was sent to", async () => {
    const org = await t.create(asha, { name: "Kaveri Foods" });
    const { token, invite } = await t.invite(asha, org.id, { email: "Ravi@acme.test", role: "admin" });
    expect(invite).toMatchObject({ email: "ravi@acme.test", role: "admin", state: "pending" });
    expect(sent).toEqual([{ email: "ravi@acme.test", token }]);
    expect(await t.previewInvite(ctx, token)).toMatchObject({ organization: "Kaveri Foods", role: "admin" });
    await rejects(t.accept(meena, token), /different email address/);
    const joined = await t.accept(ravi, token);
    expect(joined.member).toMatchObject({ role: "admin", invitedBy: "asha@acme.test" });
    await rejects(t.accept(ravi, token), /was accepted/);
    await rejects(t.invite(asha, org.id, { email: "ravi@acme.test" }), /already a member/);

    // An admin invites members, not owners; a second invitation replaces the first.
    await rejects(t.invite(ravi, org.id, { email: "meena@acme.test", role: "owner" }), /Only an owner/);
    const first = await t.invite(ravi, org.id, { email: "meena@acme.test" });
    const second = await t.invite(ravi, org.id, { email: "meena@acme.test" });
    await rejects(t.accept(meena, first.token), /was revoked/);
    const view = await t.get(ravi, org.id);
    expect(view.invites.map((i) => i.id)).toEqual([second.invite.id]);
    await t.revokeInvite(ravi, org.id, second.invite.id);
    await rejects(t.accept(meena, second.token), /was revoked/);
  });

  it("keeps at least one owner, and only owners manage owners", async () => {
    const org = await t.create(asha, { name: "Kaveri Foods" });
    await t.accept(ravi, (await t.invite(asha, org.id, { email: "ravi@acme.test", role: "admin" })).token);
    await t.accept(meena, (await t.invite(asha, org.id, { email: "meena@acme.test" })).token);

    await rejects(t.invite(meena, org.id, { email: "x@acme.test" }), /owner or admin/);
    await rejects(t.setRole(ravi, org.id, { member: "asha@acme.test", role: "member" }), /Only an owner/);
    await rejects(t.remove(ravi, org.id, { member: "asha@acme.test" }), /Only an owner/);
    await rejects(t.setRole(asha, org.id, { member: "asha@acme.test", role: "admin" }), /at least one owner/);
    await rejects(t.leave(asha, org.id), /only owner/);

    await t.setRole(ravi, org.id, { member: "meena@acme.test", role: "admin" });
    await t.remove(ravi, org.id, { member: "meena@acme.test" });
    await rejects(t.get(meena, org.id), /not found/);

    const after = await t.transfer(asha, org.id, { to: "ravi@acme.test" });
    expect(after.members.map((m) => [m.member, m.role])).toEqual([["ravi@acme.test", "owner"], ["asha@acme.test", "admin"]]);
    await t.leave(asha, org.id);
    expect(await t.membership(ctx, org.id, "asha@acme.test")).toBeNull();
    expect(await t.membership(ctx, org.id, "RAVI@acme.test")).toBe("owner");
  });

  it("suspends, closes and reopens", async () => {
    const org = await t.create(asha, { name: "Kaveri Foods" });
    await t.suspend(ctx, org.id, { reason: "Unpaid for 60 days" });
    expect(await t.membership(ctx, org.id, "asha@acme.test")).toBeNull();
    await rejects(t.invite(asha, org.id, { email: "ravi@acme.test" }), /is suspended/);
    await rejects(t.resolve(ctx, { slug: "kaveri-foods" }), /not found/);
    await t.reopen(ctx, org.id);
    await rejects(t.close(asha, org.id, { confirm: "kaveri" }), /Type kaveri-foods to confirm/);
    expect((await t.close(asha, org.id, { confirm: "kaveri-foods" })).status).toBe("closed");
    expect(await t.mine(asha)).toEqual([]);
    expect((await t.all(ctx, { status: "closed" })).map((o) => o.owners)).toEqual(["asha@acme.test"]);
    await rejects(t.suspend(ctx, org.id, { reason: "x" }), /can't go from "closed" to "suspended"/);
    await t.reopen(ctx, org.id);
    expect((await t.mine(asha)).map((o) => o.slug)).toEqual(["kaveri-foods"]);
  });
});
