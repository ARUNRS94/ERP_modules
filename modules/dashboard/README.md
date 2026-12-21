# @erp/dashboard

A dashboard of figures from any module, such as money to collect, orders in progress and stock running low. The dashboard reads no other module's tables: the host app gives it **tiles**, each a small function that asks one module's service for a figure.

```ts
const dashboard = createDashboard({
  db: pool,
  tiles: [
    {
      key: "invoicing.receivable",
      label: "Money to collect",
      permission: "invoicing.view",
      async read(ctx, range) {
        const a = await invoicing.aging(ctx, range.asOf);
        return { value: a.total, unit: "money", hint: `${a.total - a.buckets.current} overdue`, tone: "warn" };
      },
    },
  ],
  parallel: true, // with a pg Pool
});
```

[examples/tiles.ts](../../examples/tiles.ts) has tiles for leads, enquiries, sales orders, invoicing, purchasing, expenses and inventory.

- **By permission.** A person sees only the tiles whose `permission` they have.
- **One broken tile doesn't spoil the rest.** A tile that throws, or takes longer than `timeoutMs` (5 s), comes back with `ok: false` and a reason; `onTileError` is told.
- **Layouts.** Each person can choose and order their tiles (`saveLayout`); `saveDefault` sets what everyone starts with; `resetLayout` goes back to it. Tiles removed from the app are skipped.
- **Dates.** `view(ctx, { from, to, asOf })` passes the range to every tile; `asOf` defaults to today in the person's time zone.
- Values carry a `unit` (`count`, `money`, `percent`, `text`), a `hint`, a `tone` (`good`, `warn`, `bad`, `neutral`) and an optional `link`.

Routes: `GET dashboard`, `GET dashboard/tiles`, `GET dashboard/tiles/:key`, `PUT dashboard/layout`, `DELETE dashboard/layout` (`dashboard.view`), `PUT dashboard/layout/default` (`dashboard.manage`).

Tables: `dash_layouts`.
