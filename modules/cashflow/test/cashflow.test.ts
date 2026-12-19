import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test } from "vitest";
import { migrate } from "../migrate.mjs";
import { distribute } from "../src/calc";
import { csvToEntries, entriesToCsv, parseCsv } from "../src/csv";
import { addMonths, monthPeriod, occurrences, weeksOf, yearStart } from "../src/dates";
import { createCashflow, createCashflowHandler, type Cashflow, type IncomeProvider, type Pool } from "../src/server";
import type { Report, View } from "../src/types";

const TODAY = "2026-03-11"; // a Wednesday
let pool: Pool;
let cashflow: Cashflow;

beforeEach(async () => {
  const db = new PGlite();
  pool = {
    query: (text, params) => db.query(text, params as any[]),
    connect: async () => ({ query: (text, params) => db.query(text, params as any[]), release() {} }),
  };
  await migrate(pool);
  cashflow = createCashflow({ pool });
  await cashflow.createClient("t", { id: "a", name: "Acme" });
  await cashflow.createClient("t", { id: "b", name: "Bolt" });
  await cashflow.updateSettings("a", { openingBalance: 1000, openingDate: "2026-01-01" });
});

const report = (view: View = "week", month = "2026-03", ws = "a") => cashflow.report(ws, { view, month, today: TODAY });
const find = (r: Pick<Report, "categories">, name: string) =>
  r.categories.flatMap((c) => c.items).find((i) => i.name === name)!;
const idOf = async (name: string, ws = "a") => find(await report("week", "2026-03", ws), name).id;
const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

describe("dates", () => {
  test("weeks cover a month exactly, for every week start", () => {
    for (let month = "2023-01"; month < "2029-01"; month = addMonths(month, 1)) {
      for (let start = 0; start < 7; start++) {
        const weeks = weeksOf(month, start);
        expect(weeks[0]!.from).toBe(monthPeriod(month).from);
        expect(weeks.at(-1)!.to).toBe(monthPeriod(month).to);
        for (let i = 1; i < weeks.length; i++) {
          expect(new Date(weeks[i]!.from).getUTCDay()).toBe(start);
          expect(Date.parse(weeks[i]!.from) - Date.parse(weeks[i - 1]!.to)).toBe(86_400_000);
        }
      }
    }
  });
  test("financial years", () => {
    expect(yearStart("2026-03", 4)).toBe("2025-04");
    expect(yearStart("2026-04", 4)).toBe("2026-04");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });
  test("distribute never loses a cent", () => {
    expect(distribute(100, [1, 1, 1]).reduce((a, b) => a + b)).toBe(100);
  });
});

describe("plans", () => {
  test("a month's plan spreads over its weeks and both views agree", async () => {
    const rent = find(await report(), "Rent").id;
    await cashflow.setPlan("a", { itemId: rent, view: "month", start: "2026-03-01", amount: 1000.01 });
    expect(sum(find(await report(), "Rent").planned)).toBe(1000.01);
    expect(find(await report("month"), "Rent").planned[2]).toBe(1000.01);
  });

  test("editing a week changes the month, and editing the month keeps the weekly shape", async () => {
    const rent = find(await report(), "Rent").id;
    await cashflow.setPlan("a", { itemId: rent, view: "week", start: "2026-03-02", amount: 300 });
    await cashflow.setPlan("a", { itemId: rent, view: "week", start: "2026-03-09", amount: 100 });
    expect(find(await report("month"), "Rent").planned[2]).toBe(400);
    await cashflow.setPlan("a", { itemId: rent, view: "month", start: "2026-03-01", amount: 800 });
    expect(find(await report(), "Rent").planned).toEqual([0, 600, 200, 0, 0, 0]);
  });

  test("plans survive a change of week start", async () => {
    const rent = find(await report(), "Rent").id;
    await cashflow.setPlan("a", { itemId: rent, view: "month", start: "2026-03-01", amount: 999 });
    await cashflow.updateSettings("a", { weekStart: 0 });
    expect(sum(find(await report(), "Rent").planned)).toBe(999);
  });

  test("copying fills only items without a plan, and keeps totals in shorter months", async () => {
    const r = await report();
    const rent = find(r, "Rent").id;
    const travel = find(r, "Travel").id;
    await cashflow.setPlan("a", { itemId: rent, view: "month", start: "2026-01-01", amount: 310 });
    await cashflow.setPlan("a", { itemId: travel, view: "month", start: "2026-01-01", amount: 50 });
    await cashflow.setPlan("a", { itemId: travel, view: "month", start: "2026-02-01", amount: 70 });
    expect(await cashflow.copyPlan("a", "2026-01", ["2026-02"])).toEqual({ copied: 1 });
    const year = await report("month");
    expect(find(year, "Rent").planned[1]).toBe(310);
    expect(find(year, "Travel").planned[1]).toBe(70);
  });

  test("rejects a date that does not start a period", async () => {
    const rent = find(await report(), "Rent").id;
    await expect(
      cashflow.setPlan("a", { itemId: rent, view: "week", start: "2026-03-03", amount: 1 }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("balances", () => {
  test("finished periods are actual, later ones assume the plan", async () => {
    const r = await report();
    const [sales, rent] = [find(r, "Sales").id, find(r, "Rent").id];
    const entry = (itemId: string, date: string, amount: number) =>
      cashflow.addEntry("a", { itemId, date, amount, note: "" });
    await entry(sales, "2025-12-31", 9999); // before the opening date: ignored
    await entry(sales, "2026-02-10", 500);
    await entry(rent, "2026-03-03", 200);
    await entry(rent, "2026-03-10", 50); // this week, 50 of a planned 80
    await cashflow.setPlan("a", { itemId: rent, view: "week", start: "2026-03-02", amount: 900 }); // past plan: ignored
    await cashflow.setPlan("a", { itemId: rent, view: "week", start: "2026-03-09", amount: 80 });
    await cashflow.setPlan("a", { itemId: sales, view: "week", start: "2026-03-16", amount: 400 });

    const weeks = await report();
    expect(weeks.balanceToday).toBe(1250);
    expect(weeks.closing.map((c) => c!.amount)).toEqual([1500, 1300, 1220, 1620, 1620, 1620]);
    expect(weeks.closing.map((c) => c!.projected)).toEqual([false, false, true, true, true, true]);

    const months = await report("month");
    expect(months.closing.slice(0, 4).map((c) => c!.amount)).toEqual([1000, 1500, 1620, 1620]);
    // Looking only at a later month carries the same projection forward.
    expect((await report("week", "2026-05")).closing[0]).toEqual({ amount: 1620, projected: true });
    expect((await report("week", "2025-12")).closing[0]).toBeNull();
  });
});

describe("income from a host app", () => {
  const invoice = { source: "invoice", externalId: "INV-1", date: "2026-03-04", amount: 1200 };

  test("counts as income once, updates in place, and voids", async () => {
    await cashflow.recordIncome("a", [invoice]);
    await cashflow.recordIncome("a", [{ ...invoice, amount: 1500 }]);
    expect(find(await report(), "Invoices").actual).toEqual([0, 1500, 0, 0, 0, 0]);
    expect((await report()).balanceToday).toBe(2500);
    await cashflow.recordIncome("a", [{ ...invoice, status: "void" }]);
    expect((await report()).balanceToday).toBe(1000);
  });

  test("an invoice and its payment are not both counted", async () => {
    await cashflow.recordIncome("a", [invoice]);
    await cashflow.recordIncome("a", [{ ...invoice, source: "payment", externalId: "PAY-1" }]);
    expect((await report()).balanceToday).toBe(2200);
    await cashflow.updateSource("a", "invoice", { counted: false });
    await cashflow.updateSource("a", "payment", { counted: true });
    expect((await report()).balanceToday).toBe(2200);
  });

  test("a batch in the wrong currency is refused whole", async () => {
    await expect(
      cashflow.recordIncome("a", [invoice, { ...invoice, externalId: "INV-2", currency: "EUR" }]),
    ).rejects.toMatchObject({ status: 422 });
    expect((await report()).balanceToday).toBe(1000);
  });

  test("moving a source to another item keeps later updates there", async () => {
    await cashflow.recordIncome("a", [invoice]);
    await cashflow.updateSource("a", "invoice", { itemId: find(await report(), "Sales").id });
    await cashflow.recordIncome("a", [{ ...invoice, externalId: "INV-2" }]);
    expect(sum(find(await report(), "Sales").actual)).toBe(2400);
  });

  test("pulling from a provider mirrors it", async () => {
    let rows = [{ externalId: "1", date: "2026-03-04", amount: 10 }, { externalId: "2", date: "2026-03-05", amount: 20 }];
    const provider: IncomeProvider = { source: "order", list: async () => rows };
    cashflow = createCashflow({ pool, incomeProviders: [provider] });
    expect(await cashflow.syncIncome("a")).toEqual({ saved: 2, removed: 0 });
    rows = rows.slice(1);
    expect(await cashflow.syncIncome("a")).toEqual({ saved: 1, removed: 1 });
    expect(sum(find(await report(), "Orders").actual)).toBe(20);
  });
});

describe("items and categories", () => {
  test("a removed item keeps its history", async () => {
    const r = await report();
    const rent = find(r, "Rent");
    await cashflow.addEntry("a", { itemId: rent.id, date: "2026-03-03", amount: 5, note: "" });
    await cashflow.removeItem("a", rent.id);
    expect(find(await report(), "Rent").archived).toBe(true);
    expect(find(await report("week", "2026-04"), "Rent")).toBeUndefined();
  });

  test("workspaces cannot touch each other", async () => {
    const rent = find(await report(), "Rent").id;
    await report("week", "2026-03", "b");
    await expect(cashflow.addEntry("b", { itemId: rent, date: TODAY, amount: 1, note: "" })).rejects.toMatchObject({ status: 404 });
    await expect(cashflow.setPlan("b", { itemId: rent, view: "month", start: "2026-03-01", amount: 1 })).rejects.toMatchObject({ status: 404 });
    await expect(cashflow.updateItem("b", rent, { name: "x" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("repeating plans", () => {
  test("month ends do not drift", () => {
    expect(occurrences("2026-01-31", "2026-05-30", 1, "month")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(occurrences("2026-01-01", "2026-01-31", 2, "week")).toEqual(["2026-01-01", "2026-01-15", "2026-01-29"]);
  });
  test("replaces the plan between its dates only", async () => {
    const itemId = find(await report(), "Rent").id;
    await cashflow.setPlan("a", { itemId, view: "month", start: "2026-02-01", amount: 999 });
    await cashflow.setPlan("a", { itemId, view: "month", start: "2026-12-01", amount: 5 });
    await cashflow.repeatPlan("a", { itemId, amount: 100, from: "2026-02-01", to: "2026-08-31", every: 3, unit: "month" });
    expect(find(await report("month"), "Rent").planned).toEqual([0, 100, 0, 0, 100, 0, 0, 100, 0, 0, 0, 5]);
  });
});

describe("outlook", () => {
  test("finds the first week below the minimum and the lowest one, whatever is on screen", async () => {
    const itemId = find(await report(), "Rent").id;
    expect((await report()).outlook).toMatchObject({ firstBelow: null, lowest: { amount: 1000 } });
    await cashflow.setPlan("a", { itemId, view: "week", start: "2026-04-06", amount: 700 });
    await cashflow.setPlan("a", { itemId, view: "week", start: "2026-06-01", amount: 500 });
    expect((await report()).outlook.firstBelow).toEqual({ from: "2026-06-01", to: "2026-06-07", amount: -200 });
    await cashflow.updateSettings("a", { minimumBalance: 400 });
    const { outlook } = await report("month", "2025-03");
    expect(outlook.firstBelow).toMatchObject({ from: "2026-04-06", amount: 300 });
    expect(outlook.lowest).toMatchObject({ from: "2026-06-01", amount: -200 });
  });
  test("removing an item drops its future plans", async () => {
    const itemId = find(await report(), "Rent").id;
    const next = addMonths(new Date().toISOString().slice(0, 7), 2);
    await cashflow.setPlan("a", { itemId, view: "month", start: `${next}-01`, amount: 100 });
    await cashflow.removeItem("a", itemId);
    expect(find(await report("month", next), "Rent")).toBeUndefined();
  });
});

describe("entries", () => {
  test("search, totals and editing", async () => {
    const r = await report();
    const [sales, rent] = [find(r, "Sales").id, find(r, "Rent").id];
    const { id } = await cashflow.addEntry("a", { itemId: rent, date: "2026-03-03", amount: 50, note: "100% Office_A" });
    await cashflow.addEntry("a", { itemId: sales, date: "2026-03-04", amount: 80, note: "" });
    expect(await cashflow.searchEntries("a", { limit: 1 })).toMatchObject({ count: 2, income: 80, expense: 50, entries: [{ amount: 80 }] });
    expect((await cashflow.searchEntries("a", { limit: 9, text: "office_a" })).count).toBe(1);
    expect((await cashflow.searchEntries("a", { limit: 9, text: "SALES" })).count).toBe(1);
    expect((await cashflow.searchEntries("a", { limit: 9, to: "2026-03-03" })).count).toBe(1);
    expect((await cashflow.searchEntries("b", { limit: 9 })).count).toBe(0);
    await cashflow.updateEntry("a", id, { itemId: rent, date: "2026-03-10", amount: 60, note: "x" });
    expect(find(await report(), "Rent").actual).toEqual([0, 0, 60, 0, 0, 0]);
    await expect(cashflow.updateEntry("b", id, { itemId: rent, date: "2026-03-10", amount: 1, note: "" })).rejects.toMatchObject({ status: 404 });
  });
  test("entries from the host app cannot be edited", async () => {
    await cashflow.recordIncome("a", [{ source: "invoice", externalId: "1", date: "2026-03-04", amount: 10 }]);
    const entry = (await cashflow.searchEntries("a", { limit: 9 })).entries[0]!;
    await expect(cashflow.updateEntry("a", entry.id, { ...entry, amount: 1 })).rejects.toMatchObject({ status: 409 });
  });
  test("importing the same file twice adds nothing, but repeats inside a file count", async () => {
    const itemId = find(await report(), "Travel").id;
    const row = { itemId, date: "2026-03-04", amount: 2.5, note: "Bus" };
    expect(await cashflow.importEntries("a", [row, row])).toEqual({ added: 2, skipped: 0 });
    expect(await cashflow.importEntries("a", [row, row, { ...row, note: "Train" }])).toEqual({ added: 1, skipped: 2 });
  });
});

describe("moving plans", () => {
  const week = (start: string) => ({ view: "week" as const, start });
  const monthRef = (start: string) => ({ view: "month" as const, start });

  test("part of a week to a later week, adding to what is there", async () => {
    const itemId = find(await report(), "Rent").id;
    await cashflow.setPlan("a", { itemId, ...week("2026-03-09"), amount: 100 });
    await cashflow.setPlan("a", { itemId, ...week("2026-03-23"), amount: 10 });
    await cashflow.movePlans("a", { from: week("2026-03-09"), to: week("2026-03-23"), items: [{ itemId, amount: 60 }] });
    expect(find(await report(), "Rent").planned).toEqual([0, 0, 40, 0, 70, 0]);
  });

  test("a whole month to another keeps the days and the total", async () => {
    const itemId = find(await report(), "Rent").id;
    await cashflow.repeatPlan("a", { itemId, amount: 33.33, from: "2026-03-03", to: "2026-03-31", every: 1, unit: "week" });
    await cashflow.movePlans("a", { from: monthRef("2026-03-01"), to: monthRef("2026-04-01"), items: [{ itemId, amount: 166.65 }] });
    expect(sum(find(await report(), "Rent").planned)).toBe(0);
    const [latest] = await cashflow.listPlanVersions("a", itemId);
    expect(latest!.dates).toEqual({ "2026-04-03": 33.33, "2026-04-10": 33.33, "2026-04-17": 33.33, "2026-04-24": 33.33, "2026-04-30": 33.33 });
  });

  test("refuses to go back in time or move more than is planned, changing nothing", async () => {
    const r = await report();
    const [rent, travel] = [find(r, "Rent").id, find(r, "Travel").id];
    await cashflow.setPlan("a", { itemId: rent, ...week("2026-03-09"), amount: 100 });
    const items = [{ itemId: rent, amount: 100 }];
    await expect(cashflow.movePlans("a", { from: week("2026-03-09"), to: week("2026-03-02"), items })).rejects.toMatchObject({ status: 400 });
    await expect(cashflow.movePlans("a", { from: week("2026-03-09"), to: monthRef("2026-03-01"), items })).rejects.toMatchObject({ status: 400 });
    const events = (await cashflow.listAudit("a", { limit: 99 })).events.length;
    await expect(
      cashflow.movePlans("a", { from: week("2026-03-09"), to: week("2026-03-16"), items: [...items, { itemId: travel, amount: 1 }] }),
    ).rejects.toMatchObject({ status: 409 });
    expect(find(await report(), "Rent").planned[2]).toBe(100);
    expect((await cashflow.listAudit("a", { limit: 99 })).events).toHaveLength(events);
  });
});

describe("history", () => {
  test("every plan change is a version that can be restored", async () => {
    const itemId = find(await report(), "Rent").id;
    const set = (amount: number) => cashflow.setPlan("a", { itemId, view: "week", start: "2026-03-09", amount }, "asha@example.com");
    await set(100);
    await set(100); // no change, no version
    await set(250);
    await cashflow.movePlans("a", { from: { view: "week", start: "2026-03-09" }, to: { view: "month", start: "2026-04-01" }, items: [{ itemId, amount: 250 }], reason: "Landlord agreed" });
    await cashflow.restorePlan("a", itemId, 1);
    const versions = await cashflow.listPlanVersions("a", itemId);
    expect(versions.map((v) => [v.version, v.event.action, v.months])).toEqual([
      [4, "plan.restore", { "2026-03": 100 }],
      [3, "plan.move", { "2026-04": 250 }],
      [2, "plan.set", { "2026-03": 250 }],
      [1, "plan.set", { "2026-03": 100 }],
    ]);
    expect(versions[2]!.event).toMatchObject({ actor: "asha@example.com", details: { item: "Rent", before: 100, after: 250 } });
    expect(versions[1]!.event.details).toMatchObject({ amount: 250, reason: "Landlord agreed" });
    expect(find(await report(), "Rent").planned[2]).toBe(100);
  });

  test("copying and repeating are versioned per item", async () => {
    const itemId = find(await report(), "Rent").id;
    await cashflow.repeatPlan("a", { itemId, amount: 5, from: "2026-03-01", to: "2026-03-31", every: 1, unit: "month" });
    await cashflow.copyPlan("a", "2026-03", ["2026-04", "2026-05"]);
    const [copied, repeated] = await cashflow.listPlanVersions("a", itemId);
    expect(copied!.event).toMatchObject({ action: "plan.copy", details: { from: "2026-03", to: ["2026-04", "2026-05"] } });
    expect(repeated!.event).toMatchObject({ action: "plan.repeat" });
  });

  test("other changes are logged with before and after, and can be read in pages", async () => {
    const itemId = find(await report(), "Travel").id;
    const { id } = await cashflow.addEntry("a", { itemId, date: "2026-03-04", amount: 5, note: "Bus" });
    await cashflow.updateEntry("a", id, { itemId, date: "2026-03-04", amount: 6, note: "Bus" });
    await cashflow.removeEntry("a", id);
    await cashflow.updateItem("a", itemId, { name: "Trips" });
    await cashflow.removeItem("a", itemId);
    const { events } = await cashflow.listAudit("a", { limit: 99 });
    expect(events.map((e) => e.action)).toEqual(["item.remove", "item.rename", "entry.delete", "entry.update", "entry.add", "settings.update", "client.add"]);
    expect(events[3]!.details).toMatchObject({ before: { amount: 5 }, after: { amount: 6 } });
    const page = await cashflow.listAudit("a", { limit: 2, group: "entry" });
    expect(page).toMatchObject({ more: true, events: [{ action: "entry.delete" }, { action: "entry.update" }] });
    expect(await cashflow.listAudit("a", { limit: 2, group: "entry", before: page.events[1]!.id })).toMatchObject({ more: false, events: [{ action: "entry.add" }] });
  });

  test("repeated income is logged only when something changed", async () => {
    const invoice = { source: "invoice", externalId: "1", date: "2026-03-04", amount: 10 };
    await cashflow.recordIncome("a", [invoice]);
    await cashflow.recordIncome("a", [invoice]);
    await cashflow.recordIncome("a", [{ ...invoice, amount: 12 }]);
    const { events } = await cashflow.listAudit("a", { limit: 9, group: "income" });
    expect(events.map((e) => e.details)).toMatchObject([{ updated: 1, records: [{ before: 10, after: 12 }] }, { added: 1 }]);
  });

  test("history stays inside its workspace", async () => {
    const itemId = find(await report(), "Rent").id;
    await cashflow.setPlan("a", { itemId, view: "month", start: "2026-03-01", amount: 9 });
    await cashflow.open("b");
    expect((await cashflow.listAudit("b", { limit: 9 })).events.map((e) => e.action)).toEqual(["client.add"]);
    expect(await cashflow.listPlanVersions("b", itemId)).toEqual([]);
    await expect(cashflow.restorePlan("b", itemId, 1)).rejects.toMatchObject({ status: 404 });
  });

  test("plans made before history existed become version 1", async () => {
    const itemId = find(await report(), "Rent").id;
    await cashflow.setPlan("a", { itemId, view: "week", start: "2026-03-09", amount: 100 });
    await pool.query("drop table cf_plan_versions");
    await pool.query("drop table cf_audit");
    await pool.query("delete from cf_migrations where name = '003_history.sql'");
    expect(await migrate(pool)).toEqual(["003_history.sql"]);
    expect(await cashflow.listPlanVersions("a", itemId)).toMatchObject([{ version: 1, event: { action: "plan.start" }, dates: { "2026-03-09": 100 } }]);
  });
});

describe("CSV", () => {
  const items = [{ id: "r", name: "Rent", category: "Fixed", kind: "expense" as const }, { id: "s", name: "Sales", category: "Income", kind: "income" as const }];
  const entry = { id: "1", itemId: "r", date: "2026-03-04", amount: 1200.5, note: '=SUM(1), "quoted"\nline', source: null, counted: true };
  test("an exported file imports unchanged", () => {
    const csv = entriesToCsv([entry], items);
    expect(csv).toContain("'=SUM"); // spreadsheets must not run notes as formulas
    expect(csvToEntries(csv, items, { dayFirst: true, fallbackItemId: "" })).toEqual({
      entries: [{ itemId: "r", date: entry.date, amount: entry.amount, note: entry.note }],
      problems: [],
    });
  });
  test("reads bank-style files", () => {
    const csv = "\ufeffTransaction Date;Description;Amount\n03/04/2026;Shop;\"1,250.00\"\n31/02/2026;Bad;5\n";
    const dayFirst = csvToEntries(csv, items, { dayFirst: true, fallbackItemId: "r" });
    expect(dayFirst.entries).toEqual([{ itemId: "r", date: "2026-04-03", amount: 1250, note: "Shop" }]);
    expect(dayFirst.problems).toHaveLength(1);
    expect(csvToEntries(csv, items, { dayFirst: false, fallbackItemId: "r" }).entries[0]!.date).toBe("2026-03-04");
  });
  test("explains what is wrong", () => {
    expect(csvToEntries("a,b\n1,2", items, { dayFirst: true, fallbackItemId: "" }).problems[0]).toContain("Date");
    expect(csvToEntries("Date,Item,Amount\n2026-01-01,Nope,5", items, { dayFirst: true, fallbackItemId: "" }).problems[0]).toContain("Nope");
    expect(parseCsv('a,"b,c"\r\n\r\nd,e')).toEqual([["a", "b,c"], ["d", "e"]]);
  });
});

describe("HTTP handler", () => {
  const make = (context: { tenantId: string; readOnly?: boolean; clientIds?: string[] } | null) =>
    createCashflowHandler({
      cashflow,
      basePath: "/api/cashflow",
      getContext: () => context,
      getIngestContext: (r) => (r.headers.get("authorization") === "Bearer key" ? { tenantId: "t" } : null),
    });
  const send = (method: string, path: string, body?: unknown, headers = {}) =>
    new Request(`http://x/api/cashflow/${path === "income" || path.startsWith("clients") ? path : `clients/a/${path}`}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "content-type": "application/json", ...headers },
    });
  const reportPath = `report?view=week&month=2026-03&today=${TODAY}`;

  test("refuses strangers and read-only writes", async () => {
    expect((await make(null)(send("GET", reportPath))).status).toBe(401);
    const viewer = make({ tenantId: "t", readOnly: true });
    expect((await viewer(send("GET", reportPath))).status).toBe(200);
    expect((await viewer(send("POST", "categories", { name: "X", kind: "income" }))).status).toBe(403);
  });

  test("income needs the key, not a session", async () => {
    const records = [{ source: "invoice", externalId: "1", date: TODAY, amount: 10 }];
    const handler = make({ tenantId: "t" });
    expect((await handler(send("POST", "income", { clientId: "a", records }))).status).toBe(401);
    const ok = await handler(send("POST", "income", { clientId: "a", records }, { authorization: "Bearer key" }));
    expect(await ok.json()).toEqual({ saved: 1, removed: 0 });
  });

  test("validates input", async () => {
    const handler = make({ tenantId: "t" });
    expect((await handler(send("GET", `report?view=week&month=2026-13&today=${TODAY}`))).status).toBe(400);
    expect((await handler(send("POST", "categories", { name: " ", kind: "income" }))).status).toBe(400);
    expect((await handler(send("POST", "sync", {}, { "content-type": "text/plain" }))).status).toBe(415);
    expect((await handler(send("DELETE", "items/nope"))).status).toBe(400);
  });

  test("keeps companies and clients apart", async () => {
    const other = make({ tenantId: "other" });
    expect((await other(send("GET", reportPath))).status).toBe(404);
    const limited = make({ tenantId: "t", clientIds: ["b"] });
    expect((await limited(send("GET", reportPath))).status).toBe(404);
    const list = await (await limited(send("GET", `clients?today=${TODAY}`))).json();
    expect(list.clients.map((c: { id: string }) => c.id)).toEqual(["b"]);
    expect((await limited(send("POST", "clients", { name: "New" }))).status).toBe(403);
    const ingest = await make(null)(send("POST", "income", { clientId: "nope", records: [{ source: "invoice", externalId: "1", date: TODAY, amount: 10 }] }, { authorization: "Bearer key" }));
    expect(ingest.status).toBe(404);
  });

  test("adds and renames clients", async () => {
    const handler = make({ tenantId: "t" });
    const created = await (await handler(send("POST", "clients", { name: "Cobalt Ltd" }))).json();
    expect((await handler(send("PATCH", `clients/${created.id}`, { name: "Cobalt Limited", archived: true }))).status).toBe(200);
    const all = await (await handler(send("GET", `clients?today=${TODAY}&archived=include`))).json();
    expect(all.clients.find((c: { id: string }) => c.id === created.id)).toMatchObject({ name: "Cobalt Limited", archived: true });
    const current = await (await handler(send("GET", `clients?today=${TODAY}`))).json();
    expect(current.clients.map((c: { name: string }) => c.name)).toEqual(["Acme", "Bolt"]);
  });
});

describe("clients", () => {
  test("lists clients with figures, worked out in batches", async () => {
    for (let i = 0; i < 5; i++) await cashflow.createClient("t", { name: `Client ${i}` });
    await cashflow.createClient("elsewhere", { name: "Not ours" });
    const first = await cashflow.listClients("t", { today: TODAY, batch: 3 });
    expect(first.clients).toHaveLength(7);
    expect(first.pending).toBe(4);
    expect(first.clients.filter((c) => c.figures)).toHaveLength(3);
    let list = first;
    while (list.pending) list = await cashflow.listClients("t", { today: TODAY, batch: 3 });
    expect(list.clients.find((c) => c.id === "a")!.figures).toMatchObject({ balanceToday: 1000, status: "ok" });
    // A change makes only that client's figures stale.
    await cashflow.addEntry("a", { itemId: await idOf("Sales"), date: TODAY, amount: 50, note: "" });
    const after = await cashflow.listClients("t", { today: TODAY, batch: 0 });
    expect(after.pending).toBe(1);
    expect((await cashflow.listClients("t", { today: TODAY })).clients.find((c) => c.id === "a")!.figures!.balanceToday).toBe(1050);
    // A new day refreshes everyone.
    expect((await cashflow.listClients("t", { today: "2026-03-12", batch: 0 })).pending).toBe(7);
  });

  test("flags clients that need attention", async () => {
    const rent = await idOf("Rent");
    await cashflow.addCommitment("a", { itemId: rent, reference: "PO 1", party: "", amount: 10, date: "2026-03-02", note: "" });
    await cashflow.updateSettings("b", { openingBalance: 100, openingDate: "2026-01-01" });
    await cashflow.setPlan("b", { itemId: await idOf("Rent", "b"), view: "week", start: "2026-04-13", amount: 500 });
    await cashflow.createClient("t", { id: "c", name: "Calm" });
    const { clients } = await cashflow.listClients("t", { today: TODAY });
    const status = Object.fromEntries(clients.map((c) => [c.id, c.figures!.status]));
    expect(status).toEqual({ a: "attention", b: "watch", c: "ok" });
    expect(clients.find((c) => c.id === "a")!.figures!.overdue).toEqual({ count: 1, amount: 10 });
  });

  test("refuses a client id that is taken", async () => {
    await expect(cashflow.createClient("t", { id: "a", name: "Again" })).rejects.toMatchObject({ status: 409 });
    await expect(cashflow.report("missing", { view: "week", month: "2026-03", today: TODAY })).rejects.toMatchObject({ status: 404 });
  });
});

describe("commitments", () => {
  const add = async (reference: string, amount: number, date: string, item = "Rent") =>
    (await cashflow.addCommitment("a", { itemId: await idOf(item), reference, party: "Landlord", amount, date, note: "" })).id;

  test("count in the plan at their due date and follow pushes", async () => {
    const id = await add("PO 123", 300, "2026-03-11");
    let rent = find(await report(), "Rent");
    expect(rent.planned).toEqual([0, 0, 300, 0, 0, 0]);
    expect(rent.committed).toEqual([0, 0, 300, 0, 0, 0]);
    await cashflow.rescheduleCommitment("a", id, { date: "2026-03-18", reason: "Supplier asked" });
    rent = find(await report(), "Rent");
    expect(rent.planned).toEqual([0, 0, 0, 300, 0, 0]);
    const [c] = await cashflow.listCommitments("a", { from: "2026-03-01", to: "2026-03-31" });
    expect(c).toMatchObject({ originalDate: "2026-03-11", dueDate: "2026-03-18", moves: 1, paid: 0 });
    const history = await cashflow.commitmentHistory("a", id);
    expect(history.moves).toMatchObject([{ from: "2026-03-11", to: "2026-03-18", reason: "Supplier asked" }]);
  });

  test("are paid with linked entries, and count once in the projection", async () => {
    const id = await add("PO 7", 300, "2026-03-11");
    const before = await report();
    await cashflow.payCommitment("a", id, { date: "2026-03-12", amount: 100, note: "" });
    const after = await report();
    // Paid or not, 300 leaves this week.
    expect(after.closing[2]!.amount).toBe(before.closing[2]!.amount);
    expect(find(after, "Rent").actual[2]).toBe(100);
    await cashflow.payCommitment("a", id, { date: "2026-03-20", amount: 200, note: "" });
    const [c] = await cashflow.listCommitments("a", { from: "2026-03-01", to: "2026-03-31" });
    expect(c).toMatchObject({ paid: 300, paidDate: "2026-03-20" });
    await expect(cashflow.rescheduleCommitment("a", id, { date: "2026-04-01", reason: "" })).rejects.toMatchObject({ status: 409 });
  });

  test("still count when overdue, and stop when cancelled", async () => {
    const id = await add("PO 9", 400, "2026-03-02");
    const r = await report();
    // Overdue from week 1, so it is expected in the current week instead.
    expect(r.closing[2]!.amount).toBe(600);
    await cashflow.setCommitmentCancelled("a", id, { cancelled: true, reason: "Order dropped" });
    expect((await report()).closing[2]!.amount).toBe(1000);
    expect(find(await report(), "Rent").planned[0]).toBe(0);
  });

  test("keep the plan cell from going below them", async () => {
    await add("PO 1", 300, "2026-03-11");
    const rent = await idOf("Rent");
    // The grid sends the plain part: 500 shown means 200 on top of the commitment.
    await cashflow.setPlan("a", { itemId: rent, view: "week", start: "2026-03-09", amount: 200 });
    expect(find(await report(), "Rent").planned[2]).toBe(500);
  });

  test("move with plans, keeping their first date", async () => {
    const id = await add("PO 5", 250, "2026-03-11");
    await cashflow.movePlans("a", {
      from: { view: "week", start: "2026-03-09" },
      to: { view: "week", start: "2026-03-23" },
      items: [],
      commitmentIds: [id],
      reason: "Cash is tight",
    });
    const [c] = await cashflow.listCommitments("a", { from: "2026-03-01", to: "2026-03-31" });
    expect(c).toMatchObject({ originalDate: "2026-03-11", dueDate: "2026-03-23" });
    const { events } = await cashflow.listAudit("a", { limit: 9, group: "commitment" });
    expect(events.map((e) => e.action)).toEqual(["commitment.move", "commitment.add"]);
  });

  test("belong to one client", async () => {
    const id = await add("PO 2", 10, "2026-03-11");
    await expect(cashflow.payCommitment("b", id, { date: TODAY, amount: 1, note: "" })).rejects.toMatchObject({ status: 404 });
    await expect(cashflow.commitmentHistory("b", id)).rejects.toMatchObject({ status: 404 });
    expect(await cashflow.listCommitments("b", { from: "2026-01-01", to: "2026-12-31" })).toEqual([]);
  });
});
