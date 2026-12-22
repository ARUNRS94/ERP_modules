import { z } from "zod";
import {
  assertTransition,
  audit,
  can,
  conflict,
  defineTable,
  forbidden,
  inTransaction,
  invalid,
  notFound,
  round2,
  route,
  today,
  toDb,
  zDate,
  zOptText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type ProjectCostSource,
  type Queryable,
  type RequestContext,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/**
 * Timesheets: who spent how many hours on which project, logged by the day or with a timer, and
 * sent in one week at a time for a manager to approve. Approved hours, at each person's cost rate,
 * become the project's labour cost (through the projects module's cost sources), and billable hours
 * at their bill rate show what can be charged to the customer.
 */

export const SHEET_STATUSES = ["draft", "submitted", "approved", "rejected"] as const;
export type SheetStatus = (typeof SHEET_STATUSES)[number];
export const SHEET_FLOW: StatusMachine<SheetStatus> = {
  draft: ["submitted"],
  submitted: ["approved", "rejected", "draft"],
  rejected: ["submitted"],
  approved: ["draft"],
};
const EDITABLE: SheetStatus[] = ["draft", "rejected"];

export interface Entry {
  id: string;
  workspaceId: string;
  /** Who did the work: their sign-in name. */
  person: string;
  date: string;
  projectId: string;
  projectName: string;
  task: string | null;
  hours: number;
  billable: boolean;
  note: string | null;
  sheetId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Sheet {
  id: string;
  workspaceId: string;
  person: string;
  /** The Monday the week starts on. */
  weekStart: string;
  status: SheetStatus;
  submittedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
}

export interface Timer {
  workspaceId: string;
  person: string;
  projectId: string;
  projectName: string;
  task: string | null;
  billable: boolean;
  startedAt: string;
}

/** The projects people can log time to. The projects module (or the host) provides it. */
export interface TimesheetProjects {
  get(q: Queryable, workspaceId: string, id: string): Promise<{ id: string; name: string; open: boolean } | null>;
}

const entries = defineTable<Entry>("ts_entries", {
  id: "text", workspaceId: "text", person: "text", date: "date", projectId: "text", projectName: "text", task: "text", hours: "num",
  billable: "bool", note: "text", sheetId: "text", createdAt: "time", updatedAt: "time",
});
const sheets = defineTable<Sheet>("ts_sheets", {
  id: "text", workspaceId: "text", person: "text", weekStart: "date", status: "text", submittedAt: "time", decidedBy: "text", decidedAt: "time", note: "text",
});
const timers = defineTable<Timer>("ts_timers", { workspaceId: "text", person: "text", projectId: "text", projectName: "text", task: "text", billable: "bool", startedAt: "time" });

export const manifest: ModuleManifest = {
  name: "timesheets",
  dependsOn: ["core"],
  permissions: {
    "timesheets.log": "Log your own time and send in your week",
    "timesheets.approve": "Approve or send back other people's weeks",
    "timesheets.manage": "Log time for others and set hourly rates",
    "timesheets.view": "See everyone's time and the reports",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table ts_sheets (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  person text not null,
  week_start date not null,
  status text not null default 'draft',
  submitted_at timestamptz,
  decided_by text,
  decided_at timestamptz,
  note text,
  unique (workspace_id, person, week_start)
);

create table ts_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  person text not null,
  date date not null,
  project_id text not null,
  project_name text not null,
  task text,
  hours numeric(5,2) not null,
  billable boolean not null default true,
  note text,
  sheet_id uuid not null references ts_sheets(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ts_entries_person_idx on ts_entries (workspace_id, person, date);
create index ts_entries_project_idx on ts_entries (workspace_id, project_id);

create table ts_rates (
  workspace_id text not null,
  person text not null,
  cost_rate numeric(12,2) not null default 0,
  bill_rate numeric(12,2) not null default 0,
  primary key (workspace_id, person)
);

create table ts_timers (
  workspace_id text not null,
  person text not null,
  project_id text not null,
  project_name text not null,
  task text,
  billable boolean not null default true,
  started_at timestamptz not null,
  primary key (workspace_id, person)
);
`,
    },
  ],
};

const DAY = 86_400_000;
const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
export const addDays = (s: string, n: number) => new Date(toDate(s).getTime() + n * DAY).toISOString().slice(0, 10);
/** The Monday of a date's week. */
export const weekOf = (date: string) => addDays(date, -((toDate(date).getUTCDay() + 6) % 7));
/** Monday to Friday between two dates, both included. */
export function workingDays(from: string, to: string) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (toDate(d).getUTCDay() % 6 !== 0) n++;
  return n;
}

const zPerson = z.string().trim().toLowerCase().regex(/^[^\s@]{1,64}@[^\s@]{1,120}$/, "Use the person's sign-in name.");
const zHours = z
  .number("Enter the hours.")
  .gt(0, "Enter more than 0 hours.")
  .max(24, "A day has 24 hours.")
  .refine((h) => Number.isInteger(h * 4), "Use quarter hours: 0.25, 0.5, 0.75…");

export const zEntry = z.object({
  date: zDate,
  projectId: z.string().trim().min(1, "Choose a project.").max(100),
  /** Used when there is no projects lookup. */
  projectName: zOptText(160),
  task: zOptText(120),
  hours: zHours,
  billable: z.boolean().default(true),
  note: zOptText(500),
  person: zPerson.optional(),
});
export type EntryInput = z.input<typeof zEntry>;

export interface TimesheetOptions {
  db: Pool | Db;
  projects?: TimesheetProjects;
  /** Hours a person is expected to work on a weekday, for utilization. Default 8. */
  hoursPerDay?: number;
  /** The project budget head approved hours are booked to. Default "Labour". */
  costHead?: string;
  /** The clock (for tests). */
  now?: () => Date;
}

export type Timesheets = ReturnType<typeof createTimesheets>;

export function createTimesheets(options: TimesheetOptions) {
  const db = toDb(options.db);
  const now = options.now ?? (() => new Date());
  const hoursPerDay = options.hoursPerDay ?? 8;
  const costHead = options.costHead ?? "Labour";

  const me = (ctx: Ctx) => {
    if (!ctx.actor) throw forbidden("Sign in first.");
    return ctx.actor.trim().toLowerCase();
  };
  const personOf = (ctx: Ctx, person?: string) => person ?? me(ctx);

  async function project(q: Queryable, ctx: Ctx, id: string, name: string | null) {
    if (!options.projects) {
      if (!name) throw invalid("Give the project's name.", "projectName");
      return { id, name };
    }
    const p = await options.projects.get(q, ctx.workspaceId, id);
    if (!p) throw notFound("Project");
    if (!p.open) throw conflict(`${p.name} is closed. Time can't be logged to it.`);
    return { id: p.id, name: p.name };
  }

  /** The week's sheet, made if needed. Its entries can change only while it is a draft or sent back. */
  async function editableSheet(q: Queryable, ctx: Ctx, person: string, date: string) {
    const week = weekOf(date);
    await q.query("insert into ts_sheets (workspace_id, person, week_start) values ($1, $2, $3) on conflict do nothing", [ctx.workspaceId, person, week]);
    const s = (await sheets.one(q, { workspaceId: ctx.workspaceId, person, weekStart: week }, { lock: true }))!;
    if (!EDITABLE.includes(s.status)) throw conflict(`The week of ${week} is ${s.status}. ${s.status === "submitted" ? "Withdraw it to change it." : "Ask your approver to reopen it."}`);
    return s;
  }

  async function checkDay(q: Queryable, ctx: Ctx, person: string, date: string, hours: number, except: string | null) {
    if (date > today(ctx, now())) throw invalid("You can't log time for a day that hasn't come yet. Use the timer, or log it on the day.", "date");
    const { rows } = await q.query(
      "select coalesce(sum(hours), 0)::float8 as h from ts_entries where workspace_id = $1 and person = $2 and date = $3 and ($4::uuid is null or id <> $4)",
      [ctx.workspaceId, person, date, except],
    );
    if (Number(rows[0].h) + hours > 24) throw invalid(`That makes more than 24 hours on ${date} (${Number(rows[0].h)} already logged).`, "hours");
  }

  async function getEntry(q: Queryable, ctx: Ctx, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound("Entry");
    const e = await entries.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
    if (!e) throw notFound("Entry");
    return e;
  }

  async function getSheet(q: Queryable, ctx: Ctx, id: string, lock = false) {
    if (!z.uuid().safeParse(id).success) throw notFound("Timesheet");
    const s = await sheets.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!s) throw notFound("Timesheet");
    return s;
  }

  async function rateOf(q: Queryable, ctx: Ctx, person: string) {
    const { rows } = await q.query("select cost_rate::float8 as c, bill_rate::float8 as b from ts_rates where workspace_id = $1 and person = $2", [ctx.workspaceId, person]);
    return { costRate: Number(rows[0]?.c ?? 0), billRate: Number(rows[0]?.b ?? 0) };
  }

  async function insertEntry(q: Queryable, ctx: Ctx, person: string, d: z.output<typeof zEntry>) {
    const p = await project(q, ctx, d.projectId, d.projectName);
    const sheet = await editableSheet(q, ctx, person, d.date);
    await checkDay(q, ctx, person, d.date, d.hours, null);
    const e = await entries.insert(q, { workspaceId: ctx.workspaceId, person, date: d.date, projectId: p.id, projectName: p.name, task: d.task, hours: d.hours, billable: d.billable, note: d.note, sheetId: sheet.id });
    return e;
  }

  async function weekView(q: Queryable, ctx: Ctx, person: string, weekStart: string) {
    const week = weekOf(weekStart);
    const sheet = await sheets.one(q, { workspaceId: ctx.workspaceId, person, weekStart: week });
    const list = sheet ? await entries.find(q, { sheetId: sheet.id }, { orderBy: "date, created_at" }) : [];
    const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
    const rows = new Map<string, { projectId: string; projectName: string; task: string | null; hours: number[]; total: number }>();
    for (const e of list) {
      const k = `${e.projectId}\u0000${e.task ?? ""}`;
      const r = rows.get(k) ?? { projectId: e.projectId, projectName: e.projectName, task: e.task, hours: days.map(() => 0), total: 0 };
      r.hours[days.indexOf(e.date)]! += e.hours;
      r.total = round2(r.total + e.hours);
      rows.set(k, r);
    }
    const total = round2(list.reduce((t, e) => t + e.hours, 0));
    return {
      person,
      weekStart: week,
      status: sheet?.status ?? "draft",
      sheet: sheet ?? null,
      days,
      rows: [...rows.values()],
      dayTotals: days.map((d) => round2(list.filter((e) => e.date === d).reduce((t, e) => t + e.hours, 0))),
      total,
      billable: round2(list.filter((e) => e.billable).reduce((t, e) => t + e.hours, 0)),
      entries: list,
    };
  }

  const log = (q: Queryable, ctx: Ctx, s: Pick<Sheet, "id" | "person" | "weekStart">, action: string, details?: Record<string, unknown>) =>
    audit(q, ctx, { module: "timesheets", entity: "sheet", entityId: s.id, ref: `${s.person} ${s.weekStart}`, action, details });

  const service = {
    /** Logs hours on a day. Your own time unless `person` is given (then the route checks timesheets.manage). */
    async logTime(ctx: Ctx, input: EntryInput) {
      const d = zEntry.parse(input);
      return db.tx((q) => insertEntry(q, ctx, personOf(ctx, d.person), d));
    },

    async updateEntry(ctx: Ctx, id: string, input: Partial<Omit<EntryInput, "person">>, others = false) {
      const d = zEntry.omit({ person: true }).partial().parse(input);
      return db.tx(async (q) => {
        const e = await getEntry(q, ctx, id);
        if (!others && e.person !== me(ctx)) throw forbidden("You can only change your own time.");
        const date = d.date ?? e.date;
        const hours = d.hours ?? e.hours;
        await editableSheet(q, ctx, e.person, e.date);
        const sheet = await editableSheet(q, ctx, e.person, date);
        await checkDay(q, ctx, e.person, date, hours, id);
        const p = d.projectId ? await project(q, ctx, d.projectId, d.projectName ?? null) : { id: e.projectId, name: e.projectName };
        const [row] = await entries.update(q, { id }, { ...d, date, hours, projectId: p.id, projectName: p.name, sheetId: sheet.id, updatedAt: new Date().toISOString() });
        return row!;
      });
    },

    async deleteEntry(ctx: Ctx, id: string, others = false) {
      return db.tx(async (q) => {
        const e = await getEntry(q, ctx, id);
        if (!others && e.person !== me(ctx)) throw forbidden("You can only change your own time.");
        await editableSheet(q, ctx, e.person, e.date);
        await entries.remove(q, { id });
        return { deleted: id };
      });
    },

    async entries(ctx: Ctx, query: { person?: string; from?: string; to?: string; projectId?: string } = {}) {
      const { rows } = await db.query(
        `select ${entries.cols("e")}, s.status as "sheetStatus" from ts_entries e join ts_sheets s on s.id = e.sheet_id
         where e.workspace_id = $1 and ($2::text is null or e.person = $2) and ($3::date is null or e.date >= $3) and ($4::date is null or e.date <= $4)
           and ($5::text is null or e.project_id = $5) order by e.date desc, e.created_at desc limit 1000`,
        [ctx.workspaceId, query.person ?? null, query.from ?? null, query.to ?? null, query.projectId ?? null],
      );
      return rows.map((r) => ({ ...entries.map(r), sheetStatus: r.sheetStatus as SheetStatus }));
    },

    /** One person's week as a grid: projects and tasks down, days across. */
    week: (ctx: Ctx, query: { weekStart?: string; person?: string } = {}) =>
      db.tx((q) => weekView(q, ctx, personOf(ctx, query.person), zDate.optional().parse(query.weekStart) ?? today(ctx, now()))),

    /** Sends a week for approval. */
    async submit(ctx: Ctx, input: { weekStart: string; note?: string | null }) {
      const d = z.object({ weekStart: zDate, note: zOptText(500) }).parse(input);
      return db.tx(async (q) => {
        const person = me(ctx);
        const s = await sheets.one(q, { workspaceId: ctx.workspaceId, person, weekStart: weekOf(d.weekStart) }, { lock: true });
        if (!s) throw conflict("There is no time logged in that week.");
        const { rows } = await q.query("select count(*)::int as n from ts_entries where sheet_id = $1", [s.id]);
        if (!rows[0].n) throw conflict("There is no time logged in that week.");
        assertTransition(SHEET_FLOW, s.status, "submitted", "timesheet");
        await sheets.update(q, { id: s.id }, { status: "submitted", submittedAt: now().toISOString(), note: d.note, decidedBy: null, decidedAt: null });
        await log(q, ctx, s, "submitted");
        return weekView(q, ctx, person, s.weekStart);
      });
    },

    /** Takes a sent week back to change it, before it is approved. */
    async withdraw(ctx: Ctx, input: { weekStart: string }) {
      const d = z.object({ weekStart: zDate }).parse(input);
      return db.tx(async (q) => {
        const person = me(ctx);
        const s = await sheets.one(q, { workspaceId: ctx.workspaceId, person, weekStart: weekOf(d.weekStart) }, { lock: true });
        if (!s) throw notFound("Timesheet");
        if (s.status !== "submitted") throw conflict(`The week is ${s.status}; only a week waiting for approval can be withdrawn.`);
        await sheets.update(q, { id: s.id }, { status: "draft", submittedAt: null });
        await log(q, ctx, s, "withdrawn");
        return weekView(q, ctx, person, s.weekStart);
      });
    },

    /** Weeks to approve, or anyone's weeks by status. */
    async sheets(ctx: Ctx, query: { status?: SheetStatus; person?: string } = {}) {
      const { rows } = await db.query(
        `select ${sheets.cols("s")}, coalesce(sum(e.hours), 0)::float8 as hours, coalesce(sum(e.hours) filter (where e.billable), 0)::float8 as billable
         from ts_sheets s left join ts_entries e on e.sheet_id = s.id
         where s.workspace_id = $1 and ($2::text is null or s.status = $2) and ($3::text is null or s.person = $3)
         group by s.id having count(e.id) > 0 order by s.week_start desc, s.person limit 500`,
        [ctx.workspaceId, query.status ?? null, query.person ?? null],
      );
      return rows.map((r) => ({ ...sheets.map(r), hours: round2(Number(r.hours)), billable: round2(Number(r.billable)) }));
    },

    sheet: (ctx: Ctx, id: string) => db.tx(async (q) => {
      const s = await getSheet(q, ctx, id);
      return { ...(await weekView(q, ctx, s.person, s.weekStart)), id: s.id };
    }),

    /** Approves a week or sends it back with a note. Nobody approves their own. */
    async decide(ctx: Ctx, id: string, input: { approve: boolean; note?: string | null }) {
      const d = z.object({ approve: z.boolean(), note: zOptText(500) }).parse(input);
      return db.tx(async (q) => {
        const s = await getSheet(q, ctx, id, true);
        if (s.person === me(ctx)) throw forbidden("Someone else has to approve your time.");
        const to = d.approve ? "approved" : "rejected";
        assertTransition(SHEET_FLOW, s.status, to, "timesheet");
        if (!d.approve && !d.note) throw invalid("Say what needs changing.", "note");
        await sheets.update(q, { id }, { status: to, decidedBy: me(ctx), decidedAt: now().toISOString(), note: d.note ?? s.note });
        await log(q, ctx, s, to, { note: d.note });
        return { ...(await weekView(q, ctx, s.person, s.weekStart)), id };
      });
    },

    /** Opens an approved week again for corrections; its hours stop counting as approved cost. */
    async reopen(ctx: Ctx, id: string, input: { note: string }) {
      const d = z.object({ note: z.string().trim().min(1, "Say why it is reopened.").max(500) }).parse(input);
      return db.tx(async (q) => {
        const s = await getSheet(q, ctx, id, true);
        assertTransition(SHEET_FLOW, s.status, "draft", "timesheet");
        if (s.status !== "approved") throw conflict("Only an approved week can be reopened.");
        await sheets.update(q, { id }, { status: "draft", note: d.note, decidedBy: me(ctx), decidedAt: now().toISOString() });
        await log(q, ctx, s, "reopened", { note: d.note });
        return { ...(await weekView(q, ctx, s.person, s.weekStart)), id };
      });
    },

    /* Timer. */

    timer: async (ctx: Ctx) => {
      const t = await timers.one(db, { workspaceId: ctx.workspaceId, person: me(ctx) });
      return t ? { ...t, minutes: Math.floor((now().getTime() - Date.parse(t.startedAt)) / 60_000) } : null;
    },

    /** Starts a timer on a project. One at a time. */
    async start(ctx: Ctx, input: { projectId: string; projectName?: string | null; task?: string | null; billable?: boolean }) {
      const d = zEntry.pick({ projectId: true, projectName: true, task: true, billable: true }).parse(input);
      return db.tx(async (q) => {
        const person = me(ctx);
        const running = await timers.one(q, { workspaceId: ctx.workspaceId, person }, { lock: true });
        if (running) throw conflict(`A timer is already running on ${running.projectName}. Stop it first.`);
        const p = await project(q, ctx, d.projectId, d.projectName);
        return timers.insert(q, { workspaceId: ctx.workspaceId, person, projectId: p.id, projectName: p.name, task: d.task, billable: d.billable, startedAt: now().toISOString() });
      });
    },

    /** Stops the timer and logs the time, rounded up to the next quarter hour, on the day it started. */
    async stop(ctx: Ctx, input: { note?: string | null } = {}) {
      const d = z.object({ note: zOptText(500) }).parse(input);
      return db.tx(async (q) => {
        const person = me(ctx);
        const t = await timers.one(q, { workspaceId: ctx.workspaceId, person }, { lock: true });
        if (!t) throw conflict("No timer is running.");
        const minutes = Math.max(1, Math.ceil((now().getTime() - Date.parse(t.startedAt)) / 60_000));
        const hours = Math.min(24, Math.ceil(minutes / 15) / 4);
        await q.query("delete from ts_timers where workspace_id = $1 and person = $2", [ctx.workspaceId, person]);
        const date = today(ctx, new Date(t.startedAt));
        return insertEntry(q, ctx, person, { date, projectId: t.projectId, projectName: t.projectName, task: t.task, hours, billable: t.billable, note: d.note, person });
      });
    },

    /* Rates and reports. */

    rates: async (ctx: Ctx) =>
      (await db.query("select person, cost_rate::float8 as \"costRate\", bill_rate::float8 as \"billRate\" from ts_rates where workspace_id = $1 order by person", [ctx.workspaceId])).rows,

    /** What an hour of someone costs you, and what you charge for it. */
    async setRate(ctx: Ctx, input: { person: string; costRate: number; billRate: number }) {
      const d = z.object({ person: zPerson, costRate: z.number().min(0).max(1e6), billRate: z.number().min(0).max(1e6) }).parse(input);
      return db.tx(async (q) => {
        await q.query(
          `insert into ts_rates (workspace_id, person, cost_rate, bill_rate) values ($1, $2, $3, $4)
           on conflict (workspace_id, person) do update set cost_rate = excluded.cost_rate, bill_rate = excluded.bill_rate`,
          [ctx.workspaceId, d.person, d.costRate, d.billRate],
        );
        await audit(q, ctx, { module: "timesheets", entity: "rate", entityId: d.person, ref: d.person, action: "update", details: { costRate: d.costRate, billRate: d.billRate } });
        return d;
      });
    },

    /** For each person: hours, billable share, and billable hours against a full working week (8 hours a weekday). */
    async utilization(ctx: Ctx, query: { from: string; to: string }) {
      const d = z.object({ from: zDate, to: zDate }).parse(query);
      if (d.to < d.from) throw invalid("The end comes before the start.", "to");
      const { rows } = await db.query(
        `select person, sum(hours)::float8 as hours, coalesce(sum(hours) filter (where billable), 0)::float8 as billable
         from ts_entries where workspace_id = $1 and date between $2 and $3 group by person order by person`,
        [ctx.workspaceId, d.from, d.to],
      );
      const expected = workingDays(d.from, d.to) * hoursPerDay;
      return {
        from: d.from,
        to: d.to,
        expectedHours: expected,
        people: rows.map((r) => ({
          person: r.person as string,
          hours: round2(Number(r.hours)),
          billable: round2(Number(r.billable)),
          billableShare: Number(r.hours) ? Math.round((Number(r.billable) * 100) / Number(r.hours)) : 0,
          utilization: expected ? Math.round((Number(r.billable) * 100) / expected) : 0,
        })),
      };
    },

    /** Hours on one project by person and task, what they cost, and what is billable. Approved weeks only unless asked. */
    async projectHours(ctx: Ctx, projectId: string, query: { all?: boolean } = {}) {
      const { rows } = await db.query(
        `select e.person, e.task, sum(e.hours)::float8 as hours, coalesce(sum(e.hours) filter (where e.billable), 0)::float8 as billable,
           coalesce(r.cost_rate, 0)::float8 as cost_rate, coalesce(r.bill_rate, 0)::float8 as bill_rate
         from ts_entries e join ts_sheets s on s.id = e.sheet_id left join ts_rates r on r.workspace_id = e.workspace_id and r.person = e.person
         where e.workspace_id = $1 and e.project_id = $2 and ($3 or s.status = 'approved')
         group by e.person, e.task, r.cost_rate, r.bill_rate order by e.person, e.task nulls first`,
        [ctx.workspaceId, projectId, query.all ?? false],
      );
      const lines = rows.map((r) => ({
        person: r.person as string,
        task: (r.task as string | null) ?? null,
        hours: round2(Number(r.hours)),
        billable: round2(Number(r.billable)),
        cost: round2(Number(r.hours) * Number(r.cost_rate)),
        value: round2(Number(r.billable) * Number(r.bill_rate)),
      }));
      const sum = (k: "hours" | "billable" | "cost" | "value") => round2(lines.reduce((t, l) => t + l[k], 0));
      return { projectId, approvedOnly: !query.all, lines, hours: sum("hours"), billable: sum("billable"), cost: sum("cost"), value: sum("value") };
    },

    /** For the projects module: approved hours at each person's cost rate, as actual labour cost. */
    projectCosts(): ProjectCostSource {
      return {
        async costs(q, workspaceId, projectIds) {
          if (!projectIds.length) return [];
          const { rows } = await q.query(
            `select e.project_id, s.person, s.week_start::text as week, sum(e.hours * coalesce(r.cost_rate, 0))::float8 as amount
             from ts_entries e join ts_sheets s on s.id = e.sheet_id left join ts_rates r on r.workspace_id = e.workspace_id and r.person = e.person
             where e.workspace_id = $1 and e.project_id = any($2) and s.status = 'approved'
             group by e.project_id, s.person, s.week_start having sum(e.hours * coalesce(r.cost_rate, 0)) > 0`,
            [workspaceId, projectIds],
          );
          return rows.map((r) => ({ projectId: r.project_id, costHead, kind: "actual" as const, amount: round2(Number(r.amount)), ref: `Time ${r.person} w/c ${r.week}`, date: r.week }));
        },
      };
    },

    withTx: (q: Queryable) => createTimesheets({ ...options, db: inTransaction(q) }),
  };
  return service;
}

export function timesheetRoutes(service: Timesheets): RouteGroup {
  /** Someone else's time needs timesheets.manage; your own needs timesheets.log. */
  const forOthers = (ctx: RequestContext, person?: string) => {
    const self = (ctx.actor ?? "").toLowerCase();
    if (person && person.trim().toLowerCase() !== self) {
      if (!can(ctx.permissions, "timesheets.manage")) throw forbidden("You can only log your own time.");
      return true;
    }
    return can(ctx.permissions, "timesheets.manage");
  };
  const viewOthers = (ctx: RequestContext, person?: string) => {
    if (person && person.toLowerCase() !== (ctx.actor ?? "").toLowerCase() && !can(ctx.permissions, "timesheets.view")) throw forbidden();
  };
  return {
    prefix: "timesheets",
    routes: [
      route.get("entries", "timesheets.log", (ctx, { query }) => {
        const person = query.person || (can(ctx.permissions, "timesheets.view") ? undefined : ctx.actor ?? "");
        viewOthers(ctx, person);
        return service.entries(ctx, { person, from: query.from || undefined, to: query.to || undefined, projectId: query.projectId || undefined });
      }),
      route.post("entries", "timesheets.log", (ctx, { body }) => {
        forOthers(ctx, (body as { person?: string }).person);
        return service.logTime(ctx, body as EntryInput);
      }),
      route.patch("entries/:id", "timesheets.log", (ctx, { params, body }) => service.updateEntry(ctx, params.id!, body as EntryInput, forOthers(ctx))),
      route.del("entries/:id", "timesheets.log", (ctx, { params }) => service.deleteEntry(ctx, params.id!, forOthers(ctx))),
      route.get("week", "timesheets.log", (ctx, { query }) => {
        viewOthers(ctx, query.person);
        return service.week(ctx, { weekStart: query.weekStart || undefined, person: query.person || undefined });
      }),
      route.post("week/submit", "timesheets.log", (ctx, { body }) => service.submit(ctx, body as { weekStart: string })),
      route.post("week/withdraw", "timesheets.log", (ctx, { body }) => service.withdraw(ctx, body as { weekStart: string })),
      route.get("sheets", "timesheets.view", (ctx, { query }) => service.sheets(ctx, { status: query.status ? z.enum(SHEET_STATUSES).parse(query.status) : undefined, person: query.person || undefined })),
      route.get("sheets/:id", "timesheets.view", (ctx, { params }) => service.sheet(ctx, params.id!)),
      route.post("sheets/:id/decide", "timesheets.approve", (ctx, { params, body }) => service.decide(ctx, params.id!, body as { approve: boolean })),
      route.post("sheets/:id/reopen", "timesheets.approve", (ctx, { params, body }) => service.reopen(ctx, params.id!, body as { note: string })),
      route.get("timer", "timesheets.log", (ctx) => service.timer(ctx)),
      route.post("timer/start", "timesheets.log", (ctx, { body }) => service.start(ctx, body as { projectId: string })),
      route.post("timer/stop", "timesheets.log", (ctx, { body }) => service.stop(ctx, body as { note?: string })),
      route.get("rates", "timesheets.manage", (ctx) => service.rates(ctx)),
      route.put("rates", "timesheets.manage", (ctx, { body }) => service.setRate(ctx, body as { person: string; costRate: number; billRate: number })),
      route.get("utilization", "timesheets.view", (ctx, { query }) => service.utilization(ctx, { from: query.from ?? "", to: query.to ?? "" })),
      route.get("projects/:projectId", "timesheets.view", (ctx, { params, query }) => service.projectHours(ctx, params.projectId!, { all: query.all === "true" })),
    ],
  };
}
