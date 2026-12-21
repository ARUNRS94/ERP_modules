import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";
import type { Pool } from "@erp/core";
import { createErp } from "./erp";

test("every module migrates together, people sign in, and a sale and a purchase run end to end over HTTP", async () => {
  const pg = new PGlite();
  const query = (text: string, params?: unknown[]) => pg.query(text, params as any[]) as Promise<{ rows: any[] }>;
  const pool: Pool = { query, connect: async () => ({ query, release() {} }) };
  const erp = await createErp(pool, { secret: "an-example-secret-of-32-characters-or-more", workspaceOf: () => "acme" });

  // The first administrator is made in a setup script; everyone else is added through the API.
  const setup = { workspaceId: "acme", actor: "setup" };
  const owner = await erp.services.auth.createUser(setup, { email: "owner@acme.test", name: "Owner", password: "owner-pass1", mustChangePassword: false });
  await erp.services.access.assign(setup, owner.id, ["admin"]);

  const send = (method: string, path: string, body?: unknown, token?: string) =>
    erp.handler(
      new Request(`http://erp.test/api/erp/${path}`, {
        method,
        // Writes must be JSON (it blocks forged cross-site forms), so actions without data send {}.
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(method === "GET" || method === "DELETE" ? {} : { "content-type": "application/json" }) },
        body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(body ?? {}),
      }),
    );
  const login = async (email: string, password: string) => {
    const res = await send("POST", "auth/login", { email, password });
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/);
    return ((await res.json()) as any).token as string;
  };
  const tokens: Record<string, string> = { owner: await login("owner@acme.test", "owner-pass1") };
  const call = async (method: string, path: string, body?: unknown, user = "owner") => {
    const res = await send(method, path, body, tokens[user]);
    return { status: res.status, data: (await res.json()) as any };
  };

  // Not signed in: only the sign-in routes answer.
  expect((await send("GET", "customers")).status).toBe(401);
  expect((await send("POST", "auth/login", { email: "owner@acme.test", password: "wrong-pass1" })).status).toBe(401);
  const clerk = (await call("POST", "auth/users", { email: "clerk@acme.test", name: "Clerk", password: "clerk-pass1" })).data;
  await call("PUT", `access/users/${clerk.id}/roles`, { roles: ["viewer"] });
  tokens.clerk = await login("clerk@acme.test", "clerk-pass1");
  expect((await call("GET", "auth/session", undefined, "clerk")).data.user.mustChangePassword).toBe(true);
  expect((await call("GET", "auth/users", undefined, "clerk")).status).toBe(200);
  expect((await call("POST", "auth/users", { email: "x@acme.test", name: "X", password: "x-pass123" }, "clerk")).status).toBe(403);
  const customer = (await call("POST", "customers", { name: "Meera Interiors", state: "Tamil Nadu" })).data;
  expect((await call("POST", "customers", { name: "x" }, "clerk")).status).toBe(403);
  expect((await call("GET", "customers", undefined, "clerk")).status).toBe(200);

  const order = (await call("POST", "sales-orders", { customerId: customer.id, lines: [{ name: "Wardrobe", quantity: 2, unitPrice: 25000, taxRate: 18 }] })).data;
  expect(order).toMatchObject({ orderNo: "SO-00001", grandTotal: 59000 });
  expect((await call("POST", "payments/receipts", { against: { type: "sales-order", id: order.id }, amount: 20000, mode: "upi" })).status).toBe(200);
  const invoice = (await call("POST", "invoicing", { sourceType: "sales-order", sourceId: order.id })).data;
  expect(invoice).toMatchObject({ invoiceNo: "INV-00001", cgstTotal: 4500, sgstTotal: 4500, grandTotal: 59000, advanceApplied: 20000, balanceDue: 39000 });
  const bad = await call("POST", "payments/receipts", { against: { type: "invoice", id: invoice.id }, amount: 50000, mode: "upi" });
  expect(bad).toMatchObject({ status: 409, data: { error: expect.stringMatching(/still due on INV-00001/) } });

  const vendor = (await call("POST", "vendors", { name: "Plywood House" })).data;
  const project = (await call("POST", "projects", { name: "Meera flat", budget: 30000, contractValue: 59000 })).data;
  const po = (await call("POST", "purchasing/orders", { vendorId: vendor.id, projectId: project.id, lines: [{ itemId: "ply", name: "Plywood 18mm", quantity: 10, unitPrice: 2200 }] })).data;
  await call("POST", `purchasing/orders/${po.id}/submit`);
  await call("POST", `purchasing/orders/${po.id}/approve`);
  const line = (await call("GET", `purchasing/orders/${po.id}`)).data.lines[0];
  expect((await call("POST", `purchasing/orders/${po.id}/receive`, { lines: [{ orderLineId: line.id, receivedQty: 10 }] })).data).toMatchObject({ grnNo: "GRN-00001", orderStatus: "received" });
  expect((await call("GET", "inventory/stock")).data[0]).toMatchObject({ itemId: "ply", quantity: 10, value: 22000 });
  expect((await call("GET", `projects/${project.id}/costs`)).data).toMatchObject({ committed: 22000, forecast: 22000, margin: 37000 });
  expect((await call("GET", "core/audit")).data.length).toBeGreaterThan(5);

  // The basics around the business modules.
  await call("PUT", "settings", { "company.name": "Acme Interiors", "company.gstin": "33AABCM1234F1Z5" });
  expect((await call("GET", "settings/values", undefined, "clerk")).data["company.name"]).toBe("Acme Interiors");
  expect((await call("PUT", "settings", { "company.name": "Mine now" }, "clerk")).status).toBe(403);
  const tiles = (await call("GET", "dashboard")).data.tiles;
  expect(tiles.find((t: any) => t.key === "invoicing.receivable")).toMatchObject({ ok: true, value: 39000, unit: "money" });
  expect(tiles.find((t: any) => t.key === "inventory.value")).toMatchObject({ ok: true, value: 22000 });
  expect(tiles.every((t: any) => t.ok)).toBe(true);
  const history = (await call("GET", `audit/history/order/${order.id}`)).data;
  expect(history[0].summary).toBe("owner@acme.test created order SO-00001.");
  expect((await call("GET", "audit?module=auth")).data.entries.some((e: any) => e.summary === "owner@acme.test failed to sign in (wrong password).")).toBe(true);
  // The clerk's refused write was logged as a warning, with who and which request.
  const warnings = (await call("GET", "logs?level=warn")).data.entries;
  expect(warnings.some((e: any) => e.actor === "clerk@acme.test" && /PUT \/api\/erp\/settings → 403/.test(e.message))).toBe(true);

  // Problems: the clerk reports one; the app reports a crash before anyone signs in; the owner resolves it.
  const report = (await call("POST", "logs/problems", { message: "Invoice INV-00001 shows the wrong address", path: "/invoices/1" }, "clerk")).data;
  expect(report.ref).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  expect((await send("POST", "logs/client-errors", { kind: "screen", message: "Sign-in page crashed" })).status).toBe(200);
  expect((await send("GET", "logs/problems")).status).toBe(401);
  const found = (await call("GET", `logs/problems?search=${report.ref}`)).data;
  expect(found[0]).toMatchObject({ source: "report", actor: "clerk@acme.test" });
  expect((await call("PUT", `logs/problems/${found[0].id}`, { resolved: true, note: "Fixed the address" }, "clerk")).status).toBe(403);
  expect((await call("PUT", `logs/problems/${found[0].id}`, { resolved: true, note: "Fixed the address" })).data.resolvedBy).toBe("owner@acme.test");
});
