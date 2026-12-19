import { z } from "zod";
import { listAudit } from "./audit";
import { toDb, type Db, type Pool } from "./db";
import { route, type RouteGroup } from "./http";
import type { ModuleManifest } from "./migrate";
import { migrations } from "./migrations";
import { listNumberFormats, setNumberFormat } from "./numbering";

export * from "./audit";
export * from "./context";
export * from "./db";
export * from "./errors";
export * from "./http";
export * from "./lines";
export * from "./migrate";
export * from "./money";
export * from "./numbering";
export * from "./ports";
export * from "./status";
export * from "./table";
export * from "./validate";

export const manifest: ModuleManifest = {
  name: "core",
  migrations,
  permissions: {
    "core.audit": "See the audit log",
    "core.settings": "Change document number formats",
  },
};

/** Routes for the audit log and number formats, mounted under "core". */
export function coreRoutes(source: Pool | Db): RouteGroup {
  const db = toDb(source);
  const auditQuery = z.object({
    module: z.string().max(40).optional(),
    entity: z.string().max(60).optional(),
    entityId: z.string().max(100).optional(),
    actor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    before: z.coerce.number().int().positive().optional(),
  });
  return {
    prefix: "core",
    routes: [
      route.get("audit", "core.audit", (ctx, { query }) => listAudit(db, ctx, auditQuery.parse(query))),
      route.get("number-formats", "core.settings", (ctx) => listNumberFormats(db, ctx)),
      route.put("number-formats/:key", "core.settings", async (ctx, { params, body }) => {
        const { pattern } = z.object({ pattern: z.string().trim().min(1) }).parse(body);
        await setNumberFormat(db, ctx, params.key!, pattern);
        return { key: params.key, pattern };
      }),
    ],
  };
}
