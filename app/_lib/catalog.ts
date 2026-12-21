import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { marked } from "marked";
import type { Pool } from "@erp/core";
import { manifests, wire } from "./erp";

export type Group = "sell" | "buy" | "money" | "base" | "admin";

export const GROUPS: { key: Group; name: string; blurb: string }[] = [
  { key: "sell", name: "Selling", blurb: "From the first call to the delivered order." },
  { key: "buy", name: "Buying and making", blurb: "What you order, store, make and spend on." },
  { key: "money", name: "Money and projects", blurb: "What comes in, what goes out, and whether a job pays." },
  { key: "base", name: "Foundation", blurb: "Shared by every other module." },
  { key: "admin", name: "Sign-in and housekeeping", blurb: "What every app needs around the business: signing in, settings, logs, the audit trail and a dashboard." },
];

interface Info {
  name: string;
  title: string;
  group: Group;
  summary: string;
  from: string;
  /** The document number the module issues, as it first appears. */
  doc?: string;
}

const INFO: Info[] = [
  { name: "leads", title: "Leads", group: "sell", summary: "Leads, follow-ups and a funnel of where they came from and how many were won.", from: "purplerings", doc: "L-00001" },
  { name: "enquiries", title: "Enquiries", group: "sell", summary: "A lead's enquiries, numbered from it (E-00001-1, -2…), with event, budget and seriousness; lost reasons win or lose the lead.", from: "purplerings", doc: "E-00001-1" },
  { name: "quotations", title: "Quotations", group: "sell", summary: "One quotation per enquiry in revisions (Rev 0, 1, 2…): sent ones are locked, each change is a new revision with a diff.", from: "purplerings", doc: "E-00001-1 Rev 0" },
  { name: "sales-orders", title: "Sales orders", group: "sell", summary: "Orders through advance, production, dispatch and delivery, with service orders on a parent.", from: "magu, t3test", doc: "SO-00001" },
  { name: "invoicing", title: "Invoicing", group: "sell", summary: "GST invoices from orders, in parts if needed, with the advance applied. Cancel and re-issue, never edit.", from: "t3test, magu", doc: "INV-00001" },
  { name: "purchasing", title: "Purchasing", group: "buy", summary: "Purchase orders with approval, goods receipts that note damage, and what each vendor is owed.", from: "t3test, purplerings", doc: "PO-00001" },
  { name: "inventory", title: "Inventory", group: "buy", summary: "Stock by location at moving average cost: receipts, issues, transfers, adjustments and counts.", from: "magu, Freshmakers" },
  { name: "manufacturing", title: "Manufacturing", group: "buy", summary: "Bills of materials and production orders that use stock and report finished units back to the order.", from: "magu", doc: "MO-00001" },
  { name: "indents", title: "Indents", group: "buy", summary: "Material requests that climb an approval chain of roles and are issued from stores in parts.", from: "Freshmakers", doc: "IND-00001" },
  { name: "expenses", title: "Expenses", group: "buy", summary: "Bills and spends with approval, linked to POs and projects so nothing is counted twice.", from: "project_cost_tracker, purplerings", doc: "EXP-00001" },
  { name: "payments", title: "Payments", group: "money", summary: "Receipts and payouts against any document, checked against what is due, voided but never deleted.", from: "t3test, magu", doc: "RCPT-00001" },
  { name: "projects", title: "Projects", group: "money", summary: "Budgets by cost head against committed, actual and forecast cost, with margin and task progress.", from: "project_cost_tracker, purplerings", doc: "PRJ-0001" },
  { name: "cashflow", title: "Cash flow", group: "money", summary: "A week-by-week and month-by-month plan of money in and out against what actually happened.", from: "cashflow" },
  { name: "core", title: "Core", group: "base", summary: "GST maths, document numbering, audit log, migrations, permissions and the HTTP handler.", from: "t3test, magu, cashflow" },
  { name: "access", title: "Access", group: "base", summary: "Roles and permissions per company, from admin to view-only.", from: "t3test, Freshmakers" },
  { name: "customers", title: "Customers", group: "base", summary: "Customers with GSTIN, addresses, payment terms and their sites.", from: "t3test, magu", doc: "CUST-00001" },
  { name: "vendors", title: "Vendors", group: "base", summary: "Vendors with bank and UPI details, the categories they supply and a rating.", from: "t3test, project_cost_tracker", doc: "VEN-0001" },
  { name: "auth", title: "Sign-in", group: "admin", summary: "Accounts, hashed passwords, sessions you can end, a lock after repeated wrong passwords and one-time reset links.", from: "t3test, magu" },
  { name: "dashboard", title: "Dashboard", group: "admin", summary: "Figures from any module as tiles: money to collect, orders in progress, stock running low. Each person picks their own.", from: "new, from the modules' reports" },
  { name: "audit", title: "Audit log", group: "admin", summary: "Who changed what and when, in plain sentences: search it, see one record's history, count activity and export it.", from: "core's audit trail" },
  { name: "logs", title: "Logs", group: "admin", summary: "What went wrong and where: request logs, a problem list people can report into, short references to quote, private values hidden.", from: "Freshmakers" },
  { name: "settings", title: "Settings", group: "admin", summary: "Company details (name, GSTIN, state, currency, financial year) and each person's own choices, checked and audited.", from: "t3test, magu" },
  { name: "catalog", title: "Catalog", group: "base", summary: "Items, categories, units, tax codes, variant attributes and price lists.", from: "magu, t3test, project_cost_tracker" },
];

export interface Column {
  name: string;
  type: string;
}
export interface TableInfo {
  name: string;
  columns: Column[];
}
export interface RouteInfo {
  method: string;
  path: string;
  permission: string | null;
}
export interface ModuleInfo extends Info {
  dependsOn: string[];
  permissions: { key: string; label: string }[];
  tables: TableInfo[];
  routes: RouteInfo[];
  /** Whether the live demo mounts it. */
  live: boolean;
}

const root = process.cwd();

/** Tables and columns, read from a module's migration SQL. */
export function parseTables(sql: string): TableInfo[] {
  const tables: TableInfo[] = [];
  for (const m of sql.matchAll(/create table (?:if not exists )?(\w+) \(([\s\S]*?)\n\);/gi)) {
    const columns: Column[] = [];
    for (const raw of m[2]!.split("\n")) {
      const line = raw.trim().replace(/,$/, "");
      if (!line || line.startsWith("--") || /^(unique|primary|foreign|check|constraint)\b/i.test(line)) continue;
      const [name, ...rest] = line.split(/\s+/);
      const type = rest.join(" ").split(/\s+(?:not null|null|default|references|primary|check|unique|generated)\b/i)[0]!;
      columns.push({ name: name!, type });
    }
    tables.push({ name: m[1]!, columns });
  }
  return tables;
}

/** Route groups as the live handler mounts them. Building services does not touch the database. */
function routesByModule() {
  const none = () => Promise.reject(new Error("No database here."));
  const pool: Pool = { query: none, connect: none };
  const byPrefix = new Map(wire(pool).groups.map((g) => [g.prefix, g.routes]));
  return (name: string): RouteInfo[] =>
    (byPrefix.get(name) ?? []).map((r) => ({ method: r.method, path: `/api/erp/${name}${r.path ? `/${r.path}` : ""}`, permission: r.permission }));
}

let cache: ModuleInfo[] | null = null;

export function modules(): ModuleInfo[] {
  if (cache) return cache;
  const routes = routesByModule();
  const list: ModuleInfo[] = INFO.map((info) => {
    const manifest = manifests.find((m) => m.name === info.name);
    if (manifest) {
      return {
        ...info,
        dependsOn: [...(manifest.dependsOn ?? [])],
        permissions: Object.entries(manifest.permissions ?? {}).map(([key, label]) => ({ key, label })),
        tables: manifest.migrations.flatMap((m) => parseTables(m.sql)),
        routes: routes(info.name),
        live: true,
      };
    }
    // Cashflow: its SQL files sit beside the package.
    const dir = join(root, "modules", info.name, "migrations");
    const sql = readdirSync(dir).sort().map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    return {
      ...info,
      dependsOn: ["core"],
      permissions: [
        { key: "cashflow.view", label: "See the cash flow plan" },
        { key: "cashflow.manage", label: "Edit planned and actual entries" },
      ],
      tables: parseTables(sql),
      routes: [],
      live: false,
    };
  });
  cache = list;
  return list;
}

export const moduleNamed = (name: string) => modules().find((m) => m.name === name) ?? null;

/** A module's README as HTML. Links to other modules stay inside the site. */
export function readme(name: string): string {
  const md = readFileSync(join(root, "modules", name, "README.md"), "utf8").replace(/^# .*\n+/, "");
  const html = marked.parse(md, { async: false });
  return html
    .replace(/href="(?:\.\.\/)?modules\/([\w-]+)"/g, 'href="/modules/$1"')
    .replace(/href="\.\.\/([\w-]+)"/g, 'href="/modules/$1"')
    .replace(/href="\.\.\/\.\.\/([\w./-]+)"/g, `href="${GITHUB}/blob/main/$1"`);
}

export const GITHUB = "https://github.com/ARUNRS94/ERP_modules";
