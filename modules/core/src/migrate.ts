import type { Queryable } from "./db";

export interface Migration {
  /** Sorts the files: "001_init", "002_attachments"… Never rename one that has shipped. */
  name: string;
  sql: string;
}

/** What a module tells the host app about itself. */
export interface ModuleManifest {
  /** Short name, also the prefix of its routes and the first part of its permission keys. */
  name: string;
  /** Modules whose tables this one's migrations need. Most modules need only core. */
  dependsOn?: readonly string[];
  migrations: readonly Migration[];
  /** Permission keys the module checks, with a label for a roles screen. */
  permissions?: Readonly<Record<string, string>>;
}

/** Orders modules so each comes after the modules it depends on. */
export function orderModules(modules: readonly ModuleManifest[]): ModuleManifest[] {
  const byName = new Map(modules.map((m) => [m.name, m]));
  const ordered: ModuleManifest[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (m: ModuleManifest, path: string[]) => {
    if (state.get(m.name) === "done") return;
    if (state.get(m.name) === "visiting") throw new Error(`Modules depend on each other in a loop: ${[...path, m.name].join(" → ")}`);
    state.set(m.name, "visiting");
    for (const dep of m.dependsOn ?? []) {
      const d = byName.get(dep);
      if (!d) throw new Error(`Module "${m.name}" needs "${dep}". Add it to the list of modules.`);
      visit(d, [...path, m.name]);
    }
    state.set(m.name, "done");
    ordered.push(m);
  };
  for (const m of modules) visit(m, []);
  return ordered;
}

/** Splits a migration into statements. Migrations must not use $$-quoted function bodies. */
const statements = (sql: string) =>
  sql
    .replace(/^\s*--.*$/gm, "")
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Applies pending migrations of the given modules, in dependency order. Safe to run on every deploy,
 * and concurrently: an advisory lock makes a second runner wait.
 *
 * @param client a single connection (a pg Client or PGlite), because it holds a transaction
 * @returns the migrations applied, as "module/name"
 */
export async function migrate(client: Queryable, modules: readonly ModuleManifest[]): Promise<string[]> {
  const ordered = orderModules(modules);
  const applied: string[] = [];
  await client.query("begin");
  try {
    await client.query("select pg_advisory_xact_lock(727275)");
    await client.query(
      `create table if not exists erp_migrations (
         module text not null,
         name text not null,
         applied_at timestamptz not null default now(),
         primary key (module, name))`,
    );
    const { rows } = await client.query("select module, name from erp_migrations");
    const done = new Set(rows.map((r) => `${r.module}/${r.name}`));
    for (const m of ordered) {
      for (const migration of [...m.migrations].sort((a, b) => a.name.localeCompare(b.name))) {
        const id = `${m.name}/${migration.name}`;
        if (done.has(id)) continue;
        for (const statement of statements(migration.sql)) await client.query(statement);
        await client.query("insert into erp_migrations (module, name) values ($1, $2)", [m.name, migration.name]);
        applied.push(id);
      }
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
  return applied;
}
