import { z } from "zod";
import {
  assertTransition,
  audit,
  conflict,
  defineTable,
  invalid,
  notFound,
  route,
  today,
  toDb,
  zDate,
  zOptDate,
  zOptText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/**
 * Two lists a small business forgets until it hurts: what could go wrong (a risk register scored
 * likelihood × impact, each with an owner and a plan) and what must be filed by when (a compliance
 * calendar: GSTR-1 on the 11th, GSTR-3B on the 20th, TDS on the 7th…). Filing is marked by hand
 * with the acknowledgement number, so the calendar shows what is overdue, due soon or late.
 */
export const RISK_STATES = ["open", "treating", "closed"] as const;
export type RiskStatus = (typeof RISK_STATES)[number];
export const RISK_FLOW: StatusMachine<RiskStatus> = { open: ["treating", "closed"], treating: ["open", "closed"], closed: ["open"] };

export const FILING_STATES = ["upcoming", "due_soon", "overdue", "filed", "filed_late"] as const;
export type FilingStatus = (typeof FILING_STATES)[number];

export const RISK_LEVELS = ["low", "medium", "high", "critical"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
/** 1–4 low, 5–9 medium, 10–16 high, 20–25 critical. */
export const riskLevel = (score: number): RiskLevel => (score >= 20 ? "critical" : score >= 10 ? "high" : score >= 5 ? "medium" : "low");

export interface Risk {
  id: string;
  workspaceId: string;
  title: string;
  category: string | null;
  owner: string | null;
  likelihood: number;
  impact: number;
  score: number;
  level: RiskLevel;
  plan: string | null;
  status: RiskStatus;
  reviewOn: string | null;
  updatedAt: string;
}

export interface Obligation {
  id: string;
  workspaceId: string;
  title: string;
  law: string | null;
  /** Months it falls due in (1–12); every month when empty. */
  months: number[];
  /** Day of the month; past the month's end it falls on the last day. */
  day: number;
  owner: string | null;
  active: boolean;
}

export interface DueItem {
  obligationId: string;
  title: string;
  law: string | null;
  owner: string | null;
  dueDate: string;
  status: FilingStatus;
  filedOn: string | null;
  reference: string | null;
  filedBy: string | null;
}

const risks = defineTable<Omit<Risk, "level">>("cp_risks", {
  id: "text", workspaceId: "text", title: "text", category: "text", owner: "text", likelihood: "int", impact: "int", score: "int", plan: "text", status: "text", reviewOn: "date", updatedAt: "time",
});
const obligations = defineTable<Obligation>("cp_obligations", { id: "text", workspaceId: "text", title: "text", law: "text", months: "json", day: "int", owner: "text", active: "bool" });

export const manifest: ModuleManifest = {
  name: "compliance",
  dependsOn: ["core"],
  permissions: {
    "compliance.view": "See risks and the compliance calendar",
    "compliance.manage": "Add and change risks and obligations",
    "compliance.file": "Mark filings as done",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table cp_risks (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  title text not null,
  category text,
  owner text,
  likelihood int not null check (likelihood between 1 and 5),
  impact int not null check (impact between 1 and 5),
  score int not null,
  plan text,
  status text not null default 'open',
  review_on date,
  updated_at timestamptz not null default now()
);

create table cp_obligations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  title text not null,
  law text,
  months jsonb not null default '[]',
  day int not null check (day between 1 and 31),
  owner text,
  active boolean not null default true,
  unique (workspace_id, title)
);

create table cp_filings (
  workspace_id text not null,
  obligation_id uuid not null references cp_obligations(id) on delete cascade,
  due_date date not null,
  filed_on date not null,
  reference text,
  filed_by text,
  note text,
  primary key (obligation_id, due_date)
);
`,
    },
  ],
};

/** Common Indian due dates for a GST-registered employer. Check them against current notifications. */
export const INDIA_CALENDAR: Omit<Obligation, "id" | "workspaceId" | "owner" | "active">[] = [
  { title: "TDS payment", law: "Income Tax", months: [], day: 7 },
  { title: "GSTR-1 (sales return)", law: "GST", months: [], day: 11 },
  { title: "PF payment and ECR", law: "EPF", months: [], day: 15 },
  { title: "ESI payment", law: "ESI", months: [], day: 15 },
  { title: "GSTR-3B (summary return and tax)", law: "GST", months: [], day: 20 },
  { title: "Advance tax instalment", law: "Income Tax", months: [6, 9, 12, 3], day: 15 },
  { title: "TDS return (24Q / 26Q)", law: "Income Tax", months: [7, 10, 1, 5], day: 31 },
  { title: "Income tax return", law: "Income Tax", months: [7], day: 31 },
  { title: "GSTR-9 (annual GST return)", law: "GST", months: [12], day: 31 },
];

const zScale = z.number().int().min(1, "Use 1 to 5.").max(5, "Use 1 to 5.");
export const zRisk = z.object({
  title: z.string().trim().min(1, "Describe the risk.").max(200),
  category: zOptText(60),
  owner: zOptText(120),
  likelihood: zScale,
  impact: zScale,
  plan: zOptText(1000),
  reviewOn: zOptDate,
});
export const zObligation = z.object({
  id: z.uuid().optional(),
  title: z.string().trim().min(1, "Name the filing.").max(120),
  law: zOptText(60),
  months: z.array(z.number().int().min(1).max(12)).max(12).default([]),
  day: z.number().int().min(1, "Use a day from 1 to 31.").max(31, "Use a day from 1 to 31."),
  owner: zOptText(120),
  active: z.boolean().default(true),
});

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Due dates of an obligation between two dates, inclusive. */
export function dueDates(o: Pick<Obligation, "months" | "day">, from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  for (let i = 0; i < 240; i++) {
    if (!o.months.length || o.months.includes(m)) {
      const d = iso(y, m, Math.min(o.day, lastDay(y, m)));
      if (d > to) break;
      if (d >= from) out.push(d);
    }
    if (iso(y, m, 1) > to) break;
    m = m === 12 ? 1 : m + 1;
    if (m === 1) y++;
  }
  return out;
}

export type Compliance = ReturnType<typeof createCompliance>;

export function createCompliance(options: { db: Pool | Db; /** Days before a due date it shows as due soon. Default 5. */ soonDays?: number }) {
  const db = toDb(options.db);
  const soon = options.soonDays ?? 5;
  const withLevel = (r: Omit<Risk, "level">): Risk => ({ ...r, level: riskLevel(r.score) });

  async function risk(ctx: Ctx, id: string, lock = false, q: Queryable = db) {
    const r = z.uuid().safeParse(id).success ? await risks.one(q, { workspaceId: ctx.workspaceId, id }, { lock }) : null;
    if (!r) throw notFound("Risk");
    return r;
  }

  return {
    async risks(ctx: Ctx, query: { status?: RiskStatus; level?: RiskLevel } = {}) {
      const list = (await risks.find(db, { workspaceId: ctx.workspaceId, status: query.status }, { orderBy: "score desc, updated_at desc", limit: 500 })).map(withLevel);
      return query.level ? list.filter((r) => r.level === query.level) : list;
    },

    getRisk: async (ctx: Ctx, id: string) => withLevel(await risk(ctx, id)),

    async addRisk(ctx: Ctx, input: z.input<typeof zRisk>) {
      const d = zRisk.parse(input);
      return db.tx(async (q) => {
        const r = await risks.insert(q, { workspaceId: ctx.workspaceId, ...d, score: d.likelihood * d.impact, status: "open" });
        await audit(q, ctx, { module: "compliance", entity: "risk", entityId: r.id, ref: d.title, action: "create", details: { score: r.score } });
        return withLevel(r);
      });
    },

    async updateRisk(ctx: Ctx, id: string, input: z.input<typeof zRisk>) {
      const d = zRisk.parse(input);
      return db.tx(async (q) => {
        const before = await risk(ctx, id, true, q);
        const [r] = await risks.update(q, { id }, { ...d, score: d.likelihood * d.impact, updatedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "compliance", entity: "risk", entityId: id, ref: d.title, action: "update", details: { score: { from: before.score, to: r!.score } } });
        return withLevel(r!);
      });
    },

    /** open → treating (someone works the plan) → closed; closed risks can reopen. Closing needs a plan. */
    async setRiskStatus(ctx: Ctx, id: string, status: RiskStatus) {
      return db.tx(async (q) => {
        const r = await risk(ctx, id, true, q);
        assertTransition(RISK_FLOW, r.status, status, "risk");
        if (status !== "open" && !r.plan) throw invalid("Write down the plan for this risk first.", "plan");
        const [row] = await risks.update(q, { id }, { status, updatedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "compliance", entity: "risk", entityId: id, ref: r.title, action: status });
        return withLevel(row!);
      });
    },

    /** Counts by level for open and treating risks, for a 5×5 heat map. */
    async heatMap(ctx: Ctx) {
      const live = (await risks.find(db, { workspaceId: ctx.workspaceId })).filter((r) => r.status !== "closed");
      const cells = live.reduce<Record<string, number>>((m, r) => ((m[`${r.likelihood}x${r.impact}`] = (m[`${r.likelihood}x${r.impact}`] ?? 0) + 1), m), {});
      const byLevel = Object.fromEntries(RISK_LEVELS.map((l) => [l, live.filter((r) => riskLevel(r.score) === l).length]));
      return { cells, byLevel, open: live.length };
    },

    obligations: (ctx: Ctx) => obligations.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "day, title" }),

    /** Adds the common Indian filings the workspace doesn't have yet. */
    async addIndiaCalendar(ctx: Ctx) {
      return db.tx(async (q) => {
        let added = 0;
        for (const o of INDIA_CALENDAR) {
          if (await obligations.one(q, { workspaceId: ctx.workspaceId, title: o.title })) continue;
          await obligations.insert(q, { workspaceId: ctx.workspaceId, ...o, owner: null, active: true });
          added++;
        }
        await audit(q, ctx, { module: "compliance", entity: "calendar", action: "create", details: { added } });
        return { added };
      });
    },

    async saveObligation(ctx: Ctx, input: z.input<typeof zObligation>) {
      const d = zObligation.parse(input);
      return db.tx(async (q) => {
        const same = await obligations.one(q, { workspaceId: ctx.workspaceId, title: d.title });
        if (same && same.id !== d.id) throw conflict(`"${d.title}" is already on the calendar.`);
        const months = [...new Set(d.months)].sort((a, b) => a - b);
        if (d.id) {
          if (!(await obligations.one(q, { workspaceId: ctx.workspaceId, id: d.id }))) throw notFound("Obligation");
          const [o] = await obligations.update(q, { id: d.id }, { title: d.title, law: d.law, months, day: d.day, owner: d.owner, active: d.active });
          await audit(q, ctx, { module: "compliance", entity: "obligation", entityId: d.id, ref: d.title, action: "update" });
          return o!;
        }
        const o = await obligations.insert(q, { workspaceId: ctx.workspaceId, title: d.title, law: d.law, months, day: d.day, owner: d.owner, active: d.active });
        await audit(q, ctx, { module: "compliance", entity: "obligation", entityId: o.id, ref: d.title, action: "create" });
        return o;
      });
    },

    /** Every due date between two dates (default: 60 days back to 60 ahead), with whether it was filed and on time. */
    async calendar(ctx: Ctx, query: { from?: string; to?: string; status?: FilingStatus } = {}): Promise<DueItem[]> {
      const t = today(ctx);
      const from = query.from ? zDate.parse(query.from) : addDays(t, -60);
      const to = query.to ? zDate.parse(query.to) : addDays(t, 60);
      if (to < from) throw invalid("The end date is before the start date.", "to");
      const list = (await obligations.find(db, { workspaceId: ctx.workspaceId, active: true })) as Obligation[];
      const { rows } = await db.query(
        `select obligation_id as o, due_date::text as d, filed_on::text as f, reference, filed_by as by from cp_filings where workspace_id = $1 and due_date between $2 and $3`,
        [ctx.workspaceId, from, to],
      );
      const filed = new Map<string, { f: string; reference: string | null; by: string | null }>(rows.map((r: { o: string; d: string; f: string; reference: string | null; by: string | null }) => [`${r.o}|${r.d}`, r]));
      const items: DueItem[] = [];
      for (const o of list)
        for (const dueDate of dueDates(o, from, to)) {
          const f = filed.get(`${o.id}|${dueDate}`);
          const status: FilingStatus = f ? (f.f > dueDate ? "filed_late" : "filed") : dueDate < t ? "overdue" : dueDate <= addDays(t, soon) ? "due_soon" : "upcoming";
          items.push({ obligationId: o.id, title: o.title, law: o.law, owner: o.owner, dueDate, status, filedOn: f?.f ?? null, reference: f?.reference ?? null, filedBy: f?.by ?? null });
        }
      items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
      return query.status ? items.filter((i) => i.status === query.status) : items;
    },

    /** Records that a due date's filing was made, with its acknowledgement number. */
    async markFiled(ctx: Ctx, input: { obligationId: string; dueDate: string; filedOn?: string | null; reference?: string | null; note?: string | null }) {
      const d = z.object({ obligationId: z.uuid("Pick the filing."), dueDate: zDate, filedOn: zOptDate, reference: zOptText(80), note: zOptText(300) }).parse(input);
      return db.tx(async (q) => {
        const o = await obligations.one(q, { workspaceId: ctx.workspaceId, id: d.obligationId });
        if (!o) throw notFound("Obligation");
        if (!dueDates(o, d.dueDate, d.dueDate).length) throw invalid(`${o.title} isn't due on ${d.dueDate}.`, "dueDate");
        const filedOn = d.filedOn ?? today(ctx);
        if (filedOn > today(ctx)) throw invalid("The filing date can't be in the future.", "filedOn");
        const { rows: added } = await q.query(
          "insert into cp_filings (workspace_id, obligation_id, due_date, filed_on, reference, filed_by, note) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning 1",
          [ctx.workspaceId, o.id, d.dueDate, filedOn, d.reference, ctx.actor ?? null, d.note],
        );
        if (!added.length) throw conflict(`${o.title} due ${d.dueDate} is already marked filed.`);
        await audit(q, ctx, { module: "compliance", entity: "filing", entityId: o.id, ref: `${o.title} ${d.dueDate}`, action: "filed", details: { filedOn, reference: d.reference, late: filedOn > d.dueDate } });
        return { obligationId: o.id, dueDate: d.dueDate, filedOn, reference: d.reference, late: filedOn > d.dueDate };
      });
    },

    async unmarkFiled(ctx: Ctx, input: { obligationId: string; dueDate: string }) {
      const d = z.object({ obligationId: z.uuid(), dueDate: zDate }).parse(input);
      return db.tx(async (q) => {
        const { rows: gone } = await q.query("delete from cp_filings where workspace_id = $1 and obligation_id = $2 and due_date = $3 returning 1", [ctx.workspaceId, d.obligationId, d.dueDate]);
        if (!gone.length) throw notFound("Filing");
        await audit(q, ctx, { module: "compliance", entity: "filing", entityId: d.obligationId, ref: d.dueDate, action: "unfiled" });
        return { removed: true };
      });
    },
  };
}

export function complianceRoutes(service: Compliance): RouteGroup {
  return {
    prefix: "compliance",
    routes: [
      route.get("risks", "compliance.view", (ctx, { query }) => service.risks(ctx, { status: (query.status || undefined) as RiskStatus | undefined, level: (query.level || undefined) as RiskLevel | undefined })),
      route.post("risks", "compliance.manage", (ctx, { body }) => service.addRisk(ctx, body as z.input<typeof zRisk>)),
      route.get("risks/heat-map", "compliance.view", (ctx) => service.heatMap(ctx)),
      route.get("risks/:id", "compliance.view", (ctx, { params }) => service.getRisk(ctx, params.id!)),
      route.put("risks/:id", "compliance.manage", (ctx, { params, body }) => service.updateRisk(ctx, params.id!, body as z.input<typeof zRisk>)),
      route.post("risks/:id/status", "compliance.manage", (ctx, { params, body }) => service.setRiskStatus(ctx, params.id!, (body as { status: RiskStatus }).status)),
      route.get("obligations", "compliance.view", (ctx) => service.obligations(ctx)),
      route.post("obligations", "compliance.manage", (ctx, { body }) => service.saveObligation(ctx, body as z.input<typeof zObligation>)),
      route.post("obligations/india", "compliance.manage", (ctx) => service.addIndiaCalendar(ctx)),
      route.get("calendar", "compliance.view", (ctx, { query }) => service.calendar(ctx, { from: query.from || undefined, to: query.to || undefined, status: (query.status || undefined) as FilingStatus | undefined })),
      route.post("filings", "compliance.file", (ctx, { body }) => service.markFiled(ctx, body as { obligationId: string; dueDate: string })),
      route.del("filings", "compliance.file", (ctx, { query }) => service.unmarkFiled(ctx, { obligationId: query.obligationId ?? "", dueDate: query.dueDate ?? "" })),
    ],
  };
}
