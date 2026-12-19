import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createIndents, manifest } from "@erp/indents";
import { createInventory, manifest as inventoryManifest } from "@erp/inventory";
import { ctx, rejects, testDb } from "../../../test/db";

const supervisor = { ...ctx, actor: "sup@acme.test", roles: ["SUPERVISOR"] };
const ops = { ...ctx, actor: "ops@acme.test", roles: ["OPS_HEAD"] };
const scm = { ...ctx, actor: "scm@acme.test", roles: ["SCM_MANAGER"] };
const stores = { ...ctx, actor: "stores@acme.test", roles: ["STORES"] };

describe("indents", () => {
  test("approval chain per route, quantity cuts, send back, partial fulfilment from stock", async () => {
    const pool = await testDb([core, inventoryManifest, manifest]);
    const inventory = createInventory({ db: pool });
    const indents = createIndents({
      db: pool,
      approvalChain: { WAREHOUSE: ["OPS_HEAD"], DIRECT: ["OPS_HEAD", "SCM_MANAGER"] },
      stock: inventory.stockPort(),
    });
    await inventory.receive(ctx, { itemId: "rice", quantity: 100, unitCost: 50 });

    const ind = await indents.raise(supervisor, {
      route: "DIRECT",
      requesterUnitName: "Kitchen 2",
      priority: "urgent",
      lines: [{ itemId: "rice", name: "Rice", uom: "kg", requestedQty: 40 }, { name: "Banana leaves", requestedQty: 200 }],
    });
    expect(ind).toMatchObject({ indentNo: "IND-00001", status: "pending", chain: ["OPS_HEAD", "SCM_MANAGER"], step: 0 });
    await rejects(indents.approve(scm, ind.id), /waiting for ops head approval/);
    expect((await indents.awaitingMe(ops)).map((i) => i.indentNo)).toEqual(["IND-00001"]);
    expect(await indents.awaitingMe(scm)).toEqual([]);

    await indents.sendBack(ops, ind.id, "Split the leaves into a separate indent");
    await rejects(indents.approve(ops, ind.id), /not waiting/);
    await indents.resubmit(supervisor, ind.id, { route: "DIRECT", requesterUnitName: "Kitchen 2", lines: [{ itemId: "rice", name: "Rice", uom: "kg", requestedQty: 40 }] });

    let full = await indents.get(ctx, ind.id);
    const rice = full.lines[0]!.id;
    await rejects(indents.approve(ops, ind.id, { quantities: { [rice]: 50 } }), /at most 40/);
    expect(await indents.approve(ops, ind.id, { quantities: { [rice]: 30 } })).toMatchObject({ status: "pending", step: 1 });
    expect((await indents.get(ctx, ind.id)).waitingFor).toBe("SCM_MANAGER");
    expect((await indents.approve(scm, ind.id)).status).toBe("approved");

    await rejects(indents.fulfil(stores, ind.id, { lines: [{ lineId: rice, quantity: 35 }] }), /Only 30 kg/);
    expect((await indents.fulfil(stores, ind.id, { lines: [{ lineId: rice, quantity: 20 }] })).status).toBe("partially_fulfilled");
    expect((await inventory.balances(ctx))[0]).toMatchObject({ quantity: 80 });
    await rejects(indents.cancel(supervisor, ind.id, "Not needed"), /close it instead/);
    expect((await indents.close(stores, ind.id, "Kitchen closed early")).status).toBe("closed");

    full = await indents.get(ctx, ind.id);
    expect(full.history.map((h) => h.action)).toEqual(["raise", "send_back", "resubmit", "approve", "approve", "fulfil", "close"]);
    expect(full.history[3]!.details).toEqual({ changes: [{ name: "Rice", from: 40, to: 30 }] });

    const other = await indents.raise(supervisor, { lines: [{ name: "Gas cylinder", requestedQty: 1 }] });
    expect(other.chain).toEqual(["OPS_HEAD"]);
    await rejects(indents.cancel(stores, other.id, "x"), /Only the person who raised it/);
    await indents.reject({ ...ctx, roles: ["admin"] }, other.id, "Use the vendor contract");
    await rejects(indents.fulfil(stores, other.id, { lines: [{ lineId: "x", quantity: 1 }] }), /rejected/);
  });
});
