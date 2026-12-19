import { PGlite } from "@electric-sql/pglite";
import { migrate, type ModuleManifest, type Pool, type RequestContext } from "@erp/core";

/** An in-memory Postgres with the given modules' tables, for tests. */
export async function testDb(modules: ModuleManifest[]): Promise<Pool> {
  const db = new PGlite();
  const query = (text: string, params?: unknown[]) => db.query(text, params as any[]) as Promise<{ rows: any[] }>;
  const pool: Pool = { query, connect: async () => ({ query, release() {} }) };
  await migrate(pool, modules);
  return pool;
}

export const ctx: RequestContext = { workspaceId: "acme", actor: "asha@acme.test", permissions: "*", timeZone: "Asia/Kolkata" };
export const otherCtx: RequestContext = { workspaceId: "globex", actor: "bob@globex.test", permissions: "*" };

/** Expects `promise` to reject with an ErpError-like message matching `pattern`. */
export async function rejects(promise: Promise<unknown>, pattern: RegExp) {
  try {
    await promise;
  } catch (error) {
    const message = (error as Error).message;
    if (!pattern.test(message)) throw new Error(`Expected an error matching ${pattern}, got: ${message}`);
    return error;
  }
  throw new Error(`Expected an error matching ${pattern}, but it succeeded.`);
}
