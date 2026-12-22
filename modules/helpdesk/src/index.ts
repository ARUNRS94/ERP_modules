import { z } from "zod";
import {
  assertTransition,
  audit,
  conflict,
  defineTable,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  route,
  today,
  toDb,
  zName,
  zOptRef,
  zOptText,
  zText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type PartyDirectory,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/**
 * Helpdesk: customers' questions and problems as tickets, each with a deadline to answer and a
 * deadline to solve (the SLA) set by its priority. Agents reply to the customer or leave internal
 * notes; waiting on the customer stops the clock; solved tickets close on their own after a few
 * quiet days; customers rate how it went.
 */

export const TICKET_STATUSES = ["new", "open", "pending", "resolved", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_FLOW: StatusMachine<TicketStatus> = {
  new: ["open", "pending", "resolved", "closed"],
  open: ["pending", "resolved"],
  pending: ["open", "resolved"],
  resolved: ["open", "closed"],
  closed: [],
};

export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const CHANNELS = ["email", "phone", "web", "whatsapp", "chat"] as const;

/** Hours to the first answer and to a solution, by priority (calendar hours). */
export const DEFAULT_SLA: Record<Priority, { firstHours: number; resolveHours: number }> = {
  urgent: { firstHours: 1, resolveHours: 4 },
  high: { firstHours: 4, resolveHours: 24 },
  normal: { firstHours: 8, resolveHours: 48 },
  low: { firstHours: 24, resolveHours: 96 },
};

export interface Ticket {
  id: string;
  workspaceId: string;
  number: string;
  subject: string;
  requesterName: string;
  requesterEmail: string | null;
  customerId: string | null;
  channel: (typeof CHANNELS)[number];
  priority: Priority;
  category: string | null;
  status: TicketStatus;
  assignee: string | null;
  tags: string[];
  firstResponseDue: string;
  resolveDue: string;
  firstRespondedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  /** Set while waiting on the customer: the solve clock is stopped. */
  pausedAt: string | null;
  reopened: number;
  satisfaction: number | null;
  satisfactionNote: string | null;
  closeReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  workspaceId: string;
  ticketId: string;
  author: string;
  fromCustomer: boolean;
  /** Internal notes are for agents only. */
  internal: boolean;
  body: string;
  createdAt: string;
}

export interface Macro {
  workspaceId: string;
  key: string;
  name: string;
  /** May use {requester}, {number} and {agent}. */
  body: string;
  /** Status to move the ticket to after sending, if any. */
  setStatus: TicketStatus | null;
}

const tickets = defineTable<Ticket>("hd_tickets", {
  id: "text", workspaceId: "text", number: "text", subject: "text", requesterName: "text", requesterEmail: "text", customerId: "text",
  channel: "text", priority: "text", category: "text", status: "text", assignee: "text", tags: "json", firstResponseDue: "time",
  resolveDue: "time", firstRespondedAt: "time", resolvedAt: "time", closedAt: "time", pausedAt: "time", reopened: "int",
  satisfaction: "int", satisfactionNote: "text", closeReason: "text", createdAt: "time", updatedAt: "time",
});
const messages = defineTable<Message>("hd_messages", { id: "text", workspaceId: "text", ticketId: "text", author: "text", fromCustomer: "bool", internal: "bool", body: "text", createdAt: "time" });
const macros = defineTable<Macro>("hd_macros", { workspaceId: "text", key: "text", name: "text", body: "text", setStatus: "text" });

export const manifest: ModuleManifest = {
  name: "helpdesk",
  dependsOn: ["core"],
  permissions: {
    "helpdesk.view": "See tickets",
    "helpdesk.work": "Raise, answer, assign and solve tickets",
    "helpdesk.admin": "Change response times and canned replies",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table hd_tickets (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  number text not null,
  subject text not null,
  requester_name text not null,
  requester_email text,
  customer_id text,
  channel text not null,
  priority text not null,
  category text,
  status text not null default 'new',
  assignee text,
  tags jsonb not null default '[]'::jsonb,
  first_response_due timestamptz not null,
  resolve_due timestamptz not null,
  first_responded_at timestamptz,
  resolved_at timestamptz,
  closed_at timestamptz,
  paused_at timestamptz,
  reopened int not null default 0,
  satisfaction int,
  satisfaction_note text,
  close_reason text,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (workspace_id, number)
);
create index hd_tickets_queue_idx on hd_tickets (workspace_id, status, priority);

create table hd_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  ticket_id uuid not null references hd_tickets(id),
  author text not null,
  from_customer boolean not null default false,
  internal boolean not null default false,
  body text not null,
  created_at timestamptz not null
);
create index hd_messages_ticket_idx on hd_messages (ticket_id, created_at);

create table hd_macros (
  workspace_id text not null,
  key text not null,
  name text not null,
  body text not null,
  set_status text,
  primary key (workspace_id, key)
);

create table hd_sla (
  workspace_id text not null,
  priority text not null,
  first_hours numeric(6,2) not null,
  resolve_hours numeric(7,2) not null,
  primary key (workspace_id, priority)
);
`,
    },
  ],
};

export const zTicket = z.object({
  subject: zName(200),
  body: zText(10000).min(1, "Say what the problem is."),
  requesterName: zName(120),
  requesterEmail: z.email("Enter a valid email.").max(160).nullish(),
  customerId: zOptRef,
  channel: z.enum(CHANNELS).default("email"),
  priority: z.enum(PRIORITIES).default("normal"),
  category: zOptText(60),
  tags: z.array(zText(40).min(1)).max(20).default([]),
  assignee: zOptText(160),
});
export type TicketInput = z.input<typeof zTicket>;

const zMacro = z.object({
  key: z.string().trim().regex(/^[a-z][a-z0-9_-]{0,39}$/, "Use lowercase letters, digits, - or _ for the key."),
  name: zName(80),
  body: zText(5000).min(1, "Write the reply."),
  setStatus: z.enum(TICKET_STATUSES).nullish().transform((v) => v ?? null),
});

/** How a ticket stands against its deadlines at a moment. */
export function slaOf(t: Pick<Ticket, "firstResponseDue" | "resolveDue" | "firstRespondedAt" | "resolvedAt" | "pausedAt" | "status">, now: Date) {
  const ms = now.getTime();
  const left = (due: string) => Math.round((new Date(due).getTime() - ms) / 60_000);
  const first = t.firstRespondedAt
    ? { state: new Date(t.firstRespondedAt) <= new Date(t.firstResponseDue) ? "met" : "missed", minutesLeft: null }
    : { state: ms > new Date(t.firstResponseDue).getTime() ? "breached" : "due", minutesLeft: left(t.firstResponseDue) };
  const resolve =
    t.status === "resolved" || t.status === "closed"
      ? { state: t.resolvedAt && new Date(t.resolvedAt) <= new Date(t.resolveDue) ? "met" : "missed", minutesLeft: null }
      : t.pausedAt
        ? { state: "paused", minutesLeft: left(t.resolveDue) + Math.round((ms - new Date(t.pausedAt).getTime()) / 60_000) }
        : { state: ms > new Date(t.resolveDue).getTime() ? "breached" : "due", minutesLeft: left(t.resolveDue) };
  return { firstResponse: first as { state: "met" | "missed" | "breached" | "due"; minutesLeft: number | null }, resolve: resolve as { state: "met" | "missed" | "breached" | "due" | "paused"; minutesLeft: number | null } };
}

export interface HelpdeskOptions {
  db: Pool | Db;
  customers?: PartyDirectory;
  /** Days a solved ticket waits for the customer before closing on its own. Default 3. */
  autoCloseDays?: number;
  /** The clock (for tests). */
  now?: () => Date;
  /** Tells the customer about a public reply (by email…). Failures don't stop the reply. */
  notifyCustomer?(ticket: Ticket, message: Message): void | Promise<void>;
}

export type Helpdesk = ReturnType<typeof createHelpdesk>;

export function createHelpdesk(options: HelpdeskOptions) {
  const db = toDb(options.db);
  const now = options.now ?? (() => new Date());
  const autoCloseDays = options.autoCloseDays ?? 3;
  const iso = (d: Date) => d.toISOString();
  const plusHours = (from: string | Date, h: number) => new Date(new Date(from).getTime() + h * 3_600_000).toISOString();

  async function slaFor(q: Queryable, ctx: Ctx, p: Priority) {
    const { rows } = await q.query("select first_hours::float8 as f, resolve_hours::float8 as r from hd_sla where workspace_id = $1 and priority = $2", [ctx.workspaceId, p]);
    return rows[0] ? { firstHours: Number(rows[0].f), resolveHours: Number(rows[0].r) } : DEFAULT_SLA[p];
  }
  const getTicket = async (q: Queryable, ctx: Ctx, id: string, lock = false) => {
    if (!z.uuid().safeParse(id).success) throw notFound("Ticket");
    const t = await tickets.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!t) throw notFound("Ticket");
    return t;
  };
  const withSla = (t: Ticket) => ({ ...t, sla: slaOf(t, now()) });
  const log = (q: Queryable, ctx: Ctx, t: Pick<Ticket, "id" | "number">, action: string, details?: Record<string, unknown>) =>
    audit(q, ctx, { module: "helpdesk", entity: "ticket", entityId: t.id, ref: t.number, action, details });

  /** Moves a ticket, keeping the clocks right: waiting stops the solve clock, solving and reopening stamp times. */
  async function moveTo(q: Queryable, ctx: Ctx, t: Ticket, to: TicketStatus, reason?: string | null) {
    assertTransition(TICKET_FLOW, t.status, to, "ticket");
    if (to === "closed" && t.status === "new" && !reason) throw invalid("Say why it is closed without an answer (spam, duplicate…).", "reason");
    const at = iso(now());
    const values: Partial<Ticket> = { status: to, updatedAt: at };
    if (t.pausedAt && to !== "pending") {
      values.resolveDue = new Date(new Date(t.resolveDue).getTime() + (Date.parse(at) - Date.parse(t.pausedAt))).toISOString();
      values.pausedAt = null;
    }
    if (to === "pending") values.pausedAt = at;
    if (to === "resolved") values.resolvedAt = at;
    if (to === "open" && t.status === "resolved") Object.assign(values, { resolvedAt: null, reopened: t.reopened + 1 });
    if (to === "closed") Object.assign(values, { closedAt: at, closeReason: reason ?? null, resolvedAt: t.resolvedAt ?? at });
    const [row] = await tickets.update(q, { id: t.id }, values);
    await log(q, ctx, t, to === "open" && t.status === "resolved" ? "reopen" : to, reason ? { reason } : undefined);
    return row!;
  }

  async function addMessage(q: Queryable, ctx: Ctx, t: Ticket, m: { author: string; body: string; fromCustomer: boolean; internal: boolean }) {
    return messages.insert(q, { workspaceId: ctx.workspaceId, ticketId: t.id, ...m, createdAt: iso(now()) });
  }

  async function agentReply(q: Queryable, ctx: Ctx, t: Ticket, body: string, internal: boolean, status?: TicketStatus | null) {
    if (t.status === "closed") throw conflict(`${t.number} is closed. Open a new ticket.`);
    const m = await addMessage(q, ctx, t, { author: ctx.actor ?? "agent", body, fromCustomer: false, internal });
    let row = t;
    if (!internal) {
      const values: Partial<Ticket> = { updatedAt: iso(now()) };
      if (!t.firstRespondedAt) values.firstRespondedAt = m.createdAt;
      if (!t.assignee && ctx.actor) values.assignee = ctx.actor;
      row = (await tickets.update(q, { id: t.id }, values))[0]!;
    }
    const target = status ?? (!internal && row.status === "new" ? "open" : null);
    if (target && target !== row.status) row = await moveTo(q, ctx, row, target);
    await log(q, ctx, t, internal ? "note" : "reply", { status: row.status });
    return { ticket: row, message: m };
  }

  const service = {
    /** Raises a ticket with the customer's first message. Deadlines come from its priority. */
    async create(ctx: Ctx, input: TicketInput) {
      const d = zTicket.parse(input);
      return db.tx(async (q) => {
        if (d.customerId && options.customers && !(await options.customers.get(q, ctx.workspaceId, d.customerId))) throw notFound("Customer");
        const sla = await slaFor(q, ctx, d.priority);
        const at = iso(now());
        const number = await nextNumber(q, ctx, "helpdesk.ticket", "HD-{seq:5}", today(ctx, now()));
        const { body, ...rest } = d;
        const t = await tickets.insert(q, {
          ...rest, workspaceId: ctx.workspaceId, number, status: "new", reopened: 0,
          firstResponseDue: plusHours(at, sla.firstHours), resolveDue: plusHours(at, sla.resolveHours), createdAt: at, updatedAt: at,
        });
        await addMessage(q, ctx, t, { author: d.requesterEmail ?? d.requesterName, body, fromCustomer: true, internal: false });
        await log(q, ctx, t, "create", { priority: t.priority, channel: t.channel });
        return withSla(t);
      });
    },

    /** The queue. "me" as assignee means the person asking. `breached` lists only tickets past a deadline. */
    async list(ctx: Ctx, query: { status?: TicketStatus | "active"; priority?: Priority; assignee?: string; search?: string; breached?: boolean } = {}) {
      const assignee = query.assignee === "me" ? ctx.actor ?? "" : query.assignee === "none" ? "" : query.assignee;
      const { rows } = await db.query(
        `select ${tickets.cols("t")} from hd_tickets t where t.workspace_id = $1
           and ($2::text is null or ($2 = 'active' and t.status not in ('resolved', 'closed')) or t.status = $2)
           and ($3::text is null or t.priority = $3)
           and ($4::text is null or ($4 = '' and t.assignee is null) or t.assignee = $4)
           and ($5::text is null or t.subject ilike '%' || $5 || '%' or t.number ilike '%' || $5 || '%' or t.requester_name ilike '%' || $5 || '%' or t.requester_email ilike '%' || $5 || '%')
         order by array_position(array['urgent', 'high', 'normal', 'low'], t.priority), t.created_at limit 500`,
        [ctx.workspaceId, query.status ?? null, query.priority ?? null, assignee ?? null, query.search || null],
      );
      const list = rows.map((r) => withSla(tickets.map(r)));
      return query.breached ? list.filter((t) => t.sla.firstResponse.state === "breached" || t.sla.resolve.state === "breached") : list;
    },

    /** A ticket with its conversation. Internal notes are included: this is the agents' view. */
    async get(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const t = await getTicket(q, ctx, id);
        const thread = await messages.find(q, { ticketId: id }, { orderBy: "created_at" });
        return { ...withSla(t), messages: thread };
      });
    },

    /** The conversation as the customer sees it, without internal notes. */
    async customerView(ctx: Ctx, id: string) {
      const t = await getTicket(db, ctx, id);
      const thread = await messages.find(db, { ticketId: id, internal: false }, { orderBy: "created_at" });
      return { number: t.number, subject: t.subject, status: t.status, messages: thread.map((m) => ({ from: m.fromCustomer ? t.requesterName : "Support", body: m.body, at: m.createdAt })) };
    },

    /** An agent answers the customer (or leaves an internal note). Answering a new ticket opens it and stops its first-response clock. */
    async reply(ctx: Ctx, id: string, input: { body: string; internal?: boolean; status?: TicketStatus | null }) {
      const d = z.object({ body: zText(10000).min(1, "Write the reply."), internal: z.boolean().default(false), status: z.enum(TICKET_STATUSES).nullish() }).parse(input);
      const out = await db.tx(async (q) => agentReply(q, ctx, await getTicket(q, ctx, id, true), d.body, d.internal, d.status));
      if (!d.internal && options.notifyCustomer) {
        try {
          await options.notifyCustomer(out.ticket, out.message);
        } catch {
          // The reply is saved; telling the customer can be retried.
        }
      }
      return { ...withSla(out.ticket), message: out.message };
    },

    /** The customer writes back. A ticket waiting on them, or solved, opens again. */
    async customerReply(ctx: Ctx, id: string, input: { body: string }) {
      const d = z.object({ body: zText(10000).min(1, "Write the message.") }).parse(input);
      return db.tx(async (q) => {
        let t = await getTicket(q, ctx, id, true);
        if (t.status === "closed") throw conflict(`${t.number} is closed. Please raise a new ticket.`);
        const m = await addMessage(q, ctx, t, { author: t.requesterEmail ?? t.requesterName, body: d.body, fromCustomer: true, internal: false });
        if (t.status === "pending" || t.status === "resolved") t = await moveTo(q, ctx, t, "open");
        else t = (await tickets.update(q, { id }, { updatedAt: iso(now()) }))[0]!;
        return { ...withSla(t), message: m };
      });
    },

    async setStatus(ctx: Ctx, id: string, input: { status: TicketStatus; reason?: string | null }) {
      const d = z.object({ status: z.enum(TICKET_STATUSES), reason: zOptText(300) }).parse(input);
      return db.tx(async (q) => withSla(await moveTo(q, ctx, await getTicket(q, ctx, id, true), d.status, d.reason)));
    },

    async assign(ctx: Ctx, id: string, input: { assignee: string | null }) {
      const d = z.object({ assignee: zOptText(160) }).parse(input);
      return db.tx(async (q) => {
        const t = await getTicket(q, ctx, id, true);
        if (t.status === "closed") throw conflict(`${t.number} is closed.`);
        const [row] = await tickets.update(q, { id }, { assignee: d.assignee, updatedAt: iso(now()) });
        await log(q, ctx, t, "assign", { from: t.assignee, to: d.assignee });
        return withSla(row!);
      });
    },

    /** Changes the priority; deadlines not yet met are worked out again from when the ticket came in. */
    async setPriority(ctx: Ctx, id: string, input: { priority: Priority }) {
      const d = z.object({ priority: z.enum(PRIORITIES) }).parse(input);
      return db.tx(async (q) => {
        const t = await getTicket(q, ctx, id, true);
        if (t.status === "closed") throw conflict(`${t.number} is closed.`);
        const sla = await slaFor(q, ctx, d.priority);
        const shift = new Date(t.resolveDue).getTime() - new Date(plusHours(t.createdAt, (await slaFor(q, ctx, t.priority)).resolveHours)).getTime();
        const [row] = await tickets.update(q, { id }, {
          priority: d.priority,
          firstResponseDue: t.firstRespondedAt ? t.firstResponseDue : plusHours(t.createdAt, sla.firstHours),
          // Time already spent waiting on the customer stays added.
          resolveDue: new Date(new Date(plusHours(t.createdAt, sla.resolveHours)).getTime() + shift).toISOString(),
          updatedAt: iso(now()),
        });
        await log(q, ctx, t, "priority", { from: t.priority, to: d.priority });
        return withSla(row!);
      });
    },

    /** The customer's 1–5 rating, once, after the ticket is solved. */
    async rate(ctx: Ctx, id: string, input: { score: number; note?: string | null }) {
      const d = z.object({ score: z.number().int().min(1, "Use 1 to 5.").max(5, "Use 1 to 5."), note: zOptText(1000) }).parse(input);
      return db.tx(async (q) => {
        const t = await getTicket(q, ctx, id, true);
        if (t.status !== "resolved" && t.status !== "closed") throw conflict("A ticket can be rated once it is solved.");
        if (t.satisfaction !== null) throw conflict("This ticket has already been rated.");
        const [row] = await tickets.update(q, { id }, { satisfaction: d.score, satisfactionNote: d.note });
        await log(q, ctx, t, "rated", { score: d.score });
        return withSla(row!);
      });
    },

    /* Canned replies. */

    macros: (ctx: Ctx) => macros.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "name" }),

    async saveMacro(ctx: Ctx, input: z.input<typeof zMacro>) {
      const d = zMacro.parse(input);
      return db.tx(async (q) => {
        const before = await macros.one(q, { workspaceId: ctx.workspaceId, key: d.key }, { lock: true });
        return before ? (await macros.update(q, { workspaceId: ctx.workspaceId, key: d.key }, d))[0]! : macros.insert(q, { ...d, workspaceId: ctx.workspaceId });
      });
    },

    async deleteMacro(ctx: Ctx, key: string) {
      const n = await macros.remove(db, { workspaceId: ctx.workspaceId, key });
      if (!n) throw notFound("Canned reply");
      return { deleted: key };
    },

    /** Sends a canned reply, filled in for this ticket, and moves it if the reply says so. */
    async useMacro(ctx: Ctx, id: string, key: string) {
      const out = await db.tx(async (q) => {
        const m = await macros.one(q, { workspaceId: ctx.workspaceId, key });
        if (!m) throw notFound("Canned reply");
        const t = await getTicket(q, ctx, id, true);
        const body = m.body.replaceAll("{requester}", t.requesterName.split(" ")[0]!).replaceAll("{number}", t.number).replaceAll("{agent}", ctx.actor ?? "Support");
        return agentReply(q, ctx, t, body, false, m.setStatus);
      });
      if (options.notifyCustomer) await Promise.resolve(options.notifyCustomer(out.ticket, out.message)).catch(() => undefined);
      return { ...withSla(out.ticket), message: out.message };
    },

    /* Response times. */

    async sla(ctx: Ctx) {
      return db.tx(async (q) => Promise.all(PRIORITIES.map(async (p) => ({ priority: p, ...(await slaFor(q, ctx, p)) }))));
    },

    /** Changes the hours for one priority. Tickets already raised keep their deadlines. */
    async setSla(ctx: Ctx, input: { priority: Priority; firstHours: number; resolveHours: number }) {
      const d = z.object({ priority: z.enum(PRIORITIES), firstHours: z.number().positive("Use more than 0 hours.").max(720), resolveHours: z.number().positive("Use more than 0 hours.").max(2160) }).parse(input);
      if (d.resolveHours < d.firstHours) throw invalid("Solving can't be due before the first answer.", "resolveHours");
      return db.tx(async (q) => {
        await q.query(
          `insert into hd_sla (workspace_id, priority, first_hours, resolve_hours) values ($1, $2, $3, $4)
           on conflict (workspace_id, priority) do update set first_hours = excluded.first_hours, resolve_hours = excluded.resolve_hours`,
          [ctx.workspaceId, d.priority, d.firstHours, d.resolveHours],
        );
        await audit(q, ctx, { module: "helpdesk", entity: "sla", entityId: d.priority, ref: d.priority, action: "update", details: { firstHours: d.firstHours, resolveHours: d.resolveHours } });
        return d;
      });
    },

    /** Run every hour or so: closes tickets solved more than `autoCloseDays` ago with no word from the customer. */
    async run(ctx: Ctx) {
      return db.tx(async (q) => {
        const cutoff = new Date(now().getTime() - autoCloseDays * 86_400_000).toISOString();
        const { rows } = await q.query("select id from hd_tickets where workspace_id = $1 and status = 'resolved' and resolved_at <= $2 order by number", [ctx.workspaceId, cutoff]);
        const closed: string[] = [];
        for (const { id } of rows) {
          const t = await getTicket(q, ctx, id, true);
          closed.push((await moveTo(q, ctx, t, "closed", `No reply ${autoCloseDays} days after it was solved`)).number);
        }
        return { closed };
      });
    },

    /** The queue at a glance: by status and priority, deadlines missed, response times and ratings. */
    async summary(ctx: Ctx) {
      const all = (await tickets.find(db, { workspaceId: ctx.workspaceId })).map(withSla);
      const active = all.filter((t) => t.status !== "resolved" && t.status !== "closed");
      const answered = all.filter((t) => t.firstRespondedAt);
      const rated = all.filter((t) => t.satisfaction !== null);
      const byAgent = new Map<string, number>();
      for (const t of active) byAgent.set(t.assignee ?? "(nobody)", (byAgent.get(t.assignee ?? "(nobody)") ?? 0) + 1);
      return {
        byStatus: Object.fromEntries(TICKET_STATUSES.map((s) => [s, all.filter((t) => t.status === s).length])),
        activeByPriority: Object.fromEntries(PRIORITIES.map((p) => [p, active.filter((t) => t.priority === p).length])),
        breached: {
          firstResponse: active.filter((t) => t.sla.firstResponse.state === "breached").length,
          resolve: active.filter((t) => t.sla.resolve.state === "breached").length,
        },
        firstResponseMet: answered.length ? Math.round((answered.filter((t) => t.sla.firstResponse.state === "met").length * 100) / answered.length) : null,
        averageFirstResponseMinutes: answered.length
          ? Math.round(answered.reduce((s, t) => s + (Date.parse(t.firstRespondedAt!) - Date.parse(t.createdAt)) / 60_000, 0) / answered.length)
          : null,
        satisfaction: rated.length ? { average: Math.round((rated.reduce((s, t) => s + t.satisfaction!, 0) / rated.length) * 10) / 10, ratings: rated.length } : null,
        activeByAgent: [...byAgent].map(([agent, open]) => ({ agent, open })).sort((a, b) => b.open - a.open),
      };
    },

    withTx: (q: Queryable) => createHelpdesk({ ...options, db: inTransaction(q) }),
  };
  return service;
}

export function helpdeskRoutes(service: Helpdesk): RouteGroup {
  return {
    prefix: "helpdesk",
    routes: [
      route.get("tickets", "helpdesk.view", (ctx, { query }) =>
        service.list(ctx, {
          status: query.status ? z.enum([...TICKET_STATUSES, "active"]).parse(query.status) : undefined,
          priority: query.priority ? z.enum(PRIORITIES).parse(query.priority) : undefined,
          assignee: query.assignee || undefined,
          search: query.search,
          breached: query.breached === "true",
        }),
      ),
      route.post("tickets", "helpdesk.work", (ctx, { body }) => service.create(ctx, body as TicketInput)),
      route.get("tickets/:id", "helpdesk.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.get("tickets/:id/customer-view", "helpdesk.view", (ctx, { params }) => service.customerView(ctx, params.id!)),
      route.post("tickets/:id/reply", "helpdesk.work", (ctx, { params, body }) => service.reply(ctx, params.id!, body as { body: string })),
      route.post("tickets/:id/customer-reply", "helpdesk.work", (ctx, { params, body }) => service.customerReply(ctx, params.id!, body as { body: string })),
      route.post("tickets/:id/status", "helpdesk.work", (ctx, { params, body }) => service.setStatus(ctx, params.id!, body as { status: TicketStatus })),
      route.post("tickets/:id/assign", "helpdesk.work", (ctx, { params, body }) => service.assign(ctx, params.id!, body as { assignee: string | null })),
      route.post("tickets/:id/priority", "helpdesk.work", (ctx, { params, body }) => service.setPriority(ctx, params.id!, body as { priority: Priority })),
      route.post("tickets/:id/macro", "helpdesk.work", (ctx, { params, body }) => service.useMacro(ctx, params.id!, z.object({ key: z.string() }).parse(body).key)),
      route.post("tickets/:id/rate", "helpdesk.work", (ctx, { params, body }) => service.rate(ctx, params.id!, body as { score: number })),
      route.get("macros", "helpdesk.view", (ctx) => service.macros(ctx)),
      route.put("macros", "helpdesk.admin", (ctx, { body }) => service.saveMacro(ctx, body as z.input<typeof zMacro>)),
      route.del("macros/:key", "helpdesk.admin", (ctx, { params }) => service.deleteMacro(ctx, params.key!)),
      route.get("sla", "helpdesk.view", (ctx) => service.sla(ctx)),
      route.put("sla", "helpdesk.admin", (ctx, { body }) => service.setSla(ctx, body as { priority: Priority; firstHours: number; resolveHours: number })),
      route.post("run", "helpdesk.work", (ctx) => service.run(ctx)),
      route.get("summary", "helpdesk.view", (ctx) => service.summary(ctx)),
    ],
  };
}
