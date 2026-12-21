import { z, ZodError } from "zod";
import { can, ErpError, defineTable, fromPgError, invalid, notFound, route, toDb, forbidden, type Ctx, type Db, type ModuleManifest, type Pool, type Queryable, type RequestContext, type RouteGroup } from "@erp/core";

/**
 * Spreadsheet import and export, from Freshmakers' master-data screens. The host app registers
 * targets (customers, items, vendors…), each with its columns and a function that saves one row
 * through the owning module, so every rule that module has still applies.
 *
 * An import is checked by really saving every row inside a transaction: a dry run then rolls back
 * and lists each problem by row and column; a real run saves everything or, if any row fails,
 * nothing.
 */
export type FieldType = "text" | "number" | "int" | "date" | "bool" | "choice" | "email";

export interface Field {
  key: string;
  label: string;
  type?: FieldType;
  required?: boolean;
  options?: string[];
  /** Shown in the template's example row. */
  example?: string;
  note?: string;
}

export interface Target {
  key: string;
  label: string;
  fields: Field[];
  /** Needed to import, e.g. "customers.manage". */
  permission?: string;
  /** Needed to export. Default: the module's ".view" if permission is "x.manage". */
  exportPermission?: string;
  /** Saves one row, inside the import's transaction (use service.withTx(q)). */
  create(q: Queryable, ctx: Ctx, row: Record<string, unknown>): Promise<unknown>;
  /** The rows to export, keyed like the fields. Leave out if the target is import-only. */
  rows?(ctx: Ctx): Promise<Record<string, unknown>[]>;
}

export interface ImportRun {
  id: number;
  workspaceId: string;
  target: string;
  fileName: string | null;
  rows: number;
  saved: number;
  failed: number;
  errors: RowError[];
  by: string | null;
  at: string;
}

export interface RowError {
  /** The row number as a spreadsheet shows it (the heading is row 1). */
  line: number;
  column: string | null;
  message: string;
}

const runs = defineTable<ImportRun>("io_imports", { id: "int", workspaceId: "text", target: "text", fileName: "text", rows: "int", saved: "int", failed: "int", errors: "json", by: "text", at: "time" });

export const manifest: ModuleManifest = {
  name: "import-export",
  dependsOn: ["core"],
  permissions: {
    "import-export.import": "Import spreadsheets (also needs the target's own permission)",
    "import-export.export": "Export lists as spreadsheets (also needs the target's view permission)",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
-- Imports that were saved, with any problems, so "who loaded these 400 items?" has an answer.
create table io_imports (
  id bigint generated always as identity primary key,
  workspace_id text not null,
  target text not null,
  file_name text,
  rows int not null,
  saved int not null,
  failed int not null,
  errors jsonb not null default '[]'::jsonb,
  by text,
  at timestamptz not null default now()
);
create index io_imports_recent_idx on io_imports (workspace_id, id desc);
`,
    },
  ],
};

/* CSV, as spreadsheet apps write it (RFC 4180), from Freshmakers. */

export interface CsvRow {
  line: number;
  cells: string[];
}

/** Parses CSV text. Comma, semicolon or tab is detected from the first line; blank rows and rows starting with # are dropped. */
export function parseCsv(input: string): CsvRow[] {
  const text = input.replace(/^\uFEFF/, "");
  if (text.includes("\uFFFD")) throw invalid('This file isn\'t UTF-8. In Excel use Save As → "CSV UTF-8 (Comma delimited)" and try again.');
  const first = text.slice(0, Math.max(0, text.search(/\r?\n|$/)));
  const delimiter = [",", ";", "\t"].reduce((best, d) => (first.split(d).length > first.split(best).length ? d : best), ",");
  const records: string[][] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      cells.push(cell);
      records.push(cells);
      cells = [];
      cell = "";
    } else cell += ch;
  }
  if (quoted) throw invalid('The file has a quote (") that is never closed. Check it and try again.');
  if (cell !== "" || cells.length) {
    cells.push(cell);
    records.push(cells);
  }
  return records.map((c, i) => ({ line: i + 1, cells: c })).filter((r) => r.cells.some((c) => c.trim() !== "") && !r.cells[0]!.trim().startsWith("#"));
}

/** Stops spreadsheet apps running exported text as a formula; parseCell takes the guard off on re-import. */
export const guardFormula = (s: string) => (/^[=@]|^[+-](?![\d\s.-]*$)/.test(s) ? `'${s}` : s);

const csvCell = (v: unknown) => {
  const s = guardFormula(v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => `\uFEFF${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Reads DD-MM-YYYY, DD/MM/YY, 5 Mar 2026 or YYYY-MM-DD. */
export function parseDate(s: string): string | undefined {
  let y: number, m: number, d: number;
  let p: RegExpMatchArray | null;
  if ((p = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [y, m, d] = [+p[1]!, +p[2]!, +p[3]!];
  else if ((p = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/))) [d, m, y] = [+p[1]!, +p[2]!, +p[3]!];
  else if ((p = s.match(/^(\d{1,2})[-/ ]([a-z]{3,9})[-/ ](\d{4}|\d{2})$/i))) [d, m, y] = [+p[1]!, MONTHS.indexOf(p[2]!.slice(0, 3).toLowerCase()) + 1, +p[3]!];
  else return undefined;
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return t.toISOString().slice(0, 10);
}

/** Converts one non-blank cell to its field's type, or says what is wrong with it. */
export function parseCell(f: Field, raw: string): { value: unknown } | { error: string } {
  switch (f.type ?? "text") {
    case "int":
    case "number": {
      const n = Number(raw.replace(/[₹,\s]/g, ""));
      if (!Number.isFinite(n)) return { error: `“${raw}” isn't a number` };
      if (f.type === "int" && !Number.isInteger(n)) return { error: `“${raw}” must be a whole number` };
      return { value: n };
    }
    case "date": {
      const value = parseDate(raw);
      return value ? { value } : { error: `“${raw}” isn't a date (use DD-MM-YYYY)` };
    }
    case "bool": {
      const v = raw.toLowerCase();
      if (["yes", "y", "true", "1", "active"].includes(v)) return { value: true };
      if (["no", "n", "false", "0", "inactive"].includes(v)) return { value: false };
      return { error: `“${raw}” must be Yes or No` };
    }
    case "choice": {
      const hit = f.options?.find((o) => o.toLowerCase() === raw.toLowerCase());
      return hit ? { value: hit } : { error: `“${raw}” must be one of ${f.options?.join(", ")}` };
    }
    case "email":
      return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw) ? { value: raw.toLowerCase() } : { error: `“${raw}” isn't an email` };
    default:
      if (/^\d(\.\d+)?E\+\d+$/i.test(raw)) return { error: `“${raw}” was turned into scientific notation by Excel. Format the column as Text and type it again` };
      return { value: raw.replace(/^'(?=[=@+-])/, "") };
  }
}

/** What a row's error says, for a person: the module's own message where there is one. */
function explain(error: unknown, fields: Field[]): { column: string | null; message: string } {
  if (error instanceof ZodError) {
    const issue = error.issues[0]!;
    const key = String(issue.path[0] ?? "");
    return { column: fields.find((f) => f.key === key)?.label ?? null, message: issue.message };
  }
  if (error instanceof ErpError) return { column: fields.find((f) => f.key === error.field)?.label ?? null, message: error.message };
  const pg = fromPgError(error);
  if (pg) return { column: null, message: pg.message };
  return { column: null, message: "This row couldn't be saved." };
}

const ROLLBACK = Symbol("rollback");

export interface ImportOptions {
  db: Pool | Db;
  targets: Target[];
  /** Most rows in one file. Default 2000. */
  maxRows?: number;
}

export type ImportExport = ReturnType<typeof createImportExport>;

export function createImportExport(options: ImportOptions) {
  const db = toDb(options.db);
  const maxRows = options.maxRows ?? 2000;
  const byKey = new Map(options.targets.map((t) => [t.key, t]));
  const allowed = (ctx: Ctx, permission?: string) => {
    const p = (ctx as Partial<RequestContext>).permissions;
    return !permission || p === undefined || can(p, permission);
  };
  const viewOf = (t: Target) => t.exportPermission ?? t.permission?.replace(/\.[a-z-]+$/, ".view");
  const target = (ctx: Ctx, key: string, mode: "import" | "export") => {
    const t = byKey.get(key);
    if (!t) throw notFound(`Import target ${key}`);
    if (!allowed(ctx, mode === "import" ? t.permission : viewOf(t))) throw forbidden(`You don't have permission to ${mode} ${t.label.toLowerCase()}.`);
    if (mode === "export" && !t.rows) throw invalid(`${t.label} can be imported but not exported.`);
    return t;
  };

  /** Matches the file's headings to fields by label or key, in any letter case. */
  function columns(t: Target, heading: string[]) {
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s*\*$/, "");
    const map = heading.map((h) => t.fields.find((f) => norm(f.label) === norm(h) || f.key.toLowerCase() === norm(h)) ?? null);
    const unknown = heading.filter((h, i) => h.trim() && !map[i]);
    if (unknown.length) throw invalid(`These columns aren't part of ${t.label.toLowerCase()}: ${unknown.join(", ")}. Download the template to see the columns.`);
    const missing = t.fields.filter((f) => f.required && !map.includes(f));
    if (missing.length) throw invalid(`The file needs these columns: ${missing.map((f) => f.label).join(", ")}.`);
    return map;
  }

  return {
    /** What can be imported and exported by this person. */
    targets(ctx: Ctx) {
      return options.targets
        .filter((t) => allowed(ctx, t.permission) || (t.rows && allowed(ctx, viewOf(t))))
        .map((t) => ({ key: t.key, label: t.label, canImport: allowed(ctx, t.permission), canExport: !!t.rows && allowed(ctx, viewOf(t)), fields: t.fields }));
    },

    /** A CSV to fill in: the headings (required ones marked *), a # row describing each column, and an example row. */
    template(ctx: Ctx, key: string) {
      const t = target(ctx, key, "import");
      const describe = (f: Field) =>
        `# ${f.required ? "Required" : "Optional"}${f.type === "date" ? ": DD-MM-YYYY" : f.type === "bool" ? ": Yes / No" : f.type === "choice" ? `: ${f.options?.join(" / ")}` : f.type === "int" ? ": whole number" : f.type === "number" ? ": number" : ""}${f.note ? `. ${f.note}` : ""}`;
      // The # row is skipped on import, so the filled-in template imports as it is.
      return toCsv([t.fields.map((f) => `${f.label}${f.required ? " *" : ""}`), t.fields.map(describe), t.fields.map((f) => f.example ?? "")]);
    },

    /**
     * Checks (dryRun, the default) or saves a CSV. Every row is really saved inside one transaction,
     * so the owning module's rules all apply; a dry run, or any failing row, rolls everything back.
     */
    async import(ctx: Ctx, key: string, input: { csv: string; fileName?: string | null; dryRun?: boolean }) {
      const t = target(ctx, key, "import");
      const d = z.object({ csv: z.string().min(1, "Choose a file.").max(5_000_000, "The file is too large; split it into parts."), fileName: z.string().max(200).nullish(), dryRun: z.boolean().default(true) }).parse(input);
      const [head, ...body] = parseCsv(d.csv);
      if (!head) throw invalid("The file is empty.");
      if (!body.length) throw invalid("The file has headings but no rows.");
      if (body.length > maxRows) throw invalid(`The file has ${body.length} rows. Import up to ${maxRows} at a time.`);
      const map = columns(t, head.cells);
      const errors: RowError[] = [];
      let saved = 0;
      const result = await db
        .tx(async (q) => {
          for (const r of body) {
            const row: Record<string, unknown> = {};
            let bad = false;
            for (const [i, f] of map.entries()) {
              if (!f) continue;
              const raw = (r.cells[i] ?? "").trim();
              if (!raw) {
                if (f.required) {
                  errors.push({ line: r.line, column: f.label, message: `${f.label} is required` });
                  bad = true;
                }
                continue;
              }
              const parsed = parseCell(f, raw);
              if ("error" in parsed) {
                errors.push({ line: r.line, column: f.label, message: parsed.error });
                bad = true;
              } else row[f.key] = parsed.value;
            }
            if (bad) continue;
            // A failed statement spoils a Postgres transaction, so each row gets a savepoint.
            await q.query("savepoint io_row");
            try {
              await t.create(q, ctx, row);
              await q.query("release savepoint io_row");
              saved++;
            } catch (error) {
              await q.query("rollback to savepoint io_row");
              errors.push({ line: r.line, ...explain(error, t.fields) });
            }
          }
          if (d.dryRun || errors.length) throw ROLLBACK;
          return runs.insert(q, { workspaceId: ctx.workspaceId, target: t.key, fileName: d.fileName ?? null, rows: body.length, saved, failed: 0, errors: [], by: ctx.actor ?? null });
        })
        .catch((e) => {
          if (e === ROLLBACK) return null;
          throw e;
        });
      return {
        target: t.key,
        rows: body.length,
        ok: errors.length === 0,
        /** Whether anything was saved: only a real run with no problems saves. */
        applied: !!result,
        wouldSave: d.dryRun ? saved : undefined,
        saved: result ? saved : 0,
        errors: errors.slice(0, 500),
        message: errors.length
          ? `${errors.length} problem${errors.length === 1 ? "" : "s"} found. Nothing was saved: fix ${errors.length === 1 ? "it" : "them"} in the file and try again.`
          : result
            ? `Saved ${saved} ${t.label.toLowerCase()}.`
            : `All ${body.length} rows look right. Import again to save them.`,
      };
    },

    /** The target's rows as CSV, with the same headings the template uses. */
    async export(ctx: Ctx, key: string) {
      const t = target(ctx, key, "export");
      const rows = await t.rows!(ctx);
      return { fileName: `${t.key}-${new Date().toISOString().slice(0, 10)}.csv`, rows: rows.length, csv: toCsv([t.fields.map((f) => f.label), ...rows.map((r) => t.fields.map((f) => (f.type === "bool" ? (r[f.key] ? "Yes" : "No") : r[f.key])))]) };
    },

    /** Imports that were saved, newest first. */
    history: (ctx: Ctx) => runs.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "id desc", limit: 100 }),
  };
}

export function importExportRoutes(service: ImportExport): RouteGroup {
  const csvResponse = (fileName: string, csv: string) =>
    new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${fileName.replace(/[^\w.-]/g, "_")}"`, "cache-control": "private, no-store" } });
  return {
    prefix: "import-export",
    routes: [
      route.get("", null, (ctx) => service.targets(ctx)),
      route.get("history", "import-export.import", (ctx) => service.history(ctx)),
      route.get(":target/template", "import-export.import", (ctx, { params }) => csvResponse(`${params.target}-template.csv`, service.template(ctx, params.target!))),
      route.post(":target/import", "import-export.import", (ctx, { params, body }) => service.import(ctx, params.target!, body as { csv: string })),
      route.get(":target/export", "import-export.export", async (ctx, { params }) => {
        const r = await service.export(ctx, params.target!);
        return csvResponse(r.fileName, r.csv);
      }),
    ],
  };
}
