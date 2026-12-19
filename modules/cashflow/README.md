# Cash flow module

Planned and actual income and expenses, by week and month, inside your app. Built for a firm that looks after the cash flow of many clients: each client has its own plan, entries and commitments, and one list shows which clients need attention.

The module has three parts. Use all of them, or only the ones you need:

- **Screen**: a React component that takes on your app's look.
- **API handler**: one function from `Request` to `Response`. It works in Next.js, Remix, Hono, SvelteKit and anything else that uses the standard types.
- **Tables**: all prefixed `cf_`, so they can live in your app's Postgres database.

## Add it to a Next.js app

1. Copy this folder into your app as `packages/cashflow`. In your `package.json`, add `"workspaces": ["packages/*"]` and the dependency `"@cashflow/module": "*"`, then run `npm install pg zod`.

2. Let Next.js compile it, in `next.config.ts`:

   ```ts
   transpilePackages: ["@cashflow/module"]
   ```

3. Create the tables. Run this on each deploy; it skips what is already done.

   ```js
   import pg from "pg";
   import { migrate } from "@cashflow/module/migrate";

   const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
   await client.connect();
   await migrate(client);
   await client.end();
   ```

4. Mount the API at `app/api/cashflow/[...path]/route.ts`:

   ```ts
   import { createCashflow, createCashflowHandler } from "@cashflow/module/server";
   import { pool } from "@/lib/db"; // your pg Pool
   import { getUser } from "@/lib/auth"; // your sign-in

   const cashflow = createCashflow({ pool, defaults: { currency: "INR", yearStartMonth: 4 } });

   const handler = createCashflowHandler({
     cashflow,
     basePath: "/api/cashflow",
     async getContext() {
       const user = await getUser();
       return user && {
         tenantId: user.companyId, // the firm
         clientIds: user.role === "manager" ? undefined : user.assignedClientIds, // leave out for every client
         readOnly: user.role === "viewer",
         actor: user.email,
       };
     },
   });

   export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
   ```

   `actor` is the name shown in the audit log. Without it, changes are logged but not who made them.

   `tenantId` decides whose clients are shown. Always take it from your session, never from the request's URL or body. Clients of another tenant, or outside `clientIds`, answer 404 as if they didn't exist.

5. Show it on pages. Three components share the same look:

   ```tsx
   import { Cashflow, CashflowPortfolio, ClientNav } from "@cashflow/module";
   import "@cashflow/module/styles.css";

   // Every client, worst first
   <CashflowPortfolio locale="en-IN" clientHref={(id) => `/clients/${id}`} onSelect={(id) => router.push(`/clients/${id}`)} />

   // One client, with a side list for moving between clients
   <ClientNav currentId={id} clientHref={(id) => `/clients/${id}`} allHref="/clients" />
   <Cashflow key={id} clientId={id} locale="en-IN" />
   ```

   `onSelect` is optional: without it the links are ordinary links.

## Many clients

Add clients from the client list, or from your code so they match your own records:

```ts
await cashflow.createClient(companyId, { id: customer.id, name: customer.name, currency: "INR" });
```

The client list shows each client's balance today, this month's money in and out against plan, the lowest balance ahead, overdue commitments, and how many were pushed this month. Each client is marked:

- **Needs attention**: something is overdue, or the balance drops below the client's minimum within 4 weeks.
- **Watch**: the balance drops below the minimum later in the next 12 months, or a commitment was pushed this month.
- **On track**: neither.

Figures are kept between visits and worked out again only for clients that changed, or on a new day, 25 at a time. The list says "Updating figures" while it catches up, so it stays quick with hundreds of clients. Archived clients keep their data and are hidden unless you choose Show archived.

## Commitments: planned against what happened

A commitment is a specific payment or receipt expected on a date, such as purchase order PO 123 or invoice INV-2041. It counts in the plan on its due date. When it is pushed to a later date, it keeps the date it was first planned for, so the Commitments tab can show what happened:

| Outcome | Meaning |
|---|---|
| On time | Paid in full by the first planned date |
| Settled N days late | Paid in full after it |
| Pushed N days | Not paid yet, and now due later than first planned |
| Overdue N days | Not paid, and the due date has passed |
| Still to come | Due later, not moved |
| Cancelled | No longer expected, and no longer counted |

The tiles at the top count each outcome for the chosen dates and filter the list. Each push is saved with its reason; select a reference to see its timeline. Record payment adds an ordinary entry linked to the commitment, so part payments work too. Move plans to later can move commitments together with other plans.

## Count your app's invoices or payments as income

Choose the way that suits your app. In all three, sending the same `externalId` again updates the entry.

**Tell it when something happens** (same codebase):

```ts
await cashflow.recordIncome(clientId, [
  { source: "invoice", externalId: invoice.id, date: "2026-12-08", amount: 84000, description: "Acme Ltd" },
]);

// Cancelled or refunded in full
await cashflow.recordIncome(clientId, [{ source: "invoice", externalId: invoice.id, date, amount, status: "void" }]);
```

**Let it pull** (same codebase). It runs when the screen opens and from the Sync income button. Records you stop returning are removed.

```ts
createCashflow({
  pool,
  incomeProviders: [
    {
      source: "payment",
      async list({ workspaceId, from }) { // workspaceId is the client's id
        const { rows } = await pool.query(
          `select id::text as "externalId", paid_on::text as date, amount::float8 as amount, reference as description
           from payments where company_id = $1 and paid_on >= $2`,
          [workspaceId, from],
        );
        return rows;
      },
    },
  ],
});
```

**Send it over HTTP** (any language, separate server). Pass `getIngestContext` to the handler to check your key, then:

```bash
curl -X POST https://your-cashflow-app/api/cashflow/income \
  -H "Authorization: Bearer $CASHFLOW_INGEST_KEY" \
  -H "Content-Type: application/json" \
  -d '{"clientId":"cust_42","records":[{"source":"invoice","externalId":"INV-101","date":"2026-12-08","amount":84000,"currency":"INR"}]}'
```

`getIngestContext` returns `{ tenantId }`, and the client must belong to that tenant.

Up to 500 records a call. If one is invalid, none are saved.

Each `source` gets its own item under the first income category. `source` can be any short lowercase name: `invoice`, `payment`, `order`.

**Invoices and payments together.** An invoice and the payment that settles it are the same money. If both arrive, only the first kind is counted. Choose the other in Settings, under Income from your app. Payments give a truer cash flow, because they are dated when the money arrives.

## Look

Font and text colour are inherited, and borders and muted text are mixed from them. The page background, primary colour and corner radius are read from the page. This covers the variable names used by shadcn/ui, Tailwind 4, Bootstrap and MUI, and follows light and dark switches.

If something is picked up wrongly, set it yourself:

```tsx
<Cashflow theme={{ accent: "#7c3aed", onAccent: "#fff", radius: "12px", surface: "#fff", income: "#0f8a6a", expense: "#d9622b", band: "#f3eefe" }} />
```

or in CSS: `--cf-accent`, `--cf-on-accent`, `--cf-radius`, `--cf-surface`, `--cf-income`, `--cf-expense`, `--cf-band`, `--cf-bad`.

## Moving plans, versions and the audit log

- **Move plans to later** takes some or all of a week's or month's plan to a later week or month. Moving to a month keeps each amount on the same day of the month.
- **Plan versions.** Every change to an item's plan saves a new version. Select an item's name to compare versions with the current plan and restore one. Restoring replaces the item's whole plan and is itself a new version.
- **Audit log.** The History tab lists every change to plans, entries, items, categories, settings and incoming income. Each record is saved in the same database transaction as its change. The module has no way to edit or delete records, but someone with direct access to the database could.

When calling the service directly, pass who is making the change as the last argument: `cashflow.recordIncome(clientId, records, "Billing")`.

## Import and export

The Entries tab exports whatever is filtered to CSV, and imports CSV files with a Date and an Amount column. Item and Note (or Description) columns are used if present. Amounts are positive for both income and expenses, because the item decides the direction. Importing the same file again skips what is already there.

## How the numbers work

- **Weeks and months agree.** Weeks are cut at the edges of the month, so they always add up to it. Entering a month's plan spreads it over the weeks: by days at first, and in the same proportions once weekly amounts exist.
- **Closing balance.** Finished weeks use actual amounts. From the current week on, each item is assumed to reach its plan, or to stay at its actual amount once that is higher. These balances are marked as projected.
- **Commitments** count as planned on their due date. Payments against them count as they happen, and whatever is still to pay counts in the current week if it is overdue, so a late payment never drops out of the projection. A plan cell can't go below the commitments in it; change those on the Commitments tab.
- **Low-balance warning.** The next 12 months are checked against the minimum balance in Settings, whichever period is on screen.
- **Repeating a plan** replaces that item's plan between the two dates. The amounts are ordinary plans afterwards, so single weeks can still be changed.
- **Removing an item** hides it and drops its future plans, but keeps its history.
- Each client has one currency. Income sent in another currency is refused, not converted.

## In the ERP modules repo

This package is a copy of `packages/cashflow` from the cashflow app as of its commit 9613e61 (many clients, commitments, migration 004), renamed `@erp/cashflow`. It works on its own as before, with two additions:

- `@erp/cashflow/erp` exports `cashflowManifest()`, so `migrate(client, [core, …, await cashflowManifest()])` creates the `cf_` tables along with the other modules. Use either this or `migrate.mjs` in an app, never both.
- `payments.cashflowIncome()` is an `IncomeProvider`: pass it as `incomeProviders: [payments.cashflowIncome()]` and `syncIncome(workspace)` pulls receipts into the plan as actual income.
