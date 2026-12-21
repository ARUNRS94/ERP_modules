# @erp/audit

The audit log, made readable. Every module already writes "who changed what" to core's `erp_audit` table, in the same transaction as the change. This module reads it; it never changes or deletes an entry.

- **Plain sentences.** Each entry comes with a `summary` such as "asha@acme.test moved order SO-00012 from confirmed to dispatched." (`describe(event)`).
- **Search.** `search(ctx, { module, entity, entityId, actor, action, search, from, to, before, limit })`, newest first, with `next` for the next page.
- **A record's history.** `history(ctx, "order", orderId)`, oldest first.
- **Activity.** `activity(ctx, { from, to })`: entries by day, person, module and action.
- **Export.** `exportCsv(ctx, filters)` and `GET audit/export` download a CSV that Excel opens correctly (UTF-8 with a byte-order mark). Cells starting with `=`, `+`, `-` or `@` are prefixed so a spreadsheet can't run them as formulas.
- **What changed.** `changes(before, after)` returns `{ field: { from, to } }` for the fields that differ; put it in an entry's details as `{ changes }` and the summary names the fields.

Routes: `GET audit`, `GET audit/activity`, `GET audit/history/:entity/:entityId` (`audit.view`), `GET audit/export` (`audit.export`).

No tables of its own; it adds indexes to `erp_audit` for searching by date and person.
