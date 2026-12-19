import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";
import type { Pool } from "@erp/core";
import { createErp } from "./erp";

test("every module migrates together, and a sale and a purchase run end to end over HTTP", async () => {
  const pg = new PGlite();
  const query = (text: string, params?: unknown[]) => pg.query(text, params as any[]) as Promise<{ rows: any[] }>;
  const pool: Pool = { query, connect: async () => ({ query, release() {} }) };
  const erp = await createErp(pool, async (request) => {
    const user = request.headers.get("x-user");
    return user ? { workspaceId: "acme", userId: user, timeZone: "Asia/Kolkata" } : null;
  });
  await erp.services.access.assign({ workspaceId: "acme", actor: "setup" }, "owner", ["admin"]);
  await erp.services.access.assign({ workspaceId: "acme", actor: "setup" }, "clerk", ["viewer"]);

  const call = async (method: string, path: string, body?: unknown, user = "owner") => {
    const res = await erp.handler(
      new Request(`http://erp.test/api/erp/${path}`, {
        method,
        // Writes must be JSON (it blocks forged cross-site forms), so actions without data send {}.
        headers: { "x-user": user, ...(method === "GET" || method === "DELETE" ? {} : { "content-type": "application/json" }) },
        body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(body ?? {}),
      }),
    );
    return { status: res.status, data: (await res.json()) as any };
  };

  expect((await erp.handler(new Request("http://erp.test/api/erp/customers"))).status).toBe(401);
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
});
