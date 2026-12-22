import { z } from "zod";
import {
  assertTransition,
  audit,
  conflict,
  defineTable,
  forbidden,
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
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/**
 * Attendance, leave and monthly salary for Indian staff. Leave types with yearly allowances (April
 * to March), leave requests and balances, day-by-day attendance, a salary structure per person and
 * a monthly run that works out loss of pay, PF (12% of basic up to ₹15,000), ESI (0.75% / 3.25%
 * when gross is ₹21,000 or less), professional tax by state and TDS, then payslips. A run goes
 * draft → approved → paid; approving can post the salary journal to the accounting module.
 * Rates change: check them each year and pass your own through options.
 */
export const LEAVE_STATES = ["pending", "approved", "rejected", "cancelled"] as const;
export type LeaveStatus = (typeof LEAVE_STATES)[number];
export const LEAVE_FLOW: StatusMachine<LeaveStatus> = { pending: ["approved", "rejected", "cancelled"], approved: ["cancelled"], rejected: [], cancelled: [] };

export const RUN_STATES = ["draft", "approved", "paid"] as const;
export type RunStatus = (typeof RUN_STATES)[number];
export const RUN_FLOW: StatusMachine<RunStatus> = { draft: ["approved"], approved: ["paid", "draft"], paid: [] };

export const ATTENDANCE_MARKS = ["present", "absent", "half_day", "leave", "holiday", "week_off"] as const;
export type AttendanceMark = (typeof ATTENDANCE_MARKS)[number];

export interface Person {
  id: string;
  code: string;
  name: string;
  email?: string | null;
  joinDate: string;
  exitDate: string | null;
}

/** Who works here; the employees module's directory() fits. */
export interface PayrollPeople {
  get(q: Queryable, workspaceId: string, id: string): Promise<Person | null>;
  list(q: Queryable, workspaceId: string): Promise<Person[]>;
}

/** Posts the salary journal; the accounting module's poster() fits. */
export interface SalaryPoster {
  post(q: Queryable, ctx: Ctx, input: { date: string; narration: string; source: string; sourceRef: string; lines: { account: string; debit?: number; credit?: number }[] }): Promise<unknown>;
}

export interface Rates {
  pfRate: number;
  pfWageCap: number;
  esiEmployee: number;
  esiEmployer: number;
  esiGrossLimit: number;
  /** Monthly PT by state: the highest slab whose `from` the gross reaches; `february` overrides that month. */
  professionalTax: Record<string, { from: number; amount: number; february?: number }[]>;
}

export const DEFAULT_RATES: Rates = {
  pfRate: 12,
  pfWageCap: 15000,
  esiEmployee: 0.75,
  esiEmployer: 3.25,
  esiGrossLimit: 21000,
  professionalTax: {
    KA: [{ from: 25000, amount: 200, february: 300 }],
    MH: [
      { from: 7501, amount: 175 },
      { from: 10001, amount: 200, february: 300 },
    ],
    WB: [
      { from: 10001, amount: 110 },
      { from: 15001, amount: 130 },
      { from: 25001, amount: 150 },
      { from: 40001, amount: 200 },
    ],
  },
};

export interface LeaveType {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  daysPerYear: number;
  paid: boolean;
}

export interface LeaveRequest {
  id: string;
  workspaceId: string;
  employeeId: string;
  leaveTypeId: string;
  fromDate: string;
  toDate: string;
  days: number;
  reason: string | null;
  status: LeaveStatus;
  decidedBy: string | null;
  createdAt: string;
}

export interface Structure {
  employeeId: string;
  workspaceId: string;
  basic: number;
  hra: number;
  special: number;
  pf: boolean;
  esi: boolean;
  ptState: string | null;
  tds: number;
  updatedAt: string;
}

export interface Payslip {
  id: string;
  runId: string;
  employeeId: string;
  code: string;
  name: string;
  daysInMonth: number;
  paidDays: number;
  lopDays: number;
  earnings: Record<string, number>;
  deductions: Record<string, number>;
  employer: Record<string, number>;
  gross: number;
  net: number;
}

export interface PayRun {
  id: string;
  workspaceId: string;
  month: string;
  status: RunStatus;
  employees: number;
  gross: number;
  deductions: number;
  net: number;
  employerCost: number;
  skipped: { code: string; name: string; reason: string }[];
  approvedBy: string | null;
  paidOn: string | null;
  createdAt: string;
}

const leaveTypes = defineTable<LeaveType>("py_leave_types", { id: "text", workspaceId: "text", code: "text", name: "text", daysPerYear: "num", paid: "bool" });
const leaves = defineTable<LeaveRequest>("py_leaves", {
  id: "text", workspaceId: "text", employeeId: "text", leaveTypeId: "text", fromDate: "date", toDate: "date", days: "num", reason: "text", status: "text", decidedBy: "text", createdAt: "time",
});
const structures = defineTable<Structure>("py_structures", { employeeId: "text", workspaceId: "text", basic: "num", hra: "num", special: "num", pf: "bool", esi: "bool", ptState: "text", tds: "num", updatedAt: "time" });
const runs = defineTable<PayRun>("py_runs", {
  id: "text", workspaceId: "text", month: "text", status: "text", employees: "int", gross: "num", deductions: "num", net: "num", employerCost: "num", skipped: "json", approvedBy: "text", paidOn: "date", createdAt: "time",
});
const slips = defineTable<Payslip>("py_payslips", {
  id: "text", runId: "text", employeeId: "text", code: "text", name: "text", daysInMonth: "int", paidDays: "num", lopDays: "num", earnings: "json", deductions: "json", employer: "json", gross: "num", net: "num",
});

export const manifest: ModuleManifest = {
  name: "payroll",
  dependsOn: ["core"],
  permissions: {
    "payroll.view": "See salaries, runs and payslips",
    "payroll.run": "Prepare, approve and pay salary runs",
    "payroll.attendance": "Mark attendance and decide leave",
    "payroll.manage": "Set salary structures and leave types",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table py_leave_types (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  name text not null,
  days_per_year numeric(5,1) not null default 0,
  paid boolean not null default true,
  unique (workspace_id, code)
);

create table py_leaves (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  employee_id text not null,
  leave_type_id uuid not null references py_leave_types(id),
  from_date date not null,
  to_date date not null,
  days numeric(5,1) not null,
  reason text,
  status text not null default 'pending',
  decided_by text,
  created_at timestamptz not null default now()
);
create index py_leaves_emp_idx on py_leaves (workspace_id, employee_id, from_date);

create table py_attendance (
  workspace_id text not null,
  employee_id text not null,
  date date not null,
  mark text not null,
  primary key (workspace_id, employee_id, date)
);

create table py_structures (
  employee_id text not null,
  workspace_id text not null,
  basic numeric(12,2) not null,
  hra numeric(12,2) not null default 0,
  special numeric(12,2) not null default 0,
  pf boolean not null default true,
  esi boolean not null default true,
  pt_state text,
  tds numeric(12,2) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, employee_id)
);

create table py_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  month text not null,
  status text not null default 'draft',
  employees int not null default 0,
  gross numeric(14,2) not null default 0,
  deductions numeric(14,2) not null default 0,
  net numeric(14,2) not null default 0,
  employer_cost numeric(14,2) not null default 0,
  skipped jsonb not null default '[]',
  approved_by text,
  paid_on date,
  created_at timestamptz not null default now(),
  unique (workspace_id, month)
);

create table py_payslips (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references py_runs(id) on delete cascade,
  employee_id text not null,
  code text not null,
  name text not null,
  days_in_month int not null,
  paid_days numeric(5,1) not null,
  lop_days numeric(5,1) not null,
  earnings jsonb not null,
  deductions jsonb not null,
  employer jsonb not null,
  gross numeric(12,2) not null,
  net numeric(12,2) not null
);
`,
    },
  ],
};

const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month such as 2026-04.");
const zPay = z.number().min(0, "Use 0 or more.").max(1e8);
export const zStructure = z.object({
  employeeId: z.string().min(1, "Pick an employee."),
  basic: zPay.positive("Enter the basic pay."),
  hra: zPay.default(0),
  special: zPay.default(0),
  pf: z.boolean().default(true),
  esi: z.boolean().default(true),
  ptState: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use a state code such as KA.").nullish(),
  tds: zPay.default(0),
});
export const zLeave = z.object({
  employeeId: z.string().min(1, "Pick an employee."),
  leaveTypeId: z.uuid("Pick a leave type."),
  fromDate: zDate,
  toDate: zDate,
  halfDay: z.boolean().default(false),
  reason: zOptText(300),
});

const monthBounds = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(days).padStart(2, "0")}`, days, february: m === 2 };
};
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;
const leaveYear = (date: string) => {
  const y = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? y : y - 1;
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
};

/** Works out one person's pay for a month. Pure, so you can show it before running. */
export function computePay(s: Pick<Structure, "basic" | "hra" | "special" | "pf" | "esi" | "ptState" | "tds">, paidDays: number, daysInMonth: number, february: boolean, rates: Rates = DEFAULT_RATES) {
  const f = Math.max(0, Math.min(1, paidDays / daysInMonth));
  const earnings = { basic: round2(s.basic * f), hra: round2(s.hra * f), special: round2(s.special * f) };
  const gross = round2(earnings.basic + earnings.hra + earnings.special);
  const fullGross = s.basic + s.hra + s.special;
  const pfWage = Math.min(earnings.basic, rates.pfWageCap);
  const pf = s.pf ? Math.round((pfWage * rates.pfRate) / 100) : 0;
  const esiApplies = s.esi && fullGross <= rates.esiGrossLimit && gross > 0;
  const esi = esiApplies ? Math.ceil((gross * rates.esiEmployee) / 100) : 0;
  const slab = [...(rates.professionalTax[s.ptState ?? ""] ?? [])].reverse().find((x) => gross >= x.from);
  const pt = slab ? (february && slab.february ? slab.february : slab.amount) : 0;
  const tds = gross > 0 ? Math.min(s.tds, gross) : 0;
  const deductions = { pf, esi, professionalTax: pt, tds };
  const employer = { pf: s.pf ? Math.round((pfWage * rates.pfRate) / 100) : 0, esi: esiApplies ? Math.ceil((gross * rates.esiEmployer) / 100) : 0 };
  const totalDeductions = round2(pf + esi + pt + tds);
  return { earnings, deductions, employer, gross, net: round2(gross - totalDeductions), totalDeductions };
}

export interface PayrollOptions {
  db: Pool | Db;
  people: PayrollPeople;
  rates?: Partial<Rates>;
  /** Posts the salary journal when a run is approved. */
  poster?: SalaryPoster;
}

export type Payroll = ReturnType<typeof createPayroll>;

export function createPayroll(options: PayrollOptions) {
  const db = toDb(options.db);
  const rates: Rates = { ...DEFAULT_RATES, ...options.rates };

  async function person(q: Queryable, ctx: Ctx, id: string) {
    const p = await options.people.get(q, ctx.workspaceId, id);
    if (!p) throw notFound("Employee");
    return p;
  }

  async function loadRun(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const r = z.uuid().safeParse(id).success ? await runs.one(q, { workspaceId: ctx.workspaceId, id }, { lock }) : null;
    if (!r) throw notFound("Salary run");
    return r;
  }

  /** Days of loss of pay in a month: absences, half days, and approved unpaid leave. */
  async function lopDays(q: Queryable, ctx: Ctx, employeeId: string, start: string, end: string) {
    const { rows: a } = await q.query(
      `select coalesce(sum(case mark when 'absent' then 1 when 'half_day' then 0.5 else 0 end), 0)::float8 as n from py_attendance where workspace_id = $1 and employee_id = $2 and date between $3 and $4`,
      [ctx.workspaceId, employeeId, start, end],
    );
    const { rows: l } = await q.query(
      `select l.from_date::text as f, l.to_date::text as t, l.days::float8 as days from py_leaves l join py_leave_types t on t.id = l.leave_type_id
       where l.workspace_id = $1 and l.employee_id = $2 and l.status = 'approved' and not t.paid and l.to_date >= $3 and l.from_date <= $4`,
      [ctx.workspaceId, employeeId, start, end],
    );
    const unpaid = l.reduce((s: number, x: { f: string; t: string; days: number }) => {
      if (x.days < 1) return s + x.days;
      const from = x.f < start ? start : x.f;
      const to = x.t > end ? end : x.t;
      return s + dayDiff(from, to);
    }, 0);
    return a[0].n + unpaid;
  }

  async function build(q: Queryable, ctx: Ctx, run: PayRun) {
    const { start, end, days, february } = monthBounds(run.month);
    await q.query("delete from py_payslips where run_id = $1", [run.id]);
    const people = (await options.people.list(q, ctx.workspaceId)).filter((p) => p.joinDate <= end && (!p.exitDate || p.exitDate >= start));
    const skipped: PayRun["skipped"] = [];
    const t = { employees: 0, gross: 0, deductions: 0, net: 0, employerCost: 0 };
    for (const p of people) {
      const s = await structures.one(q, { workspaceId: ctx.workspaceId, employeeId: p.id });
      if (!s) {
        skipped.push({ code: p.code, name: p.name, reason: "No salary structure" });
        continue;
      }
      const from = p.joinDate > start ? p.joinDate : start;
      const to = p.exitDate && p.exitDate < end ? p.exitDate : end;
      const lop = Math.min(await lopDays(q, ctx, p.id, from, to), dayDiff(from, to));
      const paidDays = dayDiff(from, to) - lop;
      const pay = computePay(s, paidDays, days, february, rates);
      await slips.insert(q, { runId: run.id, employeeId: p.id, code: p.code, name: p.name, daysInMonth: days, paidDays, lopDays: round2(days - paidDays), earnings: pay.earnings, deductions: pay.deductions, employer: pay.employer, gross: pay.gross, net: pay.net });
      t.employees++;
      t.gross += pay.gross;
      t.deductions += pay.totalDeductions;
      t.net += pay.net;
      t.employerCost += pay.employer.pf + pay.employer.esi;
    }
    const [row] = await runs.update(q, { id: run.id }, { employees: t.employees, gross: round2(t.gross), deductions: round2(t.deductions), net: round2(t.net), employerCost: round2(t.employerCost), skipped });
    return row!;
  }

  /** Leave used and left per type in the leave year (April to March) holding `on`. */
  async function balancesOf(q: Queryable, ctx: Ctx, employeeId: string, on?: string) {
    const year = leaveYear(on ?? today(ctx));
    const types = await leaveTypes.find(q, { workspaceId: ctx.workspaceId }, { orderBy: "code" });
    const { rows } = await q.query(
      `select leave_type_id as t, status, sum(days)::float8 as days from py_leaves where workspace_id = $1 and employee_id = $2 and from_date between $3 and $4 and status in ('approved','pending') group by 1, 2`,
      [ctx.workspaceId, employeeId, year.from, year.to],
    );
    return types.map((t) => {
      const used = rows.filter((r: { t: string; status: string }) => r.t === t.id && r.status === "approved").reduce((s: number, r: { days: number }) => s + r.days, 0);
      const pending = rows.filter((r: { t: string; status: string }) => r.t === t.id && r.status === "pending").reduce((s: number, r: { days: number }) => s + r.days, 0);
      return { leaveTypeId: t.id, code: t.code, name: t.name, paid: t.paid, allowed: t.daysPerYear, used, pending, left: t.paid ? round2(t.daysPerYear - used - pending) : null, year: `${year.from.slice(0, 4)}-${year.to.slice(2, 4)}` };
    });
  }

  return {
    rates: () => rates,

    leaveTypes: (ctx: Ctx) => leaveTypes.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "code" }),

    async saveLeaveType(ctx: Ctx, input: { id?: string; code: string; name: string; daysPerYear: number; paid?: boolean }) {
      const d = z.object({ id: z.uuid().optional(), code: z.string().trim().toUpperCase().regex(/^[A-Z]{1,6}$/, "Use a short code such as CL."), name: z.string().trim().min(1, "Name the leave.").max(60), daysPerYear: z.number().min(0).max(366), paid: z.boolean().default(true) }).parse(input);
      return db.tx(async (q) => {
        const same = await leaveTypes.one(q, { workspaceId: ctx.workspaceId, code: d.code });
        if (same && d.id && same.id !== d.id) throw conflict(`Leave type ${d.code} already exists.`);
        // Saving a code that exists updates it.
        if (same && !d.id) d.id = same.id;
        const lt = d.id
          ? (await leaveTypes.update(q, { workspaceId: ctx.workspaceId, id: d.id }, { code: d.code, name: d.name, daysPerYear: d.daysPerYear, paid: d.paid }))[0]
          : await leaveTypes.insert(q, { workspaceId: ctx.workspaceId, code: d.code, name: d.name, daysPerYear: d.daysPerYear, paid: d.paid });
        if (!lt) throw notFound("Leave type");
        await audit(q, ctx, { module: "payroll", entity: "leave-type", entityId: lt.id, ref: d.code, action: d.id ? "update" : "create" });
        return lt;
      });
    },

    /** Leave used and left per type in the leave year (April to March) holding `on`. */
    balances: (ctx: Ctx, employeeId: string, on?: string) => balancesOf(db, ctx, employeeId, on),

    leaves: (ctx: Ctx, query: { employeeId?: string; status?: LeaveStatus } = {}) => leaves.find(db, { workspaceId: ctx.workspaceId, employeeId: query.employeeId, status: query.status }, { orderBy: "from_date desc", limit: 500 }),

    /** Asks for leave. Paid leave can't go past what is left; overlapping requests are refused. */
    async requestLeave(ctx: Ctx, input: z.input<typeof zLeave>) {
      const d = zLeave.parse(input);
      if (d.toDate < d.fromDate) throw invalid("The leave ends before it starts.", "toDate");
      if (d.halfDay && d.toDate !== d.fromDate) throw invalid("A half day is for one date only.", "halfDay");
      if (leaveYear(d.fromDate).to < d.toDate) throw invalid("Split leave that crosses 31 March into two requests.", "toDate");
      return db.tx(async (q) => {
        const p = await person(q, ctx, d.employeeId);
        const t = await leaveTypes.one(q, { workspaceId: ctx.workspaceId, id: d.leaveTypeId });
        if (!t) throw notFound("Leave type");
        const days = d.halfDay ? 0.5 : dayDiff(d.fromDate, d.toDate);
        const { rows } = await q.query(
          "select 1 from py_leaves where workspace_id = $1 and employee_id = $2 and status in ('pending','approved') and from_date <= $4 and to_date >= $3 limit 1",
          [ctx.workspaceId, p.id, d.fromDate, d.toDate],
        );
        if (rows.length) throw conflict(`${p.name} already has leave on some of those days.`);
        if (t.paid) {
          const left = (await balancesOf(q, ctx, p.id, d.fromDate)).find((b) => b.leaveTypeId === t.id)!.left!;
          if (days > left) throw conflict(`${p.name} has ${left} ${t.code} left this year, not ${days}. Use unpaid leave for the rest.`);
        }
        const l = await leaves.insert(q, { workspaceId: ctx.workspaceId, employeeId: p.id, leaveTypeId: t.id, fromDate: d.fromDate, toDate: d.toDate, days, reason: d.reason, status: "pending" });
        await audit(q, ctx, { module: "payroll", entity: "leave", entityId: l.id, ref: `${p.code} ${t.code}`, action: "create", details: { days, from: d.fromDate, to: d.toDate } });
        return l;
      });
    },

    /** Approve, reject or cancel. A leave can't be changed once that month's salary is approved. */
    async setLeaveStatus(ctx: Ctx, id: string, status: LeaveStatus) {
      return db.tx(async (q) => {
        const l = z.uuid().safeParse(id).success ? await leaves.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true }) : null;
        if (!l) throw notFound("Leave request");
        assertTransition(LEAVE_FLOW, l.status, status, "leave request");
        if (status !== "cancelled" && l.status === "pending" && ctx.actor) {
          const p = await person(q, ctx, l.employeeId);
          if (p.email && p.email.toLowerCase() === ctx.actor.toLowerCase()) throw forbidden("You can't decide your own leave.");
        }
        const { rows } = await q.query("select month from py_runs where workspace_id = $1 and status <> 'draft' and month between $2 and $3", [ctx.workspaceId, l.fromDate.slice(0, 7), l.toDate.slice(0, 7)]);
        if (rows.length && l.status === "approved") throw conflict(`Salary for ${rows[0].month} is already approved, so this leave can't change now.`);
        const [row] = await leaves.update(q, { id }, { status, decidedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "payroll", entity: "leave", entityId: id, action: status });
        return row!;
      });
    },

    /** Marks attendance for many people or days at once. Holidays and week offs are paid. */
    async markAttendance(ctx: Ctx, input: { marks: { employeeId: string; date: string; mark: AttendanceMark }[] }) {
      const d = z.object({ marks: z.array(z.object({ employeeId: z.string().min(1), date: zDate, mark: z.enum(ATTENDANCE_MARKS) })).min(1).max(2000) }).parse(input);
      return db.tx(async (q) => {
        const months = [...new Set(d.marks.map((m) => m.date.slice(0, 7)))];
        const { rows } = await q.query("select month from py_runs where workspace_id = $1 and status <> 'draft' and month = any($2)", [ctx.workspaceId, months]);
        if (rows.length) throw conflict(`Salary for ${rows[0].month} is already approved, so its attendance is closed.`);
        for (const m of d.marks) {
          if (m.date > today(ctx)) throw invalid(`${m.date} hasn't happened yet.`, "date");
          await q.query(
            "insert into py_attendance (workspace_id, employee_id, date, mark) values ($1, $2, $3, $4) on conflict (workspace_id, employee_id, date) do update set mark = excluded.mark",
            [ctx.workspaceId, m.employeeId, m.date, m.mark],
          );
        }
        await audit(q, ctx, { module: "payroll", entity: "attendance", action: "update", details: { marks: d.marks.length } });
        return { saved: d.marks.length };
      });
    },

    async attendance(ctx: Ctx, query: { month: string; employeeId?: string }) {
      const { start, end } = monthBounds(zMonth.parse(query.month));
      const { rows } = await db.query(
        `select employee_id as "employeeId", date::text as date, mark from py_attendance where workspace_id = $1 and date between $2 and $3 and ($4::text is null or employee_id = $4) order by date, employee_id`,
        [ctx.workspaceId, start, end, query.employeeId ?? null],
      );
      return rows as { employeeId: string; date: string; mark: AttendanceMark }[];
    },

    structures: (ctx: Ctx) => structures.find(db, { workspaceId: ctx.workspaceId }),
    async structure(ctx: Ctx, employeeId: string) {
      const s = await structures.one(db, { workspaceId: ctx.workspaceId, employeeId });
      if (!s) throw notFound("Salary structure");
      return { ...s, preview: computePay(s, 30, 30, false, rates) };
    },

    async saveStructure(ctx: Ctx, input: z.input<typeof zStructure>) {
      const d = zStructure.parse(input);
      return db.tx(async (q) => {
        const p = await person(q, ctx, d.employeeId);
        const { rows } = await q.query(
          `insert into py_structures (employee_id, workspace_id, basic, hra, special, pf, esi, pt_state, tds) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           on conflict (workspace_id, employee_id) do update set basic = excluded.basic, hra = excluded.hra, special = excluded.special, pf = excluded.pf, esi = excluded.esi, pt_state = excluded.pt_state, tds = excluded.tds, updated_at = now()
           returning ${structures.cols("py_structures")}`,
          [p.id, ctx.workspaceId, d.basic, d.hra, d.special, d.pf, d.esi, d.ptState ?? null, d.tds],
        );
        await audit(q, ctx, { module: "payroll", entity: "structure", entityId: p.id, ref: p.code, action: "update" });
        const s = structures.map(rows[0]);
        return { ...s, preview: computePay(s, 30, 30, false, rates) };
      });
    },

    runs: (ctx: Ctx) => runs.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "month desc", limit: 60 }),
    run: async (ctx: Ctx, id: string) => ({ ...(await loadRun(db, ctx, id)), payslips: await slips.find(db, { runId: id }, { orderBy: "code" }) }),

    /** Prepares a month's salaries as a draft. Run it again (recalculate) after fixing attendance. */
    async createRun(ctx: Ctx, input: { month: string }) {
      const month = zMonth.parse(input.month);
      if (`${month}-01` > today(ctx)) throw invalid("That month hasn't started yet.", "month");
      return db.tx(async (q) => {
        if (await runs.one(q, { workspaceId: ctx.workspaceId, month })) throw conflict(`There is already a salary run for ${month}.`);
        const run = await runs.insert(q, { workspaceId: ctx.workspaceId, month, status: "draft" });
        const built = await build(q, ctx, run);
        await audit(q, ctx, { module: "payroll", entity: "run", entityId: run.id, ref: month, action: "create", details: { employees: built.employees, net: built.net } });
        return built;
      });
    },

    async recalculate(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const run = await loadRun(q, ctx, id, true);
        if (run.status !== "draft") throw conflict(`The ${run.month} run is ${run.status}; send it back to draft first.`);
        return build(q, ctx, run);
      });
    },

    /** draft → approved (posts the journal if a poster is set) → paid; approved can go back to draft. */
    async setRunStatus(ctx: Ctx, id: string, status: RunStatus, input: { paidOn?: string | null } = {}) {
      return db.tx(async (q) => {
        const run = await loadRun(q, ctx, id, true);
        assertTransition(RUN_FLOW, run.status, status, "salary run");
        if (status === "approved" && !run.employees) throw invalid("There is nobody to pay in this run.");
        if (status === "draft" && options.poster) throw conflict("The salary journal is already posted. Reverse it in accounting first, then reopen the run.");
        const patch: Partial<PayRun> = { status };
        if (status === "approved") patch.approvedBy = ctx.actor ?? null;
        if (status === "draft") patch.approvedBy = null;
        if (status === "paid") patch.paidOn = input.paidOn ? zDate.parse(input.paidOn) : today(ctx);
        const [row] = await runs.update(q, { id }, patch);
        if (status === "approved" && options.poster) {
          const list = await slips.find(q, { runId: id });
          const sum = (f: (s: Payslip) => number) => round2(list.reduce((t, s) => t + f(s), 0));
          const statutory = sum((s) => (s.deductions.pf ?? 0) + (s.deductions.esi ?? 0) + (s.deductions.professionalTax ?? 0) + (s.employer.pf ?? 0) + (s.employer.esi ?? 0));
          const tds = sum((s) => s.deductions.tds ?? 0);
          const lines = [
            { account: "salaries", debit: round2(run.gross + run.employerCost) },
            { account: "salaries_payable", credit: run.net },
            ...(statutory ? [{ account: "statutory_payable", credit: statutory }] : []),
            ...(tds ? [{ account: "tds_payable", credit: tds }] : []),
          ];
          await options.poster.post(q, ctx, { date: monthBounds(run.month).end, narration: `Salaries for ${run.month}`, source: "payroll", sourceRef: run.month, lines });
        }
        await audit(q, ctx, { module: "payroll", entity: "run", entityId: id, ref: run.month, action: status, details: { net: run.net } });
        return row!;
      });
    },

    async deleteRun(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const run = await loadRun(q, ctx, id, true);
        if (run.status !== "draft") throw conflict(`The ${run.month} run is ${run.status} and stays on record.`);
        await runs.remove(q, { id });
        await audit(q, ctx, { module: "payroll", entity: "run", entityId: id, ref: run.month, action: "delete" });
        return { removed: true };
      });
    },

    async payslip(ctx: Ctx, id: string) {
      const s = z.uuid().safeParse(id).success ? await slips.one(db, { id }) : null;
      const run = s ? await runs.one(db, { workspaceId: ctx.workspaceId, id: s.runId }) : null;
      if (!s || !run) throw notFound("Payslip");
      return { ...s, month: run.month, status: run.status };
    },
  };
}

export function payrollRoutes(service: Payroll): RouteGroup {
  return {
    prefix: "payroll",
    routes: [
      route.get("leave-types", "payroll.view", (ctx) => service.leaveTypes(ctx)),
      route.post("leave-types", "payroll.manage", (ctx, { body }) => service.saveLeaveType(ctx, body as { code: string; name: string; daysPerYear: number })),
      route.get("leaves", "payroll.view", (ctx, { query }) => service.leaves(ctx, { employeeId: query.employeeId || undefined, status: (query.status || undefined) as LeaveStatus | undefined })),
      route.post("leaves", "payroll.view", (ctx, { body }) => service.requestLeave(ctx, body as z.input<typeof zLeave>)),
      route.post("leaves/:id/status", "payroll.attendance", (ctx, { params, body }) => service.setLeaveStatus(ctx, params.id!, (body as { status: LeaveStatus }).status)),
      route.get("balances/:employeeId", "payroll.view", (ctx, { params, query }) => service.balances(ctx, params.employeeId!, query.on || undefined)),
      route.get("attendance", "payroll.view", (ctx, { query }) => service.attendance(ctx, { month: query.month ?? "", employeeId: query.employeeId || undefined })),
      route.post("attendance", "payroll.attendance", (ctx, { body }) => service.markAttendance(ctx, body as { marks: { employeeId: string; date: string; mark: AttendanceMark }[] })),
      route.get("structures", "payroll.view", (ctx) => service.structures(ctx)),
      route.get("structures/:employeeId", "payroll.view", (ctx, { params }) => service.structure(ctx, params.employeeId!)),
      route.put("structures", "payroll.manage", (ctx, { body }) => service.saveStructure(ctx, body as z.input<typeof zStructure>)),
      route.get("runs", "payroll.view", (ctx) => service.runs(ctx)),
      route.post("runs", "payroll.run", (ctx, { body }) => service.createRun(ctx, body as { month: string })),
      route.get("runs/:id", "payroll.view", (ctx, { params }) => service.run(ctx, params.id!)),
      route.post("runs/:id/recalculate", "payroll.run", (ctx, { params }) => service.recalculate(ctx, params.id!)),
      route.post("runs/:id/status", "payroll.run", (ctx, { params, body }) => service.setRunStatus(ctx, params.id!, (body as { status: RunStatus }).status, body as { paidOn?: string })),
      route.del("runs/:id", "payroll.run", (ctx, { params }) => service.deleteRun(ctx, params.id!)),
      route.get("payslips/:id", "payroll.view", (ctx, { params }) => service.payslip(ctx, params.id!)),
    ],
  };
}
