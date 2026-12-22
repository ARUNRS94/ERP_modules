import { describe, expect, test } from "vitest";
import { ACCOUNT_STATES } from "@erp/auth";
import { PROBLEM_STATES } from "@erp/logs";
import type { StatusMachine } from "@erp/core";
import { ENQUIRY_STATUSES } from "@erp/enquiries";
import { EXPENSE_FLOW } from "@erp/expenses";
import { LEAD_STATUSES } from "@erp/leads";
import { PROJECT_STATUSES } from "@erp/projects";
import { PO_FLOW } from "@erp/purchasing";
import { REVISION_STATUSES } from "@erp/quotations";
import { DEFAULT_FLOW, ORDER_STATUSES } from "@erp/sales-orders";
import { REQUEST_STATUSES } from "@erp/approvals";
import { JOURNAL_FLOW } from "@erp/accounting";
import { RISK_FLOW } from "@erp/compliance";
import { EMPLOYEE_FLOW } from "@erp/employees";
import { RUN_FLOW } from "@erp/payroll";
import { PICK_FLOW } from "@erp/warehouse";
import { SUBSCRIPTION_FLOW } from "@erp/billing";
import { ORG_FLOW } from "@erp/tenancy";
import { DEAL_FLOW } from "@erp/crm";
import { TICKET_FLOW } from "@erp/helpdesk";
import { SHEET_FLOW } from "@erp/timesheets";
import { GUIDES, guideFor } from "./guides";
import { modules } from "./catalog";

const keys = (module: string) => guideFor(module)!.statuses!.map((s) => s.key).sort();
const moves = (module: string) => Object.fromEntries(guideFor(module)!.statuses!.map((s) => [s.key, s.next.map((m) => m.to).sort()]));
const flow = (m: StatusMachine<string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, [...v].sort()]));

// The plain-language guides must say what the modules actually do.
describe("module guides", () => {
  test("every module has a guide", () => {
    expect(GUIDES.map((g) => g.module).sort()).toEqual(modules().map((m) => m.name).sort());
  });

  test("statuses match the modules' own lists", () => {
    expect(keys("leads")).toEqual([...LEAD_STATUSES].sort());
    expect(keys("enquiries")).toEqual([...ENQUIRY_STATUSES].sort());
    expect(keys("quotations")).toEqual([...REVISION_STATUSES].sort());
    expect(keys("projects")).toEqual([...PROJECT_STATUSES].sort());
    expect(keys("sales-orders")).toEqual([...ORDER_STATUSES].sort());
    expect(keys("auth")).toEqual([...ACCOUNT_STATES].sort());
    expect(keys("logs")).toEqual([...PROBLEM_STATES].sort());
    expect(keys("approvals")).toEqual([...REQUEST_STATUSES].sort());
  });

  test("moves match the modules' status flows", () => {
    expect(moves("sales-orders")).toEqual(flow(DEFAULT_FLOW));
    expect(moves("purchasing")).toEqual(flow(PO_FLOW));
    expect(moves("expenses")).toEqual(flow(EXPENSE_FLOW));
    expect(moves("accounting")).toEqual(flow(JOURNAL_FLOW));
    expect(moves("compliance")).toEqual(flow(RISK_FLOW));
    expect(moves("employees")).toEqual(flow(EMPLOYEE_FLOW));
    expect(moves("payroll")).toEqual(flow(RUN_FLOW));
    expect(moves("warehouse")).toEqual(flow(PICK_FLOW));
    expect(moves("billing")).toEqual(flow(SUBSCRIPTION_FLOW));
    expect(moves("tenancy")).toEqual(flow(ORG_FLOW));
    expect(moves("crm")).toEqual(flow(DEAL_FLOW));
    expect(moves("helpdesk")).toEqual(flow(TICKET_FLOW));
    expect(moves("timesheets")).toEqual(flow(SHEET_FLOW));
  });

  test("links point at real modules and statuses", () => {
    const names = new Set(GUIDES.map((g) => g.module));
    for (const g of GUIDES) {
      for (const l of [...g.before, ...g.after]) expect(names, `${g.module} → ${l.module}`).toContain(l.module);
      const own = new Set(g.statuses?.map((s) => s.key));
      for (const s of g.statuses ?? []) for (const m of s.next) expect(own, `${g.module}: ${s.key} → ${m.to}`).toContain(m.to);
    }
  });
});
