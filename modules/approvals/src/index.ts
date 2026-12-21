import { z } from "zod";
import {
  audit,
  can,
  conflict,
  defineTable,
  forbidden,
  invalid,
  notFound,
  route,
  toDb,
  zMoney,
  zOptText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RequestContext,
  type RouteGroup,
} from "@erp/core";

/**
 * Approvals for anything: a purchase order over ₹50,000, a leave request, an expense claim. Rules
 * per kind of record say who approves, in order, by amount (Freshmakers' indent chain and
 * project_cost_tracker's approval limits, made general). A step is a role ("accounts"), a person,
 * or the requester's own manager. The module that owns the record hears the outcome.
 */
export const REQUEST_STATUSES = ["pending", "approved", "rejected", "withdrawn"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export type StepSpec = { type: "role"; role: string; label?: string } | { type: "person"; person: string; label?: string } | { type: "manager"; label?: string };

export interface Step {
  label: string;
  role: string | null;
  person: string | null;
  decision: "approved" | "rejected" | null;
  decidedBy: string | null;
  note: string | null;
  at: string | null;
}

export interface Rule {
  id: string;
  workspaceId: string;
  entity: string;
  /** The rule applies from this amount up; the highest matching one wins. */
  minAmount: number;
  steps: StepSpec[];
  updatedAt: string;
}

export interface ApprovalRequest {
  id: string;
  workspaceId: string;
  entity: string;
  entityId: string;
  ref: string;
  title: string;
  amount: number | null;
  requester: string | null;
  status: RequestStatus;
  steps: Step[];
  currentStep: number;
  createdAt: string;
  decidedAt: string | null;
}

const rules = defineTable<Rule>("ap_rules", { id: "text", workspaceId: "text", entity: "text", minAmount: "num", steps: "json", updatedAt: "time" });
const requests = defineTable<ApprovalRequest>("ap_requests", {
  id: "text",
  workspaceId: "text",
  entity: "text",
  entityId: "text",
  ref: "text",
  title: "text",
  amount: "num",
  requester: "text",
  status: "text",
  steps: "json",
  currentStep: "int",
  createdAt: "time",
  decidedAt: "time",
});

export const manifest: ModuleManifest = {
  name: "approvals",
  dependsOn: ["core"],
  permissions: {
    "approvals.view": "See every approval request",
    "approvals.rules": "Change who approves what",
    "approvals.override": "Approve any step, whoever it waits for",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table ap_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  entity text not null,
  min_amount numeric(14,2) not null default 0,
  steps jsonb not null,
  updated_at timestamptz not null default now(),
  unique (workspace_id, entity, min_amount)
);

create table ap_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  entity text not null,
  entity_id text not null,
  ref text not null,
  title text not null,
  amount numeric(14,2),
  requester text,
  status text not null default 'pending',
  steps jsonb not null,
  current_step int not null default 0,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
-- One open request per record.
create unique index ap_requests_open_idx on ap_requests (workspace_id, entity, entity_id) where status = 'pending';
create index ap_requests_recent_idx on ap_requests (workspace_id, created_at desc);
`,
    },
  ],
};

/** What the owning module hears when a request is decided. */
export interface ApprovalHooks {
  decided(q: Queryable, ctx: Ctx, request: ApprovalRequest): Promise<void>;
}

export interface ApprovalsOptions {
  db: Pool | Db;
  /** By entity: told when its requests are approved, rejected or withdrawn, in the same transaction. */
  hooks?: Record<string, ApprovalHooks>;
  /** Who the requester's manager is (their sign-in name), for "manager" steps. The employees module can answer this. */
  managerOf?(q: Queryable, workspaceId: string, requester: string): Promise<string | null>;
  /** Tells approvers a request is waiting, e.g. through the notifications module. Failures are ignored. */
  notify?(ctx: Ctx, to: { role: string | null; person: string | null }, request: ApprovalRequest): Promise<void> | void;
}

const zStep = z.discriminatedUnion("type", [
  z.object({ type: z.literal("role"), role: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/, "Use a role key such as accounts."), label: z.string().trim().max(60).optional() }),
  z.object({ type: z.literal("person"), person: z.string().trim().min(3).max(200), label: z.string().trim().max(60).optional() }),
  z.object({ type: z.literal("manager"), label: z.string().trim().max(60).optional() }),
]);
const zEntity = z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/, "Say what kind of record, e.g. purchase-order.");

export const zRuleInput = z.object({ entity: zEntity, minAmount: zMoney.min(0, "Use 0 or more.").default(0), steps: z.array(zStep).min(1, "Add at least one step.").max(8, "Use up to 8 steps.") });
export const zSubmit = z.object({ entity: zEntity, entityId: z.string().trim().min(1).max(100), ref: z.string().trim().min(1, "Give the record's number.").max(60), title: z.string().trim().min(1, "Say what is being approved.").max(200), amount: zMoney.nullish() });

const label = (s: StepSpec) => s.label ?? (s.type === "role" ? `Role: ${s.role}` : s.type === "person" ? s.person : "Requester's manager");

export type Approvals = ReturnType<typeof createApprovals>;

export function createApprovals(options: ApprovalsOptions) {
  const db = toDb(options.db);
  const find = async (q: Queryable, ctx: Ctx, id: string, lock = false) => {
    const r = z.uuid().safeParse(id).success ? await requests.one(q, { workspaceId: ctx.workspaceId, id }, { lock }) : null;
    if (!r) throw notFound("Approval request");
    return r;
  };
  const me = (ctx: Ctx) => (ctx.actor ?? "").toLowerCase();
  /** Whether this person may decide the step the request waits on. */
  const mayDecide = (ctx: Ctx & { permissions?: RequestContext["permissions"] }, step: Step) =>
    (step.person && step.person === me(ctx)) || (step.role && ctx.roles?.includes(step.role)) || can(ctx.permissions ?? [], "approvals.override");

  async function tell(ctx: Ctx, r: ApprovalRequest) {
    const step = r.steps[r.currentStep];
    if (!options.notify || !step || r.status !== "pending") return;
    try {
      await options.notify(ctx, { role: step.role, person: step.person }, r);
    } catch {
      // A failed message mustn't undo the approval.
    }
  }

  async function finish(q: Queryable, ctx: Ctx, r: ApprovalRequest) {
    await options.hooks?.[r.entity]?.decided(q, ctx, r);
  }

  const service = {
    listRules: (ctx: Ctx, entity?: string) => rules.find(db, { workspaceId: ctx.workspaceId, entity }, { orderBy: "entity, min_amount" }),

    /** Sets who approves an entity from an amount up (replacing the rule for that amount). */
    async saveRule(ctx: Ctx, input: z.input<typeof zRuleInput>) {
      const d = zRuleInput.parse(input);
      return db.tx(async (q) => {
        const { rows } = await q.query(
          `insert into ap_rules (workspace_id, entity, min_amount, steps) values ($1, $2, $3, $4::jsonb)
           on conflict (workspace_id, entity, min_amount) do update set steps = excluded.steps, updated_at = now() returning ${rules.cols("ap_rules")}`,
          [ctx.workspaceId, d.entity, d.minAmount, JSON.stringify(d.steps)],
        );
        await audit(q, ctx, { module: "approvals", entity: "rule", entityId: rows[0].id, ref: `${d.entity} from ${d.minAmount}`, action: "update", details: { steps: d.steps } });
        return rules.map(rows[0]);
      });
    },

    async deleteRule(ctx: Ctx, id: string) {
      const n = z.uuid().safeParse(id).success ? await rules.remove(db, { workspaceId: ctx.workspaceId, id }) : 0;
      if (!n) throw notFound("Rule");
      return { removed: true };
    },

    /**
     * Asks for approval. With no rule for the entity and amount, it is approved at once (and the
     * owning module hears so). Use inside the owner's transaction through withTx when you can.
     */
    async submit(ctx: Ctx, input: z.input<typeof zSubmit>, q0?: Queryable) {
      const d = zSubmit.parse(input);
      const run = async (q: Queryable) => {
        const open = await requests.one(q, { workspaceId: ctx.workspaceId, entity: d.entity, entityId: d.entityId, status: "pending" });
        if (open) throw conflict(`${d.ref} is already waiting for approval.`);
        const { rows } = await q.query(
          `select ${rules.cols("r")} from ap_rules r where r.workspace_id = $1 and r.entity = $2 and r.min_amount <= $3 order by r.min_amount desc limit 1`,
          [ctx.workspaceId, d.entity, d.amount ?? 0],
        );
        const rule = rows[0] ? rules.map(rows[0]) : null;
        const steps: Step[] = [];
        for (const s of rule?.steps ?? []) {
          let person = s.type === "person" ? s.person.toLowerCase() : null;
          if (s.type === "manager") {
            person = (await options.managerOf?.(q, ctx.workspaceId, me(ctx)))?.toLowerCase() ?? null;
            if (!person) throw invalid(`${d.ref} needs your manager's approval, but you have no manager set. Ask an administrator.`);
          }
          steps.push({ label: label(s), role: s.type === "role" ? s.role : null, person, decision: null, decidedBy: null, note: null, at: null });
        }
        const r = await requests.insert(q, {
          workspaceId: ctx.workspaceId,
          ...d,
          amount: d.amount ?? null,
          requester: me(ctx) || null,
          status: steps.length ? "pending" : "approved",
          steps,
          decidedAt: steps.length ? null : new Date().toISOString(),
        });
        await audit(q, ctx, { module: "approvals", entity: d.entity, entityId: d.entityId, ref: d.ref, action: "submit", details: { request: r.id, steps: steps.map((s) => s.label) } });
        if (!steps.length) await finish(q, ctx, r);
        return r;
      };
      const r = q0 ? await run(q0) : await db.tx(run);
      await tell(ctx, r);
      return r;
    },

    /** Approves or rejects the step the request waits on. People can't approve their own requests. */
    async decide(ctx: Ctx & { permissions?: RequestContext["permissions"] }, id: string, input: { decision: "approve" | "reject"; note?: string | null }) {
      const d = z.object({ decision: z.enum(["approve", "reject"]), note: zOptText(500) }).parse(input);
      const r = await db.tx(async (q) => {
        const r = await find(q, ctx, id, true);
        if (r.status !== "pending") throw conflict(`${r.ref} was already ${r.status}.`);
        const step = r.steps[r.currentStep]!;
        if (r.requester && r.requester === me(ctx)) throw forbidden("You can't approve your own request.");
        if (!mayDecide(ctx, step)) throw forbidden(`${r.ref} is waiting for ${step.label}, not you.`);
        if (d.decision === "reject" && !d.note) throw invalid("Say why you are rejecting it.", "note");
        if (r.steps.slice(0, r.currentStep).some((s) => s.decidedBy === me(ctx))) throw forbidden("You already approved an earlier step of this request.");
        const steps = r.steps.map((s, i) => (i === r.currentStep ? { ...s, decision: d.decision === "approve" ? ("approved" as const) : ("rejected" as const), decidedBy: me(ctx), note: d.note, at: new Date().toISOString() } : s));
        const last = r.currentStep === r.steps.length - 1;
        const status: RequestStatus = d.decision === "reject" ? "rejected" : last ? "approved" : "pending";
        const [row] = await requests.update(q, { id }, { steps, status, currentStep: status === "pending" ? r.currentStep + 1 : r.currentStep, decidedAt: status === "pending" ? null : new Date().toISOString() });
        await audit(q, ctx, { module: "approvals", entity: r.entity, entityId: r.entityId, ref: r.ref, action: d.decision, details: { step: step.label, note: d.note } });
        if (status !== "pending") await finish(q, ctx, row!);
        return row!;
      });
      await tell(ctx, r);
      return r;
    },

    /** The requester takes it back while it waits. */
    async withdraw(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const r = await find(q, ctx, id, true);
        if (r.status !== "pending") throw conflict(`${r.ref} was already ${r.status}.`);
        if (r.requester !== me(ctx)) throw forbidden("Only the person who asked can withdraw it.");
        const [row] = await requests.update(q, { id }, { status: "withdrawn", decidedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "approvals", entity: r.entity, entityId: r.entityId, ref: r.ref, action: "withdraw" });
        await finish(q, ctx, row!);
        return row!;
      });
    },

    /** Requests waiting for this person, by their sign-in name or their roles. */
    async inbox(ctx: Ctx) {
      const { rows } = await db.query(`select ${requests.cols("r")} from ap_requests r where r.workspace_id = $1 and r.status = 'pending' order by r.created_at`, [ctx.workspaceId]);
      // Only what waits on this person by name or role; overriders see the rest through list().
      return rows.map(requests.map).filter((r) => {
        const s = r.steps[r.currentStep]!;
        return r.requester !== me(ctx) && (s.person === me(ctx) || (!!s.role && !!ctx.roles?.includes(s.role)));
      });
    },

    /** What this person asked for. */
    mine: (ctx: Ctx) => requests.find(db, { workspaceId: ctx.workspaceId, requester: me(ctx) }, { orderBy: "created_at desc", limit: 200 }),

    async list(ctx: Ctx, query: { status?: RequestStatus; entity?: string } = {}) {
      return requests.find(db, { workspaceId: ctx.workspaceId, status: query.status, entity: query.entity }, { orderBy: "created_at desc", limit: 500 });
    },

    get: (ctx: Ctx, id: string) => find(db, ctx, id),

    /** The latest request for a record, to show its approval state on the record. */
    async forRecord(ctx: Ctx, entity: string, entityId: string) {
      const [r] = await requests.find(db, { workspaceId: ctx.workspaceId, entity, entityId }, { orderBy: "created_at desc", limit: 1 });
      return r ?? null;
    },
  };
  return service;
}

export function approvalRoutes(service: Approvals): RouteGroup {
  return {
    prefix: "approvals",
    routes: [
      route.get("", "approvals.view", (ctx, { query }) => service.list(ctx, { status: (query.status || undefined) as RequestStatus | undefined, entity: query.entity || undefined })),
      route.post("", null, (ctx, { body }) => service.submit(ctx, body as z.input<typeof zSubmit>)),
      route.get("inbox", null, (ctx) => service.inbox(ctx)),
      route.get("mine", null, (ctx) => service.mine(ctx)),
      route.get("rules", null, (ctx, { query }) => service.listRules(ctx, query.entity || undefined)),
      route.put("rules", "approvals.rules", (ctx, { body }) => service.saveRule(ctx, body as z.input<typeof zRuleInput>)),
      route.del("rules/:id", "approvals.rules", (ctx, { params }) => service.deleteRule(ctx, params.id!)),
      route.get(":id", null, (ctx, { params }) => service.get(ctx, params.id!)),
      route.post(":id/approve", null, (ctx, { params, body }) => service.decide(ctx, params.id!, { decision: "approve", note: (body as { note?: string } | undefined)?.note })),
      route.post(":id/reject", null, (ctx, { params, body }) => service.decide(ctx, params.id!, { decision: "reject", note: (body as { note?: string } | undefined)?.note })),
      route.post(":id/withdraw", null, (ctx, { params }) => service.withdraw(ctx, params.id!)),
    ],
  };
}
