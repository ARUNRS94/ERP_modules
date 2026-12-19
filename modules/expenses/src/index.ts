import { z } from "zod";
import {
  assertStatus,
  assertTransition,
  audit,
  conflict,
  defineTable,
  EPSILON,
  forbidden,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  round2,
  route,
  sum,
  today,
  toDb,
  zDate,
  zListQuery,
  zMoney,
  zOptDate,
  zOptRef,
  zOptText,
  zPercent,
  zText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type PaidLookup,
  type PartyDirectory,
  type PayableSource,
  type Pool,
  type ProjectCostSource,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

export type ExpenseStatus = "submitted" | "approved" | "rejected" | "cancelled";

export const EXPENSE_FLOW: StatusMachine<ExpenseStatus> = {
  submitted: ["approved", "rejected", "cancelled"],
  approved: ["cancelled"],
  rejected: ["submitted", "cancelled"],
  cancelled: [],
};

export interface Expense {
  id: string;
  workspaceId: string;
  expenseNo: string;
  expenseDate: string;
  /** A vendor from the vendors module, or just a payee name for one-off spends. */
  vendorId: string | null;
  payeeName: string;
  categoryId: string | null;
  categoryName: string | null;
  projectId: string | null;
  costHead: string | null;
  /** The PO this bill is against (its cost is then not counted twice on the project). */
  poId: string | null;
  poNo: string | null;
  billNo: string | null;
  billDate: string | null;
  description: string | null;
  /** Who spent it, for reimbursements ("paid by Ravi from petty cash"). */
  paidBy: string | null;
  attachmentUrl: string | null;
  status: ExpenseStatus;
  subtotal: number;
  taxTotal: number;
  total: number;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

export interface ExpenseLine {
  id: string;
  expenseId: string;
  lineNo: number;
  description: string;
  quantity: number;
  rate: number;
  taxRate: number;
  amount: number;
  taxAmount: number;
  total: number;
}

const expenses = defineTable<Expense>("ex_expenses", {
  id: "text",
  workspaceId: "text",
  expenseNo: "text",
  expenseDate: "date",
  vendorId: "text",
  payeeName: "text",
  categoryId: "text",
  categoryName: "text",
  projectId: "text",
  costHead: "text",
  poId: "text",
  poNo: "text",
  billNo: "text",
  billDate: "date",
  description: "text",
  paidBy: "text",
  attachmentUrl: "text",
  status: "text",
  subtotal: "num",
  taxTotal: "num",
  total: "num",
  reviewedAt: "time",
  reviewedBy: "text",
  reviewNote: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
});

const lines = defineTable<ExpenseLine>("ex_lines", {
  id: "text",
  expenseId: "text",
  lineNo: "int",
  description: "text",
  quantity: "num",
  rate: "num",
  taxRate: "num",
  amount: "num",
  taxAmount: "num",
  total: "num",
});

export const manifest: ModuleManifest = {
  name: "expenses",
  dependsOn: ["core"],
  permissions: {
    "expenses.view": "See expenses",
    "expenses.manage": "Record expenses",
    "expenses.approve": "Approve or reject expenses",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table ex_expenses (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  expense_no text not null,
  expense_date date not null,
  vendor_id text,
  payee_name text not null,
  category_id text,
  category_name text,
  project_id text,
  cost_head text,
  po_id text,
  po_no text,
  bill_no text,
  bill_date date,
  description text,
  paid_by text,
  attachment_url text,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'cancelled')),
  subtotal numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  reviewed_at timestamptz,
  reviewed_by text,
  review_note text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now()
);
create unique index ex_expenses_no_uq on ex_expenses (workspace_id, expense_no);
create index ex_expenses_date_idx on ex_expenses (workspace_id, expense_date desc);
create index ex_expenses_project_idx on ex_expenses (workspace_id, project_id);
create index ex_expenses_po_idx on ex_expenses (workspace_id, po_id);

create table ex_lines (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references ex_expenses(id) on delete cascade,
  line_no int not null,
  description text not null,
  quantity numeric(14,3) not null check (quantity > 0),
  rate numeric(14,4) not null check (rate >= 0),
  tax_rate numeric(5,2) not null default 0,
  amount numeric(14,2) not null,
  tax_amount numeric(14,2) not null default 0,
  total numeric(14,2) not null
);
create index ex_lines_expense_idx on ex_lines (expense_id);
`,
    },
  ],
};

export const zExpenseInput = z.object({
  expenseDate: zDate.optional(),
  vendorId: zOptRef,
  payeeName: zOptText(200),
  categoryId: zOptRef,
  projectId: zOptRef,
  costHead: zOptText(80),
  poId: zOptRef,
  billNo: zOptText(60),
  billDate: zOptDate,
  description: zOptText(2000),
  paidBy: zOptText(120),
  attachmentUrl: zOptText(2000),
  lines: z
    .array(
      z.object({
        description: zText(300).min(1, "Describe the line."),
        quantity: z.number().positive("Quantity must be above 0.").default(1),
        rate: zMoney.min(0, "A rate can't be negative."),
        taxRate: zPercent.default(0),
      }),
    )
    .min(1, "Add at least one line.")
    .max(200),
});
export type ExpenseInput = z.input<typeof zExpenseInput>;

/** A category as expenses need it (catalog.categoryDirectory() provides one). */
export interface CategoryLookup {
  get(q: Queryable, workspaceId: string, id: string): Promise<{ id: string; name: string; requiresReference?: boolean; active?: boolean } | null>;
}

/** A purchase order as expenses need it (purchasing.poLookup() provides one). */
export interface PurchaseOrderLookup {
  get(
    q: Queryable,
    workspaceId: string,
    id: string,
  ): Promise<{ id: string; poNo: string; vendorId: string; projectId: string | null; costHead: string | null; open: boolean } | null>;
}

export interface ExpensesOptions {
  db: Pool | Db;
  vendors?: PartyDirectory;
  categories?: CategoryLookup;
  purchaseOrders?: PurchaseOrderLookup;
  paid?: PaidLookup;
  /** Expenses wait for someone with expenses.approve. When false they are approved when recorded. Default true. */
  requireApproval?: boolean;
  /** Stop people approving their own expenses. Default true. */
  noSelfApproval?: boolean;
  /** Expenses at or below this total are approved when recorded. Default 0 (none). */
  autoApproveUpTo?: number;
  numberPattern?: string;
  yearStartMonth?: number;
}

/** The kind name payments use for expenses. */
export const EXPENSE_DOC = "expense";

export type Expenses = ReturnType<typeof createExpenses>;

export function createExpenses(options: ExpensesOptions) {
  const db = toDb(options.db);
  const requireApproval = options.requireApproval ?? true;
  const noSelfApproval = options.noSelfApproval ?? true;

  async function load(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const e = await expenses.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!e) throw notFound("Expense");
    return e;
  }

  const paidOn = (q: Queryable, ctx: Ctx, id: string) => (options.paid ? options.paid.paidAgainst(q, ctx.workspaceId, EXPENSE_DOC, id) : Promise.resolve(0));

  async function prepare(q: Queryable, ctx: Ctx, d: z.output<typeof zExpenseInput>) {
    let payeeName = d.payeeName;
    let vendorId = d.vendorId;
    let { projectId, costHead } = d;
    let poNo: string | null = null;
    if (d.poId) {
      if (!options.purchaseOrders) throw invalid("Purchase orders are not set up.", "poId");
      const po = await options.purchaseOrders.get(q, ctx.workspaceId, d.poId);
      if (!po) throw notFound("Purchase order");
      if (!po.open) throw conflict(`${po.poNo} is not approved, or is cancelled.`);
      if (vendorId && vendorId !== po.vendorId) throw invalid(`${po.poNo} is with a different vendor.`, "vendorId");
      vendorId = po.vendorId;
      projectId = projectId ?? po.projectId;
      costHead = costHead ?? po.costHead;
      poNo = po.poNo;
    }
    if (vendorId) {
      if (!options.vendors) throw invalid("Vendors are not set up.", "vendorId");
      const vendor = await options.vendors.get(q, ctx.workspaceId, vendorId);
      if (!vendor) throw notFound("Vendor");
      payeeName = vendor.name;
    }
    if (!payeeName) throw invalid("Choose a vendor or enter who was paid.", "payeeName");
    let categoryName: string | null = null;
    if (d.categoryId) {
      if (!options.categories) throw invalid("Categories are not set up.", "categoryId");
      const category = await options.categories.get(q, ctx.workspaceId, d.categoryId);
      if (!category) throw notFound("Category");
      if (category.requiresReference && !projectId && !d.description) throw invalid(`${category.name} expenses need a project or a description of what they were for.`, "projectId");
      categoryName = category.name;
    }
    const priced = d.lines.map((l, i) => {
      const amount = round2(l.quantity * l.rate);
      const taxAmount = round2((amount * l.taxRate) / 100);
      return { lineNo: i + 1, ...l, amount, taxAmount, total: round2(amount + taxAmount) };
    });
    return {
      header: {
        expenseDate: d.expenseDate ?? today(ctx),
        vendorId,
        payeeName,
        categoryId: d.categoryId,
        categoryName,
        projectId,
        costHead,
        poId: d.poId,
        poNo,
        billNo: d.billNo,
        billDate: d.billDate,
        description: d.description,
        paidBy: d.paidBy,
        attachmentUrl: d.attachmentUrl,
        subtotal: sum(priced.map((l) => l.amount)),
        taxTotal: sum(priced.map((l) => l.taxAmount)),
        total: sum(priced.map((l) => l.total)),
      } satisfies Partial<Expense>,
      lines: priced,
    };
  }

  async function duplicateBill(q: Queryable, ctx: Ctx, vendorId: string | null, billNo: string | null, exceptId?: string) {
    if (!vendorId || !billNo) return;
    const { rows } = await q.query(
      `select expense_no from ex_expenses where workspace_id = $1 and vendor_id = $2 and lower(bill_no) = lower($3) and status <> 'cancelled' and ($4::uuid is null or id <> $4)`,
      [ctx.workspaceId, vendorId, billNo, exceptId ?? null],
    );
    if (rows.length) throw conflict(`Bill ${billNo} from this vendor is already recorded as ${rows[0].expense_no}.`);
  }

  async function review(q: Queryable, ctx: Ctx, e: Expense, to: "approved" | "rejected", note: string | null) {
    if (noSelfApproval && e.createdBy && e.createdBy === ctx.actor) throw forbidden("Someone else has to review an expense you recorded.");
    assertTransition(EXPENSE_FLOW, e.status, to, "expense");
    const [updated] = await expenses.update(q, { id: e.id }, { status: to, reviewedAt: new Date().toISOString(), reviewedBy: ctx.actor ?? null, reviewNote: note, updatedAt: new Date().toISOString() });
    await audit(q, ctx, { module: "expenses", entity: "expense", entityId: e.id, ref: e.expenseNo, action: to === "approved" ? "approve" : "reject", details: { note } });
    return updated!;
  }

  return {
    async get(ctx: Ctx, id: string) {
      const e = await load(db, ctx, id);
      const paid = await paidOn(db, ctx, id);
      return { ...e, lines: await lines.find(db, { expenseId: id }, { orderBy: "line_no" }), paid, outstanding: e.status === "approved" ? round2(e.total - paid) : 0 };
    },

    async list(
      ctx: Ctx,
      query: z.input<typeof zListQuery> & { status?: ExpenseStatus; projectId?: string; vendorId?: string; categoryId?: string; poId?: string; from?: string; to?: string } = {},
    ) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${expenses.cols("e")} from ex_expenses e
         where e.workspace_id = $1 and ($2::text is null or e.status = $2) and ($3::text is null or e.project_id = $3)
           and ($4::text is null or e.vendor_id = $4) and ($5::text is null or e.category_id = $5) and ($6::text is null or e.po_id = $6)
           and ($7::date is null or e.expense_date >= $7) and ($8::date is null or e.expense_date <= $8)
           and ($9::text is null or e.expense_no ilike '%' || $9 || '%' or e.payee_name ilike '%' || $9 || '%' or e.description ilike '%' || $9 || '%' or e.bill_no ilike '%' || $9 || '%')
         order by e.expense_date desc, e.created_at desc limit $10 offset $11`,
        [ctx.workspaceId, query.status ?? null, query.projectId ?? null, query.vendorId ?? null, query.categoryId ?? null, query.poId ?? null, query.from ?? null, query.to ?? null, search || null, limit, offset],
      );
      return rows.map(expenses.map);
    },

    async create(ctx: Ctx, input: ExpenseInput) {
      const d = zExpenseInput.parse(input);
      return db.tx(async (q) => {
        const { header, lines: priced } = await prepare(q, ctx, d);
        await duplicateBill(q, ctx, header.vendorId, header.billNo);
        const auto = !requireApproval || header.total <= (options.autoApproveUpTo ?? 0) + EPSILON;
        const expenseNo = await nextNumber(q, ctx, "expenses.expense", options.numberPattern ?? "EXP-{seq:5}", header.expenseDate, options);
        const e = await expenses.insert(q, {
          ...header,
          workspaceId: ctx.workspaceId,
          expenseNo,
          status: auto ? "approved" : "submitted",
          reviewedBy: auto ? "auto" : null,
          reviewedAt: auto ? new Date().toISOString() : null,
          createdBy: ctx.actor ?? null,
        });
        await lines.insertMany(q, priced.map((l) => ({ ...l, expenseId: e.id })));
        await audit(q, ctx, { module: "expenses", entity: "expense", entityId: e.id, ref: expenseNo, action: "create", details: { payee: e.payeeName, total: e.total, status: e.status } });
        return e;
      });
    },

    /** Submitted or rejected expenses can be corrected; a rejected one goes back for review. */
    async update(ctx: Ctx, id: string, input: ExpenseInput) {
      const d = zExpenseInput.parse(input);
      return db.tx(async (q) => {
        const e = await load(q, ctx, id, true);
        assertStatus(e.status, ["submitted", "rejected"], `${e.expenseNo} is ${e.status}: it can't be changed.`);
        const { header, lines: priced } = await prepare(q, ctx, d);
        await duplicateBill(q, ctx, header.vendorId, header.billNo, id);
        const [updated] = await expenses.update(q, { id }, { ...header, status: "submitted", reviewedAt: null, reviewedBy: null, updatedAt: new Date().toISOString() });
        await lines.remove(q, { expenseId: id });
        await lines.insertMany(q, priced.map((l) => ({ ...l, expenseId: id })));
        await audit(q, ctx, { module: "expenses", entity: "expense", entityId: id, ref: e.expenseNo, action: "update", details: { total: updated!.total } });
        return updated!;
      });
    },

    approve: (ctx: Ctx, id: string, note?: string) => db.tx(async (q) => review(q, ctx, await load(q, ctx, id, true), "approved", note?.trim() || null)),

    async reject(ctx: Ctx, id: string, reason: string) {
      const why = z.string().trim().min(1, "Say why it is rejected.").max(1000).parse(reason);
      return db.tx(async (q) => review(q, ctx, await load(q, ctx, id, true), "rejected", why));
    },

    async cancel(ctx: Ctx, id: string, reason: string) {
      const why = z.string().trim().min(1, "Give a reason for cancelling.").max(1000).parse(reason);
      return db.tx(async (q) => {
        const e = await load(q, ctx, id, true);
        if ((await paidOn(q, ctx, id)) > EPSILON) throw conflict(`Payments are recorded against ${e.expenseNo}. Void them first.`);
        assertTransition(EXPENSE_FLOW, e.status, "cancelled", "expense");
        const [updated] = await expenses.update(q, { id }, { status: "cancelled", reviewNote: why, updatedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "expenses", entity: "expense", entityId: id, ref: e.expenseNo, action: "cancel", details: { reason: why } });
        return updated!;
      });
    },

    /** Approved spend by category and by month (pending shown apart), for a date range. */
    async summary(ctx: Ctx, range: { from?: string; to?: string; projectId?: string } = {}) {
      const { rows } = await db.query(
        `select coalesce(category_name, 'Uncategorised') as category, to_char(expense_date, 'YYYY-MM') as month, status,
                sum(subtotal)::float8 as subtotal, sum(tax_total)::float8 as tax, sum(total)::float8 as total, count(*)::int as count
         from ex_expenses where workspace_id = $1 and status in ('approved', 'submitted')
           and ($2::date is null or expense_date >= $2) and ($3::date is null or expense_date <= $3) and ($4::text is null or project_id = $4)
         group by 1, 2, 3 order by 2, 1`,
        [ctx.workspaceId, range.from ?? null, range.to ?? null, range.projectId ?? null],
      );
      const approved = rows.filter((r) => r.status === "approved");
      const group = (key: "category" | "month") => {
        const m = new Map<string, number>();
        for (const r of approved) m.set(r[key], round2((m.get(r[key]) ?? 0) + Number(r.total)));
        return [...m.entries()].map(([name, total]) => ({ [key]: name, total }) as { total: number } & Record<typeof key, string>);
      };
      return {
        total: sum(approved.map((r) => Number(r.total))),
        tax: sum(approved.map((r) => Number(r.tax))),
        count: approved.reduce((n, r) => n + r.count, 0),
        pending: { total: sum(rows.filter((r) => r.status === "submitted").map((r) => Number(r.total))), count: rows.filter((r) => r.status === "submitted").reduce((n, r) => n + r.count, 0) },
        byCategory: group("category").sort((a, b) => b.total - a.total),
        byMonth: group("month"),
      };
    },

    /** Lets the payments module record payouts against approved expenses. */
    payable(): PayableSource {
      return {
        async get(q, workspaceId, id, lock) {
          const e = await expenses.one(q, { workspaceId, id }, { lock });
          if (!e) return null;
          return {
            no: e.expenseNo,
            partyId: e.vendorId,
            partyName: e.payeeName,
            total: e.total,
            invoiced: true,
            blocked: e.status === "approved" ? null : `${e.expenseNo} is ${e.status}: only approved expenses can be paid.`,
          };
        },
      };
    },

    /** Approved spend (before tax) for the projects module, tagged with the PO it was billed against. */
    projectCosts(): ProjectCostSource {
      return {
        async costs(q, workspaceId, projectIds) {
          if (!projectIds.length) return [];
          const { rows } = await q.query(
            `select project_id, cost_head, subtotal::float8 as amount, po_id, expense_no, expense_date::text as expense_date
             from ex_expenses where workspace_id = $1 and project_id = any($2) and status = 'approved'`,
            [workspaceId, projectIds],
          );
          return rows.map((r) => ({ projectId: r.project_id, costHead: r.cost_head, kind: "actual" as const, amount: Number(r.amount), poId: r.po_id, ref: r.expense_no, date: r.expense_date }));
        },
      };
    },

    withTx: (q: Queryable) => createExpenses({ ...options, db: inTransaction(q) }),
  };
}

export function expenseRoutes(service: Expenses): RouteGroup {
  const listQuery = zListQuery.extend({
    status: z.enum(["submitted", "approved", "rejected", "cancelled"]).optional(),
    projectId: z.string().optional(),
    vendorId: z.string().optional(),
    categoryId: z.string().optional(),
    poId: z.string().optional(),
    from: zDate.optional(),
    to: zDate.optional(),
  });
  const reason = z.object({ reason: z.string() });
  return {
    prefix: "expenses",
    routes: [
      route.get("", "expenses.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "expenses.manage", (ctx, { body }) => service.create(ctx, body as ExpenseInput)),
      route.get("summary", "expenses.view", (ctx, { query }) => service.summary(ctx, z.object({ from: zDate.optional(), to: zDate.optional(), projectId: z.string().optional() }).parse(query))),
      route.get(":id", "expenses.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.put(":id", "expenses.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as ExpenseInput)),
      route.post(":id/approve", "expenses.approve", (ctx, { params, body }) => service.approve(ctx, params.id!, z.object({ note: z.string().optional() }).parse(body ?? {}).note)),
      route.post(":id/reject", "expenses.approve", (ctx, { params, body }) => service.reject(ctx, params.id!, reason.parse(body).reason)),
      route.post(":id/cancel", "expenses.manage", (ctx, { params, body }) => service.cancel(ctx, params.id!, reason.parse(body).reason)),
    ],
  };
}
