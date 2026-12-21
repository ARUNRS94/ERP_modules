# @erp/logs

Application logs and a problem log, kept in the database so an administrator can see what went wrong without logging into a server. The problem log, short references and error reports come from Freshmakers. Different from the [audit log](../audit), which records who changed which record and is kept for good.

## Log entries

- **Levels.** `debug`, `info`, `warn`, `error`. Entries below `minLevel` (default `info`) are dropped.
- **Loggers.** `logs.logger("quotations", ctx).info("Sent quotation", { quoteNo })`; `.error("PDF failed", error)` keeps the error's stack. Each entry carries the app `version` (the commit on Vercel, or `APP_VERSION`).
- **Never makes a bad moment worse.** A write never throws and gives up after 3 seconds (`timeoutMs`), reporting to `fallback`.
- **Private values hidden.** Keys that look like passwords (including `current` and `next` in a password change), tokens, secrets, cookies, OTPs, card and account numbers, salary, rent, bank details, Aadhaar and PAN are saved as `[hidden]`. Text over 300 characters, lists over 30 items and objects over 60 keys are shortened.
- **Console lines.** `echo: "warn"` also prints warnings and errors as one JSON object per line, so the host's log search (Vercel, CloudWatch…) can filter on any field.
- **Reading.** `list(ctx, { level, source, search, requestId, from, to, before, limit })` (`level` is the lowest to show), `summary(ctx, hours)`: counts by level, busiest sources, most frequent errors and open problems.
- **Clearing.** `purge(ctx, { olderThanDays, upToLevel })`, e.g. `{ olderThanDays: 30, upToLevel: "info" }` keeps warnings and errors.

## Requests

`logRequests(handler, { logs, who, record, skip })` wraps `createHandler`'s handler:

- Each request gets a **reference** of 8 letters and digits without 0/O or 1/I, so people can read it out over the phone. It is sent back as `x-request-id`, and a failure's message ends with it: "Something went wrong on the server. Try again. Reference: K7MP2QXA".
- Failures are logged as errors; refusals (401, 403, 429) and slow requests (over 3 s) as warnings; with `record: "writes"`, every change too. `skip` leaves out requests such as health checks when they succeed.
- Entries and problems written while the request runs carry its reference, workspace and person, and are **saved before the answer is sent**, since a serverless host may pause right after.
- Pass `logs.errorReporter()` as `createHandler`'s `onError`. Core also reports deadlocks ("Someone else was changing this at the same moment. Try again.", 409) and a database that isn't answering (503), not only crashes.

## Problems

Failures on the server, errors the app catches, and problems people report, in one list an administrator works through.

- **Grouped.** Problems that differ only in numbers (ids, amounts) share a fingerprint; the same one again for the same person within a day adds to its count and keeps its new reference (the last 20), instead of a new row. Reports are always new.
- **Report a problem.** `report(ctx, { message, path, steps, device, version })` from anyone signed in: what went wrong in their words, the page, their recent steps in the app (never what they typed) and their device. Returns the reference to tell them. Up to 20 an hour per person.
- **Errors from the app.** `clientError(ctx, { kind, message, stack, path, steps, device, version })` for a screen that crashed or an unhandled error. Let people who aren't signed in reach it too (the sign-in page can fail); up to 40 an hour per person.
- **Finding one.** `problems(ctx, { search, source, state, from, to })`, open ones from the last 30 days first; a reference finds its problem whatever the other filters say. `problem(ctx, id)` has the stack, the steps and the device.
- **Resolving.** `resolve(ctx, id, { resolved, note })` marks it fixed (or open again), written to the audit log. If it happens again after that, it starts a new row.
- Problems not seen for 120 days are cleared now and then (`keepProblemsDays`).

## Routes

| Route | Who | Does |
| --- | --- | --- |
| `GET logs`, `GET logs/summary` | `logs.view` | Entries and the last day at a glance |
| `POST logs` | `logs.write` | Entries from another app |
| `DELETE logs?olderThanDays=30` | `logs.manage` | Clear old entries |
| `POST logs/problems` | anyone signed in | Report a problem → `{ ref, message }` |
| `POST logs/client-errors` | anyone | An error the app caught → `{ ref }` |
| `GET logs/problems`, `GET logs/problems/:id` | `logs.view` | Find problems |
| `PUT logs/problems/:id` | `logs.manage` | `{ resolved, note }` |

Tables: `lg_entries`, `lg_problems`.
