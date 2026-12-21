# @erp/approvals — Approvals

Approval chains for any record: rules per entity by amount, steps by role, person or the requester's manager, an inbox, and hooks so the owning module hears the outcome.

## Use it

```ts
const ap = createApprovals({ db, hooks: { "purchase-order": { decided: (q, ctx, r) => po.withTx(q).approvalDecided(ctx, r) } },
  managerOf: (q, ws, who) => lookUpManagerEmail(q, ws, who), notify: (ctx, to, r) => notes.send(...) });
await ap.saveRule(ctx, { entity: "purchase-order", minAmount: 50000, steps: [{ type: "manager" }, { type: "role", role: "accounts" }] });
await ap.submit(ctx, { entity: "purchase-order", entityId: po.id, ref: po.number, title: "Coffee beans", amount: 80000 });
```

Mount `approvalRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET approvals (approvals.view), POST approvals (submit)
- GET approvals/inbox, approvals/mine
- GET/PUT approvals/rules, DELETE approvals/rules/:id
- GET approvals/:id, POST approvals/:id/approve | reject | withdraw

## Rules

- No self-approval, and nobody approves two steps of one request.
- One open request per record.
- No matching rule means approved at once (the hook still runs).
