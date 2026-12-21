import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createCustomers, manifest as customers } from "@erp/customers";
import { createImportExport, manifest, parseCsv, parseDate, type Target } from "@erp/import-export";
import { ctx, rejects, testDb } from "../../../test/db";

describe("import-export", () => {
  let pool: Pool;
  let io: ReturnType<typeof createImportExport>;
  let cust: ReturnType<typeof createCustomers>;

  beforeEach(async () => {
    pool = await testDb([core, customers, manifest]);
    cust = createCustomers({ db: pool });
    const target: Target = {
      key: "customers",
      label: "Customers",
      permission: "customers.manage",
      fields: [
        { key: "name", label: "Name", required: true, example: "Meera Interiors" },
        { key: "state", label: "State", example: "Tamil Nadu" },
        { key: "email", label: "Email", type: "email" },
        { key: "paymentTermsDays", label: "Days to pay", type: "int", example: "30" },
      ],
      create: (q, c, row) => cust.withTx(q).create(c, row as never),
      rows: async (c) => (await cust.list(c)).map((x) => ({ ...x })),
    };
    io = createImportExport({ db: pool, targets: [target] });
  });

  it("parses CSV the way spreadsheets write it", () => {
    expect(parseCsv('\uFEFFName;Note\r\n"Meera; Co";"said ""hi"""\n\n# a hint\nRavi;\n')).toEqual([
      { line: 1, cells: ["Name", "Note"] },
      { line: 2, cells: ["Meera; Co", 'said "hi"'] },
      { line: 5, cells: ["Ravi", ""] },
    ]);
    expect(() => parseCsv('a,"b\n')).toThrow(/never closed/);
    expect(parseDate("05-03-2026")).toBe("2026-03-05");
    expect(parseDate("5 Mar 26")).toBe("2026-03-05");
    expect(parseDate("31-02-2026")).toBeUndefined();
  });

  it("checks a file without saving, listing problems by row and column", async () => {
    const csv = "Name *,State,Email,Days to pay\nMeera Interiors,Tamil Nadu,meera@example.com,30\n,Kerala,,\nRavi Traders,Karnataka,not-mail,1.5\n";
    const r = await io.import(ctx, "customers", { csv });
    expect(r).toMatchObject({ ok: false, applied: false, rows: 3, saved: 0 });
    expect(r.errors).toEqual([
      { line: 3, column: "Name", message: "Name is required" },
      { line: 4, column: "Email", message: "“not-mail” isn't an email" },
      { line: 4, column: "Days to pay", message: "“1.5” must be a whole number" },
    ]);
    expect(await cust.list(ctx)).toEqual([]);
  });

  it("uses the module's own rules, and saves all or nothing", async () => {
    const long = "x".repeat(250);
    const bad = await io.import(ctx, "customers", { csv: `Name,Email\nGood one,good@example.com\n${long},\n`, dryRun: false });
    // The import itself has no length rule: the customers module refuses the name.
    expect(bad.errors).toEqual([{ line: 3, column: "Name", message: "Use 200 characters or fewer." }]);
    expect(await cust.list(ctx)).toEqual([]);
    const dry = await io.import(ctx, "customers", { csv: "name,email\nGood one,good@example.com\n" });
    expect(dry).toMatchObject({ ok: true, applied: false, wouldSave: 1, message: "All 1 rows look right. Import again to save them." });
    const real = await io.import(ctx, "customers", { csv: "Name,Email\nGood one,good@example.com\n", fileName: "customers.csv", dryRun: false });
    expect(real).toMatchObject({ applied: true, saved: 1, message: "Saved 1 customers." });
    expect((await io.history(ctx))[0]).toMatchObject({ target: "customers", rows: 1, saved: 1, fileName: "customers.csv", by: ctx.actor });
  });

  it("refuses unknown and missing columns, and people without permission", async () => {
    await rejects(io.import(ctx, "customers", { csv: "Name,Shoe size\nA,9\n" }), /aren't part of customers: Shoe size/);
    await rejects(io.import(ctx, "customers", { csv: "State\nKerala\n" }), /needs these columns: Name/);
    await rejects(io.import({ ...ctx, permissions: ["customers.view"] } as never, "customers", { csv: "Name\nA\n" }), /permission to import customers/);
    await rejects(io.import(ctx, "nope", { csv: "a" }), /not found/);
  });

  it("exports with formulas defused, and the template imports as it is", async () => {
    await cust.create(ctx, { name: "=HYPERLINK(\"x\")", state: "Kerala" });
    const { csv } = await io.export(ctx, "customers");
    expect(csv.startsWith("\uFEFFName,State,Email,Days to pay\r\n")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")",Kerala`);
    const template = io.template(ctx, "customers");
    expect(template.split("\r\n")[1]).toMatch(/^# Required/);
    expect(await io.import(ctx, "customers", { csv: template })).toMatchObject({ ok: true, wouldSave: 1 });
  });
});
