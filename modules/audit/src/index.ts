import { z } from "zod";
import { route, toDb, zDate, type AuditEvent, type Ctx, type Db, type ModuleManifest, type Pool, type RouteGroup } from "@erp/core";

/**
 * The audit log, made readable. Every module already writes "who changed what" to core's
 * erp_audit table in the same transaction as the change; this module searches it, shows one
 * record's history, counts activity, exports it as CSV and says each entry in plain words.
 * It never changes or deletes entries.
 */
export const manifest: ModuleManifest = {
  name: "audit",
  dependsOn: ["core"],
  permissions: {
    "audit.view": "Search the audit log and see a record's history",
    "audit.export": "Download the audit log as a spreadsheet",
  },
  migrations: [
    {
      name: "001_indexes",
      sql: `
-- Searching by date and by person, on the table core already keeps.
create index if not exists erp_audit_at_idx on erp_audit (workspace_id, at desc);
create index if not exists erp_audit_actor_idx on erp_audit (workspace_id, actor, id desc);
`,
    },
  ],
};

export interface Change {
  from: unknown;
  to: unknown;
}

/**
 * The fields that differ between two versions of a record, for an audit entry's details:
 * audit(q, ctx, { …, action: "update", details: { changes: changes(before, after) } }).
 */
export function changes<T extends Record<string, unknown>>(before: T | null | undefined, after: T | null | undefined, options: { ignore?: string[] } = {}): Record<string, Change> {
  const ignore = new Set(["updatedAt", "createdAt", "updated_at", "created_at", ...(options.ignore ?? [])]);
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const out: Record<string, Change> = {};
  for (const key of keys) {
    if (ignore.has(key)) continue;
    const from = before?.[key] ?? null;
    const to = after?.[key] ?? null;
    if (JSON.stringify(from) !== JSON.stringify(to)) out[key] = { from, to };
  }
  return out;
}

const VERBS: Record<string, string> = {
  create: "created",
  update: "changed",
  delete: "deleted",
  void: "voided",
  cancel: "cancelled",
  approve: "approved",
  reject: "rejected",
  submit: "submitted",
  send: "sent",
  revise: "revised",
  close: "closed",
  reopen: "reopened",
  hold: "put on hold",
  lost: "marked as lost",
  deliver: "recorded a delivery on",
  receive: "received goods on",
  issue: "issued",
  consume: "used materials on",
  complete: "completed",
  complete_line: "completed a line on",
  adjust: "adjusted",
  assign: "changed the roles of",
  raise: "raised",
  note: "added a note to",
  activate: "switched on",
  deactivate: "switched off",
  unlock: "unlocked",
  signed_in: "signed in",
  signed_out: "signed out",
  failed: "failed to sign in",
  signed_out_everywhere: "signed out everywhere",
  password_changed: "changed the password of",
  password_reset: "reset the password of",
  reset_issued: "issued a password reset link for",
  reset_requested: "asked for a password reset for",
};

const words = (s: string) => s.replace(/[_-]+/g, " ");

/** One entry as a sentence: "asha@acme.test moved order SO-00012 from confirmed to dispatched." */
export function describe(e: Pick<AuditEvent, "actor" | "entity" | "ref" | "entityId" | "action" | "details">): string {
  const who = e.actor ?? "The system";
  const thing = `${words(e.entity)}${e.ref ? ` ${e.ref}` : e.entityId ? ` ${e.entityId}` : ""}`;
  const d = e.details ?? {};
  if (e.entity === "login") {
    const reason = typeof d.reason === "string" ? ` (${d.reason})` : "";
    return `${e.ref ?? who} ${VERBS[e.action] ?? words(e.action)}${e.action === "failed" ? reason : ""}.`;
  }
  if (e.action === "status" && typeof d.to === "string") {
    return d.from ? `${who} moved ${thing} from ${words(String(d.from))} to ${words(d.to)}.` : `${who} set ${thing} to ${words(d.to)}.`;
  }
  const verb = VERBS[e.action] ?? `did “${words(e.action)}” on`;
  const fields = d.changes && typeof d.changes === "object" ? Object.keys(d.changes as object) : [];
  return `${who} ${verb} ${thing}${fields.length ? ` (${fields.slice(0, 4).map(words).join(", ")}${fields.length > 4 ? "…" : ""})` : ""}.`;
}

export const zAuditSearch = z.object({
  module: z.string().trim().max(40).optional(),
  entity: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(100).optional(),
  actor: z.string().trim().max(200).optional(),
  action: z.string().trim().max(40).optional(),
  /** Words in the record's number or id. */
  search: z.string().trim().max(100).optional(),
  from: zDate.optional(),
  to: zDate.optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type AuditSearch = z.input<typeof zAuditSearch>;

export interface AuditEntry extends AuditEvent {
  summary: string;
}

const COLS = "id, at, actor, module, entity, entity_id, ref, action, details";
const toEntry = (r: any): AuditEntry => {
  const e: AuditEvent = { id: Number(r.id), at: new Date(r.at).toISOString(), actor: r.actor, module: r.module, entity: r.entity, entityId: r.entity_id, ref: r.ref, action: r.action, details: r.details };
  return { ...e, summary: describe(e) };
};

const csvCell = (v: unknown) => {
  let s = v == null ? "" : typeof v === "string" ? v : JSON.stringify(v);
  // Spreadsheet apps run cells that start with these as formulas.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export type Audit = ReturnType<typeof createAudit>;

export function createAudit(options: { db: Pool | Db; exportLimit?: number }) {
  const db = toDb(options.db);
  const exportLimit = options.exportLimit ?? 10_000;

  async function query(ctx: Pick<Ctx, "workspaceId">, d: z.output<typeof zAuditSearch>, order: "asc" | "desc", limit: number) {
    const { rows } = await db.query(
      `select ${COLS} from erp_audit
       where workspace_id = $1 and ($2::text is null or module = $2) and ($3::text is null or entity = $3)
         and ($4::text is null or entity_id = $4) and ($5::text is null or actor ilike $5) and ($6::text is null or action = $6)
         and ($7::text is null or ref ilike '%' || $7 || '%' or entity_id ilike '%' || $7 || '%')
         and ($8::date is null or at >= $8::date) and ($9::date is null or at < $9::date + 1)
         and ($10::bigint is null or id < $10)
       order by id ${order} limit $11`,
      [ctx.workspaceId, d.module ?? null, d.entity ?? null, d.entityId ?? null, d.actor ?? null, d.action ?? null, d.search || null, d.from ?? null, d.to ?? null, d.before ?? null, limit],
    );
    return rows.map(toEntry);
  }

  return {
    /** Entries matching the filters, newest first, with `next` to page further back. */
    async search(ctx: Pick<Ctx, "workspaceId">, input: AuditSearch = {}) {
      const d = zAuditSearch.parse(input);
      const entries = await query(ctx, d, "desc", d.limit);
      return { entries, next: entries.length === d.limit ? entries[entries.length - 1]!.id : null };
    },

    /** Everything that happened to one record, oldest first. */
    async history(ctx: Pick<Ctx, "workspaceId">, entity: string, entityId: string) {
      const d = zAuditSearch.parse({ entity, entityId });
      return query(ctx, d, "asc", 1000);
    },

    /** How much happened, by day, person, module and action. */
    async activity(ctx: Pick<Ctx, "workspaceId">, range: { from?: string; to?: string } = {}) {
      const d = z.object({ from: zDate.optional(), to: zDate.optional() }).parse(range);
      const where = "workspace_id = $1 and ($2::date is null or at >= $2::date) and ($3::date is null or at < $3::date + 1)";
      const params = [ctx.workspaceId, d.from ?? null, d.to ?? null];
      const group = async (column: string, extra = "") => (await db.query(`select ${column} as key, count(*)::int as n${extra} from erp_audit where ${where} group by 1 order by n desc, 1 limit 20`, params)).rows;
      const [byDay, byActor, byModule, byAction] = [
        (await db.query(`select to_char(at, 'YYYY-MM-DD') as day, count(*)::int as n from erp_audit where ${where} group by 1 order by 1`, params)).rows,
        await group("coalesce(actor, 'system')", ", max(at) as last"),
        await group("module"),
        await group("action"),
      ];
      return {
        total: byDay.reduce((n, r) => n + r.n, 0),
        byDay: byDay.map((r) => ({ day: r.day, count: r.n })),
        byActor: byActor.map((r) => ({ actor: r.key, count: r.n, lastAt: new Date(r.last).toISOString() })),
        byModule: byModule.map((r) => ({ module: r.key, count: r.n })),
        byAction: byAction.map((r) => ({ action: r.key, count: r.n })),
      };
    },

    /** The matching entries as CSV, oldest first, up to the export limit. */
    async exportCsv(ctx: Pick<Ctx, "workspaceId">, input: AuditSearch = {}) {
      const d = zAuditSearch.parse({ ...input, limit: undefined });
      const entries = await query(ctx, d, "asc", exportLimit);
      const head = ["When (UTC)", "Who", "Module", "Record", "Number", "Record id", "Action", "What happened", "Details"];
      const lines = entries.map((e) => [e.at, e.actor, e.module, e.entity, e.ref, e.entityId, e.action, e.summary, e.details].map(csvCell).join(","));
      return { csv: [head.join(","), ...lines].join("\r\n") + "\r\n", rows: entries.length, truncated: entries.length === exportLimit };
    },
  };
}

export function auditRoutes(service: Audit): RouteGroup {
  return {
    prefix: "audit",
    routes: [
      route.get("", "audit.view", (ctx, { query }) => service.search(ctx, query)),
      route.get("activity", "audit.view", (ctx, { query }) => service.activity(ctx, query)),
      route.get("history/:entity/:entityId", "audit.view", (ctx, { params }) => service.history(ctx, params.entity!, params.entityId!)),
      route.get("export", "audit.export", async (ctx, { query }) => {
        const { csv } = await service.exportCsv(ctx, query);
        // A byte-order mark so Excel reads ₹ and names in other scripts correctly.
        return new Response(`\uFEFF${csv}`, {
          headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "private, no-store" },
        });
      }),
    ],
  };
}
