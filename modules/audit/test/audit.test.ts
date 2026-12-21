import { beforeEach, describe as group, expect, it } from "vitest";
import { audit, createHandler, manifest as core, type Pool } from "@erp/core";
import { auditRoutes, changes, createAudit, describe, manifest } from "@erp/audit";
import { ctx, otherCtx, testDb } from "../../../test/db";

group("audit", () => {
  let pool: Pool;
  let service: ReturnType<typeof createAudit>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    service = createAudit({ db: pool });
    await audit(pool, ctx, { module: "sales-orders", entity: "order", entityId: "o1", ref: "SO-00001", action: "create" });
    await audit(pool, ctx, { module: "sales-orders", entity: "order", entityId: "o1", ref: "SO-00001", action: "status", details: { from: "confirmed", to: "in_production" } });
    await audit(pool, { ...ctx, actor: "ravi@acme.test" }, { module: "customers", entity: "customer", entityId: "c1", ref: "CUST-00001", action: "update", details: { changes: changes({ name: "Meera", mobile: "1" }, { name: "Meera", mobile: "2" }) } });
    await audit(pool, otherCtx, { module: "sales-orders", entity: "order", entityId: "o9", ref: "SO-00001", action: "create" });
  });

  it("works out what changed", () => {
    expect(changes({ a: 1, b: [1], updatedAt: "x" }, { a: 1, b: [2], c: "new", updatedAt: "y" })).toEqual({ b: { from: [1], to: [2] }, c: { from: null, to: "new" } });
    expect(changes(null, { a: 1 }, { ignore: ["a"] })).toEqual({});
  });

  it("says each entry in plain words", async () => {
    const { entries } = await service.search(ctx);
    expect(entries.map((e) => e.summary)).toEqual([
      "ravi@acme.test changed customer CUST-00001 (mobile).",
      "asha@acme.test moved order SO-00001 from confirmed to in production.",
      "asha@acme.test created order SO-00001.",
    ]);
    expect(describe({ actor: null, entity: "login", ref: "x@y.z", entityId: null, action: "failed", details: { reason: "wrong password" } })).toBe("x@y.z failed to sign in (wrong password).");
    expect(describe({ actor: null, entity: "widget", ref: null, entityId: "w1", action: "polish", details: null })).toBe("The system did “polish” on widget w1.");
  });

  it("searches by module, person, action, number and date, within the workspace", async () => {
    expect((await service.search(ctx, { module: "sales-orders" })).entries).toHaveLength(2);
    expect((await service.search(ctx, { actor: "RAVI@acme.test" })).entries).toHaveLength(1);
    expect((await service.search(ctx, { action: "status" })).entries).toHaveLength(1);
    expect((await service.search(ctx, { search: "cust-0" })).entries).toHaveLength(1);
    expect((await service.search(ctx, { to: "2001-01-01" })).entries).toHaveLength(0);
    expect((await service.search(otherCtx)).entries).toHaveLength(1);
    const page = await service.search(ctx, { limit: 2 });
    expect((await service.search(ctx, { before: page.next! })).entries).toHaveLength(1);
  });

  it("shows one record's history, oldest first", async () => {
    const h = await service.history(ctx, "order", "o1");
    expect(h.map((e) => e.action)).toEqual(["create", "status"]);
  });

  it("counts activity", async () => {
    const a = await service.activity(ctx);
    expect(a.total).toBe(3);
    expect(a.byActor.map((r) => [r.actor, r.count])).toEqual([["asha@acme.test", 2], ["ravi@acme.test", 1]]);
    expect(a.byModule[0]).toEqual({ module: "sales-orders", count: 2 });
  });

  it("exports CSV that spreadsheets can't run as formulas", async () => {
    await audit(pool, ctx, { module: "customers", entity: "customer", ref: "=HYPERLINK(\"x\")", action: "create" });
    const { csv, rows } = await service.exportCsv(ctx);
    expect(rows).toBe(4);
    expect(csv.split("\r\n")[0]).toBe("When (UTC),Who,Module,Record,Number,Record id,Action,What happened,Details");
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    const handle = createHandler({ basePath: "/api", getContext: () => ctx, groups: [auditRoutes(service)] });
    const res = await handle(new Request("http://x/api/audit/export?module=customers"));
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename="audit-/);
    expect((await res.text()).split("\r\n").filter(Boolean)).toHaveLength(3);
  });
});
