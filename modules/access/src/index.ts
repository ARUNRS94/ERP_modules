import { z } from "zod";
import {
  audit,
  can,
  conflict,
  defineTable,
  inTransaction,
  invalid,
  notFound,
  route,
  toDb,
  zName,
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
 * Roles and what they may do, per workspace. Sign-in stays with the host app: this module only turns
 * "who is this person" into the permission list the route handler checks.
 */
export interface Role {
  workspaceId: string;
  key: string;
  name: string;
  description: string | null;
  /** Permission keys or patterns: "quotations.manage", "sales-orders.*", "*.view", or "*". */
  permissions: string[];
  builtin: boolean;
  createdAt: string;
  updatedAt: string;
}

const roles = defineTable<Role>("ac_roles", {
  workspaceId: "text",
  key: "text",
  name: "text",
  description: "text",
  permissions: "json",
  builtin: "bool",
  createdAt: "time",
  updatedAt: "time",
});

export const manifest: ModuleManifest = {
  name: "access",
  dependsOn: ["core"],
  permissions: { "access.view": "See roles", "access.manage": "Change roles and who has them" },
  migrations: [
    {
      name: "001_init",
      sql: `
create table ac_roles (
  workspace_id text not null,
  key text not null,
  name text not null,
  description text,
  permissions jsonb not null default '[]'::jsonb,
  builtin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, key)
);

create table ac_user_roles (
  workspace_id text not null,
  user_id text not null,
  role_key text not null,
  primary key (workspace_id, user_id, role_key),
  foreign key (workspace_id, role_key) references ac_roles(workspace_id, key) on update cascade
);
`,
    },
    {
      name: "002_duty_rules",
      sql: `
-- Separation of duties: pairs of permissions one person must not hold together.
create table ac_duty_rules (
  workspace_id text not null,
  key text not null,
  name text not null,
  first text not null,
  second text not null,
  note text,
  created_at timestamptz not null default now(),
  primary key (workspace_id, key)
);
`,
    },
  ],
};

/** Two permissions one person must not hold together, e.g. adding vendors and paying them. */
export interface DutyRule {
  workspaceId: string;
  key: string;
  name: string;
  first: string;
  second: string;
  note: string | null;
  createdAt: string;
}

const dutyRules = defineTable<DutyRule>("ac_duty_rules", { workspaceId: "text", key: "text", name: "text", first: "text", second: "text", note: "text", createdAt: "time" });

/** Common separation-of-duties rules for a small business. None are on until a workspace adds them. */
export const SUGGESTED_DUTY_RULES: Omit<DutyRule, "workspaceId" | "createdAt">[] = [
  { key: "vendor-and-pay", name: "Add vendors and pay them", first: "vendors.manage", second: "payments.pay", note: "Stops someone paying a vendor they made up." },
  { key: "raise-and-approve-po", name: "Raise and approve purchase orders", first: "purchasing.manage", second: "purchasing.approve", note: "Every purchase needs a second person." },
  { key: "claim-and-approve", name: "Record and approve expenses", first: "expenses.manage", second: "expenses.approve", note: "No one approves their own spending." },
  { key: "payroll-and-pay", name: "Prepare payroll and pay it", first: "payroll.run", second: "payments.pay", note: "Salaries are checked before money leaves." },
];

/** The rules a set of permissions breaks. Administrators ("*") hold everything by design and are left out; the audit log records what they do. */
export function brokenRules(permissions: readonly string[], rules: readonly Pick<DutyRule, "key" | "name" | "first" | "second">[]) {
  if (permissions.includes("*")) return [];
  return rules.filter((r) => can([...permissions], r.first) && can([...permissions], r.second));
}

const zPermissionKey = z.string().trim().regex(/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/, "Use a permission key such as payments.pay.");
export const zDutyRule = z.object({
  key: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/, "Use 2–40 lowercase letters, digits, - or _ for the key."),
  name: zName(120),
  first: zPermissionKey,
  second: zPermissionKey,
  note: zOptText(300),
});

export interface RoleTemplate {
  key: string;
  name: string;
  description?: string;
  permissions: string[];
}

/** Starting roles for a new workspace, matching the six roles of the operations portals plus a viewer. */
export const DEFAULT_ROLES: RoleTemplate[] = [
  { key: "admin", name: "Administrator / Owner", description: "Everything, including roles and settings", permissions: ["*"] },
  {
    key: "sales",
    name: "Sales",
    description: "Customers, leads, enquiries, quotations, orders; records receipts",
    permissions: [
      "customers.*", "catalog.view", "leads.*", "enquiries.*", "quotations.*", "sales-orders.*",
      "payments.view", "payments.receive", "invoicing.view", "projects.view",
    ],
  },
  {
    key: "purchase",
    name: "Purchase",
    description: "Vendors, purchase orders, expenses",
    permissions: [
      "vendors.*", "catalog.*", "purchasing.view", "purchasing.manage", "expenses.view", "expenses.manage",
      "payments.view", "inventory.view", "indents.view", "sales-orders.view", "projects.view",
    ],
  },
  {
    key: "stores",
    name: "Stores / Receiving",
    description: "Stock, goods receipts, indents",
    permissions: ["inventory.*", "purchasing.view", "purchasing.receive", "indents.*", "catalog.view", "manufacturing.view", "vendors.view"],
  },
  {
    key: "production",
    name: "Production / Service",
    description: "Manufacturing orders, consumption, service work",
    permissions: ["manufacturing.*", "inventory.view", "sales-orders.view", "enquiries.*", "indents.view", "indents.manage", "catalog.view", "projects.view", "projects.tasks"],
  },
  {
    key: "accounts",
    name: "Accounts",
    description: "Receipts, vendor payments, invoices, expenses approval",
    permissions: [
      "payments.*", "invoicing.*", "expenses.*", "customers.view", "vendors.view", "sales-orders.view", "purchasing.view",
      "quotations.view", "enquiries.view", "projects.view", "core.audit", "cashflow.*",
    ],
  },
  { key: "viewer", name: "Viewer", description: "Read only", permissions: ["*.view"] },
];

export const zRoleInput = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_-]{1,39}$/, "Use 2–40 lowercase letters, digits, - or _ for the key."),
  name: zName(80),
  description: zOptText(200),
  permissions: z.array(z.string().trim().regex(/^(\*|[a-z0-9*_-]+(\.[a-z0-9*_-]+)*)$/, "That isn't a permission key.")).max(500),
});
export type RoleInput = z.input<typeof zRoleInput>;

export interface AccessOptions {
  db: Pool | Db;
  /** Roles a workspace starts with. Default DEFAULT_ROLES. */
  templates?: RoleTemplate[];
}

export type Access = ReturnType<typeof createAccess>;

export function createAccess(options: AccessOptions) {
  const db = toDb(options.db);
  const templates = options.templates ?? DEFAULT_ROLES;

  /** Creates the starting roles the first time a workspace is seen. */
  async function ensureRoles(q: Queryable, ctx: Ctx) {
    const { rows } = await q.query("select 1 from ac_roles where workspace_id = $1 limit 1", [ctx.workspaceId]);
    if (rows.length) return;
    for (const t of templates) {
      await roles.insert(q, { workspaceId: ctx.workspaceId, key: t.key, name: t.name, description: t.description ?? null, permissions: t.permissions, builtin: true });
    }
  }

  async function rolesOf(q: Queryable, ctx: Ctx, userId: string): Promise<Role[]> {
    const { rows } = await q.query(
      `select ${roles.cols("r")} from ac_roles r join ac_user_roles u on u.workspace_id = r.workspace_id and u.role_key = r.key
       where u.workspace_id = $1 and u.user_id = $2 order by r.name`,
      [ctx.workspaceId, userId],
    );
    return rows.map(roles.map);
  }

  const rulesOf = (q: Queryable, ctx: Ctx) => dutyRules.find(q, { workspaceId: ctx.workspaceId }, { orderBy: "name" });

  /** Each person who has roles, with their roles and merged permissions. */
  async function holders(q: Queryable, ctx: Ctx) {
    const { rows } = await q.query(
      `select u.user_id as "userId", array_agg(r.key order by r.key) as roles, jsonb_agg(r.permissions) as perms
       from ac_user_roles u join ac_roles r on r.workspace_id = u.workspace_id and r.key = u.role_key
       where u.workspace_id = $1 group by u.user_id order by u.user_id`,
      [ctx.workspaceId],
    );
    return rows.map((r) => ({ userId: r.userId as string, roles: r.roles as string[], permissions: [...new Set((r.perms as string[][]).flat())] }));
  }

  const describe = (who: string, broken: { name: string; first: string; second: string }[]) =>
    `That would let ${who} both ${broken.map((b) => `${b.first} and ${b.second} (rule "${b.name}")`).join("; and ")}. Give these duties to different people.`;

  return {
    async listRoles(ctx: Ctx) {
      return db.tx(async (q) => {
        await ensureRoles(q, ctx);
        const { rows } = await q.query(
          `select ${roles.cols("r")}, (select count(*)::int from ac_user_roles u where u.workspace_id = r.workspace_id and u.role_key = r.key) as "members"
           from ac_roles r where r.workspace_id = $1 order by r.builtin desc, r.name`,
          [ctx.workspaceId],
        );
        return rows.map((r) => ({ ...roles.map(r), members: Number(r.members) }));
      });
    },

    async saveRole(ctx: Ctx, input: RoleInput) {
      const d = zRoleInput.parse(input);
      return db.tx(async (q) => {
        await ensureRoles(q, ctx);
        const existing = await roles.one(q, { workspaceId: ctx.workspaceId, key: d.key }, { lock: true });
        if (existing?.key === "admin" && !d.permissions.includes("*")) throw conflict("The administrator role always keeps every permission.");
        const role = existing
          ? (await roles.update(q, { workspaceId: ctx.workspaceId, key: d.key }, { name: d.name, description: d.description, permissions: d.permissions, updatedAt: new Date().toISOString() }))[0]!
          : await roles.insert(q, { ...d, workspaceId: ctx.workspaceId, builtin: false });
        const rules = await rulesOf(q, ctx);
        if (rules.length) {
          for (const h of await holders(q, ctx)) {
            if (!h.roles.includes(d.key)) continue;
            const broken = brokenRules(h.permissions, rules);
            if (broken.length) throw conflict(describe(h.userId, broken));
          }
        }
        await audit(q, ctx, { module: "access", entity: "role", entityId: d.key, ref: d.name, action: existing ? "update" : "create", details: { permissions: d.permissions } });
        return role;
      });
    },

    async deleteRole(ctx: Ctx, key: string) {
      return db.tx(async (q) => {
        const role = await roles.one(q, { workspaceId: ctx.workspaceId, key }, { lock: true });
        if (!role) throw notFound("Role");
        if (role.builtin) throw conflict("Built-in roles can be changed but not removed.");
        const { rows } = await q.query("select count(*)::int as n from ac_user_roles where workspace_id = $1 and role_key = $2", [ctx.workspaceId, key]);
        if (rows[0].n > 0) throw conflict(`${rows[0].n} people have this role. Give them another role first.`);
        await roles.remove(q, { workspaceId: ctx.workspaceId, key });
        await audit(q, ctx, { module: "access", entity: "role", entityId: key, ref: role.name, action: "delete" });
      });
    },

    /** Replaces a person's roles. */
    async assign(ctx: Ctx, userId: string, roleKeys: string[]) {
      const keys = z.array(z.string().min(1)).max(20).parse(roleKeys);
      if (!userId) throw invalid("Choose a person.");
      return db.tx(async (q) => {
        await ensureRoles(q, ctx);
        const { rows } = await q.query("select key from ac_roles where workspace_id = $1 and key = any($2::text[])", [ctx.workspaceId, keys]);
        const missing = keys.filter((k) => !rows.some((r) => r.key === k));
        if (missing.length) throw notFound(`Role ${missing.join(", ")}`);
        const rules = await rulesOf(q, ctx);
        if (rules.length && keys.length) {
          const { rows: perms } = await q.query("select permissions from ac_roles where workspace_id = $1 and key = any($2::text[])", [ctx.workspaceId, keys]);
          const broken = brokenRules(perms.flatMap((p) => p.permissions as string[]), rules);
          if (broken.length) throw conflict(describe(userId, broken));
        }
        const before = (await rolesOf(q, ctx, userId)).map((r) => r.key);
        await q.query("delete from ac_user_roles where workspace_id = $1 and user_id = $2", [ctx.workspaceId, userId]);
        for (const k of keys) await q.query("insert into ac_user_roles (workspace_id, user_id, role_key) values ($1, $2, $3)", [ctx.workspaceId, userId, k]);
        await audit(q, ctx, { module: "access", entity: "user_roles", entityId: userId, action: "assign", details: { from: before, to: keys } });
        return keys;
      });
    },

    rolesOf: (ctx: Ctx, userId: string) => db.tx((q) => rolesOf(q, ctx, userId)),

    /** Everyone who may do something, and through which roles. Administrators show with the role that gives them everything. */
    async whoCan(ctx: Ctx, permission: string) {
      const p = zPermissionKey.parse(permission);
      return db.tx(async (q) => {
        await ensureRoles(q, ctx);
        const { rows } = await q.query(`select ${roles.cols("r")} from ac_roles r where r.workspace_id = $1`, [ctx.workspaceId]);
        const granting = rows.map(roles.map).filter((r) => can(r.permissions, p));
        const people = (await holders(q, ctx))
          .map((h) => ({ userId: h.userId, through: h.roles.filter((k) => granting.some((g) => g.key === k)) }))
          .filter((h) => h.through.length);
        return { permission: p, roles: granting.map((r) => ({ key: r.key, name: r.name })), people };
      });
    },

    dutyRules: (ctx: Ctx) => rulesOf(db, ctx),

    /** Adds or changes a rule. People who already break it are listed by dutyConflicts, not refused. */
    async saveDutyRule(ctx: Ctx, input: z.input<typeof zDutyRule>) {
      const d = zDutyRule.parse(input);
      if (d.first === d.second) throw invalid("Choose two different permissions.", "second");
      return db.tx(async (q) => {
        const existing = await dutyRules.one(q, { workspaceId: ctx.workspaceId, key: d.key }, { lock: true });
        const rule = existing
          ? (await dutyRules.update(q, { workspaceId: ctx.workspaceId, key: d.key }, { name: d.name, first: d.first, second: d.second, note: d.note }))[0]!
          : await dutyRules.insert(q, { ...d, workspaceId: ctx.workspaceId });
        await audit(q, ctx, { module: "access", entity: "duty_rule", entityId: d.key, ref: d.name, action: existing ? "update" : "create", details: { first: d.first, second: d.second } });
        return rule;
      });
    },

    async deleteDutyRule(ctx: Ctx, key: string) {
      return db.tx(async (q) => {
        const rule = await dutyRules.one(q, { workspaceId: ctx.workspaceId, key }, { lock: true });
        if (!rule) throw notFound("Rule");
        await dutyRules.remove(q, { workspaceId: ctx.workspaceId, key });
        await audit(q, ctx, { module: "access", entity: "duty_rule", entityId: key, ref: rule.name, action: "delete" });
        return { deleted: key };
      });
    },

    /** People whose roles today break a rule (for example, roles given before the rule was added). */
    async dutyConflicts(ctx: Ctx) {
      return db.tx(async (q) => {
        const rules = await rulesOf(q, ctx);
        if (!rules.length) return [];
        return (await holders(q, ctx)).flatMap((h) =>
          brokenRules(h.permissions, rules).map((r) => ({ id: `${h.userId}:${r.key}`, userId: h.userId, roles: h.roles, rule: r.key, name: r.name, first: r.first, second: r.second })),
        );
      });
    },

    /** Everything a person's roles allow, merged: "*" if any role has it. */
    async permissionsFor(ctx: Ctx, userId: string): Promise<string[] | "*"> {
      const list = await db.tx((q) => rolesOf(q, ctx, userId));
      const all = new Set(list.flatMap((r) => r.permissions));
      return all.has("*") ? "*" : [...all].sort();
    },

    /** Builds the RequestContext for the route handler from the host app's signed-in user. */
    async contextFor(session: { workspaceId: string; userId: string; actor?: string; timeZone?: string }): Promise<RequestContext> {
      const ctx = { workspaceId: session.workspaceId, actor: session.actor ?? session.userId, timeZone: session.timeZone };
      const list = await db.tx((q) => rolesOf(q, ctx, session.userId));
      const all = new Set(list.flatMap((r) => r.permissions));
      return { ...ctx, roles: list.map((r) => r.key), permissions: all.has("*") ? "*" : [...all] };
    },

    withTx: (q: Queryable) => createAccess({ ...options, db: inTransaction(q) }),
  };
}

/** Every permission the given modules check, with labels, grouped by module (for a roles screen). */
export function permissionCatalog(modules: readonly ModuleManifest[]) {
  return modules
    .filter((m) => m.permissions && Object.keys(m.permissions).length)
    .map((m) => ({ module: m.name, permissions: Object.entries(m.permissions!).map(([key, label]) => ({ key, label })) }));
}

export function accessRoutes(service: Access, modules: readonly ModuleManifest[] = []): RouteGroup {
  return {
    prefix: "access",
    routes: [
      route.get("roles", "access.view", (ctx) => service.listRoles(ctx)),
      route.put("roles", "access.manage", (ctx, { body }) => service.saveRole(ctx, body as RoleInput)),
      route.del("roles/:key", "access.manage", (ctx, { params }) => service.deleteRole(ctx, params.key!)),
      route.get("permissions", "access.view", () => permissionCatalog(modules)),
      route.get("users/:userId/roles", "access.view", (ctx, { params }) => service.rolesOf(ctx, params.userId!)),
      route.put("users/:userId/roles", "access.manage", (ctx, { params, body }) =>
        service.assign(ctx, params.userId!, z.object({ roles: z.array(z.string()) }).parse(body).roles),
      ),
      route.get("who-can", "access.view", (ctx, { query }) => service.whoCan(ctx, query.permission ?? "")),
      route.get("duty-rules", "access.view", (ctx) => service.dutyRules(ctx)),
      route.get("duty-rules/suggested", "access.view", () => SUGGESTED_DUTY_RULES),
      route.put("duty-rules", "access.manage", (ctx, { body }) => service.saveDutyRule(ctx, body as z.input<typeof zDutyRule>)),
      route.del("duty-rules/:key", "access.manage", (ctx, { params }) => service.deleteDutyRule(ctx, params.key!)),
      route.get("duty-conflicts", "access.view", (ctx) => service.dutyConflicts(ctx)),
      // Any signed-in person may ask what they themselves can do (to show or hide buttons).
      route.get("me", null, (ctx) => ({ permissions: ctx.permissions, roles: ctx.roles ?? [] })),
    ],
  };
}
