import { z } from "zod";
import { audit, defineTable, invalid, notFound, route, toDb, type Ctx, type Db, type ModuleManifest, type Pool, type Queryable, type RouteGroup } from "@erp/core";

/**
 * Settings, declared once by the app: the company's name, GSTIN and state, the currency and
 * financial year, and each person's own choices such as page size. Every setting has a type and
 * a default, so screens can be drawn from the list and a wrong value is refused with a reason.
 * Only changed values are stored; changing one is written to the audit log.
 */
export type SettingType =
  | { type: "text"; max?: number; /** A regular expression the value must match (blank is always allowed). */ pattern?: string; patternHint?: string }
  | { type: "email" }
  | { type: "number"; min?: number; max?: number; integer?: boolean }
  | { type: "choice"; choices: { value: string; label: string }[] }
  | { type: "bool" };

export type SettingDef = SettingType & {
  key: string;
  label: string;
  help?: string;
  /** Heading the setting sits under on a settings screen. */
  group: string;
  /** "workspace": one value for the company. "person": each person's own. */
  scope: "workspace" | "person";
  default: string | number | boolean;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Settings most ERP apps need. Pass your own list (or add to this one) to createSettings. */
export const COMMON_SETTINGS: SettingDef[] = [
  { key: "company.name", label: "Company name", group: "Company", scope: "workspace", type: "text", max: 120, default: "" },
  {
    key: "company.gstin",
    label: "GSTIN",
    help: "15 characters, printed on invoices and purchase orders.",
    group: "Company",
    scope: "workspace",
    type: "text",
    pattern: "^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$",
    patternHint: "Use a 15-character GSTIN such as 33AABCM1234F1Z5.",
    default: "",
  },
  { key: "company.state", label: "State", help: "Decides CGST + SGST (same state) or IGST (other states).", group: "Company", scope: "workspace", type: "text", max: 60, default: "Tamil Nadu" },
  { key: "company.address", label: "Address", group: "Company", scope: "workspace", type: "text", max: 300, default: "" },
  { key: "company.phone", label: "Phone", group: "Company", scope: "workspace", type: "text", max: 20, pattern: "^[0-9+ -]{6,20}$", patternHint: "Use digits, spaces, + or -.", default: "" },
  { key: "company.email", label: "Email", group: "Company", scope: "workspace", type: "email", default: "" },
  {
    key: "money.currency",
    label: "Currency",
    group: "Money",
    scope: "workspace",
    type: "choice",
    choices: [
      { value: "INR", label: "Indian rupee (₹)" },
      { value: "USD", label: "US dollar ($)" },
      { value: "EUR", label: "Euro (€)" },
      { value: "GBP", label: "Pound sterling (£)" },
      { value: "AED", label: "UAE dirham (AED)" },
    ],
    default: "INR",
  },
  {
    key: "money.yearStarts",
    label: "Financial year starts in",
    help: "Document numbers with {fy} restart then.",
    group: "Money",
    scope: "workspace",
    type: "choice",
    choices: MONTHS.map((m, i) => ({ value: String(i + 1), label: m })),
    default: "4",
  },
  { key: "locale.timeZone", label: "Time zone", help: "Decides what “today” is.", group: "Region", scope: "workspace", type: "text", max: 60, default: "Asia/Kolkata" },
  {
    key: "locale.dateFormat",
    label: "Date format",
    group: "Region",
    scope: "workspace",
    type: "choice",
    choices: [
      { value: "DD/MM/YYYY", label: "31/12/2026" },
      { value: "DD MMM YYYY", label: "31 Dec 2026" },
      { value: "YYYY-MM-DD", label: "2026-12-31" },
      { value: "MM/DD/YYYY", label: "12/31/2026" },
    ],
    default: "DD/MM/YYYY",
  },
  { key: "documents.footer", label: "Footer on documents", help: "Bank details or terms, printed at the bottom.", group: "Documents", scope: "workspace", type: "text", max: 500, default: "" },
  {
    key: "person.theme",
    label: "Colours",
    group: "Display",
    scope: "person",
    type: "choice",
    choices: [
      { value: "system", label: "Same as my device" },
      { value: "light", label: "Light" },
      { value: "dark", label: "Dark" },
    ],
    default: "system",
  },
  { key: "person.pageSize", label: "Rows per page", group: "Display", scope: "person", type: "number", min: 10, max: 200, integer: true, default: 25 },
  { key: "person.emailMe", label: "Email me about approvals waiting for me", group: "Notifications", scope: "person", type: "bool", default: true },
];

interface StoredValue {
  workspaceId: string;
  owner: string;
  key: string;
  value: unknown;
  updatedAt: string;
  updatedBy: string | null;
}

const values = defineTable<StoredValue>("set_values", { workspaceId: "text", owner: "text", key: "text", value: "json", updatedAt: "time", updatedBy: "text" });
// Values can be bare strings or numbers, which some drivers hand back already parsed: read them as text.
const SELECT = `select v.workspace_id as "workspaceId", v.owner, v.key, v.value::text as "value", v.updated_at as "updatedAt", v.updated_by as "updatedBy" from set_values v`;
const read = (r: any): StoredValue => ({ ...r, value: JSON.parse(r.value), updatedAt: new Date(r.updatedAt).toISOString() });

export const manifest: ModuleManifest = {
  name: "settings",
  dependsOn: ["core"],
  permissions: {
    "settings.manage": "Change the company's settings",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
-- Only values that differ from the app's defaults. owner is '' for the company's own settings.
create table set_values (
  workspace_id text not null,
  owner text not null default '',
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (workspace_id, owner, key)
);
`,
    },
  ],
};

/** The zod schema a setting's values must pass. */
export function schemaFor(def: SettingDef): z.ZodType {
  switch (def.type) {
    case "text": {
      let s = z.string(`${def.label}: enter text.`).trim().max(def.max ?? 500, `${def.label}: use ${def.max ?? 500} characters or fewer.`);
      if (def.pattern) {
        const re = new RegExp(def.pattern);
        s = s.refine((v) => v === "" || re.test(v), def.patternHint ?? `${def.label} isn't in the right format.`) as unknown as typeof s;
      }
      if (def.key === "locale.timeZone") s = s.refine((v) => validZone(v), "Use a time zone such as Asia/Kolkata.") as unknown as typeof s;
      return s;
    }
    case "email":
      return z.string().trim().max(160).refine((v) => v === "" || z.email().safeParse(v).success, `${def.label}: enter a valid email.`);
    case "number": {
      let n = z.number(`${def.label}: enter a number.`).finite();
      if (def.min !== undefined) n = n.min(def.min, `${def.label}: use ${def.min} or more.`);
      if (def.max !== undefined) n = n.max(def.max, `${def.label}: use ${def.max} or less.`);
      return def.integer ? n.int(`${def.label}: use a whole number.`) : n;
    }
    case "choice":
      return z.string().refine((v) => def.choices.some((c) => c.value === v), `${def.label}: choose one of ${def.choices.map((c) => c.label).join(", ")}.`);
    case "bool":
      return z.boolean(`${def.label}: use true or false.`);
  }
}

const validZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

export interface SettingView {
  key: string;
  label: string;
  help: string | null;
  group: string;
  scope: "workspace" | "person";
  type: SettingDef["type"];
  choices: { value: string; label: string }[] | null;
  min: number | null;
  max: number | null;
  value: unknown;
  default: unknown;
  /** Whether it differs from the default. */
  changed: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export type Settings = ReturnType<typeof createSettings>;

export function createSettings(options: { db: Pool | Db; definitions?: SettingDef[] }) {
  const db = toDb(options.db);
  const defs = options.definitions ?? COMMON_SETTINGS;
  const byKey = new Map<string, SettingDef>();
  for (const d of defs) {
    if (byKey.has(d.key)) throw new Error(`Two settings have the key "${d.key}".`);
    if (!schemaFor(d).safeParse(d.default).success) throw new Error(`The default for "${d.key}" isn't a valid value for it.`);
    byKey.set(d.key, d);
  }
  const ownerOf = (ctx: Ctx, scope: SettingDef["scope"]) => {
    if (scope === "workspace") return "";
    if (!ctx.actor) throw invalid("Sign in to keep your own settings.");
    return ctx.actor;
  };

  async function stored(q: Queryable, ctx: Ctx) {
    const { rows } = await q.query(`${SELECT} where v.workspace_id = $1 and (v.owner = '' or v.owner = $2)`, [ctx.workspaceId, ctx.actor ?? ""]);
    const map = new Map<string, StoredValue>();
    for (const r of rows.map(read)) {
      const def = byKey.get(r.key);
      // Skip values of settings the app no longer has, and of the wrong scope.
      if (def && (def.scope === "workspace") === (r.owner === "")) map.set(r.key, r);
    }
    return map;
  }

  const view = (def: SettingDef, s: StoredValue | undefined): SettingView => ({
    key: def.key,
    label: def.label,
    help: def.help ?? null,
    group: def.group,
    scope: def.scope,
    type: def.type,
    choices: def.type === "choice" ? def.choices : null,
    min: def.type === "number" ? (def.min ?? null) : null,
    max: def.type === "number" ? (def.max ?? null) : def.type === "text" ? (def.max ?? 500) : null,
    value: s ? s.value : def.default,
    default: def.default,
    changed: !!s,
    updatedAt: s?.updatedAt ?? null,
    updatedBy: s?.updatedBy ?? null,
  });

  async function save(ctx: Ctx, scope: SettingDef["scope"], input: Record<string, unknown>) {
    const raw = z.record(z.string(), z.unknown(), "Send the settings as { key: value }.").parse(input);
    const entries = Object.entries(raw);
    if (!entries.length) throw invalid("Choose a setting to change.");
    const parsed: [SettingDef, unknown][] = entries.map(([key, value]) => {
      const def = byKey.get(key);
      if (!def) throw invalid(`There is no setting called ${key}.`, key);
      if (def.scope !== scope) throw invalid(scope === "workspace" ? `${def.label} is a personal setting: change it under your own settings.` : `${def.label} is a company setting.`, key);
      const r = schemaFor(def).safeParse(value);
      if (!r.success) throw invalid(r.error.issues[0]!.message, key);
      return [def, r.data];
    });
    const owner = ownerOf(ctx, scope);
    return db.tx(async (q) => {
      const before = await stored(q, ctx);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const [def, value] of parsed) {
        const from = before.get(def.key)?.value ?? def.default;
        if (JSON.stringify(from) === JSON.stringify(value)) continue;
        changes[def.key] = { from, to: value };
        if (JSON.stringify(value) === JSON.stringify(def.default)) await values.remove(q, { workspaceId: ctx.workspaceId, owner, key: def.key });
        else
          await q.query(
            `insert into set_values (workspace_id, owner, key, value, updated_by) values ($1, $2, $3, $4::jsonb, $5)
             on conflict (workspace_id, owner, key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
            [ctx.workspaceId, owner, def.key, JSON.stringify(value), ctx.actor ?? null],
          );
      }
      if (Object.keys(changes).length && scope === "workspace") {
        await audit(q, ctx, { module: "settings", entity: "settings", entityId: "company", ref: "Company settings", action: "update", details: { changes } });
      }
      const after = await stored(q, ctx);
      return { changed: Object.keys(changes), settings: defs.filter((d) => d.scope === scope).map((d) => view(d, after.get(d.key))) };
    });
  }

  return {
    /** Every setting with its current value, grouped by scope, for a settings screen. */
    async list(ctx: Ctx) {
      const s = await stored(db, ctx);
      return {
        company: defs.filter((d) => d.scope === "workspace").map((d) => view(d, s.get(d.key))),
        mine: ctx.actor ? defs.filter((d) => d.scope === "person").map((d) => view(d, s.get(d.key))) : [],
      };
    },

    /** Current values as { key: value }, company and personal together, for code to read. */
    async values(ctx: Ctx): Promise<Record<string, unknown>> {
      const s = await stored(db, ctx);
      return Object.fromEntries(defs.filter((d) => d.scope === "workspace" || ctx.actor).map((d) => [d.key, s.get(d.key)?.value ?? d.default]));
    },

    async get<T = unknown>(ctx: Ctx, key: string): Promise<T> {
      const def = byKey.get(key);
      if (!def) throw notFound(`Setting ${key}`);
      const owner = def.scope === "workspace" ? "" : (ctx.actor ?? null);
      if (owner === null) return def.default as T;
      const { rows } = await db.query(`${SELECT} where v.workspace_id = $1 and v.owner = $2 and v.key = $3`, [ctx.workspaceId, owner, key]);
      return (rows[0] ? read(rows[0]).value : def.default) as T;
    },

    /** Changes company settings. Setting a value back to its default stores nothing. */
    set: (ctx: Ctx, input: Record<string, unknown>) => save(ctx, "workspace", input),

    /** Changes the signed-in person's own settings. */
    setMine: (ctx: Ctx, input: Record<string, unknown>) => save(ctx, "person", input),

    /** Puts a company setting back to its default. */
    async reset(ctx: Ctx, key: string) {
      const def = byKey.get(key);
      if (!def || def.scope !== "workspace") throw notFound(`Company setting ${key}`);
      return save(ctx, "workspace", { [key]: def.default });
    },

    definitions: () => defs,
  };
}

export function settingRoutes(service: Settings): RouteGroup {
  const body = (b: unknown) => z.record(z.string(), z.unknown(), "Send the settings as { key: value }.").parse(b);
  return {
    prefix: "settings",
    routes: [
      // Anyone signed in may read the company's settings (to print its name and GSTIN) and their own.
      route.get("", null, (ctx) => service.list(ctx)),
      route.get("values", null, (ctx) => service.values(ctx)),
      route.put("", "settings.manage", (ctx, { body: b }) => service.set(ctx, body(b))),
      route.put("mine", null, (ctx, { body: b }) => service.setMine(ctx, body(b))),
      route.del(":key", "settings.manage", (ctx, { params }) => service.reset(ctx, params.key!)),
    ],
  };
}
