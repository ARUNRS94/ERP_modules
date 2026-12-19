import type { Ctx } from "./context";
import type { Db, Queryable } from "./db";

export interface AuditInput {
  /** The module writing the record, e.g. "quotations". */
  module: string;
  /** The kind of record, e.g. "quotation" or "goods_receipt". */
  entity: string;
  entityId?: string | null;
  /** The record's number or code, e.g. QT-00012-R1, so the log reads well after deletes. */
  ref?: string | null;
  /** create, update, status, void, cancel, approve… */
  action: string;
  details?: Record<string, unknown> | null;
}

export interface AuditEvent {
  id: number;
  at: string;
  actor: string | null;
  module: string;
  entity: string;
  entityId: string | null;
  ref: string | null;
  action: string;
  details: Record<string, unknown> | null;
}

/** Writes an audit record. Call it inside the transaction that makes the change, so both commit or neither. */
export async function audit(q: Queryable, ctx: Ctx, event: AuditInput) {
  await q.query(
    `insert into erp_audit (workspace_id, actor, module, entity, entity_id, ref, action, details)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      ctx.workspaceId,
      ctx.actor ?? null,
      event.module,
      event.entity,
      event.entityId ?? null,
      event.ref ?? null,
      event.action,
      event.details ? JSON.stringify(event.details) : null,
    ],
  );
}

export interface AuditQuery {
  module?: string;
  entity?: string;
  entityId?: string;
  actor?: string;
  limit?: number;
  /** Return records older than this id (for paging). */
  before?: number;
}

export async function listAudit(db: Db, ctx: Pick<Ctx, "workspaceId">, query: AuditQuery = {}): Promise<AuditEvent[]> {
  const { rows } = await db.query(
    `select id, at, actor, module, entity, entity_id, ref, action, details from erp_audit
     where workspace_id = $1
       and ($2::text is null or module = $2)
       and ($3::text is null or entity = $3)
       and ($4::text is null or entity_id = $4)
       and ($5::text is null or actor = $5)
       and ($6::bigint is null or id < $6)
     order by id desc limit $7`,
    [
      ctx.workspaceId,
      query.module ?? null,
      query.entity ?? null,
      query.entityId ?? null,
      query.actor ?? null,
      query.before ?? null,
      Math.min(Math.max(query.limit ?? 50, 1), 500),
    ],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    at: new Date(r.at).toISOString(),
    actor: r.actor,
    module: r.module,
    entity: r.entity,
    entityId: r.entity_id,
    ref: r.ref,
    action: r.action,
    details: r.details,
  }));
}
