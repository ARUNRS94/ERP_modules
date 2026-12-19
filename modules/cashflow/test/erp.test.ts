import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCashflow } from "@erp/cashflow/server";
import { cashflowManifest } from "@erp/cashflow/erp";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createPayments, manifest as paymentsManifest } from "@erp/payments";
import { ctx, testDb } from "../../../test/db";

describe("cashflow in the ERP", () => {
  test("migrates with the other modules and pulls receipts from payments", async () => {
    const pool = await testDb([core, customersManifest, paymentsManifest, await cashflowManifest()]);
    const customers = createCustomers({ db: pool });
    const payments = createPayments({ db: pool, customers: customers.directory() });
    const cashflow = createCashflow({ pool: pool as never, incomeProviders: [payments.cashflowIncome()] });
    await cashflow.createClient("t", { id: "acme", name: "Acme" });

    const meera = await customers.create(ctx, { name: "Meera" });
    await payments.record(ctx, { direction: "in", partyId: meera.id, amount: 2500, mode: "upi", paymentDate: "2026-03-10" });
    expect(await cashflow.syncIncome("acme")).toEqual({ saved: 1, removed: 0 });
    const report = await cashflow.report("acme", { view: "month", month: "2026-03", today: "2026-03-11" });
    const income = report.categories.flatMap((c) => c.items).filter((i) => i.actual.some((a: number) => a > 0));
    expect(income.map((i) => i.actual.reduce((a: number, b: number) => a + b, 0))).toEqual([2500]);
  });
});
