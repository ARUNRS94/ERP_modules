# ERP modules

Reusable ERP building blocks, taken from our apps (t3test, magu, project_cost_tracker, cashflow, Freshmakers, purplerings) and rebuilt as generic modules. Each module lives in its own folder under `modules/`, is its own npm workspace package (`@erp/<name>`), and can be used alone or with the others.

```
npm install
npm test            # every module's tests, on an in-memory Postgres (PGlite)
npm run typecheck
npm run dev         # the module catalog and API console at http://localhost:3000
```

The catalog site (`app/`) is live at https://erp-modules-chi.vercel.app. It lists every module with its tables, permissions and routes, runs a sample sale and purchase through the real services, and has an API console. `/use` has point-and-click screens for every module: lists, forms, a record drawer with its status steps and next actions, and reports, with a switch to act as a manager or owner. Each module page has a test bench: a scenario of real API calls (the normal flow plus the rules that should refuse a request) to run all at once or step by step, with editable request bodies. `/test` runs every module's scenario. The same scenarios run in `npm test` (`app/_lib/scenarios.test.ts`), so they stay in step with the APIs. Each browser tests in its own workspace (the `x-erp-workspace` header), and “Start with empty data” switches to a new one. Its API runs on an in-memory Postgres (PGlite) inside each server instance, so the demo data resets when an instance restarts.

## Modules

| Module | What it does | Taken from |
| --- | --- | --- |
| [core](modules/core) | Database helpers, errors, money and GST maths, document numbering, audit log, migrations, HTTP handler, permissions, ports | t3test, magu, cashflow |
| [access](modules/access) | Roles, permission sets, role assignment, request context, “who can?”, separation-of-duties rules | t3test, Freshmakers |
| [customers](modules/customers) | Customers and their sites | t3test, magu |
| [vendors](modules/vendors) | Vendors with bank/UPI details, categories, rating | t3test, project_cost_tracker |
| [catalog](modules/catalog) | Items, categories, units, tax codes, variant attributes, price lists | magu, t3test, project_cost_tracker |
| [leads](modules/leads) | Leads, follow-ups, funnel | purplerings |
| [enquiries](modules/enquiries) | A lead's enquiries (E-00001-1, -2…) with event, budget, seriousness and lost reasons | purplerings |
| [quotations](modules/quotations) | One quotation per enquiry in locked revisions (Rev 0, 1…), diffs, costs/margins | purplerings |
| [sales-orders](modules/sales-orders) | Orders with a configurable status flow, advances, production and delivery tracking, service orders | magu, t3test |
| [invoicing](modules/invoicing) | GST invoices from orders (partial), direct invoices, advance applied, cancel and re-issue, aging | t3test, magu |
| [payments](modules/payments) | Receipts and payouts against any document, voids, duplicate checks, party ledger | t3test, magu |
| [purchasing](modules/purchasing) | Purchase orders with approval, goods receipts (GRN) with damage, vendor balances | t3test, purplerings |
| [crm](modules/crm) | Contacts, deals through stages with a chance of winning, calls and tasks, agenda, weighted pipeline, monthly forecast, deals gone quiet | new |
| [helpdesk](modules/helpdesk) | Support tickets with response-time targets by priority, replies and internal notes, canned replies, pause while waiting, auto-close, ratings | new |
| [expenses](modules/expenses) | Expenses and vendor bills with approval, PO linking, summaries | project_cost_tracker, purplerings, magu |
| [inventory](modules/inventory) | Locations, moving-average stock, ledger, transfers, adjustments, counts, reorder levels | magu, Freshmakers |
| [manufacturing](modules/manufacturing) | BOMs, manufacturing orders with stages, material use from stock, output to orders | magu |
| [indents](modules/indents) | Material requests with a role-based approval chain and partial fulfilment | Freshmakers |
| [projects](modules/projects) | Projects, budgets by cost head, tasks, committed/actual/forecast cost, margin, portfolio | project_cost_tracker, purplerings |
| [timesheets](modules/timesheets) | Hours on projects by day or timer, weekly sheets with approval, rates, utilization; approved hours become project labour cost | new |
| [cashflow](modules/cashflow) | Cash flow planner (weekly/monthly plan vs actual) with its own React UI | cashflow |
| [warehouse](modules/warehouse) | Bins, batches with expiry, putaway, bin moves, FEFO pick lists | Freshmakers, magu |
| [employees](modules/employees) | Employees, departments, designation tree, reporting lines, org chart, masked private details | Freshmakers, t3test |
| [approvals](modules/approvals) | Approval chains for any record by amount: manager, role or person steps, inbox, hooks | Freshmakers, project_cost_tracker |
| [payroll](modules/payroll) | Leave, attendance, salary structures, monthly runs with LOP, PF, ESI, PT, TDS, payslips | new |
| [billing](modules/billing) | Subscription plans, free trials, renewals that raise their own bills, plan changes charged by the day, usage limits, overdue handling, MRR | new |
| [accounting](modules/accounting) | Chart of accounts, balanced journals, reversals, lock date, ledger, trial balance, P&L, balance sheet | t3test, cashflow |
| [compliance](modules/compliance) | Risk register (likelihood × impact) and compliance calendar of GST/TDS/PF/ESI due dates | new |

Around the business modules, the basics every app needs:

| Module | What it does | Taken from |
| --- | --- | --- |
| [auth](modules/auth) | Sign-in: accounts, bcrypt passwords, sessions you can end, lockout after wrong passwords, one-time reset links, two-step codes, API keys | t3test, magu |
| [tenancy](modules/tenancy) | Organizations on one installation: owner/admin/member roles, invitation links, ownership transfer, suspend and close, finding an organization by its web address | new |
| [settings](modules/settings) | Company details (name, GSTIN, state, currency, financial year, time zone) and personal settings, typed, checked and audited | t3test, magu |
| [dashboard](modules/dashboard) | Tiles of figures from any module, shown by permission, with a layout per person | new |
| [audit](modules/audit) | Search, record history, activity and CSV export over the audit log every module writes, in plain sentences | core's audit trail |
| [logs](modules/logs) | App logs and a problem log: short references people can quote, grouped failures, "report a problem", app errors, private values hidden | Freshmakers |
| [notifications](modules/notifications) | In-app messages with pluggable email/WhatsApp channels and per-person choices | Freshmakers, magu |
| [attachments](modules/attachments) | Files on any record, type-checked by content, size limits, no duplicates, safe downloads | t3test, project_cost_tracker |
| [import-export](modules/import-export) | CSV templates, dry-run imports that save all or nothing with per-cell errors, CSV export | Freshmakers |

For the screens, [ui](modules/ui) (`@erp/ui`) holds the components, effects, transitions and illustrations the demo site is built from, and eight looks (neumorphism, soft UI, glass, clay, neo-brutalism, aurora, skeuomorphism, dark neon) that restyle any screen wrapped in `<Look>`. See them all at `/ui`.

## How the modules fit together

- **Plain Postgres, any driver.** A service takes a `pg` Pool (or anything with `query` and `connect`). Every table is prefixed by its module (`so_orders`, `pu_receipts`…) and scoped by `workspace_id`, so one database can hold many companies.
- **No module reads another's tables.** Modules connect through small interfaces in `@erp/core` (*ports*). For example, sales orders ask a `PaidLookup` how much is paid, and payments ask a `PayableSource` what a document is worth. The module that owns the data provides the implementation (`payments.paidLookup()`, `orders.payable()`). A host app with its own tables can write one instead.
- **Documents keep a snapshot.** An order stores the customer's name and address as they were when it was made, so later edits don't rewrite history.
- **Rules live in the service, not the UI.** Status flows, approval, "not more than is due", and "only drafts can be edited" are all enforced in the transaction that makes the change, with row locks, and every change is written to the audit log.
- **One HTTP handler.** Each module exports `xRoutes(service)`. `createHandler` mounts them under one path, checks permissions, validates input and turns errors into JSON messages people can act on. It uses the standard `Request`/`Response`, so it runs in Next.js, Remix, Hono, SvelteKit or plain Node.

```
leads → enquiries → quotations → sales-orders → invoicing
                                     │    ▲          │
                                     │    └ payments ┘ (receipts against orders and invoices)
                                     ▼
                               manufacturing ──► inventory ◄── purchasing ◄── indents
                                                                  │   ▲
                                                     projects ◄───┤   └ payments (payouts)
                                                                  └── expenses
```

## Using it in an app

[examples/erp.ts](examples/erp.ts) wires every module together. The typecheck covers it, and [examples/erp.test.ts](examples/erp.test.ts) runs it from end to end over HTTP. To use it in a Next.js app:

1. Add the packages (copy the folders, use a git submodule, or publish them) and list them in `transpilePackages`, because they ship TypeScript source.
2. Run migrations on deploy: `migrate(client, [core, customers, …])` creates any missing tables in dependency order. It is safe to run concurrently.
3. Create the services you need and pass the ports between them, as `examples/erp.ts` does.
4. Mount the handler:

```ts
// app/api/erp/[...path]/route.ts
import { erp } from "@/lib/erp";
export const GET = erp.handler, POST = erp.handler, PUT = erp.handler, PATCH = erp.handler, DELETE = erp.handler;
```

`getContext` must come from your session (never from the URL or body). In the example, [auth](modules/auth) checks the session cookie or Bearer token and `access.contextFor({ workspaceId, userId })` turns the signed-in person into the permissions the routes check; someone not signed in reaches only the sign-in routes. `logRequests` from [logs](modules/logs) wraps the handler so every request gets an id and failures are logged. Set `AUTH_SECRET` (32+ characters) for the session tokens. Writes must be sent as `application/json` (send `{}` for actions without data), which also blocks forged cross-site form posts.

Server code can call services directly, e.g. `services.orders.create(ctx, input)`. Every method validates its input with zod.

## Conventions

- Money is stored as `numeric(14,2)` and handled with the helpers in `core/money` (`round2`, `priceLine`, `splitTax`). Quantities use `numeric(14,3)`.
- Dates are `date` columns, read back as `YYYY-MM-DD` text, and "today" uses the context's time zone.
- Document numbers come from patterns such as `INV-{seq:5}` or `T3T/{fy}/{seq:4}`. Each workspace can change them at `PUT /core/number-formats/:key`, and counters reset per period when the pattern includes a period.
- Errors are `ErpError(status, message, field?)`. Messages are written for the person using the app.

## Adding a module

Follow [docs/module-guide.md](docs/module-guide.md): the rules, a module template, the demo-site files to update (catalog, guide, walkthrough, screen) and the checks to run.

## Not extracted yet

The demo site has point-and-click screens for every module (`/use`), built from `@erp/ui`, but the modules themselves cover data and rules only. The apps' PDF layouts (quotations, invoices, POs), emails and report pages stay in the apps for now. These would be good next steps.
