# @erp/payroll — Payroll

Leave types and balances (April–March), leave requests, attendance, salary structures and monthly runs with LOP, PF, ESI, professional tax and TDS, payslips, and a salary journal posted to accounting.

## Use it

```ts
const pay = createPayroll({ db, people: hr.directory(), poster: gl.poster() });
await pay.saveStructure(ctx, { employeeId, basic: 15000, hra: 6000, ptState: "KA" });
const run = await pay.createRun(ctx, { month: "2026-04" });
await pay.setRunStatus(ctx, run.id, "approved");
```

Mount `payrollRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET/POST payroll/leave-types, GET/POST payroll/leaves, POST payroll/leaves/:id/status
- GET payroll/balances/:employeeId
- GET/POST payroll/attendance
- GET payroll/structures(/:employeeId), PUT payroll/structures
- GET/POST payroll/runs; GET payroll/runs/:id; POST payroll/runs/:id/recalculate | status; DELETE payroll/runs/:id
- GET payroll/payslips/:id

## Rules

- PF 12% of basic capped at ₹15,000; ESI 0.75% / 3.25% when gross ≤ ₹21,000; PT by state slabs. Override with options.rates.
- An approved month closes its attendance and leave.
- computePay() is pure, so you can preview a salary before running.
