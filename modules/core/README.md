# @erp/core

The shared foundation every module uses. It holds no business data apart from document counters and the audit log.

- **db**: `toDb(pool)`, `db.tx(fn)` (transaction with rollback), `inTransaction(q)` to run a service inside a caller's transaction (`service.withTx(q)`).
- **errors**: `ErpError` and `notFound`, `invalid`, `conflict`, `forbidden`. Postgres unique and foreign-key errors become readable messages.
- **money**: `round2/3/4`, `priceLine`/`priceLines` (quantity × price − percent or amount discount + tax), `splitTax` (CGST/SGST or IGST), `isInterState`, `roundOff`.
- **table**: `defineTable<T>(name, columns)`, a small typed row mapper (insert, update, find, one, remove) that reads dates as `YYYY-MM-DD` and numerics as numbers.
- **numbering**: `nextNumber(q, ctx, key, "INV-{seq:5}", date)`. Tokens are `{seq:N} {fy} {fy2} {yyyy} {yy} {mm}`, and a pattern with a period restarts each period (the financial year starts in April by default). Each workspace can override a pattern.
- **audit**: `audit(q, ctx, {module, entity, entityId, ref, action, details})` and `listAudit`.
- **migrate**: `migrate(client, manifests)` applies each module's migrations in dependency order under an advisory lock.
- **http**: `createHandler`, `route.get/post/put/patch/del`, `can(permissions, key)` (supports `*`, `sales.*` and `*.view`).
- **validate**: zod helpers (`zMoney`, `zDate`, `zOptText`, `zListQuery`…).
- **lines**: the shared priced document line (`DocLine`, `zLineInput`, `buildLines`), with variant attributes.
- **status**: `StatusMachine` and `assertTransition`.
- **ports**: interfaces modules use to reach each other: `PartyDirectory`, `ItemDirectory`, `PayableSource`, `PaidLookup`, `BillableSource`, `InvoicedLookup`, `StockPort`, `ProjectCostSource`.

Tables: `erp_migrations`, `erp_counters`, `erp_number_formats`, `erp_audit`. Routes (`coreRoutes(db)`): `GET audit`, `GET number-formats`, `PUT number-formats/:key`.
