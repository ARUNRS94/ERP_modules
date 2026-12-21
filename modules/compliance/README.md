# @erp/compliance — Risk and compliance

A risk register (likelihood × impact, owner, plan, status) and a compliance calendar of recurring due dates (Indian GST, TDS, PF, ESI built in) marked filed with acknowledgement numbers.

## Use it

```ts
const cp = createCompliance({ db, soonDays: 5 });
await cp.addIndiaCalendar(ctx);
const overdue = await cp.calendar(ctx, { status: "overdue" });
```

Mount `complianceRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET/POST compliance/risks, GET compliance/risks/heat-map
- GET/PUT compliance/risks/:id, POST compliance/risks/:id/status
- GET/POST compliance/obligations, POST compliance/obligations/india
- GET compliance/calendar
- POST/DELETE compliance/filings

## Rules

- Score 1–4 low, 5–9 medium, 10–16 high, 20–25 critical.
- A risk needs a plan before treating or closing.
- Due dates are a starting point: check current government notifications.
