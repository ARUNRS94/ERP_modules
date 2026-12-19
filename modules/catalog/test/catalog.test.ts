import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCatalog, manifest } from "@erp/catalog";
import { ctx, rejects, testDb } from "../../../test/db";

describe("catalog", () => {
  test("items, subcategories, tax codes and line defaults", async () => {
    const pool = await testDb([core, manifest]);
    const catalog = createCatalog({ db: pool });
    const furniture = await catalog.categories.create(ctx, { type: "item", name: "Furniture" });
    const cribs = await catalog.categories.create(ctx, { type: "item", name: "Cribs", parentId: furniture.id });
    const other = await catalog.categories.create(ctx, { type: "item", name: "Toys" });
    await rejects(catalog.categories.create(ctx, { type: "expense", name: "x", parentId: furniture.id }), /same type/);
    const gst = await catalog.taxCodes.save(ctx, { code: "9403", description: "Wooden furniture", rate: 18 });
    await catalog.taxCodes.save(ctx, { code: "9403", description: "Wooden furniture", rate: 12 });

    await rejects(
      catalog.items.create(ctx, { sku: "X", name: "x", categoryId: other.id, subcategoryId: cribs.id }),
      /doesn't belong/,
    );
    const crib = await catalog.items.create(ctx, {
      sku: "CRIB-01",
      name: "Classic crib",
      categoryId: furniture.id,
      subcategoryId: cribs.id,
      taxCodeId: gst.id,
      salePrice: 15000,
      attributes: { Colour: "Natural" },
    });
    const line = await catalog.lineDefaults(ctx, crib.id);
    expect(line).toMatchObject({ name: "Classic crib", unitPrice: 15000, taxCode: "9403", taxRate: 12, attributes: { Colour: "Natural" } });
    expect((await catalog.items.list(ctx, { categoryId: furniture.id }))[0]).toMatchObject({ taxCode: "9403", taxRate: 12 });
  });

  test("dated prices: party price, then general list, then the item price", async () => {
    const pool = await testDb([core, manifest]);
    const catalog = createCatalog({ db: pool });
    const milk = await catalog.items.create(ctx, { sku: "MILK", name: "Milk", kind: "material", uom: "ltr", purchasePrice: 50 });
    expect(await catalog.prices.priceFor(ctx, milk.id, "purchase", "v1", "2026-01-01")).toBe(50);
    await catalog.prices.set(ctx, milk.id, { list: "purchase", rate: 52, effectiveFrom: "2026-02-01" });
    await catalog.prices.set(ctx, milk.id, { list: "purchase", partyId: "v1", rate: 49, effectiveFrom: "2026-03-01" });
    await catalog.prices.set(ctx, milk.id, { list: "purchase", partyId: "v1", rate: 51, effectiveFrom: "2026-06-01" });
    expect(await catalog.prices.priceFor(ctx, milk.id, "purchase", "v1", "2026-02-15")).toBe(52);
    expect(await catalog.prices.priceFor(ctx, milk.id, "purchase", "v1", "2026-04-01")).toBe(49);
    expect(await catalog.prices.priceFor(ctx, milk.id, "purchase", "v1", "2026-07-01")).toBe(51);
    expect(await catalog.prices.priceFor(ctx, milk.id, "purchase", "v2", "2026-07-01")).toBe(52);
    const names = await catalog.directory().describe(pool, "acme", [milk.id]);
    expect(names.get(milk.id)).toEqual({ sku: "MILK", name: "Milk", uom: "ltr" });
  });
});
