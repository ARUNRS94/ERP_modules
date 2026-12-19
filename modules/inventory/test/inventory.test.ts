import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCatalog, manifest as catalogManifest } from "@erp/catalog";
import { createInventory, manifest } from "@erp/inventory";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("inventory", () => {
  test("moving average, issues, transfers, adjustments, counts and reports", async () => {
    const pool = await testDb([core, catalogManifest, manifest]);
    const catalog = createCatalog({ db: pool });
    const inventory = createInventory({ db: pool, items: catalog.directory() });
    const cotton = await catalog.items.create(ctx, { sku: "FAB-01", name: "Cotton fabric", kind: "material", uom: "m" });

    await inventory.receive(ctx, { itemId: cotton.id, quantity: 100, unitCost: 50, opening: true });
    const second = await inventory.receive(ctx, { itemId: cotton.id, quantity: 50, unitCost: 80, refNo: "GRN-00001" });
    // (100 × 50 + 50 × 80) / 150 = 60
    expect(second).toMatchObject({ kind: "receipt", balanceQty: 150, balanceValue: 9000 });

    const out = await inventory.issue(ctx, { itemId: cotton.id, quantity: 30, refNo: "MO-00001" });
    expect(out).toMatchObject({ quantity: -30, unitCost: 60, value: -1800, balanceQty: 120, balanceValue: 7200 });
    await rejects(inventory.issue(ctx, { itemId: cotton.id, quantity: 500 }), /Only 120 in stock/);

    const site = await inventory.locations.create(ctx, { code: "SITE", name: "Villa site", kind: "site" });
    const moved = await inventory.transfer(ctx, { itemId: cotton.id, quantity: 20, fromLocationId: (await inventory.locations.list(ctx))[0]!.id, toLocationId: site.id });
    expect(moved.in).toMatchObject({ balanceQty: 20, balanceValue: 1200, unitCost: 60 });

    await rejects(inventory.adjust(ctx, { itemId: cotton.id, quantity: -2, reason: "wet" }), /at least 5/);
    await inventory.adjust(ctx, { itemId: cotton.id, quantity: -2, reason: "Water damage" });

    const count = await inventory.count(ctx, { lines: [{ itemId: cotton.id, countedQty: 100 }], note: "Year-end count" });
    expect(count.lines[0]).toMatchObject({ systemQty: 98, countedQty: 100, difference: 2, value: 120 });

    await inventory.setReorderLevel(ctx, cotton.id, 25, site.id);
    const low = await inventory.lowStock(ctx);
    expect(low).toMatchObject([{ itemId: cotton.id, locationId: site.id, quantity: 20, shortBy: 5, item: { sku: "FAB-01", uom: "m" } }]);

    expect(await inventory.valuation(ctx)).toMatchObject({ total: 7200 });
    const ledger = await inventory.ledger(ctx, cotton.id);
    expect(ledger.map((m) => m.kind)).toEqual(["opening", "receipt", "issue", "transfer_out", "transfer_in", "adjustment", "count"]);
    expect((await inventory.balances(ctx, { nonZero: true })).map((b) => [b.locationCode, b.quantity])).toEqual([["MAIN", 100], ["SITE", 20]]);

    // Issuing everything leaves no stray value behind.
    await inventory.issue(ctx, { itemId: cotton.id, quantity: 20, locationId: site.id });
    expect((await inventory.balances(ctx, { locationId: site.id }))[0]).toMatchObject({ quantity: 0, value: 0 });

    await rejects(inventory.locations.update(ctx, (await inventory.locations.list(ctx))[0]!.id, { code: "MAIN", name: "Main", isDefault: false }), /another location the default/);
    expect(await inventory.balances(otherCtx)).toEqual([]);

    const port = inventory.stockPort();
    expect((await port.available(pool, "acme", [cotton.id, "nothing"])).get("nothing")).toBe(0);
  });
});
