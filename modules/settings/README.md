# @erp/settings

Company and personal settings, declared once by the app with a type and a default, so a settings screen can be drawn from the list and a wrong value is refused with a reason.

- `COMMON_SETTINGS` covers what the source apps kept in config: company name, GSTIN (checked), state (for CGST/SGST or IGST), address, phone, email, currency, the month the financial year starts, time zone (checked), date format, a footer for documents, and per person: colours, rows per page, and approval emails. Pass your own list as `definitions`.
- Types: `text` (with `max` and an optional `pattern`), `email`, `number` (`min`, `max`, `integer`), `choice`, `bool`.
- `list(ctx)` → `{ company, mine }` with each setting's label, help, type, choices, value, default and who changed it last. `values(ctx)` → `{ key: value }` for code; `get(ctx, key)`.
- `set(ctx, { key: value })` changes company settings (`settings.manage`); `setMine` changes the person's own; `reset(ctx, key)` goes back to the default.
- Only values that differ from the default are stored, so changing a default in code reaches everyone who hasn't changed it.
- Company changes go to the audit log with what changed, from and to.

Routes: `GET settings`, `GET settings/values`, `PUT settings/mine` (anyone signed in), `PUT settings`, `DELETE settings/:key` (`settings.manage`).

Tables: `set_values`.
