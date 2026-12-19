import { describe, expect, test } from "vitest";
import { can, manifest as core } from "@erp/core";
import { createAccess, manifest, permissionCatalog } from "@erp/access";
import { ctx, rejects, testDb } from "../../../test/db";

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
});
