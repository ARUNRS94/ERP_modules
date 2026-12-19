import type { NextConfig } from "next";

const modules = ["access", "catalog", "core", "customers", "enquiries", "expenses", "indents", "inventory", "invoicing", "leads", "manufacturing", "payments", "projects", "purchasing", "quotations", "sales-orders", "vendors"];

const config: NextConfig = {
  // The modules ship TypeScript source.
  transpilePackages: modules.map((m) => `@erp/${m}`),
  // PGlite loads its WebAssembly Postgres from its own folder, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Module pages read READMEs and migrations at build time.
  outputFileTracingIncludes: { "/modules/[name]": ["./modules/*/README.md", "./modules/cashflow/migrations/*.sql"] },
  poweredByHeader: false,
};

export default config;
