import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
  audit,
  buildLines,
  can,
  coreRoutes,
  createHandler,
  defineTable,
  financialYear,
  formatNumber,
  invalid,
  listAudit,
  manifest,
  nextNumber,
  orderModules,
  priceLine,
  route,
  setNumberFormat,
  splitTax,
  syncCounter,
  today,
  toDb,
  zLineInput,
} from "@erp/core";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("money", () => {
  test("discount comes off before tax and never exceeds the gross", () => {
    expect(priceLine({ quantity: 2, unitPrice: 500, discountType: "percent", discountValue: 10, taxRate: 18 })).toEqual({
      gross: 1000,
      discountAmount: 100,
      taxableValue: 900,
      taxAmount: 162,
      lineTotal: 1062,
    });
    expect(priceLine({ quantity: 1, unitPrice: 50, discountValue: 80 }).taxableValue).toBe(0);
  });
  test("GST splits into CGST and SGST without losing a paisa", () => {
    expect(splitTax(10.01, false)).toEqual({ cgst: 5.01, sgst: 5, igst: 0 });
    expect(splitTax(10.01, true)).toEqual({ cgst: 0, sgst: 0, igst: 10.01 });
  });
  test("buildLines numbers lines and totals them", () => {
    const { lines, totals } = buildLines(
      [
        { name: "Crib", quantity: 2, unitPrice: 1000, taxRate: 18, attributes: { Colour: "White" } },
        { name: "Delivery", quantity: 1, unitPrice: 300 },
      ].map((l) => zLineInput.parse(l)),
    );
    expect(lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(totals).toEqual({ subtotal: 2300, discountTotal: 0, taxableTotal: 2300, taxTotal: 360, grandTotal: 2660 });
  });
});

describe("numbering", () => {
  test("patterns and financial years", () => {
    expect(financialYear("2027-02-10")).toBe(2026);
    expect(financialYear("2026-04-01")).toBe(2026);
    expect(formatNumber("PO-{seq:5}", 12, "2026-12-19")).toBe("PO-00012");
    expect(formatNumber("T3T-{seq}/{fy2}", 190, "2027-01-05")).toBe("T3T-190/26-27");
    expect(formatNumber("PR/PO/{fy}/{seq:3}", 1, "2026-05-01")).toBe("PR/PO/2026-27/001");
    expect(formatNumber("INV-{yyyy}{mm}-{seq:4}", 7, "2026-12-19")).toBe("INV-202612-0007");
  });

  test("counters are per workspace and restart each financial year", async () => {
    const pool = await testDb([manifest]);
    const db = toDb(pool);
    const next = (c = ctx, date = "2026-12-01") => db.tx((q) => nextNumber(q, c, "po", "PO/{fy}/{seq:3}", date));
    expect(await next()).toBe("PO/2026-27/001");
    expect(await next()).toBe("PO/2026-27/002");
    expect(await next(otherCtx)).toBe("PO/2026-27/001");
    expect(await next(ctx, "2027-04-01")).toBe("PO/2027-28/001");
  });

  test("a rolled-back document gives its number back", async () => {
    const db = toDb(await testDb([manifest]));
    await rejects(
      db.tx(async (q) => {
        await nextNumber(q, ctx, "order", "SO-{seq:4}", "2026-12-01");
        throw invalid("boom");
      }),
      /boom/,
    );
    expect(await db.tx((q) => nextNumber(q, ctx, "order", "SO-{seq:4}", "2026-12-01"))).toBe("SO-0001");
  });

  test("a workspace can choose its own pattern, and imports move the counter on", async () => {
    const db = toDb(await testDb([manifest]));
    await setNumberFormat(db, ctx, "invoice", "T3T-{seq}/{fy2}");
    await db.tx((q) => syncCounter(q, ctx, "invoice", "INV-{seq:5}", "T3T-190/26-27", "2026-12-01"));
    expect(await db.tx((q) => nextNumber(q, ctx, "invoice", "INV-{seq:5}", "2026-12-02"))).toBe("T3T-191/26-27");
    await rejects(setNumberFormat(db, ctx, "x", "NO-SEQ"), /needs \{seq\}/);
  });
});

describe("table mapper", () => {
  interface Row {
    id: string;
    workspaceId: string;
    name: string;
    amount: number;
    onDate: string;
    tags: string[];
    createdAt: string;
  }
  test("reads dates as text and numerics as numbers", async () => {
    const pool = await testDb([manifest]);
    await pool.query(
      `create table t_rows (id uuid primary key default gen_random_uuid(), workspace_id text not null, name text not null,
       amount numeric(14,2) not null, on_date date not null, tags jsonb not null default '[]', created_at timestamptz not null default now())`,
    );
    const t = defineTable<Row>("t_rows", {
      id: "text",
      workspaceId: "text",
      name: "text",
      amount: "num",
      onDate: "date",
      tags: "json",
      createdAt: "time",
    });
    const row = await t.insert(pool, { workspaceId: "a", name: "x", amount: 12.5, onDate: "2026-03-31", tags: ["a", "b"] });
    expect(row).toMatchObject({ name: "x", amount: 12.5, onDate: "2026-03-31", tags: ["a", "b"] });
    const [updated] = await t.update(pool, { id: row.id, workspaceId: "a" }, { amount: 99 });
    expect(updated!.amount).toBe(99);
    expect(await t.one(pool, { workspaceId: "b", id: row.id })).toBeNull();
    expect(await t.remove(pool, { id: row.id })).toBe(1);
  });
});

describe("audit and routing", () => {
  test("audit records are per workspace", async () => {
    const pool = await testDb([manifest]);
    const db = toDb(pool);
    await audit(pool, ctx, { module: "sales", entity: "order", entityId: "1", ref: "SO-1", action: "create" });
    await audit(pool, otherCtx, { module: "sales", entity: "order", entityId: "1", ref: "SO-1", action: "create" });
    const events = await listAudit(db, ctx);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor: "asha@acme.test", ref: "SO-1", action: "create" });
  });

  test("permissions accept wildcards", () => {
    expect(can(["quotations.*"], "quotations.manage")).toBe(true);
    expect(can(["quotations.view"], "quotations.manage")).toBe(false);
    expect(can("*", "anything")).toBe(true);
  });

  test("the handler checks permissions, JSON and validation", async () => {
    const pool = await testDb([manifest]);
    let permissions: string[] | "*" = ["core.audit"];
    const handle = createHandler({
      basePath: "/api/erp",
      getContext: () => ({ ...ctx, permissions }),
      groups: [
        coreRoutes(pool),
        {
          prefix: "demo",
          routes: [route.post("echo/:id", null, (_c, { params, body }) => ({ id: params.id, ...z.object({ n: z.number() }).parse(body) }))],
        },
      ],
    });
    const call = (method: string, path: string, body?: unknown) =>
      handle(
        new Request(`http://x/api/erp/${path}`, {
          method,
          headers: body === undefined ? {} : { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
    expect((await call("GET", "core/audit")).status).toBe(200);
    expect((await call("GET", "core/number-formats")).status).toBe(403);
    permissions = "*";
    expect((await call("PUT", "core/number-formats/po", { pattern: "PO-{seq:3}" })).status).toBe(200);
    expect(await (await call("POST", "demo/echo/7", { n: 1 })).json()).toEqual({ id: "7", n: 1 });
    const bad = await call("POST", "demo/echo/7", { n: "x" });
    expect(bad.status).toBe(400);
    expect((await call("GET", "demo/echo/7")).status).toBe(405);
    expect((await call("GET", "nope")).status).toBe(404);
  });

  test("modules are ordered by their dependencies", () => {
    const order = orderModules([
      { name: "b", dependsOn: ["a"], migrations: [] },
      { name: "a", dependsOn: ["core"], migrations: [] },
      { name: "core", migrations: [] },
    ]).map((m) => m.name);
    expect(order).toEqual(["core", "a", "b"]);
    expect(() => orderModules([{ name: "b", dependsOn: ["a"], migrations: [] }])).toThrow(/needs "a"/);
  });

  test("today follows the context's time zone", () => {
    const late = new Date("2026-12-18T20:00:00Z");
    expect(today({ timeZone: "Asia/Kolkata" }, late)).toBe("2026-12-19");
    expect(today({}, late)).toBe("2026-12-18");
  });
});
