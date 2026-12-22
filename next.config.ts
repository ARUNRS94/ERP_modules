import { readdirSync } from "node:fs";
import type { NextConfig } from "next";

// Every folder under modules/ is a workspace package that ships TypeScript source.
const modules = readdirSync("modules", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

const config: NextConfig = {
  transpilePackages: modules.map((m) => `@erp/${m}`),
  // PGlite loads its WebAssembly Postgres from its own folder, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Module pages read READMEs and migrations at build time.
  outputFileTracingIncludes: { "/modules/[name]": ["./modules/*/README.md", "./modules/cashflow/migrations/*.sql"] },
  poweredByHeader: false,
};

export default config;
