import { readdir, readFile } from "node:fs/promises";

const dir = new URL("./migrations/", import.meta.url);

/**
 * Applies pending migrations. Safe to run on every deploy, and concurrently.
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} client
 *   a single connection (a pg Client, not a Pool), because it holds a transaction
 * @returns {Promise<string[]>} names of the migrations that were applied
 */
export async function migrate(client) {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied = [];
  await client.query("begin");
  try {
    await client.query("select pg_advisory_xact_lock(727274)");
    await client.query(
      "create table if not exists cf_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const { rows } = await client.query("select name from cf_migrations");
    const done = new Set(rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(new URL(file, dir), "utf8");
      // One statement at a time keeps this working on drivers without multi-statement support.
      for (const statement of sql.replace(/^\s*--.*$/gm, "").split(/;\s*$/m)) {
        if (statement.trim()) await client.query(statement);
      }
      await client.query("insert into cf_migrations (name) values ($1)", [file]);
      applied.push(file);
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
  return applied;
}
