import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createVendors, manifest } from "@erp/vendors";
import { ctx, testDb } from "../../../test/db";

describe("vendors", () => {
  test("create, filter by category, deactivate and directory", async () => {
    const pool = await testDb([core, manifest]);
    const vendors = createVendors({ db: pool });
    const v = await vendors.create(ctx, { name: "Teak Traders", state: "Kerala", categoryIds: ["wood"], rating: 4 });
    await vendors.create(ctx, { name: "Paint House", categoryIds: ["paint"] });
    expect(v.code).toBe("VEN-0001");
    expect((await vendors.list(ctx, { categoryId: "wood" })).map((x) => x.name)).toEqual(["Teak Traders"]);
    await vendors.setStatus(ctx, v.id, "inactive");
    expect(await vendors.directory().get(pool, "acme", v.id)).toMatchObject({ name: "Teak Traders", active: false, state: "Kerala" });
  });
});
