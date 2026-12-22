# @erp/timesheets

Project time: people log hours against projects by the day or with a timer, send each week for approval, and approved hours become labour cost on the project. Also rates, utilization and hours by project.

```ts
const timesheets = createTimesheets({
  db: pool,
  projects: { get: async (q, workspaceId, id) => /* { id, name, open } or null */ },
  hoursPerDay: 8,
});
const projects = createProjects({ db: pool, costSources: [timesheets.projectCosts()] });

await timesheets.logTime(ctx, { date: "2026-12-21", projectId: p.id, task: "Site survey", hours: 6.5 });
await timesheets.submit(ctx, { weekStart: "2026-12-21" });
await timesheets.decide(managerCtx, sheet.id, { approve: true });
```

- **Entries** (`logTime`, `updateEntry`, `deleteEntry`, `entries`): a day, a project, a task, hours in quarter hours (at most 24 a day across entries), billable or not, and a note. No future days, and no time on a project the `projects` port says is closed. Logging for someone else needs `timesheets.manage`.
- **Weeks** run Monday to Sunday (`weekOf`). Each person has one sheet a week; `week` shows it as a grid of projects by day with totals. Entries can change only while the sheet is a draft or was sent back.
- **Approval**: `submit` sends the week; `withdraw` takes it back before anyone decides. `decide` approves it or sends it back with a note; nobody approves their own week. `reopen` puts an approved week back to draft, with a reason.
- **Timer** (`timer`, `start`, `stop`): one running timer a person; stopping it logs the time on the day it started, rounded up to the next quarter hour.
- **Rates** (`rates`, `setRate`): what an hour of each person costs and what is charged for it.
- **Reports**: `utilization(from, to)` gives each person's hours, billable share, and billable hours against working days × `hoursPerDay`. `projectHours` gives a project's hours by person and task, the cost, and the billable value (approved weeks only unless `all`).
- **Project cost**: `projectCosts()` is a `ProjectCostSource` for `@erp/projects`. Approved hours × cost rate are booked to the `Labour` head (`costHead`), one line per person and week.

Statuses: `draft → submitted`, `submitted → approved | rejected | draft`, `rejected → submitted`, `approved → draft` (`SHEET_FLOW`).

Routes (`timesheetRoutes`): `GET`/`POST timesheets/entries`, `PATCH`/`DELETE timesheets/entries/:id`, `GET timesheets/week`, `POST timesheets/week/submit | withdraw`, `GET timesheets/sheets`, `GET timesheets/sheets/:id`, `POST timesheets/sheets/:id/decide | reopen`, `GET timesheets/timer`, `POST timesheets/timer/start | stop`, `GET`/`PUT timesheets/rates`, `GET timesheets/utilization`, `GET timesheets/projects/:projectId`.

Permissions: `timesheets.log` (your own time), `timesheets.approve`, `timesheets.manage` (others' time, rates), `timesheets.view` (others' time and reports). Tables: `ts_sheets`, `ts_entries`, `ts_rates`, `ts_timers`. Every change goes to the audit log.
