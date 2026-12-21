import { z } from "zod";
import { can, defineTable, invalid, route, today, toDb, zDate, type Ctx, type Db, type ModuleManifest, type Pool, type RequestContext, type RouteGroup } from "@erp/core";

/**
 * A dashboard of figures from any module: open leads, money owed, stock running low. The
 * dashboard reads no other module's tables. The host app hands it tiles, each a small function
 * that asks one module's service for a number, and the dashboard shows the tiles a person may
 * see, in the order they chose, without one broken tile spoiling the rest.
 */
export type TileUnit = "count" | "money" | "percent" | "text";
export type Tone = "good" | "warn" | "bad" | "neutral";

export interface TileValue {
  value: number | string | null;
  unit?: TileUnit;
  /** A line under the figure: "₹42,000 of it overdue". */
  hint?: string | null;
  tone?: Tone;
  /** Where to go for the detail, e.g. "/invoices?status=overdue". */
  link?: string | null;
}

export interface Tile {
  /** Stable key, e.g. "invoicing.receivable". */
  key: string;
  label: string;
  /** What the figure means, for a tooltip or help text. */
  description?: string;
  module?: string;
  /** Only people with this permission see the tile (usually the module's ".view"). */
  permission?: string | null;
  read(ctx: Ctx, range: DashboardRange): Promise<TileValue> | TileValue;
}

export interface DashboardRange {
  from: string | null;
  to: string | null;
  /** The day figures are worked out for: today unless asked otherwise. */
  asOf: string;
}

export interface TileResult extends TileValue {
  key: string;
  label: string;
  description: string | null;
  module: string | null;
  ok: boolean;
  /** Why the figure is missing, when ok is false. */
  error: string | null;
  ms: number;
}

interface Layout {
  workspaceId: string;
  /** "" for the workspace's default; otherwise the person (ctx.actor). */
  owner: string;
  tiles: string[];
  updatedAt: string;
  updatedBy: string | null;
}

const layouts = defineTable<Layout>("dash_layouts", { workspaceId: "text", owner: "text", tiles: "json", updatedAt: "time", updatedBy: "text" });

export const manifest: ModuleManifest = {
  name: "dashboard",
  dependsOn: ["core"],
  permissions: {
    "dashboard.view": "See the dashboard",
    "dashboard.manage": "Choose the tiles everyone starts with",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table dash_layouts (
  workspace_id text not null,
  owner text not null default '',
  tiles jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (workspace_id, owner)
);
`,
    },
  ],
};

export interface DashboardOptions {
  db: Pool | Db;
  tiles: Tile[];
  /** Tiles shown before anyone chooses. Default: every tile, in the order given. */
  defaultTiles?: string[];
  /** A tile slower than this shows as unavailable. Default 5000 ms. */
  timeoutMs?: number;
  /** Read tiles at the same time. Leave off for a single-connection database such as PGlite. */
  parallel?: boolean;
  /** Told about tiles that fail, e.g. logs.logger("dashboard").error. */
  onTileError?(key: string, error: unknown): void;
}

const zKeys = z.array(z.string().trim().min(1).max(80)).max(60, "Choose up to 60 tiles.");

export type Dashboard = ReturnType<typeof createDashboard>;

export function createDashboard(options: DashboardOptions) {
  const db = toDb(options.db);
  const byKey = new Map<string, Tile>();
  for (const t of options.tiles) {
    if (byKey.has(t.key)) throw new Error(`Two dashboard tiles have the key "${t.key}".`);
    byKey.set(t.key, t);
  }
  const defaults = options.defaultTiles ?? options.tiles.map((t) => t.key);
  const timeoutMs = options.timeoutMs ?? 5000;

  const allowed = (ctx: Ctx, t: Tile) => {
    const permissions = (ctx as Partial<RequestContext>).permissions;
    return !t.permission || permissions === undefined || can(permissions, t.permission);
  };
  const owner = (ctx: Ctx) => ctx.actor ?? "";
  const known = (keys: string[]) => {
    const unknown = keys.filter((k) => !byKey.has(k));
    if (unknown.length) throw invalid(`There is no tile called ${unknown.join(", ")}.`, "tiles");
    return [...new Set(keys)];
  };

  async function chosen(ctx: Ctx): Promise<{ keys: string[]; source: "mine" | "workspace" | "built-in" }> {
    const rows = await layouts.find(db, { workspaceId: ctx.workspaceId }, {});
    const mine = ctx.actor ? rows.find((r) => r.owner === ctx.actor) : undefined;
    const shared = rows.find((r) => r.owner === "");
    const pick = mine ? { keys: mine.tiles, source: "mine" as const } : shared ? { keys: shared.tiles, source: "workspace" as const } : { keys: defaults, source: "built-in" as const };
    // Tiles removed from the app since the layout was saved are skipped.
    return { ...pick, keys: pick.keys.filter((k) => byKey.has(k)) };
  }

  async function readTile(ctx: Ctx, t: Tile, range: DashboardRange): Promise<TileResult> {
    const started = Date.now();
    const base = { key: t.key, label: t.label, description: t.description ?? null, module: t.module ?? null };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([
        Promise.resolve().then(() => t.read(ctx, range)),
        new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), timeoutMs))),
      ]);
      return { ...base, unit: "count", tone: "neutral", hint: null, link: null, ...value, ok: true, error: null, ms: Date.now() - started };
    } catch (error) {
      options.onTileError?.(t.key, error);
      const slow = error instanceof Error && error.message === "timed out";
      return { ...base, value: null, unit: "text", hint: null, tone: "neutral", link: null, ok: false, error: slow ? "This figure took too long. Try again." : "This figure couldn't be worked out right now.", ms: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    /** Every tile this person may add, with whether it is on their dashboard. */
    async available(ctx: Ctx) {
      const { keys } = await chosen(ctx);
      return options.tiles.filter((t) => allowed(ctx, t)).map((t) => ({ key: t.key, label: t.label, description: t.description ?? null, module: t.module ?? null, shown: keys.includes(t.key) }));
    },

    /** The person's tiles with their figures. A tile that fails shows why; the rest still load. */
    async view(ctx: Ctx, input: { from?: string; to?: string; asOf?: string } = {}) {
      const d = z.object({ from: zDate.optional(), to: zDate.optional(), asOf: zDate.optional() }).parse(input);
      if (d.from && d.to && d.from > d.to) throw invalid("The start date is after the end date.", "from");
      const range: DashboardRange = { from: d.from ?? null, to: d.to ?? null, asOf: d.asOf ?? today(ctx) };
      const { keys, source } = await chosen(ctx);
      const tiles = keys.map((k) => byKey.get(k)!).filter((t) => allowed(ctx, t));
      const results: TileResult[] = [];
      if (options.parallel) results.push(...(await Promise.all(tiles.map((t) => readTile(ctx, t, range)))));
      else for (const t of tiles) results.push(await readTile(ctx, t, range));
      return { range, layout: source, tiles: results };
    },

    /** One tile's figure, e.g. to refresh it alone. */
    async tile(ctx: Ctx, key: string, input: { from?: string; to?: string; asOf?: string } = {}) {
      const t = byKey.get(key);
      if (!t || !allowed(ctx, t)) throw invalid(`There is no tile called ${key}.`);
      const d = z.object({ from: zDate.optional(), to: zDate.optional(), asOf: zDate.optional() }).parse(input);
      return readTile(ctx, t, { from: d.from ?? null, to: d.to ?? null, asOf: d.asOf ?? today(ctx) });
    },

    /** Saves the person's own choice and order of tiles. */
    async saveLayout(ctx: Ctx, tiles: string[]) {
      if (!ctx.actor) throw invalid("Sign in to save your own dashboard.");
      const keys = known(zKeys.parse(tiles));
      await db.query(
        `insert into dash_layouts (workspace_id, owner, tiles, updated_by) values ($1, $2, $3::jsonb, $4)
         on conflict (workspace_id, owner) do update set tiles = excluded.tiles, updated_at = now(), updated_by = excluded.updated_by`,
        [ctx.workspaceId, owner(ctx), JSON.stringify(keys), ctx.actor],
      );
      return { tiles: keys, layout: "mine" as const };
    },

    /** Sets the tiles everyone starts with, until they choose their own. */
    async saveDefault(ctx: Ctx, tiles: string[]) {
      const keys = known(zKeys.parse(tiles));
      await db.query(
        `insert into dash_layouts (workspace_id, owner, tiles, updated_by) values ($1, '', $2::jsonb, $3)
         on conflict (workspace_id, owner) do update set tiles = excluded.tiles, updated_at = now(), updated_by = excluded.updated_by`,
        [ctx.workspaceId, JSON.stringify(keys), ctx.actor ?? null],
      );
      return { tiles: keys, layout: "workspace" as const };
    },

    /** Goes back to the workspace's default tiles. */
    async resetLayout(ctx: Ctx) {
      if (ctx.actor) await layouts.remove(db, { workspaceId: ctx.workspaceId, owner: ctx.actor });
      return chosen(ctx).then(({ keys, source }) => ({ tiles: keys, layout: source }));
    },
  };
}

export function dashboardRoutes(service: Dashboard): RouteGroup {
  const keys = (body: unknown) => z.object({ tiles: z.array(z.string()) }).parse(body).tiles;
  return {
    prefix: "dashboard",
    routes: [
      route.get("", "dashboard.view", (ctx, { query }) => service.view(ctx, query)),
      route.get("tiles", "dashboard.view", (ctx) => service.available(ctx)),
      route.get("tiles/:key", "dashboard.view", (ctx, { params, query }) => service.tile(ctx, params.key!, query)),
      route.put("layout", "dashboard.view", (ctx, { body }) => service.saveLayout(ctx, keys(body))),
      route.del("layout", "dashboard.view", (ctx) => service.resetLayout(ctx)),
      route.put("layout/default", "dashboard.manage", (ctx, { body }) => service.saveDefault(ctx, keys(body))),
    ],
  };
}
