import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createDashboard, manifest, type Tile } from "@erp/dashboard";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

const tiles: Tile[] = [
  { key: "leads.open", label: "Open leads", module: "leads", permission: "leads.view", read: () => ({ value: 7 }) },
  { key: "invoicing.receivable", label: "Money to collect", module: "invoicing", permission: "invoicing.view", read: (_ctx, r) => ({ value: 11800, unit: "money", hint: `as of ${r.asOf}`, tone: "warn" }) },
  { key: "broken", label: "Broken", read: () => { throw new Error("db gone"); } },
  { key: "slow", label: "Slow", read: () => new Promise((r) => setTimeout(() => r({ value: 1 }), 200)) },
];

describe("dashboard", () => {
  let pool: Pool;
  let failed: string[];
  let dash: ReturnType<typeof createDashboard>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    failed = [];
    dash = createDashboard({ db: pool, tiles, timeoutMs: 50, onTileError: (k) => failed.push(k) });
  });

  it("refuses two tiles with one key", () => {
    expect(() => createDashboard({ db: pool, tiles: [tiles[0]!, tiles[0]!] })).toThrow(/Two dashboard tiles/);
  });

  it("shows every tile, and a broken or slow one says so without spoiling the rest", async () => {
    const v = await dash.view(ctx, { asOf: "2026-04-01" });
    expect(v.layout).toBe("built-in");
    expect(v.tiles.map((t) => [t.key, t.ok])).toEqual([["leads.open", true], ["invoicing.receivable", true], ["broken", false], ["slow", false]]);
    expect(v.tiles[0]).toMatchObject({ value: 7, unit: "count", tone: "neutral" });
    expect(v.tiles[1]).toMatchObject({ value: 11800, unit: "money", hint: "as of 2026-04-01" });
    expect(v.tiles[2]!.error).toMatch(/couldn't be worked out/);
    expect(v.tiles[3]!.error).toMatch(/too long/);
    expect(failed).toEqual(["broken", "slow"]);
  });

  it("shows only tiles the person may see", async () => {
    const sales = { ...ctx, permissions: ["leads.view", "dashboard.view"] };
    const v = await dash.view(sales);
    expect(v.tiles.map((t) => t.key)).toEqual(["leads.open", "broken", "slow"]);
    expect((await dash.available(sales)).map((t) => t.key)).not.toContain("invoicing.receivable");
    await rejects(dash.tile(sales, "invoicing.receivable"), /no tile called/);
  });

  it("keeps a layout per person over the workspace default", async () => {
    await rejects(dash.saveLayout(ctx, ["leads.open", "nope"]), /no tile called nope/);
    await dash.saveDefault(ctx, ["invoicing.receivable", "leads.open"]);
    const ravi = { ...ctx, actor: "ravi@acme.test" };
    expect((await dash.view(ravi)).tiles.map((t) => t.key)).toEqual(["invoicing.receivable", "leads.open"]);
    await dash.saveLayout(ravi, ["leads.open", "leads.open"]);
    const mine = await dash.view(ravi);
    expect(mine.layout).toBe("mine");
    expect(mine.tiles.map((t) => t.key)).toEqual(["leads.open"]);
    expect((await dash.available(ravi)).find((t) => t.key === "invoicing.receivable")!.shown).toBe(false);
    expect(await dash.resetLayout(ravi)).toEqual({ tiles: ["invoicing.receivable", "leads.open"], layout: "workspace" });
    expect((await dash.view(otherCtx)).layout).toBe("built-in");
  });

  it("checks the date range", async () => {
    await rejects(dash.view(ctx, { from: "2026-05-01", to: "2026-04-01" }), /start date is after/);
    expect((await dash.tile(ctx, "leads.open")).value).toBe(7);
  });
});
