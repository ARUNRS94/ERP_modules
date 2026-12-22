# Adding or changing a module

The short way to build a new `@erp/<name>` module and put it on the demo site. Copy the template, then work down the checklist. Every step names the one file to touch, so you don't have to read the whole repo first.

## 1. The rules every module follows

| Rule | How |
| --- | --- |
| Own tables only | Prefix every table (`wh_`, `gl_`, `pr_`…) and never query another module's tables. To use another module's data, take a small interface (a *port*) in the options, e.g. payroll's `people: PayrollPeople` and `poster`. The owning module exports the implementation (`employees.directory()`, `accounting.poster()`). |
| Scoped by workspace | Every table has `workspace_id text not null`, and every query filters on `ctx.workspaceId`. |
| Rules in the service | Validate with zod inside the service method, not in routes or UI. Check status moves with `assertTransition(FLOW, from, to, "pick list")`. |
| One transaction per change | `db.tx(async (q) => …)`. Lock the row you change (`table.one(q, where, { lock: true })`), write the change, then `audit(q, ctx, {...})` in the same transaction. |
| Errors people can act on | `invalid("Enter a name.", "name")` 400, `notFound("Bin")` 404, `conflict("Bin A1 still holds stock. Move it out first.")` 409, `forbidden()` 403. |
| Money and dates | `numeric(14,2)` with `zMoney` and `round2`, quantities `numeric(14,3)` with `zQty`, dates as `date` read back as `YYYY-MM-DD`. "Today" is `today(ctx)`. |
| Numbers | `nextNumber(q, ctx, "<name>.<doc>", "PK-{seq:4}", date)`. A workspace can change the pattern at `/core/number-formats`. |
| Repeatable setup | Anything like "set up defaults" must be safe to run twice: add only what's missing. The demo walkthroughs run twice per workspace. |

Core helpers (all from `@erp/core`): `defineTable`, `toDb`, `route`, `audit`, `nextNumber`, `assertTransition`, `assertStatus`, `today`, `round2`, `round3`, `can`, errors, and zod helpers `zId zDate zOptDate zMoney zPositive zQty zPercent zText zName zOptText zEmail zRef zListQuery`.

## 2. Template

`modules/<name>/package.json`

```json
{
  "name": "@erp/<name>",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "One line in plain words.",
  "exports": { ".": "./src/index.ts" },
  "files": ["src", "README.md"],
  "dependencies": { "@erp/core": "*" },
  "peerDependencies": { "zod": ">=4" }
}
```

`modules/<name>/src/index.ts`

```ts
import { z } from "zod";
import {
  assertTransition, audit, defineTable, nextNumber, notFound, route, today, toDb, zName, zOptText,
  type Ctx, type ModuleManifest, type Pool, type Db, type RouteGroup, type StatusMachine,
} from "@erp/core";

export const TICKET_STATUSES = ["open", "done", "cancelled"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
/** Which status can follow which. Exported so guides and tests check against it. */
export const TICKET_FLOW: StatusMachine<TicketStatus> = { open: ["done", "cancelled"], done: ["open"], cancelled: [] };

export interface Ticket {
  id: string; workspaceId: string; number: string; title: string;
  note: string | null; status: TicketStatus; createdAt: string;
}

const tickets = defineTable<Ticket>("tk_tickets", {
  id: "text", workspaceId: "text", number: "text", title: "text", note: "text", status: "text", createdAt: "time",
});

export const manifest: ModuleManifest = {
  name: "tickets",
  dependsOn: ["core"],
  permissions: { "tickets.manage": "Create and close tickets" },
  migrations: [{
    name: "001_init",
    sql: `
create table tk_tickets (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  number text not null,
  title text not null,
  note text,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  unique (workspace_id, number)
);`,
  }],
};

export const zTicket = z.object({ title: zName(200), note: zOptText(2000) });

export interface TicketOptions { db: Pool | Db }
export type Tickets = ReturnType<typeof createTickets>;

export function createTickets(options: TicketOptions) {
  const db = toDb(options.db);

  async function move(ctx: Ctx, id: string, to: TicketStatus) {
    return db.tx(async (q) => {
      const t = await tickets.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
      if (!t) throw notFound("Ticket");
      assertTransition(TICKET_FLOW, t.status, to, "ticket");
      const [after] = await tickets.update(q, { id }, { status: to });
      await audit(q, ctx, { module: "tickets", entity: "ticket", entityId: id, ref: t.number, action: to });
      return after!;
    });
  }

  return {
    list: (ctx: Ctx) => tickets.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "created_at desc" }),
    async get(ctx: Ctx, id: string) {
      const t = await tickets.one(db, { workspaceId: ctx.workspaceId, id });
      if (!t) throw notFound("Ticket");
      return t;
    },
    async create(ctx: Ctx, input: z.input<typeof zTicket>) {
      const d = zTicket.parse(input);
      return db.tx(async (q) => {
        const number = await nextNumber(q, ctx, "tickets.ticket", "TK-{seq:4}", today(ctx));
        const t = await tickets.insert(q, { workspaceId: ctx.workspaceId, number, ...d });
        await audit(q, ctx, { module: "tickets", entity: "ticket", entityId: t.id, ref: number, action: "create" });
        return t;
      });
    },
    close: (ctx: Ctx, id: string) => move(ctx, id, "done"),
    reopen: (ctx: Ctx, id: string) => move(ctx, id, "open"),
  };
}

export function ticketRoutes(service: Tickets): RouteGroup {
  return {
    prefix: "tickets",
    routes: [
      route.get("", null, (ctx) => service.list(ctx)),
      route.post("", "tickets.manage", (ctx, { body }) => service.create(ctx, body as z.input<typeof zTicket>)),
      route.get(":id", null, (ctx, { params }) => service.get(ctx, params.id!)),
      route.post(":id/close", "tickets.manage", (ctx, { params }) => service.close(ctx, params.id!)),
      route.post(":id/reopen", "tickets.manage", (ctx, { params }) => service.reopen(ctx, params.id!)),
    ],
  };
}
```

`modules/<name>/test/<name>.test.ts`

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createTickets, manifest } from "@erp/tickets";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("tickets", () => {
  let pool: Pool;
  let t: ReturnType<typeof createTickets>;
  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    t = createTickets({ db: pool });
  });

  it("numbers tickets and follows the flow", async () => {
    const a = await t.create(ctx, { title: "Printer jam" });
    expect(a.number).toBe("TK-0001");
    await t.close(ctx, a.id);
    await rejects(t.close(ctx, a.id), /can't go from "done" to "done"/);
  });

  it("keeps workspaces apart", async () => {
    const a = await t.create(ctx, { title: "Printer jam" });
    await rejects(t.get(otherCtx, a.id), /not found/);
  });
});
```

`test/db.ts` gives you `testDb(manifests)` (in-memory PGlite), `ctx` (workspace `acme`, actor `asha@acme.test`, every permission, Asia/Kolkata), `otherCtx` (workspace `globex`) and `rejects(promise, /message/)`.

After creating the folder, run `npm install` once so the workspace links `@erp/<name>`.

## 3. Put it on the demo site

All under `app/_lib/`. The tests named in brackets fail until the step is done.

1. **erp.ts**: import `manifest`, `createX` and `xRoutes`; add the manifest to `manifests` (after anything in `dependsOn`), create the service (pass ports), add it to `services` and its routes to `groups`.
2. **catalog.ts**: one `INFO` entry `{ name, title, group, summary, from }`. Groups are sell, buy, money, people, control, base, admin. A package without a manifest (like `ui`) is not a module: leave it out.
3. **guides.ts**: plain-words guide: `plain`, `who`, `before`/`after` (with `why`), `actions`, `rules`, `terms`, and statuses with next/previous steps. [guides.test checks the statuses and moves against your exported `*_STATUSES` and `*_FLOW`; add your flow to its list.]
4. **scenarios.ts**: a walkthrough of 5–10 steps a lay person can follow. Use `{{run}}` in anything that must be unique, `save` to keep ids, `expect: 409` for a refusal you want to show, `check` for fields, `as` to act as another person. [scenarios.test runs every walkthrough twice in one workspace, so each step must pass on a repeat run.]
5. **screens.ts**: point-and-click screen: `views` with `list` (path, rows, columns, empty), `create` (fields), `detail`, `steps`, `actions` (with `when` by status and `prefill`), `report` (path, params), or `forms` (step-by-step forms on the page; `remember: { token: "token" }` fills later fields named `token` from the answer, as the sign-in screens do). [screens.test checks every path matches a mounted route and every list and report loads.]
6. **READMEs**: `modules/<name>/README.md` (what it does, options, routes, statuses) and a row in the root README table.

`next.config.ts` picks up every folder under `modules/` for `transpilePackages`, so no change is needed there.

## 4. Check it

```sh
npx tsc --noEmit -p .                      # types
npx vitest run modules/<name>              # your module
npx vitest run app/_lib                    # guides, walkthroughs, screens
npx vitest run                             # everything
npm run build                              # the site
```

If every test fails at `describe()` with "Cannot read properties of undefined (reading 'config')", it's a stale Vite cache: `rm -rf node_modules/.vite node_modules/.vitest-cache node_modules/.vite-temp` and run again.

## 5. Gotchas

- Files in the working tree use CRLF. A script that matches text must first do `.replace(/\r\n/g, "\n")`.
- `rowCount` isn't reliable across drivers: use `returning 1` and `rows.length`.
- The demo signs in as `visitor@demo` (admin). Other personas are `manager@demo` and `owner@demo`. Modules that check emails (employees) need real-looking addresses, e.g. `asha.{{run}}@example.com`.
- Next.js can't pass functions to client components. Screen specs hold functions (date defaults), so the client looks the screen up by module name.
- UI pieces come from `@erp/ui` (`modules/ui`): `Button`, `Pill`, `DataTable`, `Modal`, `Drawer`, `Steps`, `EmptyState`, `Stamp`, `useToast` and more, with `@erp/ui/ui.css`. Browse them at `/ui`.
