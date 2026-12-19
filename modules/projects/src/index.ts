import { z } from "zod";
import {
  audit,
  conflict,
  defineTable,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  round2,
  route,
  sum,
  today,
  toDb,
  zListQuery,
  zMoney,
  zName,
  zOptDate,
  zOptRef,
  zOptText,
  zText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type PartyDirectory,
  type Pool,
  type ProjectCost,
  type ProjectCostSource,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

export type ProjectStatus = "planning" | "active" | "on_hold" | "completed" | "cancelled";
export const PROJECT_STATUSES = ["planning", "active", "on_hold", "completed", "cancelled"] as const;

export interface Project {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  customerId: string | null;
  customerName: string | null;
  description: string | null;
  siteAddress: string | null;
  managerName: string | null;
  startDate: string | null;
  endDate: string | null;
  status: ProjectStatus;
  /** Approved cost budget. */
  budget: number;
  /** What the customer pays (pricing). Null: budget × (1 + default markup) is suggested. */
  contractValue: number | null;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

export interface BudgetLine {
  id: string;
  projectId: string;
  costHead: string;
  amount: number;
  notes: string | null;
}

export type TaskStatus = "todo" | "in_progress" | "blocked" | "done";

export interface Task {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  assignee: string | null;
  status: TaskStatus;
  startOn: string | null;
  dueOn: string | null;
  /** Relative size, for weighted progress. Default 1. */
  weight: number;
  sortOrder: number;
  completedAt: string | null;
  createdAt: string;
}

const projects = defineTable<Project>("pj_projects", {
  id: "text",
  workspaceId: "text",
  code: "text",
  name: "text",
  customerId: "text",
  customerName: "text",
  description: "text",
  siteAddress: "text",
  managerName: "text",
  startDate: "date",
  endDate: "date",
  status: "text",
  budget: "num",
  contractValue: "num",
  notes: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
});

const budgetLines = defineTable<BudgetLine>("pj_budget_lines", {
  id: "text",
  projectId: "text",
  costHead: "text",
  amount: "num",
  notes: "text",
});

const tasks = defineTable<Task>("pj_tasks", {
  id: "text",
  projectId: "text",
  title: "text",
  description: "text",
  assignee: "text",
  status: "text",
  startOn: "date",
  dueOn: "date",
  weight: "num",
  sortOrder: "int",
  completedAt: "time",
  createdAt: "time",
});

export const manifest: ModuleManifest = {
  name: "projects",
  dependsOn: ["core"],
  permissions: {
    "projects.view": "See projects, budgets and costs",
    "projects.manage": "Create and edit projects and budgets",
    "projects.tasks": "Manage project tasks",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table pj_projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  name text not null,
  customer_id text,
  customer_name text,
  description text,
  site_address text,
  manager_name text,
  start_date date,
  end_date date,
  status text not null default 'planning' check (status in ('planning', 'active', 'on_hold', 'completed', 'cancelled')),
  budget numeric(14,2) not null default 0 check (budget >= 0),
  contract_value numeric(14,2),
  notes text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create unique index pj_projects_code_uq on pj_projects (workspace_id, lower(code));
create index pj_projects_status_idx on pj_projects (workspace_id, status);

create table pj_budget_lines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references pj_projects(id) on delete cascade,
  cost_head text not null,
  amount numeric(14,2) not null check (amount >= 0),
  notes text
);
create unique index pj_budget_lines_uq on pj_budget_lines (project_id, lower(cost_head));

create table pj_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references pj_projects(id) on delete cascade,
  title text not null,
  description text,
  assignee text,
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'blocked', 'done')),
  start_on date,
  due_on date,
  weight numeric(8,2) not null default 1 check (weight > 0),
  sort_order int not null default 0,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index pj_tasks_project_idx on pj_tasks (project_id, sort_order);
`,
    },
  ],
};

export const zProjectInput = z.object({
  code: zOptText(30),
  name: zName(),
  customerId: zOptRef,
  description: zOptText(4000),
  siteAddress: zOptText(1000),
  managerName: zOptText(120),
  startDate: zOptDate,
  endDate: zOptDate,
  status: z.enum(PROJECT_STATUSES).default("planning"),
  budget: zMoney.min(0, "A budget can't be negative.").default(0),
  contractValue: zMoney.min(0).nullish().transform((v) => v ?? null),
  notes: zOptText(4000),
});
export type ProjectInput = z.input<typeof zProjectInput>;

export const zTaskInput = z.object({
  title: zText(300).min(1, "Enter the task."),
  description: zOptText(4000),
  assignee: zOptText(120),
  status: z.enum(["todo", "in_progress", "blocked", "done"]).default("todo"),
  startOn: zOptDate,
  dueOn: zOptDate,
  weight: z.number().positive().default(1),
  sortOrder: z.number().int().default(0),
});
export type TaskInput = z.input<typeof zTaskInput>;

export interface ProjectsOptions {
  db: Pool | Db;
  customers?: PartyDirectory;
  /** Where costs come from, e.g. [purchasing.projectCosts(), expenses.projectCosts()]. */
  costSources?: ProjectCostSource[];
  /** Suggested price = budget × (1 + markup) when no contract value is set. project_cost_tracker used 0.35. */
  defaultMarkup?: number;
  codePattern?: string;
  yearStartMonth?: number;
}

export interface CostFigures {
  budget: number;
  /** On approved POs. */
  committed: number;
  /** Billed or spent. */
  actual: number;
  /** Expected final cost: spend without a PO + for each PO the larger of its value and what was billed against it. */
  forecast: number;
  /** budget − forecast (negative = over budget). */
  variance: number;
  /** actual ÷ budget, in percent (null without a budget). */
  utilization: number | null;
}

const UNASSIGNED = "Unassigned";

/** Adds up project costs. Exported so host apps can run it on costs they gather themselves. */
export function summariseCosts(costs: readonly ProjectCost[], budgets: ReadonlyMap<string, number>) {
  const heads = new Map<string, { committed: number; actual: number; forecast: number }>();
  const head = (h: string | null) => {
    const key = h?.trim() || UNASSIGNED;
    const found = [...heads.keys()].find((k) => k.toLowerCase() === key.toLowerCase()) ?? key;
    if (!heads.has(found)) heads.set(found, { committed: 0, actual: 0, forecast: 0 });
    return heads.get(found)!;
  };
  for (const name of budgets.keys()) head(name);

  const commitments = costs.filter((c) => c.kind === "commitment");
  const pos = new Set(commitments.map((c) => c.poId).filter(Boolean));
  const billedPerPo = new Map<string, number>();
  for (const c of costs) {
    if (c.kind !== "actual") continue;
    head(c.costHead).actual += c.amount;
    if (c.poId && pos.has(c.poId)) billedPerPo.set(c.poId, (billedPerPo.get(c.poId) ?? 0) + c.amount);
    else head(c.costHead).forecast += c.amount;
  }
  for (const c of commitments) {
    const h = head(c.costHead);
    h.committed += c.amount;
    h.forecast += Math.max(c.amount, c.poId ? (billedPerPo.get(c.poId) ?? 0) : 0);
  }

  const figures = (budget: number, x: { committed: number; actual: number; forecast: number }): CostFigures => ({
    budget: round2(budget),
    committed: round2(x.committed),
    actual: round2(x.actual),
    forecast: round2(x.forecast),
    variance: round2(budget - x.forecast),
    utilization: budget > 0 ? round2((x.actual / budget) * 100) : null,
  });
  const budgetOf = (name: string) => [...budgets].find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? 0;
  const byHead = [...heads].map(([costHead, x]) => ({ costHead, ...figures(budgetOf(costHead), x) })).sort((a, b) => b.forecast - a.forecast);
  return { byHead, totals: { committed: sum(byHead.map((h) => h.committed)), actual: sum(byHead.map((h) => h.actual)), forecast: sum(byHead.map((h) => h.forecast)) } };
}

export type Projects = ReturnType<typeof createProjects>;

export function createProjects(options: ProjectsOptions) {
  const db = toDb(options.db);
  const markup = options.defaultMarkup ?? 0.35;

  async function load(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const p = await projects.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!p) throw notFound("Project");
    return p;
  }

  async function prepare(q: Queryable, ctx: Ctx, d: z.output<typeof zProjectInput>) {
    if (d.startDate && d.endDate && d.endDate < d.startDate) throw invalid("The end date is before the start date.", "endDate");
    let customerName: string | null = null;
    if (d.customerId) {
      if (!options.customers) throw invalid("Customers are not set up.", "customerId");
      const c = await options.customers.get(q, ctx.workspaceId, d.customerId);
      if (!c) throw notFound("Customer");
      customerName = c.name;
    }
    const { code: _code, ...rest } = d;
    return { ...rest, customerName };
  }

  const priceOf = (p: Project) => p.contractValue ?? Math.round(p.budget * (1 + markup));

  async function costsFor(q: Queryable, workspaceId: string, ids: string[]) {
    const all = await Promise.all((options.costSources ?? []).map((s) => s.costs(q, workspaceId, ids)));
    return all.flat();
  }

  async function summarise(q: Queryable, ctx: Ctx, p: Project, costs: ProjectCost[], budgets: BudgetLine[]) {
    const heads = new Map(budgets.map((b) => [b.costHead, b.amount]));
    const { byHead, totals } = summariseCosts(costs, heads);
    const price = priceOf(p);
    const overall: CostFigures = {
      budget: p.budget,
      ...totals,
      variance: round2(p.budget - totals.forecast),
      utilization: p.budget > 0 ? round2((totals.actual / p.budget) * 100) : null,
    };
    return {
      project: p,
      price,
      priceIsSuggested: p.contractValue === null,
      ...overall,
      /** price − forecast cost. */
      margin: round2(price - totals.forecast),
      marginPct: price > 0 ? round2(((price - totals.forecast) / price) * 100) : null,
      /** Head budgets that don't add up to the project budget. */
      unallocatedBudget: round2(p.budget - sum(budgets.map((b) => b.amount))),
      byHead,
      entries: costs.sort((a, b) => a.date.localeCompare(b.date)),
    };
  }

  async function progress(q: Queryable, ids: string[]) {
    if (!ids.length) return new Map<string, { tasks: number; done: number; percent: number; overdue: number }>();
    const { rows } = await q.query(
      `select project_id, count(*)::int as tasks, count(*) filter (where status = 'done')::int as done,
              coalesce(sum(weight) filter (where status = 'done') / nullif(sum(weight), 0) * 100, 0)::float8 as percent,
              count(*) filter (where status <> 'done' and due_on < current_date)::int as overdue
       from pj_tasks where project_id = any($1) group by project_id`,
      [ids],
    );
    return new Map(rows.map((r) => [r.project_id as string, { tasks: r.tasks, done: r.done, percent: round2(Number(r.percent)), overdue: r.overdue }]));
  }

  return {
    async get(ctx: Ctx, id: string) {
      const p = await load(db, ctx, id);
      const [budget, taskList, prog] = await Promise.all([
        budgetLines.find(db, { projectId: id }, { orderBy: "cost_head" }),
        tasks.find(db, { projectId: id }, { orderBy: "sort_order, created_at" }),
        progress(db, [id]),
      ]);
      return { ...p, price: priceOf(p), budgetLines: budget, tasks: taskList, progress: prog.get(id) ?? { tasks: 0, done: 0, percent: 0, overdue: 0 } };
    },

    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { status?: ProjectStatus; customerId?: string } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${projects.cols("p")} from pj_projects p
         where p.workspace_id = $1 and ($2::text is null or p.status = $2) and ($3::text is null or p.customer_id = $3)
           and ($4::text is null or p.name ilike '%' || $4 || '%' or p.code ilike '%' || $4 || '%' or p.customer_name ilike '%' || $4 || '%')
         order by p.status = 'active' desc, p.start_date desc nulls last, p.created_at desc limit $5 offset $6`,
        [ctx.workspaceId, query.status ?? null, query.customerId ?? null, search || null, limit, offset],
      );
      return rows.map(projects.map);
    },

    async create(ctx: Ctx, input: ProjectInput) {
      const d = zProjectInput.parse(input);
      return db.tx(async (q) => {
        const values = await prepare(q, ctx, d);
        const code = d.code ?? (await nextNumber(q, ctx, "projects.project", options.codePattern ?? "PRJ-{seq:4}", d.startDate ?? today(ctx), options));
        const p = await projects.insert(q, { ...values, workspaceId: ctx.workspaceId, code, createdBy: ctx.actor ?? null }).catch((e) => {
          if ((e as { code?: string }).code === "23505") throw conflict(`Project code ${code} is already used.`);
          throw e;
        });
        await audit(q, ctx, { module: "projects", entity: "project", entityId: p.id, ref: code, action: "create", details: { name: p.name, budget: p.budget } });
        return p;
      });
    },

    async update(ctx: Ctx, id: string, input: ProjectInput) {
      const d = zProjectInput.parse(input);
      return db.tx(async (q) => {
        const before = await load(q, ctx, id, true);
        const values = await prepare(q, ctx, d);
        const [p] = await projects.update(q, { id }, { ...values, code: d.code ?? before.code, updatedAt: new Date().toISOString() });
        const changed = (["budget", "contractValue", "status"] as const).filter((k) => before[k] !== p![k]);
        if (changed.length) {
          await audit(q, ctx, { module: "projects", entity: "project", entityId: id, ref: p!.code, action: "update", details: Object.fromEntries(changed.map((k) => [k, { from: before[k], to: p![k] }])) });
        }
        return p!;
      });
    },

    /** Replaces the budget split by cost head. */
    async setBudget(ctx: Ctx, id: string, input: Array<{ costHead: string; amount: number; notes?: string | null }>) {
      const lines = z.array(z.object({ costHead: zText(80).min(1, "Name the cost head."), amount: zMoney.min(0), notes: zOptText(500) })).parse(input);
      const names = lines.map((l) => l.costHead.toLowerCase());
      if (new Set(names).size !== names.length) throw invalid("Each cost head may appear only once.");
      return db.tx(async (q) => {
        const p = await load(q, ctx, id, true);
        await budgetLines.remove(q, { projectId: id });
        const saved = lines.length ? await budgetLines.insertMany(q, lines.map((l) => ({ ...l, projectId: id }))) : [];
        await audit(q, ctx, { module: "projects", entity: "budget", entityId: id, ref: p.code, action: "update", details: { total: sum(lines.map((l) => l.amount)) } });
        return saved;
      });
    },

    /** Budget against committed, actual and forecast cost, by head, with margin against the price. */
    async costSummary(ctx: Ctx, id: string) {
      const p = await load(db, ctx, id);
      const [costs, budgets] = await Promise.all([costsFor(db, ctx.workspaceId, [id]), budgetLines.find(db, { projectId: id })]);
      return summarise(db, ctx, p, costs, budgets);
    },

    /** Every project (or one status) with its cost position and task progress, for a dashboard. */
    async portfolio(ctx: Ctx, status?: ProjectStatus) {
      const list = await projects.find(db, { workspaceId: ctx.workspaceId, ...(status ? { status } : {}) }, { orderBy: "start_date desc nulls last, created_at desc" });
      const ids = list.map((p) => p.id);
      if (!ids.length) return { projects: [], totals: { budget: 0, price: 0, actual: 0, forecast: 0, margin: 0, overBudget: 0 } };
      const [costs, prog, budgets] = await Promise.all([
        costsFor(db, ctx.workspaceId, ids),
        progress(db, ids),
        db.query(`select ${budgetLines.cols()} from pj_budget_lines where project_id = any($1)`, [ids]).then((r) => r.rows.map(budgetLines.map)),
      ]);
      const rows = await Promise.all(
        list.map(async (p) => {
          const s = await summarise(db, ctx, p, costs.filter((c) => c.projectId === p.id), budgets.filter((b) => b.projectId === p.id));
          const { project: _p, byHead: _h, entries: _e, ...figures } = s;
          return { id: p.id, code: p.code, name: p.name, customerName: p.customerName, status: p.status, endDate: p.endDate, ...figures, progress: prog.get(p.id) ?? { tasks: 0, done: 0, percent: 0, overdue: 0 } };
        }),
      );
      return {
        projects: rows,
        totals: {
          budget: sum(rows.map((r) => r.budget)),
          price: sum(rows.map((r) => r.price)),
          actual: sum(rows.map((r) => r.actual)),
          forecast: sum(rows.map((r) => r.forecast)),
          margin: sum(rows.map((r) => r.margin)),
          overBudget: rows.filter((r) => r.variance < 0).length,
        },
      };
    },

    tasks: {
      async add(ctx: Ctx, projectId: string, input: TaskInput) {
        const d = zTaskInput.parse(input);
        await load(db, ctx, projectId);
        return tasks.insert(db, { ...d, projectId, completedAt: d.status === "done" ? new Date().toISOString() : null });
      },
      async update(ctx: Ctx, projectId: string, taskId: string, input: TaskInput) {
        const d = zTaskInput.parse(input);
        await load(db, ctx, projectId);
        const t = await tasks.one(db, { projectId, id: taskId });
        if (!t) throw notFound("Task");
        const completedAt = d.status === "done" ? (t.completedAt ?? new Date().toISOString()) : null;
        const [updated] = await tasks.update(db, { id: taskId }, { ...d, completedAt });
        return updated!;
      },
      async setStatus(ctx: Ctx, projectId: string, taskId: string, status: TaskStatus) {
        const s = z.enum(["todo", "in_progress", "blocked", "done"]).parse(status);
        await load(db, ctx, projectId);
        const t = await tasks.one(db, { projectId, id: taskId });
        if (!t) throw notFound("Task");
        const [updated] = await tasks.update(db, { id: taskId }, { status: s, completedAt: s === "done" ? (t.completedAt ?? new Date().toISOString()) : null });
        return updated!;
      },
      async remove(ctx: Ctx, projectId: string, taskId: string) {
        await load(db, ctx, projectId);
        if (!(await tasks.remove(db, { projectId, id: taskId }))) throw notFound("Task");
        return { ok: true };
      },
    },

    withTx: (q: Queryable) => createProjects({ ...options, db: inTransaction(q) }),
  };
}

export function projectRoutes(service: Projects): RouteGroup {
  const listQuery = zListQuery.extend({ status: z.enum(PROJECT_STATUSES).optional(), customerId: z.string().optional() });
  return {
    prefix: "projects",
    routes: [
      route.get("", "projects.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "projects.manage", (ctx, { body }) => service.create(ctx, body as ProjectInput)),
      route.get("portfolio", "projects.view", (ctx, { query }) => service.portfolio(ctx, z.object({ status: z.enum(PROJECT_STATUSES).optional() }).parse(query).status)),
      route.get(":id", "projects.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put(":id", "projects.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as ProjectInput)),
      route.put(":id/budget", "projects.manage", (ctx, { params, body }) => service.setBudget(ctx, params.id!, body as never)),
      route.get(":id/costs", "projects.view", (ctx, { params }) => service.costSummary(ctx, params.id!)),
      route.post(":id/tasks", "projects.tasks", (ctx, { params, body }) => service.tasks.add(ctx, params.id!, body as TaskInput)),
      route.put(":id/tasks/:taskId", "projects.tasks", (ctx, { params, body }) => service.tasks.update(ctx, params.id!, params.taskId!, body as TaskInput)),
      route.patch(":id/tasks/:taskId", "projects.tasks", (ctx, { params, body }) =>
        service.tasks.setStatus(ctx, params.id!, params.taskId!, z.object({ status: z.enum(["todo", "in_progress", "blocked", "done"]) }).parse(body).status),
      ),
      route.del(":id/tasks/:taskId", "projects.tasks", (ctx, { params }) => service.tasks.remove(ctx, params.id!, params.taskId!)),
    ],
  };
}

