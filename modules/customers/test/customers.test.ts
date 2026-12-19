import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCustomers, manifest } from "@erp/customers";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("customers", () => {
  test("codes, sites, search and the party directory", async () => {
    const pool = await testDb([core, manifest]);
    const customers = createCustomers({ db: pool, uniqueMobile: true });
    const acme = await customers.create(ctx, { name: "Acme Labs", mobile: "98400 00001", state: "Tamil Nadu", billingAddress: "1 Main Rd" });
    expect(acme.code).toBe("CUST-00001");
    await rejects(customers.create(ctx, { name: "Copy", mobile: "98400 00001" }), /already exists/);
    expect((await customers.create(otherCtx, { name: "Elsewhere", mobile: "98400 00001" })).code).toBe("CUST-00001");

    const site = await customers.addSite(ctx, acme.id, { name: "Chennai plant", contactPerson: "Ravi" });
    await rejects(customers.updateSite(otherCtx, site.id, { name: "x" }), /not found/);
    expect((await customers.get(ctx, acme.id)).sites.map((s) => s.name)).toEqual(["Chennai plant"]);
    expect(await customers.list(ctx, { search: "acme" })).toHaveLength(1);

    const party = await customers.directory().get(pool, "acme", acme.id);
    expect(party).toMatchObject({ name: "Acme Labs", shippingAddress: "1 Main Rd", state: "Tamil Nadu" });
    expect(await customers.directory().get(pool, "globex", acme.id)).toBeNull();
  });
});
