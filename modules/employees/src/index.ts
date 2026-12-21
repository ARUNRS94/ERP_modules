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
  zEmail,
  zListQuery,
  zName,
  zOptDate,
  zOptText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RequestContext,
  type RouteGroup,
  type StatusMachine,
  can,
} from "@erp/core";

/**
 * Employees and who reports to whom, from Freshmakers' hierarchy: departments, a tree of
 * designations (a Barista reports to a Site Manager…), and each employee's manager, which defaults
 * to someone in the designation above. Payroll, approvals and leave ask this module who someone's
 * manager is.
 */
export const EMPLOYEE_STATUSES = ["active", "on_notice", "exited"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
export const EMPLOYEE_FLOW: StatusMachine<EmployeeStatus> = {
  active: ["on_notice", "exited"],
  on_notice: ["active", "exited"],
  exited: ["active"],
};

export interface Department {
  id: string;
  workspaceId: string;
  name: string;
  active: boolean;
}

export interface Designation {
  id: string;
  workspaceId: string;
  name: string;
  /** The designation above this one; null at the top of the tree. */
  reportsTo: string | null;
  active: boolean;
}

export interface Employee {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  departmentId: string | null;
  designationId: string | null;
  managerId: string | null;
  location: string | null;
  joinDate: string;
  exitDate: string | null;
  status: EmployeeStatus;
  /** The sign-in account, if they have one (the auth module's user id). */
  userId: string | null;
  /** Private: shown only with employees.private. */
  pan: string | null;
  uan: string | null;
  bankAccount: string | null;
  ifsc: string | null;
  createdAt: string;
  updatedAt: string;
}

const departments = defineTable<Department>("hr_departments", { id: "text", workspaceId: "text", name: "text", active: "bool" });
const designations = defineTable<Designation>("hr_designations", { id: "text", workspaceId: "text", name: "text", reportsTo: "text", active: "bool" });
const employees = defineTable<Employee>("hr_employees", {
  id: "text",
  workspaceId: "text",
  code: "text",
  name: "text",
  email: "text",
  phone: "text",
  departmentId: "text",
  designationId: "text",
  managerId: "text",
  location: "text",
  joinDate: "date",
  exitDate: "date",
  status: "text",
  userId: "text",
  pan: "text",
  uan: "text",
  bankAccount: "text",
  ifsc: "text",
  createdAt: "time",
  updatedAt: "time",
});

export const manifest: ModuleManifest = {
  name: "employees",
  dependsOn: ["core"],
  permissions: {
    "employees.view": "See employees and the org chart",
    "employees.manage": "Add and change employees, departments and designations",
    "employees.private": "See PAN, UAN and bank details",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table hr_departments (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  name text not null,
  active boolean not null default true
);
create unique index hr_departments_name_idx on hr_departments (workspace_id, lower(name));

create table hr_designations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  name text not null,
  reports_to uuid references hr_designations(id),
  active boolean not null default true,
  check (reports_to is null or reports_to <> id)
);
create unique index hr_designations_name_idx on hr_designations (workspace_id, lower(name));

create table hr_employees (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  name text not null,
  email text,
  phone text,
  department_id uuid references hr_departments(id),
  designation_id uuid references hr_designations(id),
  manager_id uuid references hr_employees(id),
  location text,
  join_date date not null,
  exit_date date,
  status text not null default 'active',
  user_id text,
  pan text,
  uan text,
  bank_account text,
  ifsc text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, code),
  check (manager_id is null or manager_id <> id)
);
create unique index hr_employees_email_idx on hr_employees (workspace_id, lower(email)) where email is not null;
create index hr_employees_manager_idx on hr_employees (manager_id);
`,
    },
  ],
};

export const zEmployeeInput = z.object({
  name: zName(120),
  email: zEmail,
  phone: z.string().trim().regex(/^[0-9+ -]{6,20}$/, "Use digits, spaces, + or -.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null),
  departmentId: z.string().uuid("Choose a department.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null),
  designationId: z.string().uuid("Choose a designation.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null),
  /** Leave out to use someone in the designation above. */
  managerId: z.string().uuid("Choose a manager.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null),
  location: zOptText(120),
  joinDate: zOptDate,
  userId: zOptText(100),
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "Use a 10-character PAN such as ABCDE1234F.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null),
  uan: z.string().trim().regex(/^\d{12}$/, "A UAN has 12 digits.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null),
  bankAccount: z.string().trim().regex(/^\d{9,18}$/, "Use 9 to 18 digits for the account number.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null),
  ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Use an 11-character IFSC such as HDFC0001234.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null),
});
export type EmployeeInput = z.input<typeof zEmployeeInput>;

/** What other modules need to know about an employee. */
export interface EmployeeInfo {
  id: string;
  code: string;
  name: string;
  email: string | null;
  managerId: string | null;
  departmentId: string | null;
  designation: string | null;
  joinDate: string;
  exitDate: string | null;
  status: EmployeeStatus;
}

export interface EmployeeDirectory {
  get(q: Queryable, workspaceId: string, id: string): Promise<EmployeeInfo | null>;
  list(q: Queryable, workspaceId: string, opts?: { activeOn?: string }): Promise<EmployeeInfo[]>;
  /** Managers above an employee, nearest first. */
  managers(q: Queryable, workspaceId: string, id: string): Promise<EmployeeInfo[]>;
}

const PRIVATE: (keyof Employee)[] = ["pan", "uan", "bankAccount", "ifsc"];

export type Employees = ReturnType<typeof createEmployees>;

export function createEmployees(options: { db: Pool | Db }) {
  const db = toDb(options.db);
  const uuid = (id: string, what: string) => {
    if (!z.uuid().safeParse(id).success) throw notFound(what);
    return id;
  };
  const getEmp = async (q: Queryable, ctx: Pick<Ctx, "workspaceId">, id: string, lock = false) => {
    const e = await employees.one(q, { workspaceId: ctx.workspaceId, id: uuid(id, "Employee") }, { lock });
    if (!e) throw notFound("Employee");
    return e;
  };
  const unique = async (q: Queryable, table: "hr_departments" | "hr_designations", ctx: Ctx, name: string, self: string | undefined, what: string) => {
    const { rows } = await q.query(`select 1 from ${table} where workspace_id = $1 and lower(name) = lower($2) and ($3::uuid is null or id <> $3)`, [ctx.workspaceId, name, self ?? null]);
    if (rows.length) throw conflict(`${what} called ${name} already exists.`);
  };
  /** Hides private fields from people without employees.private. */
  const shown = (ctx: Ctx, e: Employee) => {
    const p = (ctx as Partial<RequestContext>).permissions;
    if (p === undefined || can(p, "employees.private")) return e;
    return { ...e, ...Object.fromEntries(PRIVATE.map((k) => [k, e[k] ? "••••" + String(e[k]).slice(-4) : null])) } as Employee;
  };

  async function info(q: Queryable, rows: Employee[]): Promise<EmployeeInfo[]> {
    const ids = [...new Set(rows.map((r) => r.designationId).filter(Boolean))] as string[];
    const { rows: ds } = ids.length ? await q.query("select id, name from hr_designations where id = any($1::uuid[])", [ids]) : { rows: [] };
    const names = new Map(ds.map((d) => [d.id, d.name]));
    return rows.map((e) => ({ id: e.id, code: e.code, name: e.name, email: e.email, managerId: e.managerId, departmentId: e.departmentId, designation: e.designationId ? (names.get(e.designationId) ?? null) : null, joinDate: e.joinDate, exitDate: e.exitDate, status: e.status }));
  }

  async function managersOf(q: Queryable, workspaceId: string, id: string) {
    const { rows } = await q.query(
      `with recursive up(id, depth) as (
         select manager_id, 1 from hr_employees where id = $2 and workspace_id = $1 and manager_id is not null
         union all
         select e.manager_id, up.depth + 1 from hr_employees e join up on e.id = up.id where e.manager_id is not null and up.depth < 20
       ) select ${employees.cols("e")} from up join hr_employees e on e.id = up.id order by up.depth`,
      [workspaceId, id],
    );
    return rows.map(employees.map);
  }

  /** Someone active in the designation above, to be the manager when none is chosen. */
  async function defaultManager(q: Queryable, workspaceId: string, designationId: string | null, self?: string) {
    if (!designationId) return null;
    const { rows } = await q.query(
      `select e.id from hr_designations d join hr_employees e on e.designation_id = d.reports_to and e.workspace_id = d.workspace_id
       where d.id = $1 and d.workspace_id = $2 and e.status <> 'exited' and ($3::uuid is null or e.id <> $3) order by e.join_date, e.code limit 1`,
      [designationId, workspaceId, self ?? null],
    );
    return (rows[0]?.id as string | undefined) ?? null;
  }

  async function checkRefs(q: Queryable, ctx: Ctx, d: z.output<typeof zEmployeeInput>, self?: string) {
    if (d.departmentId && !(await departments.one(q, { workspaceId: ctx.workspaceId, id: d.departmentId }))) throw invalid("Choose a department from the list.", "departmentId");
    if (d.designationId && !(await designations.one(q, { workspaceId: ctx.workspaceId, id: d.designationId }))) throw invalid("Choose a designation from the list.", "designationId");
    if (d.managerId) {
      const m = await employees.one(q, { workspaceId: ctx.workspaceId, id: d.managerId });
      if (!m) throw invalid("Choose a manager from the list.", "managerId");
      if (m.status === "exited") throw invalid(`${m.name} has left. Choose another manager.`, "managerId");
      if (self && (m.id === self || (await managersOf(q, ctx.workspaceId, m.id)).some((x) => x.id === self))) throw invalid(`${m.name} reports to this employee, so can't be their manager.`, "managerId");
    }
    if (d.email) {
      const { rows } = await q.query("select name from hr_employees where workspace_id = $1 and lower(email) = lower($2) and ($3::uuid is null or id <> $3)", [ctx.workspaceId, d.email, self ?? null]);
      if (rows[0]) throw conflict(`${rows[0].name} already has the email ${d.email}.`);
    }
  }

  const service = {
    /* Departments and designations. */

    listDepartments: (ctx: Ctx) => departments.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "name" }),

    async saveDepartment(ctx: Ctx, input: { id?: string; name: string; active?: boolean }) {
      const d = z.object({ id: z.uuid().optional(), name: zName(80), active: z.boolean().default(true) }).parse(input);
      return db.tx(async (q) => {
        await unique(q, "hr_departments", ctx, d.name, d.id, "A department");
        const dep = d.id ? (await departments.update(q, { workspaceId: ctx.workspaceId, id: d.id }, { name: d.name, active: d.active }))[0] : await departments.insert(q, { workspaceId: ctx.workspaceId, name: d.name, active: d.active });
        if (!dep) throw notFound("Department");
        await audit(q, ctx, { module: "employees", entity: "department", entityId: dep.id, ref: dep.name, action: d.id ? "update" : "create" });
        return dep;
      });
    },

    /** Designations as a tree: each with the ones that report to it. */
    async designationTree(ctx: Ctx) {
      const list = await designations.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "name" });
      const { rows } = await db.query("select designation_id, count(*)::int as n from hr_employees where workspace_id = $1 and status <> 'exited' group by 1", [ctx.workspaceId]);
      const counts = new Map(rows.map((r) => [r.designation_id, r.n]));
      type Node = Designation & { people: number; below: Node[] };
      const nodes = new Map<string, Node>(list.map((d) => [d.id, { ...d, people: counts.get(d.id) ?? 0, below: [] }]));
      const top: Node[] = [];
      for (const n of nodes.values()) (n.reportsTo && nodes.get(n.reportsTo) ? nodes.get(n.reportsTo)!.below : top).push(n);
      return top;
    },

    listDesignations: (ctx: Ctx) => designations.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "name" }),

    async saveDesignation(ctx: Ctx, input: { id?: string; name: string; reportsTo?: string | null; active?: boolean }) {
      const d = z.object({ id: z.uuid().optional(), name: zName(80), reportsTo: z.uuid("Choose the designation above.").nullish().or(z.literal("").transform(() => null)).transform((v) => v || null), active: z.boolean().default(true) }).parse(input);
      return db.tx(async (q) => {
        await unique(q, "hr_designations", ctx, d.name, d.id, "A designation");
        if (d.reportsTo) {
          const above = await designations.one(q, { workspaceId: ctx.workspaceId, id: d.reportsTo });
          if (!above) throw invalid("Choose the designation above from the list.", "reportsTo");
          // Walk up from the new parent: meeting this designation would make a loop.
          let at: string | null = above.id;
          for (let i = 0; at && i < 50; i++) {
            if (at === d.id) throw invalid(`${above.name} is below this designation, so it can't be above it.`, "reportsTo");
            at = (await designations.one(q, { id: at }))?.reportsTo ?? null;
          }
        }
        const row = d.id
          ? (await designations.update(q, { workspaceId: ctx.workspaceId, id: d.id }, { name: d.name, reportsTo: d.reportsTo, active: d.active }))[0]
          : await designations.insert(q, { workspaceId: ctx.workspaceId, name: d.name, reportsTo: d.reportsTo, active: d.active });
        if (!row) throw notFound("Designation");
        await audit(q, ctx, { module: "employees", entity: "designation", entityId: row.id, ref: row.name, action: d.id ? "update" : "create", details: { reportsTo: d.reportsTo } });
        return row;
      });
    },

    /* Employees. */

    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { status?: EmployeeStatus; departmentId?: string; managerId?: string } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${employees.cols("e")}, d.name as "designation", dp.name as "department", m.name as "manager" from hr_employees e
         left join hr_designations d on d.id = e.designation_id left join hr_departments dp on dp.id = e.department_id left join hr_employees m on m.id = e.manager_id
         where e.workspace_id = $1 and ($2::text is null or e.status = $2) and ($3::uuid is null or e.department_id = $3) and ($4::uuid is null or e.manager_id = $4)
           and ($5::text is null or e.name ilike '%' || $5 || '%' or e.code ilike '%' || $5 || '%' or e.email ilike '%' || $5 || '%')
         order by e.name limit $6 offset $7`,
        [ctx.workspaceId, query.status ?? null, query.departmentId || null, query.managerId || null, search || null, limit, offset],
      );
      return rows.map((r) => ({ ...shown(ctx, employees.map(r)), designation: r.designation as string | null, department: r.department as string | null, manager: r.manager as string | null }));
    },

    async get(ctx: Ctx, id: string) {
      const e = await getEmp(db, ctx, id);
      const [managers, reportees] = [await managersOf(db, ctx.workspaceId, id), await employees.find(db, { workspaceId: ctx.workspaceId, managerId: id }, { orderBy: "name" })];
      return { ...shown(ctx, e), managers: await info(db, managers), reportees: await info(db, reportees.filter((r) => r.status !== "exited")) };
    },

    async create(ctx: Ctx, input: EmployeeInput) {
      const d = zEmployeeInput.parse(input);
      return db.tx(async (q) => {
        await checkRefs(q, ctx, d);
        const joinDate = d.joinDate ?? today(ctx);
        const code = await nextNumber(q, ctx, "employees.employee", "EMP-{seq:4}", joinDate);
        const e = await employees.insert(q, { ...d, workspaceId: ctx.workspaceId, code, joinDate, managerId: d.managerId ?? (await defaultManager(q, ctx.workspaceId, d.designationId)) });
        await audit(q, ctx, { module: "employees", entity: "employee", entityId: e.id, ref: code, action: "create", details: { name: e.name } });
        return shown(ctx, e);
      });
    },

    async update(ctx: Ctx, id: string, input: EmployeeInput) {
      const d = zEmployeeInput.parse(input);
      return db.tx(async (q) => {
        const before = await getEmp(q, ctx, id, true);
        await checkRefs(q, ctx, d, id);
        // Keep private values a person without employees.private couldn't see when they left them out.
        const keep = Object.fromEntries(PRIVATE.filter((k) => (input as Record<string, unknown>)[k] === undefined).map((k) => [k, before[k]]));
        const managerId = d.managerId ?? (d.designationId !== before.designationId ? await defaultManager(q, ctx.workspaceId, d.designationId, id) : before.managerId);
        const [e] = await employees.update(q, { id }, { ...d, ...keep, joinDate: d.joinDate ?? before.joinDate, managerId, updatedAt: new Date().toISOString() });
        const changed = Object.keys(d).filter((k) => !PRIVATE.includes(k as keyof Employee) && JSON.stringify((before as never)[k]) !== JSON.stringify((e as never)[k]));
        await audit(q, ctx, { module: "employees", entity: "employee", entityId: id, ref: before.code, action: "update", details: { changed } });
        return shown(ctx, e!);
      });
    },

    /** On notice, exited (with the last day) or back to active. Someone who leaves hands their reportees to their own manager. */
    async setStatus(ctx: Ctx, id: string, input: { status: EmployeeStatus; exitDate?: string | null }) {
      const d = z.object({ status: z.enum(EMPLOYEE_STATUSES), exitDate: zOptDate }).parse(input);
      return db.tx(async (q) => {
        const e = await getEmp(q, ctx, id, true);
        assertTransition(EMPLOYEE_FLOW, e.status, d.status, "employee", { on_notice: "on notice" });
        const exitDate = d.status === "exited" ? (d.exitDate ?? today(ctx)) : d.status === "on_notice" ? d.exitDate : null;
        if (exitDate && exitDate < e.joinDate) throw invalid("The last day can't be before they joined.", "exitDate");
        const [row] = await employees.update(q, { id }, { status: d.status, exitDate, updatedAt: new Date().toISOString() });
        let moved = 0;
        if (d.status === "exited") {
          const { rows } = await q.query("update hr_employees set manager_id = $2, updated_at = now() where manager_id = $1 returning 1", [id, e.managerId]);
          moved = rows.length;
        }
        await audit(q, ctx, { module: "employees", entity: "employee", entityId: id, ref: e.code, action: "status", details: { from: e.status, to: d.status, exitDate, reporteesMoved: moved } });
        return shown(ctx, row!);
      });
    },

    /** Everyone still here, as a tree by manager. */
    async orgChart(ctx: Ctx) {
      const list = await service.list(ctx, { limit: 500 });
      type Node = { id: string; code: string; name: string; designation: string | null; department: string | null; below: Node[] };
      const here = list.filter((e) => e.status !== "exited");
      const nodes = new Map<string, Node>(here.map((e) => [e.id, { id: e.id, code: e.code, name: e.name, designation: e.designation, department: e.department, below: [] }]));
      const top: Node[] = [];
      for (const e of here) (e.managerId && nodes.get(e.managerId) ? nodes.get(e.managerId)!.below : top).push(nodes.get(e.id)!);
      return top;
    },

    /** For payroll, approvals and leave. */
    directory(): EmployeeDirectory {
      return {
        async get(q, workspaceId, id) {
          if (!z.uuid().safeParse(id).success) return null;
          const e = await employees.one(q, { workspaceId, id });
          return e ? (await info(q, [e]))[0]! : null;
        },
        async list(q, workspaceId, opts = {}) {
          const { rows } = await q.query(
            `select ${employees.cols("e")} from hr_employees e where e.workspace_id = $1 and ($2::date is null or (e.join_date <= $2 and (e.exit_date is null or e.exit_date >= $2))) order by e.code`,
            [workspaceId, opts.activeOn ?? null],
          );
          return info(q, rows.map(employees.map));
        },
        managers: async (q, workspaceId, id) => info(q, await managersOf(q, workspaceId, id)),
      };
    },

    withTx: (q: Queryable) => createEmployees({ db: inTransaction(q) }),
  };
  return service;
}

export function employeeRoutes(service: Employees): RouteGroup {
  return {
    prefix: "employees",
    routes: [
      route.get("", "employees.view", (ctx, { query }) => service.list(ctx, { ...zListQuery.parse(query), status: (query.status || undefined) as EmployeeStatus | undefined, departmentId: query.departmentId, managerId: query.managerId })),
      route.post("", "employees.manage", (ctx, { body }) => service.create(ctx, body as EmployeeInput)),
      route.get("org-chart", "employees.view", (ctx) => service.orgChart(ctx)),
      route.get("departments", "employees.view", (ctx) => service.listDepartments(ctx)),
      route.post("departments", "employees.manage", (ctx, { body }) => service.saveDepartment(ctx, body as { name: string })),
      route.get("designations", "employees.view", (ctx, { query }) => (query.tree === "true" ? service.designationTree(ctx) : service.listDesignations(ctx))),
      route.post("designations", "employees.manage", (ctx, { body }) => service.saveDesignation(ctx, body as { name: string })),
      route.get(":id", "employees.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put(":id", "employees.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as EmployeeInput)),
      route.post(":id/status", "employees.manage", (ctx, { params, body }) => service.setStatus(ctx, params.id!, body as { status: EmployeeStatus })),
    ],
  };
}
