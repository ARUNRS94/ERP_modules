import { z } from "zod";
import {
  assertStatus,
  audit,
  conflict,
  defineTable,
  EPSILON,
  forbidden,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  round3,
  route,
  today,
  toDb,
  zListQuery,
  zOptDate,
  zOptRef,
  zOptText,
  zQty,
  zRef,
  zText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StockPort,
} from "@erp/core";

/**
 * An indent is a request for material from a site, kitchen or department. It climbs an approval chain
 * (each step a role; any step may cut quantities, send it back or reject it) and is then fulfilled from
 * stores, possibly in parts.
 */
export type IndentStatus = "pending" | "sent_back" | "approved" | "partially_fulfilled" | "fulfilled" | "rejected" | "closed" | "cancelled";

export interface Indent {
  id: string;
  workspaceId: string;
  indentNo: string;
  /** WAREHOUSE (fulfilled from stores) or DIRECT (bought for the site), or your own routes. */
  route: string;
  /** Who it is for: a site, kitchen, department or project (free id plus name). */
  requesterUnitId: string | null;
  requesterUnitName: string | null;
  /** Inventory location stores issue from. */
  fromLocationId: string | null;
  priority: "normal" | "urgent";
  neededBy: string | null;
  purpose: string | null;
  status: IndentStatus;
  /** The approval roles, copied from the settings when raised so later changes don't affect it. */
  chain: string[];
  /** Index into chain of the step waiting to act (equals chain length once approved). */
  step: number;
  raisedBy: string | null;
  raisedAt: string;
  updatedAt: string;
}

export interface IndentLine {
  id: string;
  indentId: string;
  lineNo: number;
  itemId: string | null;
  name: string;
  uom: string;
  requestedQty: number;
  /** What the approvers allowed (starts as requested; each step may lower it). */
  approvedQty: number;
  fulfilledQty: number;
  note: string | null;
}

export interface IndentAction {
  id: string;
  indentId: string;
  action: "raise" | "approve" | "send_back" | "reject" | "resubmit" | "fulfil" | "close" | "cancel";
  role: string | null;
  step: number | null;
  actor: string | null;
  note: string | null;
  details: Record<string, unknown>;
  at: string;
}

const indents = defineTable<Indent>("ix_indents", {
  id: "text",
  workspaceId: "text",
  indentNo: "text",
  route: "text",
  requesterUnitId: "text",
  requesterUnitName: "text",
  fromLocationId: "text",
  priority: "text",
  neededBy: "date",
  purpose: "text",
  status: "text",
  chain: "json",
  step: "int",
  raisedBy: "text",
  raisedAt: "time",
  updatedAt: "time",
});

const lines = defineTable<IndentLine>("ix_lines", {
  id: "text",
  indentId: "text",
  lineNo: "int",
  itemId: "text",
  name: "text",
  uom: "text",
  requestedQty: "num",
  approvedQty: "num",
  fulfilledQty: "num",
  note: "text",
});

const actions = defineTable<IndentAction>("ix_actions", {
  id: "text",
  indentId: "text",
  action: "text",
  role: "text",
  step: "int",
  actor: "text",
  note: "text",
  details: "json",
  at: "time",
});

export const manifest: ModuleManifest = {
  name: "indents",
  dependsOn: ["core"],
  permissions: {
    "indents.view": "See indents",
    "indents.raise": "Raise indents",
    "indents.approve": "Act on indents at your approval step",
    "indents.fulfil": "Issue material against approved indents",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table ix_indents (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  indent_no text not null,
  route text not null default 'WAREHOUSE',
  requester_unit_id text,
  requester_unit_name text,
  from_location_id text,
  priority text not null default 'normal' check (priority in ('normal', 'urgent')),
  needed_by date,
  purpose text,
  status text not null default 'pending',
  chain jsonb not null default '[]'::jsonb,
  step int not null default 0,
  raised_by text,
  raised_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index ix_indents_no_uq on ix_indents (workspace_id, indent_no);
create index ix_indents_status_idx on ix_indents (workspace_id, status, step);

create table ix_lines (
  id uuid primary key default gen_random_uuid(),
  indent_id uuid not null references ix_indents(id) on delete cascade,
  line_no int not null,
  item_id text,
  name text not null,
  uom text not null default 'nos',
  requested_qty numeric(14,3) not null check (requested_qty > 0),
  approved_qty numeric(14,3) not null check (approved_qty >= 0),
  fulfilled_qty numeric(14,3) not null default 0,
  note text
);
create index ix_lines_indent_idx on ix_lines (indent_id);

create table ix_actions (
  id uuid primary key default gen_random_uuid(),
  indent_id uuid not null references ix_indents(id) on delete cascade,
  action text not null,
  role text,
  step int,
  actor text,
  note text,
  details jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index ix_actions_indent_idx on ix_actions (indent_id, at);
`,
    },
  ],
};

const zLine = z.object({
  itemId: zOptRef,
  name: zText(200).min(1, "Enter the item."),
  uom: zText(16).default("nos"),
  requestedQty: z.number().positive("Quantity must be above 0."),
  note: zOptText(500),
});

export const zIndentInput = z.object({
  route: zText(30).min(1).default("WAREHOUSE"),
  requesterUnitId: zOptRef,
  requesterUnitName: zOptText(200),
  fromLocationId: zOptRef,
  priority: z.enum(["normal", "urgent"]).default("normal"),
  neededBy: zOptDate,
  purpose: zOptText(1000),
  lines: z.array(zLine).min(1, "Add at least one item.").max(300),
});
export type IndentInput = z.input<typeof zIndentInput>;

export interface IndentsOptions {
  db: Pool | Db;
  /**
   * Roles that approve, in order, per route (or one list for all). The person acting must hold the
   * step's role in ctx.roles. Default ["manager"]. Freshmakers used ["OPS_HEAD"] for warehouse indents
   * and ["OPS_HEAD", "SCM_MANAGER"] for direct ones.
   */
  approvalChain?: readonly string[] | Record<string, readonly string[]>;
  /** Roles that may act at any step (e.g. "admin"). Default ["admin"]. */
  overrideRoles?: readonly string[];
  /** Issue fulfilled quantities from stock (lines with an item). */
  stock?: StockPort;
  numberPattern?: string;
  yearStartMonth?: number;
}

export type Indents = ReturnType<typeof createIndents>;

export function createIndents(options: IndentsOptions) {
  const db = toDb(options.db);
  const overrideRoles = options.overrideRoles ?? ["admin"];

  const chainFor = (routeName: string): string[] => {
    const c = options.approvalChain ?? ["manager"];
    return [...(Array.isArray(c) ? c : ((c as Record<string, readonly string[]>)[routeName] ?? ["manager"]))];
  };

  async function load(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const i = await indents.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!i) throw notFound("Indent");
    return i;
  }

  const log = (q: Queryable, ctx: Ctx, i: Indent, action: IndentAction["action"], extra: Partial<IndentAction> = {}) =>
    actions.insert(q, { indentId: i.id, action, actor: ctx.actor ?? null, details: {}, ...extra });

  /** The role ctx acts as at the indent's current step, or throws. */
  function stepRole(ctx: Ctx, i: Indent) {
    assertStatus(i.status, ["pending"], `${i.indentNo} is ${i.status.replace(/_/g, " ")}: it is not waiting for approval.`);
    const role = i.chain[i.step]!;
    const held = ctx.roles ?? [];
    if (!held.includes(role) && !held.some((r) => overrideRoles.includes(r))) throw forbidden(`${i.indentNo} is waiting for ${role.replace(/_/g, " ").toLowerCase()} approval.`);
    return role;
  }

  async function touch(q: Queryable, i: Indent, values: Partial<Indent>) {
    const [updated] = await indents.update(q, { id: i.id }, { ...values, updatedAt: new Date().toISOString() });
    return updated!;
  }

  async function replaceLines(q: Queryable, indentId: string, input: z.output<typeof zLine>[]) {
    await lines.remove(q, { indentId });
    return lines.insertMany(q, input.map((l, n) => ({ ...l, indentId, lineNo: n + 1, approvedQty: l.requestedQty, fulfilledQty: 0 })));
  }

  return {
    async get(ctx: Ctx, id: string) {
      const i = await load(db, ctx, id);
      const [ls, history] = await Promise.all([lines.find(db, { indentId: id }, { orderBy: "line_no" }), actions.find(db, { indentId: id }, { orderBy: "at, id" })]);
      return {
        ...i,
        lines: ls.map((l) => ({ ...l, pendingQty: ["approved", "partially_fulfilled"].includes(i.status) ? Math.max(0, round3(l.approvedQty - l.fulfilledQty)) : 0 })),
        history,
        waitingFor: i.status === "pending" ? (i.chain[i.step] ?? null) : null,
      };
    },

    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { status?: IndentStatus; route?: string; requesterUnitId?: string; mine?: boolean } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${indents.cols("i")} from ix_indents i
         where i.workspace_id = $1 and ($2::text is null or i.status = $2) and ($3::text is null or i.route = $3)
           and ($4::text is null or i.requester_unit_id = $4) and ($5::text is null or i.raised_by = $5)
           and ($6::text is null or i.indent_no ilike '%' || $6 || '%' or i.requester_unit_name ilike '%' || $6 || '%' or i.purpose ilike '%' || $6 || '%')
         order by (i.priority = 'urgent') desc, i.raised_at desc limit $7 offset $8`,
        [ctx.workspaceId, query.status ?? null, query.route ?? null, query.requesterUnitId ?? null, query.mine ? (ctx.actor ?? "") : null, search || null, limit, offset],
      );
      return rows.map(indents.map);
    },

    /** Indents waiting at a step the person's roles can act on. */
    async awaitingMe(ctx: Ctx) {
      const held = ctx.roles ?? [];
      const all = held.some((r) => overrideRoles.includes(r));
      const { rows } = await db.query(
        `select ${indents.cols("i")} from ix_indents i
         where i.workspace_id = $1 and i.status = 'pending' and ($2 or (i.chain ->> i.step) = any($3))
         order by (i.priority = 'urgent') desc, i.needed_by nulls last, i.raised_at`,
        [ctx.workspaceId, all, held],
      );
      return rows.map(indents.map);
    },

    async raise(ctx: Ctx, input: IndentInput) {
      const d = zIndentInput.parse(input);
      const chain = chainFor(d.route);
      if (!chain.length) throw invalid(`No approval chain is set for ${d.route} indents.`);
      return db.tx(async (q) => {
        const indentNo = await nextNumber(q, ctx, "indents.indent", options.numberPattern ?? "IND-{seq:5}", today(ctx), options);
        const { lines: input, ...header } = d;
        const i = await indents.insert(q, { ...header, workspaceId: ctx.workspaceId, indentNo, status: "pending", chain, step: 0, raisedBy: ctx.actor ?? null });
        await replaceLines(q, i.id, input);
        await log(q, ctx, i, "raise", { details: { lines: input.length } });
        await audit(q, ctx, { module: "indents", entity: "indent", entityId: i.id, ref: indentNo, action: "create", details: { route: d.route, unit: d.requesterUnitName } });
        return i;
      });
    },

    /** Approves the current step, optionally lowering quantities ({ lineId: qty }). The last step approves the indent. */
    async approve(ctx: Ctx, id: string, input: { quantities?: Record<string, number>; note?: string | null } = {}) {
      const d = z.object({ quantities: z.record(z.string(), zQty).default({}), note: zOptText(1000) }).parse(input);
      return db.tx(async (q) => {
        const i = await load(q, ctx, id, true);
        const role = stepRole(ctx, i);
        const ls = await lines.find(q, { indentId: id }, { lock: true });
        const changes: Array<{ name: string; from: number; to: number }> = [];
        for (const [lineId, qty] of Object.entries(d.quantities)) {
          const l = ls.find((x) => x.id === lineId);
          if (!l) throw notFound("Indent line");
          if (qty > l.approvedQty + EPSILON) throw invalid(`${l.name}: approve at most ${l.approvedQty} ${l.uom} (approvals can only lower quantities).`);
          if (Math.abs(qty - l.approvedQty) > EPSILON) {
            changes.push({ name: l.name, from: l.approvedQty, to: qty });
            await lines.update(q, { id: l.id }, { approvedQty: round3(qty) });
          }
        }
        const after = await lines.find(q, { indentId: id });
        if (after.every((l) => l.approvedQty < EPSILON)) throw invalid("Nothing is left to approve: reject it instead.");
        const step = i.step + 1;
        const updated = await touch(q, i, { step, status: step >= i.chain.length ? "approved" : "pending" });
        await log(q, ctx, i, "approve", { role, step: i.step, note: d.note, details: { changes } });
        return updated;
      });
    },

    /** Returns the indent to whoever raised it, to change and resubmit. */
    async sendBack(ctx: Ctx, id: string, note: string) {
      const why = z.string().trim().min(1, "Say what needs changing.").max(1000).parse(note);
      return db.tx(async (q) => {
        const i = await load(q, ctx, id, true);
        const role = stepRole(ctx, i);
        const updated = await touch(q, i, { status: "sent_back" });
        await log(q, ctx, i, "send_back", { role, step: i.step, note: why });
        return updated;
      });
    },

    async reject(ctx: Ctx, id: string, note: string) {
      const why = z.string().trim().min(1, "Say why it is rejected.").max(1000).parse(note);
      return db.tx(async (q) => {
        const i = await load(q, ctx, id, true);
        const role = stepRole(ctx, i);
        const updated = await touch(q, i, { status: "rejected" });
        await log(q, ctx, i, "reject", { role, step: i.step, note: why });
        return updated;
      });
    },

    /** The requester's corrected indent goes back to the first approval step. */
    async resubmit(ctx: Ctx, id: string, input: IndentInput) {
      const d = zIndentInput.parse(input);
      return db.tx(async (q) => {
        const i = await load(q, ctx, id, true);
        assertStatus(i.status, ["sent_back"], `${i.indentNo} is ${i.status.replace(/_/g, " ")}: only sent-back indents can be changed.`);
        const { lines: input, ...header } = d;
        const updated = await touch(q, i, { ...header, status: "pending", step: 0, chain: chainFor(d.route) });
        await replaceLines(q, id, input);
        await log(q, ctx, i, "resubmit");
        return updated;
      });
    },

    /** Issues approved quantities. With stock wired, item lines are issued from the indent's location. */
    async fulfil(ctx: Ctx, id: string, input: { lines: Array<{ lineId: string; quantity: number }>; note?: string | null }) {
      const d = z.object({ lines: z.array(z.object({ lineId: zRef, quantity: z.number().positive() })).min(1, "Enter what is issued."), note: zOptText(1000) }).parse(input);
      return db.tx(async (q) => {
        const i = await load(q, ctx, id, true);
        assertStatus(i.status, ["approved", "partially_fulfilled"], `${i.indentNo} is ${i.status.replace(/_/g, " ")}: it can't be fulfilled.`);
        const ls = await lines.find(q, { indentId: id }, { lock: true });
        for (const f of d.lines) {
          const l = ls.find((x) => x.id === f.lineId);
          if (!l) throw notFound("Indent line");
          const total = round3(l.fulfilledQty + f.quantity);
          if (total > l.approvedQty + EPSILON) throw invalid(`Only ${round3(l.approvedQty - l.fulfilledQty)} ${l.uom} of ${l.name} is still approved.`);
          await lines.update(q, { id: l.id }, { fulfilledQty: total });
          l.fulfilledQty = total;
          if (options.stock && l.itemId) {
            await options.stock.issue(q, ctx, { itemId: l.itemId, locationId: i.fromLocationId, quantity: f.quantity, refType: "indent", refId: i.id, refNo: i.indentNo, note: i.requesterUnitName });
          }
        }
        const complete = ls.every((l) => l.fulfilledQty + EPSILON >= l.approvedQty);
        const updated = await touch(q, i, { status: complete ? "fulfilled" : "partially_fulfilled" });
        await log(q, ctx, i, "fulfil", { note: d.note, details: { lines: d.lines } });
        return updated;
      });
    },

    /** Short-closes an approved indent: the rest won't be issued. */
    async close(ctx: Ctx, id: string, note: string) {
      const why = z.string().trim().min(1, "Say why it is being closed.").max(1000).parse(note);
      return db.tx(async (q) => {
        const i = await load(q, ctx, id, true);
        assertStatus(i.status, ["approved", "partially_fulfilled"], `${i.indentNo} is ${i.status.replace(/_/g, " ")}.`);
        const updated = await touch(q, i, { status: "closed" });
        await log(q, ctx, i, "close", { note: why });
        return updated;
      });
    },

    /** The requester withdraws an indent nothing has been issued against. */
    async cancel(ctx: Ctx, id: string, note: string) {
      const why = z.string().trim().min(1, "Give a reason for cancelling.").max(1000).parse(note);
      return db.tx(async (q) => {
        const i = await load(q, ctx, id, true);
        const { rows } = await q.query("select 1 from ix_lines where indent_id = $1 and fulfilled_qty > 0 limit 1", [id]);
        if (rows.length) throw conflict(`Material was issued on ${i.indentNo}: close it instead.`);
        assertStatus(i.status, ["pending", "sent_back", "approved"], `${i.indentNo} is ${i.status.replace(/_/g, " ")}: it can't be cancelled.`);
        if (i.raisedBy && ctx.actor !== i.raisedBy && !(ctx.roles ?? []).some((r) => overrideRoles.includes(r))) throw forbidden("Only the person who raised it can cancel it.");
        const updated = await touch(q, i, { status: "cancelled" });
        await log(q, ctx, i, "cancel", { note: why });
        return updated;
      });
    },

    withTx: (q: Queryable) => createIndents({ ...options, db: inTransaction(q) }),
  };
}

export function indentRoutes(service: Indents): RouteGroup {
  const note = z.object({ note: z.string() });
  const listQuery = zListQuery.extend({
    status: z.enum(["pending", "sent_back", "approved", "partially_fulfilled", "fulfilled", "rejected", "closed", "cancelled"]).optional(),
    route: z.string().optional(),
    requesterUnitId: z.string().optional(),
    mine: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  });
  return {
    prefix: "indents",
    routes: [
      route.get("", "indents.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "indents.raise", (ctx, { body }) => service.raise(ctx, body as IndentInput)),
      route.get("awaiting-me", "indents.approve", (ctx) => service.awaitingMe(ctx)),
      route.get(":id", "indents.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put(":id", "indents.raise", (ctx, { params, body }) => service.resubmit(ctx, params.id!, body as IndentInput)),
      route.post(":id/approve", "indents.approve", (ctx, { params, body }) => service.approve(ctx, params.id!, (body ?? {}) as never)),
      route.post(":id/send-back", "indents.approve", (ctx, { params, body }) => service.sendBack(ctx, params.id!, note.parse(body).note)),
      route.post(":id/reject", "indents.approve", (ctx, { params, body }) => service.reject(ctx, params.id!, note.parse(body).note)),
      route.post(":id/fulfil", "indents.fulfil", (ctx, { params, body }) => service.fulfil(ctx, params.id!, body as never)),
      route.post(":id/close", "indents.fulfil", (ctx, { params, body }) => service.close(ctx, params.id!, note.parse(body).note)),
      route.post(":id/cancel", "indents.raise", (ctx, { params, body }) => service.cancel(ctx, params.id!, note.parse(body).note)),
    ],
  };
}

