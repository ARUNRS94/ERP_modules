import { describe, expect, test } from "vitest";
import { testDb } from "../../test/db";
import { pick } from "./bench";
import { modules } from "./catalog";
import { handlerFor, manifests, wire, WORKSPACE_HEADER } from "./erp";
import { body, fillIn, initial, label, route, startValues } from "./forms";
import { SCREENS, screenFor, type FieldSpec } from "./screens";

// The point-and-click screens must only call routes that exist, and every list must load.
describe("screens", async () => {
  const pool = await testDb(manifests);
  const wired = wire(pool);
  const handler = handlerFor(wired);
  const routes = wired.groups.flatMap((g) => g.routes.map((r) => ({ method: r.method, re: new RegExp(`^/${g.prefix}${r.path ? `/${r.path}` : ""}$`.replace(/:[A-Za-z]+/g, "[^/]+")) })));
  const mounted = (method: string, path: string) => routes.some((r) => r.method === method && r.re.test(path.split("?")[0]!.replace(/\{[\w.]+\}/g, "x")));
  const get = async (path: string) => {
    const res = await handler(new Request(`http://x/api/erp${path}`, { headers: { [WORKSPACE_HEADER]: "t-screens" } }));
    return { status: res.status, data: res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text() };
  };
  const lookups = (fields: FieldSpec[] = []): FieldSpec[] => fields.flatMap((f) => [f, ...lookups(f.fields)]).filter((f) => f.lookup);

  test("every live module has a screen", () => {
    const live = modules().filter((m) => m.live).map((m) => m.name).sort();
    expect(SCREENS.map((s) => s.module).sort()).toEqual(live);
  });

  test("every path is a mounted route", () => {
    const bad: string[] = [];
    for (const s of SCREENS)
      for (const v of s.views) {
        const check = (method: string, path: string | undefined) => path && !mounted(method, path) && bad.push(`${s.module}/${v.key}: ${method} ${path}`);
        check("GET", v.list?.path);
        check(v.create?.method ?? "POST", v.create?.path);
        check("GET", v.detail);
        check("GET", v.report?.path);
        for (const a of v.actions ?? []) check(a.method ?? "POST", a.path);
        for (const form of v.forms ?? []) check(form.method ?? "POST", form.path);
        for (const f of [...lookups(v.create?.fields), ...lookups(v.report?.params), ...(v.actions ?? []).flatMap((a) => lookups(a.fields))]) check("GET", f.lookup!.path);
      }
    expect(bad).toEqual([]);
  });

  test("lists, lookups and reports load", async () => {
    const bad: string[] = [];
    for (const s of SCREENS)
      for (const v of s.views) {
        if (v.list) {
          const q = new URLSearchParams();
          for (const f of v.list.filters ?? []) if (f.required && f.default) q.set(f.key, String(f.default));
          const r = await get(`${v.list.path}${q.size ? `?${q}` : ""}`);
          const rows = v.list.rows ? pick(r.data, v.list.rows) : r.data;
          if (r.status !== 200 || !Array.isArray(rows)) bad.push(`${s.module}/${v.key} list: ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
        }
        if (v.report && !v.report.path.includes("{") && !v.report.params.some((p) => p.required)) {
          const r = await get(v.report.path);
          if (r.status !== 200) bad.push(`${s.module}/${v.key} report: ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
        }
        for (const f of [...lookups(v.create?.fields), ...lookups(v.report?.params)]) {
          const r = await get(f.lookup!.path);
          const rows = f.lookup!.rows ? pick(r.data, f.lookup!.rows) : r.data;
          if (r.status !== 200 || !Array.isArray(rows)) bad.push(`${s.module}/${v.key} lookup ${f.key}: ${r.status}`);
        }
      }
    expect(bad).toEqual([]);
  }, 120_000);
});

describe("screen forms", () => {
  test("build nested bodies from typed fields", () => {
    const fields: FieldSpec[] = [
      { key: "amount", label: "Amount", type: "money" },
      { key: "lines.0.receivedQty", label: "Received", type: "number" },
      { key: "months", label: "Months", type: "list" },
      { key: "urgent", label: "Urgent", type: "checkbox" },
      { key: "note", label: "Note" },
      { key: "file", label: "File", type: "file" },
      { key: "lines2", label: "Lines", type: "lines", fields: [{ key: "account", label: "A" }, { key: "debit", label: "D", type: "money" }] },
    ];
    const out = body(fields, { amount: "1200.5", "lines.0.receivedQty": "10", months: "3, 6", urgent: false, note: "", file: { fileName: "a.png", contentType: "image/png", data: "x" }, lines2: [{ account: "bank", debit: "5" }, { account: "", debit: "" }] }, { lines: [{ orderLineId: "L1" }] });
    expect(out).toEqual({ amount: 1200.5, lines: [{ orderLineId: "L1", receivedQty: 10 }], months: [3, 6], urgent: false, fileName: "a.png", contentType: "image/png", data: "x", lines2: [{ account: "bank", debit: 5 }] });
  });

  test("fill paths from the record, then the form", () => {
    expect(route("/payroll/runs/{id}/status", { id: "r1" }, {})).toEqual({ path: "/payroll/runs/r1/status", used: [] });
    expect(route("/import-export/{target}/import", {}, { target: "customers" })).toEqual({ path: "/import-export/customers/import", used: ["target"] });
    expect(fillIn({ lines: [{ lineId: "{lines.0.id}", quantity: "{lines.0.quantity}" }] }, { lines: [{ id: "x", quantity: 2 }] })).toEqual({ lines: [{ lineId: "x", quantity: 2 }] });
    expect(label("{code} {name}", { code: "EMP-0001", name: "Asha" })).toBe("EMP-0001 Asha");
  });

  test("every create form builds a body its defaults can fill", () => {
    for (const s of SCREENS) for (const v of s.views) if (v.create) expect(() => body(v.create!.fields, startValues(v.create!.fields)), `${s.module}/${v.key}`).not.toThrow();
    expect(initial({ key: "d", label: "D", default: () => "today" })).toBe("today");
  });

  test("the journal form's default makes two empty lines", () => {
    const f = screenFor("accounting")!.views[0]!.create!.fields;
    expect((startValues(f).lines as unknown[]).length).toBe(2);
  });
});
