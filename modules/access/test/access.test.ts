import { describe, expect, test } from "vitest";
import { can, manifest as core } from "@erp/core";
import { createAccess, manifest, permissionCatalog } from "@erp/access";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("access", () => {
  test("starting roles, custom roles and merged permissions", async () => {
    const pool = await testDb([core, manifest]);
    const access = createAccess({ db: pool });
    const list = await access.listRoles(ctx);
    expect(list.map((r) => r.key)).toContain("accounts");

    await access.saveRole(ctx, { key: "auditor", name: "Auditor", permissions: ["core.audit", "*.view"] });
    await access.assign(ctx, "u1", ["sales", "auditor"]);
    const perms = await access.permissionsFor(ctx, "u1");
    expect(can(perms, "quotations.manage")).toBe(true);
    expect(can(perms, "purchasing.view")).toBe(true);
    expect(can(perms, "purchasing.manage")).toBe(false);

    await rejects(access.deleteRole(ctx, "auditor"), /have this role/);
    await rejects(access.deleteRole(ctx, "sales"), /Built-in/);
    await rejects(access.saveRole(ctx, { key: "admin", name: "Admin", permissions: ["*.view"] }), /every permission/);
    await access.assign(ctx, "u1", ["admin"]);
    expect(await access.contextFor({ workspaceId: "acme", userId: "u1" })).toMatchObject({ permissions: "*", roles: ["admin"] });
    expect(permissionCatalog([core, manifest])[0]!.permissions[0]!.key).toBe("core.audit");
  });
  test("who can do something, and rules that keep two duties apart", async () => {
    const pool = await testDb([core, manifest]);
    const access = createAccess({ db: pool });
    await access.assign(ctx, "ravi", ["purchase"]);
    await access.assign(ctx, "meena", ["accounts"]);
    await access.assign(ctx, "owner", ["admin"]);
    const who = await access.whoCan(ctx, "payments.pay");
    expect(who.roles.map((r) => r.key).sort()).toEqual(["accounts", "admin"]);
    expect(who.people.map((p) => p.userId).sort()).toEqual(["meena", "owner"]);
    await rejects(access.whoCan(ctx, "nonsense"), /permission key/);

    await rejects(access.saveDutyRule(ctx, { key: "same", name: "Same", first: "payments.pay", second: "payments.pay" }), /two different/);
    await access.saveDutyRule(ctx, { key: "vendor-and-pay", name: "Add vendors and pay them", first: "vendors.manage", second: "payments.pay" });
    expect(await access.dutyConflicts(ctx)).toEqual([]);
    // Ravi adds vendors; Accounts pays. Both together is refused, but admins are left out.
    await rejects(access.assign(ctx, "ravi", ["purchase", "accounts"]), /both vendors\.manage and payments\.pay/);
    await access.assign(ctx, "owner", ["admin", "accounts", "purchase"]);
    // Changing a role so that its holders would break a rule is refused too.
    await rejects(access.saveRole(ctx, { key: "accounts", name: "Accounts", permissions: ["payments.*", "vendors.*"] }), /meena both/);

    // A rule added after the roles were given lists the people who break it.
    await access.saveDutyRule(ctx, { key: "view-and-pay", name: "See purchases and pay", first: "purchasing.view", second: "payments.pay" });
    expect((await access.dutyConflicts(ctx)).map((c) => [c.userId, c.rule])).toEqual([["meena", "view-and-pay"]]);
    expect(await access.dutyConflicts(otherCtx)).toEqual([]);
    await access.deleteDutyRule(ctx, "view-and-pay");
    expect(await access.dutyRules(ctx)).toHaveLength(1);
  });
});
