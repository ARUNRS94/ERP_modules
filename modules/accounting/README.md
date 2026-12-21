# @erp/accounting — Accounting

Double-entry books: chart of accounts (with an Indian starter chart), balanced journals, draft/post/reverse, lock date, ledger, trial balance, profit & loss and balance sheet. Other modules post through poster().

## Use it

```ts
const gl = createAccounting({ db });
await gl.setupChart(ctx);
await gl.poster().post(q, ctx, { source: "sales", sourceRef: "INV-0042", narration: "Invoice INV-0042",
  lines: [{ account: "receivables", debit: 11800 }, { account: "sales", credit: 10000 }, { account: "gst_output", credit: 1800 }] });
```

Mount `accountingRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET/POST accounting/accounts, POST accounting/accounts/standard
- GET accounting/accounts/:id/ledger
- GET/POST accounting/journals; GET/PUT/DELETE accounting/journals/:id
- POST accounting/journals/:id/post | reverse
- GET accounting/reports/trial-balance | profit-and-loss | balance-sheet
- GET/PUT accounting/lock-date

## Rules

- Debits equal credits; a line has a debit or a credit, not both.
- Posted journals are only reversed, never edited.
- Nothing posts on or before the lock date.
