# @erp/logs

Application logs kept in the database, so an administrator can see what went wrong without logging into a server. Different from the [audit log](../audit), which records who changed which record and is kept for good: logs are for finding problems and are cleared after a while.

- **Levels.** `debug`, `info`, `warn`, `error`. Entries below `minLevel` (default `info`) are dropped.
- **Loggers.** `logs.logger("quotations", ctx).info("Sent quotation", { quoteNo })`, `.error("PDF failed", error)` keeps the error's stack.
- **Never breaks the app.** Writing a log never throws; if the database is down it reports to `fallback` (default `console.error`).
- **No secrets.** Values under keys that look like passwords, tokens, secrets, cookies, OTPs, card or account numbers are saved as `[hidden]`; long values are cut.
- **Requests.** `logRequests(handler, { logs, who, record })` wraps `createHandler`'s handler: each request gets an id (sent back as `x-request-id`), failures are logged as errors, refusals (401, 403, 429) and slow requests as warnings, and with `record: "writes"` every change too. Entries written while a request runs carry its id, workspace and person.
- **Unexpected errors.** Pass `logs.errorReporter()` as `createHandler`'s `onError` to keep them with their stack and request id.
- **Reading.** `list(ctx, { level, source, search, requestId, from, to, before, limit })` (`level` is the lowest to show), `summary(ctx, hours)` with counts by level, the busiest sources and the most frequent errors.
- **Clearing.** `purge(ctx, { olderThanDays, upToLevel })`, e.g. `{ olderThanDays: 30, upToLevel: "info" }` keeps warnings and errors.

Routes: `GET logs`, `GET logs/summary` (`logs.view`), `POST logs` (`logs.write`: a browser or another app sends `{ level, source, message, data, stack }`), `DELETE logs?olderThanDays=30` (`logs.manage`).

Tables: `lg_entries`.
