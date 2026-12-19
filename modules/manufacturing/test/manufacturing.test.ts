import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCatalog, manifest as catalogManifest } from "@erp/catalog";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createInventory, manifest as inventoryManifest } from "@erp/inventory";
import { createManufacturing, manifest } from "@erp/manufacturing";
import { createSalesOrders, manifest as ordersManifest } from "@erp/sales-orders";
import { ctx, rejects, testDb } from "../../../test/db";

describe("manufacturing", () => {
  test("BOM planning, consumption from stock, completion back to the sales order", async () => {
    const pool = await testDb([core, catalogManifest, customersManifest, ordersManifest, inventoryManifest, manifest]);
    const catalog = createCatalog({ db: pool });
    const customers = createCustomers({ db: pool });
    const inventory = createInventory({ db: pool, items: catalog.directory() });
    const orders = createSalesOrders({ db: pool, customers: customers.directory() });
    const mfg = createManufacturing({
      db: pool,
      stock: inventory.stockPort(),
      items: catalog.directory(),
      targets: { "sales-order": orders.productionTarget() },
    });

    const crib = await catalog.items.create(ctx, { sku: "CRIB", name: "Baby crib", salePrice: 12000 });
    const wood = await catalog.items.create(ctx, { sku: "TEAK", name: "Teak plank", kind: "material", uom: "cft" });
    const polish = await catalog.items.create(ctx, { sku: "PU", name: "PU polish", kind: "material", uom: "l" });
    await mfg.boms.set(ctx, crib.id, [
      { materialId: wood.id, qtyPerUnit: 4, wastagePct: 10 },
      { materialId: polish.id, qtyPerUnit: 0.5 },
    ]);
    await rejects(mfg.boms.set(ctx, crib.id, [{ materialId: crib.id, qtyPerUnit: 1 }]), /its own material/);
    await inventory.receive(ctx, { itemId: wood.id, quantity: 10, unitCost: 2000 });
    await inventory.receive(ctx, { itemId: polish.id, quantity: 5, unitCost: 400 });

    const customer = await customers.create(ctx, { name: "Meera" });
    const order = await orders.create(ctx, { customerId: customer.id, lines: [{ itemId: crib.id, name: "Baby crib", quantity: 3, unitPrice: 12000 }] });
    await orders.setStatus(ctx, order.id, "confirmed");

    const mo = await mfg.createFor(ctx, "sales-order", order.id);
    await rejects(mfg.createFor(ctx, "sales-order", order.id), /already has a manufacturing order/);
    let full = await mfg.get(ctx, mo.id);
    const planned = Object.fromEntries(full.materials.map((m) => [m.material?.sku, m.plannedQty]));
    expect(planned).toEqual({ TEAK: 13.2, PU: 1.5 });

    // 13.2 cft of teak is needed and 10 are in stock.
    const needs = await mfg.requirements(ctx);
    expect(needs.find((n) => n.materialId === wood.id)).toMatchObject({ required: 13.2, available: 10, shortage: 3.2 });

    await mfg.consume(ctx, mo.id, { lines: [{ materialId: wood.id, quantity: 9 }, { materialId: polish.id, quantity: 1.5 }] });
    expect((await orders.get(ctx, order.id)).status).toBe("in_production");
    await rejects(mfg.consume(ctx, mo.id, { lines: [{ materialId: wood.id, quantity: 5 }] }), /Only 1 in stock/);
    await rejects(mfg.setStage(ctx, mo.id, "welding"), /Use one of/);
    await mfg.setStage(ctx, mo.id, "finishing");
    await rejects(mfg.cancel(ctx, mo.id, "x"), /Material is booked/);

    full = await mfg.get(ctx, mo.id);
    expect(full).toMatchObject({ status: "in_progress", stage: "finishing", materialCost: 18600, costPerUnit: 6200 });
    const out = full.outputs[0]!.id;
    await mfg.complete(ctx, mo.id, { lines: [{ outputId: out, quantity: 2 }] });
    expect((await orders.get(ctx, order.id)).lines[0]!.completedQty).toBe(2);
    await rejects(mfg.complete(ctx, mo.id, { lines: [{ outputId: out, quantity: 2 }] }), /Only 1 nos/);
    expect((await mfg.complete(ctx, mo.id, { lines: [{ outputId: out, quantity: 1 }] })).status).toBe("completed");
    expect((await orders.get(ctx, order.id)).status).toBe("production_done");

    const finished = await inventory.balances(ctx, { itemIds: [crib.id] });
    expect(finished[0]).toMatchObject({ quantity: 3, value: 18600 });
    expect(await mfg.board(ctx)).toEqual([{ column: "planned", count: 0 }, { column: "carpentry", count: 0 }, { column: "finishing", count: 0 }, { column: "packing", count: 0 }]);
  });
});
