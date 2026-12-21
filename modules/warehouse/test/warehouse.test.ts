import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createWarehouse, manifest } from "@erp/warehouse";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("warehouse", () => {
  let pool: Pool;
  let wh: ReturnType<typeof createWarehouse>;
  let a1: string;
  let a2: string;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    wh = createWarehouse({ db: pool });
    a1 = (await wh.saveBin(ctx, { warehouse: "Main", code: "A-01", zone: "Dry" })).id;
    a2 = (await wh.saveBin(ctx, { warehouse: "Main", code: "A-02" })).id;
  });

  const milk = { itemId: "milk", itemName: "Milk powder 1kg" };

  it("puts stock away by batch and refuses a clash of expiry dates", async () => {
    await wh.putaway(ctx, { binId: a1, ...milk, batch: "B1", expiry: "2027-06-30", quantity: 10 });
    const s = await wh.putaway(ctx, { binId: a1, ...milk, batch: "B1", quantity: 5 });
    expect(s[0]).toMatchObject({ bin: "A-01", batch: "B1", expiry: "2027-06-30", quantity: 15 });
    await rejects(wh.putaway(ctx, { binId: a1, ...milk, batch: "B1", expiry: "2027-01-01", quantity: 1 }), /expires on 2027-06-30/);
    await rejects(wh.saveBin(ctx, { warehouse: "Main", code: "A-01" }), /already has a bin A-01/);
  });

  it("moves between bins and won't empty a bin that has stock", async () => {
    await wh.putaway(ctx, { binId: a1, ...milk, batch: "B1", expiry: "2027-06-30", quantity: 10 });
    await rejects(wh.move(ctx, { fromBinId: a1, toBinId: a2, itemId: "milk", batch: "B1", quantity: 11 }), /has only 10/);
    const after = await wh.move(ctx, { fromBinId: a1, toBinId: a2, itemId: "milk", batch: "B1", quantity: 4 });
    expect(after.map((s) => [s.bin, s.quantity])).toEqual([["A-01", 6], ["A-02", 4]]);
    expect(after[1]!.expiry).toBe("2027-06-30");
    await rejects(wh.saveBin(ctx, { id: a1, warehouse: "Main", code: "A-01", active: false }), /still holds stock/);
    expect((await wh.moves(ctx, "milk")).map((m) => m.kind)).toEqual(["move", "putaway"]);
  });

  it("picks earliest expiry first, skips expired stock and holds what it picked", async () => {
    await wh.putaway(ctx, { binId: a1, ...milk, batch: "LATE", expiry: "2028-01-01", quantity: 10 });
    await wh.putaway(ctx, { binId: a2, ...milk, batch: "SOON", expiry: "2027-02-01", quantity: 4 });
    await wh.putaway(ctx, { binId: a2, ...milk, batch: "OLD", expiry: "2020-01-01", quantity: 50 });
    const p = await wh.createPick(ctx, { warehouse: "Main", ref: "SO-0001", lines: [{ itemId: "milk", quantity: 6 }] });
    expect(p.number).toBe("PK-0001");
    expect(p.lines[0]!.takes.map((t) => [t.batch, t.quantity])).toEqual([["SOON", 4], ["LATE", 2]]);
    await rejects(wh.createPick(ctx, { warehouse: "Main", lines: [{ itemId: "milk", quantity: 9 }] }), /short of Milk powder 1kg by 1/);
    await rejects(wh.move(ctx, { fromBinId: a2, toBinId: a1, itemId: "milk", batch: "SOON", quantity: 1 }), /open pick list/);
    await wh.confirmPick(ctx, p.id);
    expect((await wh.stock(ctx, { itemId: "milk" })).map((s) => [s.batch, s.quantity])).toEqual([["OLD", 50], ["LATE", 8]]);
    await rejects(wh.cancelPick(ctx, p.id), /can't go from "picked"/);
    const exp = await wh.expiring(ctx, 30);
    expect(exp.map((e) => [e.batch, e.expired])).toEqual([["OLD", true]]);
  });

  it("keeps workspaces apart", async () => {
    await wh.putaway(ctx, { binId: a1, ...milk, quantity: 3 });
    expect(await wh.stock(otherCtx)).toEqual([]);
    await rejects(wh.putaway(otherCtx, { binId: a1, ...milk, quantity: 3 }), /not found/i);
  });
});
