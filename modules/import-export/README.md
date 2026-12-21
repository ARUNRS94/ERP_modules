# @erp/import-export — Import and export

Spreadsheet (CSV) import with a dry run, all-or-nothing saving and per-cell errors, plus CSV export and templates. You register targets; the module never touches their tables.

## Use it

```ts
const io = createImportExport({ db, targets: [{
  key: "customers", label: "Customers", permission: "customers.manage",
  fields: [{ key: "name", label: "Name", required: true }, { key: "email", label: "Email", type: "email" }],
  create: (q, ctx, row) => customers.withTx(q).create(ctx, row),
  rows: (ctx) => customers.list(ctx, { limit: 500 }),
}] });
```

Mount `importExportRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET import-export (targets)
- GET import-export/history
- GET import-export/:target/template
- POST import-export/:target/import ({ csv, dryRun })
- GET import-export/:target/export

## Rules

- Each row runs in a savepoint; any error rolls the whole import back.
- Errors name the line and column.
- Cells starting with = + - @ are escaped on export (CSV injection).
