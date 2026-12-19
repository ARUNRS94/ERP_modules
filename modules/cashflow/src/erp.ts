import { readdir, readFile } from "node:fs/promises";
import type { ModuleManifest } from "@erp/core";

/**
 * The cash flow planner as an ERP module, so `migrate(client, [core, ..., await cashflowManifest()])`
 * creates its cf_ tables with the others (recorded in erp_migrations).
 *
 * Use this or the package's own `migrate.mjs` (recorded in cf_migrations) in one app, never both.
 * The planner keeps its own handler, UI and workspace setup: see README.md.
 */
export async function cashflowManifest(): Promise<ModuleManifest> {
  const dir = new URL("../migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  return {
    name: "cashflow",
    dependsOn: ["core"],
    permissions: {
      "cashflow.view": "See the cash flow plan",
      "cashflow.manage": "Edit planned and actual entries",
    },
    migrations: await Promise.all(files.map(async (f) => ({ name: f.replace(/\.sql$/, ""), sql: await readFile(new URL(f, dir), "utf8") }))),
  };
}
