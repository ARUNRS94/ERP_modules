# @erp/employees — Employees

People, departments, designations (a tree) and reporting lines, with an org chart and a directory() port for other modules.

## Use it

```ts
const hr = createEmployees({ db });
const lead = await hr.saveDesignation(ctx, { name: "Ops Head" });
await hr.create(ctx, { name: "Asha", designationId: lead.id, joinDate: "2025-04-01" });
createPayroll({ db, people: hr.directory() });
```

Mount `employeeRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET/POST employees
- GET employees/org-chart
- GET/POST employees/departments
- GET/POST employees/designations (?tree=true)
- GET/PUT employees/:id, POST employees/:id/status

## Rules

- Codes EMP-0001…; the default manager is someone in the designation above.
- No reporting loops.
- PAN, UAN, bank account and IFSC are masked without employees.private.
