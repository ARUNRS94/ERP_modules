import { z } from "zod";
import {
  audit,
  conflict,
  defineTable,
  EPSILON,
  inTransaction,
  invalid,
  notFound,
  round2,
  round3,
  round4,
  route,
  sum,
  today,
  toDb,
  zDate,
  zMoney,
  zName,
  zOptRef,
  zOptText,
  zQty,
  zRef,
  zText,
  type Ctx,
  type Db,
  type ItemDirectory,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StockMove,
  type StockPort,
} from "@erp/core";

export interface Location {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  /** warehouse, store, site, production… (free text). */
  kind: string;
  isDefault: boolean;
  active: boolean;
  createdAt: string;
}

export interface StockRow {
  workspaceId: string;
  itemId: string;
  locationId: string;
  quantity: number;
  /** Moving average cost of one unit. */
  avgCost: number;
  value: number;
  /** Warn when quantity falls to or below this. */
  reorderLevel: number;
  updatedAt: string;
}

export type MovementKind = "opening" | "receipt" | "issue" | "adjustment" | "transfer_in" | "transfer_out" | "count";

export interface Movement {
  id: string;
  workspaceId: string;
  movedOn: string;
  itemId: string;
  locationId: string;
  kind: MovementKind;
  /** Positive in, negative out. */
  quantity: number;
  unitCost: number;
  /** Positive in, negative out. */
  value: number;
  balanceQty: number;
  balanceValue: number;
  refType: string | null;
  refId: string | null;
  refNo: string | null;
  reason: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface StockCount {
  id: string;
  workspaceId: string;
  locationId: string;
  countedOn: string;
  note: string | null;
  lines: Array<{ itemId: string; systemQty: number; countedQty: number; difference: number; value: number }>;
  createdAt: string;
  createdBy: string | null;
}

const locations = defineTable<Location>("in_locations", {
  id: "text",
  workspaceId: "text",
  code: "text",
  name: "text",
  kind: "text",
  isDefault: "bool",
  active: "bool",
  createdAt: "time",
});

const stock = defineTable<StockRow>("in_stock", {
  workspaceId: "text",
  itemId: "text",
  locationId: "text",
  quantity: "num",
  avgCost: "num",
  value: "num",
  reorderLevel: "num",
  updatedAt: "time",
});

const movements = defineTable<Movement>("in_movements", {
  id: "text",
  workspaceId: "text",
  movedOn: "date",
  itemId: "text",
  locationId: "text",
  kind: "text",
  quantity: "num",
  unitCost: "num",
  value: "num",
  balanceQty: "num",
  balanceValue: "num",
  refType: "text",
  refId: "text",
  refNo: "text",
  reason: "text",
  createdAt: "time",
  createdBy: "text",
});

const counts = defineTable<StockCount>("in_counts", {
  id: "text",
  workspaceId: "text",
  locationId: "text",
  countedOn: "date",
  note: "text",
  lines: "json",
  createdAt: "time",
  createdBy: "text",
});

export const manifest: ModuleManifest = {
  name: "inventory",
  dependsOn: ["core"],
  permissions: {
    "inventory.view": "See stock and movements",
    "inventory.move": "Receive, issue and transfer stock",
    "inventory.adjust": "Adjust stock and post counts",
    "inventory.settings": "Manage locations and reorder levels",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table in_locations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  name text not null,
  kind text not null default 'warehouse',
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index in_locations_code_uq on in_locations (workspace_id, lower(code));
create unique index in_locations_default_uq on in_locations (workspace_id) where is_default;

-- One row per item and location: the running quantity and moving-average value.
create table in_stock (
  workspace_id text not null,
  item_id text not null,
  location_id uuid not null references in_locations(id),
  quantity numeric(14,3) not null default 0,
  avg_cost numeric(14,4) not null default 0,
  value numeric(14,2) not null default 0,
  reorder_level numeric(14,3) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, item_id, location_id)
);

-- The ledger: every change to in_stock, never edited.
create table in_movements (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  moved_on date not null,
  item_id text not null,
  location_id uuid not null references in_locations(id),
  kind text not null check (kind in ('opening', 'receipt', 'issue', 'adjustment', 'transfer_in', 'transfer_out', 'count')),
  quantity numeric(14,3) not null,
  unit_cost numeric(14,4) not null default 0,
  value numeric(14,2) not null default 0,
  balance_qty numeric(14,3) not null,
  balance_value numeric(14,2) not null,
  ref_type text,
  ref_id text,
  ref_no text,
  reason text,
  created_at timestamptz not null default now(),
  created_by text
);
create index in_movements_item_idx on in_movements (workspace_id, item_id, location_id, created_at);
create index in_movements_ref_idx on in_movements (workspace_id, ref_type, ref_id);

create table in_counts (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  location_id uuid not null references in_locations(id),
  counted_on date not null,
  note text,
  lines jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  created_by text
);
`,
    },
    {
      // Movements in one transaction share created_at, so the ledger needs its own order.
      name: "002_movement_order",
      sql: `
alter table in_movements add column seq bigserial;
create index in_movements_seq_idx on in_movements (workspace_id, item_id, seq);
`,
    },
  ],
};

export const zLocationInput = z.object({
  code: zText(30).min(1, "Enter a code."),
  name: zName(120),
  kind: zText(40).min(1).default("warehouse"),
  isDefault: z.boolean().default(false),
});
export type LocationInput = z.input<typeof zLocationInput>;

const zMoveBase = z.object({
  itemId: zRef,
  locationId: zOptRef,
  quantity: z.number().positive("Quantity must be above 0.").max(1e9),
  movedOn: zDate.optional(),
  refType: zOptText(40),
  refId: zOptText(100),
  refNo: zOptText(100),
  reason: zOptText(500),
});
export const zReceiveInput = zMoveBase.extend({ unitCost: zMoney.min(0, "A cost can't be negative."), opening: z.boolean().default(false) });
export const zIssueInput = zMoveBase;
export const zAdjustInput = zMoveBase.omit({ quantity: true }).extend({
  /** Positive adds, negative removes. */
  quantity: z.number().refine((n) => n !== 0, "Enter a change other than 0."),
  /** For additions: the cost of one unit (default: the current average). */
  unitCost: zMoney.min(0).optional(),
  reason: zText(500).min(5, "Say why stock is being adjusted (at least 5 characters)."),
});
export const zTransferInput = zMoveBase.omit({ locationId: true }).extend({ fromLocationId: zRef, toLocationId: zRef });
export const zCountInput = z.object({
  locationId: zOptRef,
  countedOn: zDate.optional(),
  note: zOptText(1000),
  lines: z.array(z.object({ itemId: zRef, countedQty: zQty })).min(1, "Enter at least one count."),
});

export interface InventoryOptions {
  db: Pool | Db;
  /** Item names and units for reports (catalog.directory()). */
  items?: ItemDirectory;
  /** Let issues take stock below zero (it is then costed at the last average). Default false. */
  allowNegative?: boolean;
}

export type Inventory = ReturnType<typeof createInventory>;

interface Post {
  itemId: string;
  locationId: string;
  kind: MovementKind;
  /** Signed: positive in, negative out. */
  quantity: number;
  /** For movements in: the unit cost. Ignored for movements out (they go at the average). */
  unitCost?: number;
  movedOn?: string;
  refType?: string | null;
  refId?: string | null;
  refNo?: string | null;
  reason?: string | null;
}

export function createInventory(options: InventoryOptions) {
  const db = toDb(options.db);

  /** The default location, made ("MAIN") the first time it is needed. */
  async function defaultLocation(q: Queryable, workspaceId: string) {
    const found = await locations.one(q, { workspaceId, isDefault: true });
    if (found) return found;
    await q.query(
      `insert into in_locations (workspace_id, code, name, is_default) values ($1, 'MAIN', 'Main store', true) on conflict do nothing`,
      [workspaceId],
    );
    return (await locations.one(q, { workspaceId, isDefault: true }))!;
  }

  async function resolveLocation(q: Queryable, workspaceId: string, id: string | null | undefined) {
    if (!id) return defaultLocation(q, workspaceId);
    const loc = await locations.one(q, { workspaceId, id });
    if (!loc) throw notFound("Location");
    if (!loc.active) throw conflict(`${loc.name} is not in use.`);
    return loc;
  }

  /**
   * The one place stock changes: locks the stock row, applies the moving average and writes the ledger.
   * Movements in re-average the cost; movements out leave it and take value at the average.
   */
  async function post(q: Queryable, ctx: Ctx, m: Post) {
    await q.query(
      `insert into in_stock (workspace_id, item_id, location_id) values ($1, $2, $3) on conflict do nothing`,
      [ctx.workspaceId, m.itemId, m.locationId],
    );
    const row = (await stock.one(q, { workspaceId: ctx.workspaceId, itemId: m.itemId, locationId: m.locationId }, { lock: true }))!;
    const qty = round3(m.quantity);
    let avgCost = row.avgCost;
    let unitCost: number;
    let value: number;
    const newQty = round3(row.quantity + qty);
    if (qty > 0) {
      unitCost = round4(m.unitCost ?? row.avgCost);
      value = round2(qty * unitCost);
      const newValue = round2(row.value + value);
      avgCost = newQty > EPSILON ? round4(newValue / newQty) : unitCost;
    } else {
      if (newQty < -EPSILON && !options.allowNegative) {
        throw conflict(`Only ${row.quantity} in stock${m.refNo ? ` for ${m.refNo}` : ""}; ${-qty} is needed.`);
      }
      unitCost = row.avgCost;
      // Taking the last units takes all the remaining value, so rounding never leaves stray paise.
      value = Math.abs(newQty) < EPSILON ? -row.value : round2(qty * unitCost);
    }
    const balanceValue = Math.abs(newQty) < EPSILON ? 0 : round2(row.value + value);
    await stock.update(q, { workspaceId: ctx.workspaceId, itemId: m.itemId, locationId: m.locationId }, { quantity: newQty, avgCost, value: balanceValue, updatedAt: new Date().toISOString() });
    return movements.insert(q, {
      workspaceId: ctx.workspaceId,
      movedOn: m.movedOn ?? today(ctx),
      itemId: m.itemId,
      locationId: m.locationId,
      kind: m.kind,
      quantity: qty,
      unitCost,
      value,
      balanceQty: newQty,
      balanceValue,
      refType: m.refType ?? null,
      refId: m.refId ?? null,
      refNo: m.refNo ?? null,
      reason: m.reason ?? null,
      createdBy: ctx.actor ?? null,
    });
  }

  async function describe(q: Queryable, workspaceId: string, ids: string[]) {
    return options.items && ids.length ? options.items.describe(q, workspaceId, [...new Set(ids)]) : new Map<string, { sku: string; name: string; uom: string }>();
  }

  const port: StockPort = {
    async receive(q, ctx, move: StockMove) {
      const loc = await resolveLocation(q, ctx.workspaceId, move.locationId);
      await post(q, ctx, { ...move, locationId: loc.id, kind: "receipt", reason: move.note });
    },
    async issue(q, ctx, move: StockMove) {
      const loc = await resolveLocation(q, ctx.workspaceId, move.locationId);
      const m = await post(q, ctx, { ...move, locationId: loc.id, kind: "issue", quantity: -move.quantity, reason: move.note });
      return { unitCost: m.unitCost, value: -m.value };
    },
    async available(q, workspaceId, itemIds, locationId) {
      if (!itemIds.length) return new Map();
      const { rows } = await q.query(
        `select item_id, sum(quantity)::float8 as qty from in_stock where workspace_id = $1 and item_id = any($2) and ($3::uuid is null or location_id = $3) group by item_id`,
        [workspaceId, itemIds, locationId ?? null],
      );
      const found = new Map(rows.map((r) => [r.item_id as string, Number(r.qty)]));
      return new Map(itemIds.map((id) => [id, found.get(id) ?? 0]));
    },
  };

  return {
    locations: {
      list: async (ctx: Ctx) => {
        await defaultLocation(db, ctx.workspaceId);
        return locations.find(db, { workspaceId: ctx.workspaceId }, { orderBy: "is_default desc, name" });
      },
      async create(ctx: Ctx, input: LocationInput) {
        const d = zLocationInput.parse(input);
        return db.tx(async (q) => {
          await defaultLocation(q, ctx.workspaceId);
          if (d.isDefault) await q.query("update in_locations set is_default = false where workspace_id = $1", [ctx.workspaceId]);
          return locations.insert(q, { workspaceId: ctx.workspaceId, ...d });
        });
      },
      async update(ctx: Ctx, id: string, input: LocationInput & { active?: boolean }) {
        const d = zLocationInput.extend({ active: z.boolean().default(true) }).parse(input);
        return db.tx(async (q) => {
          const loc = await locations.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
          if (!loc) throw notFound("Location");
          if (loc.isDefault && (!d.isDefault || !d.active)) throw conflict("Make another location the default first.");
          if (!d.active) {
            const { rows } = await q.query("select 1 from in_stock where location_id = $1 and quantity <> 0 limit 1", [id]);
            if (rows.length) throw conflict(`${loc.name} still holds stock. Move it out first.`);
          }
          if (d.isDefault && !loc.isDefault) await q.query("update in_locations set is_default = false where workspace_id = $1", [ctx.workspaceId]);
          const [updated] = await locations.update(q, { id }, d);
          return updated!;
        });
      },
    },

    /** Goods in at a cost (purchases, returns, opening stock). */
    async receive(ctx: Ctx, input: z.input<typeof zReceiveInput>) {
      const d = zReceiveInput.parse(input);
      return db.tx(async (q) => {
        const loc = await resolveLocation(q, ctx.workspaceId, d.locationId);
        return post(q, ctx, { ...d, locationId: loc.id, kind: d.opening ? "opening" : "receipt" });
      });
    },

    /** Goods out at the moving average (to a job, a site, a sale). */
    async issue(ctx: Ctx, input: z.input<typeof zIssueInput>) {
      const d = zIssueInput.parse(input);
      return db.tx(async (q) => {
        const loc = await resolveLocation(q, ctx.workspaceId, d.locationId);
        return post(q, ctx, { ...d, locationId: loc.id, kind: "issue", quantity: -d.quantity });
      });
    },

    /** Corrections (breakage, expiry, found stock). A reason is required and the change is audited. */
    async adjust(ctx: Ctx, input: z.input<typeof zAdjustInput>) {
      const d = zAdjustInput.parse(input);
      return db.tx(async (q) => {
        const loc = await resolveLocation(q, ctx.workspaceId, d.locationId);
        const m = await post(q, ctx, { ...d, locationId: loc.id, kind: "adjustment" });
        await audit(q, ctx, { module: "inventory", entity: "stock", entityId: d.itemId, ref: loc.code, action: "adjust", details: { quantity: d.quantity, value: m.value, reason: d.reason } });
        return m;
      });
    },

    /** Moves stock between locations at its average cost. */
    async transfer(ctx: Ctx, input: z.input<typeof zTransferInput>) {
      const d = zTransferInput.parse(input);
      if (d.fromLocationId === d.toLocationId) throw invalid("Choose two different locations.", "toLocationId");
      return db.tx(async (q) => {
        const from = await resolveLocation(q, ctx.workspaceId, d.fromLocationId);
        const to = await resolveLocation(q, ctx.workspaceId, d.toLocationId);
        const out = await post(q, ctx, { ...d, locationId: from.id, kind: "transfer_out", quantity: -d.quantity, refNo: d.refNo ?? `${from.code} → ${to.code}` });
        const into = await post(q, ctx, { ...d, locationId: to.id, kind: "transfer_in", quantity: d.quantity, unitCost: round4(-out.value / d.quantity), refNo: d.refNo ?? `${from.code} → ${to.code}` });
        return { out, in: into };
      });
    },

    /** Posts a physical count: each difference from the system quantity becomes a "count" movement. */
    async count(ctx: Ctx, input: z.input<typeof zCountInput>) {
      const d = zCountInput.parse(input);
      return db.tx(async (q) => {
        const loc = await resolveLocation(q, ctx.workspaceId, d.locationId);
        const countedOn = d.countedOn ?? today(ctx);
        const record = await counts.insert(q, { workspaceId: ctx.workspaceId, locationId: loc.id, countedOn, note: d.note, lines: [], createdBy: ctx.actor ?? null });
        const result: StockCount["lines"] = [];
        for (const line of d.lines) {
          const current = await stock.one(q, { workspaceId: ctx.workspaceId, itemId: line.itemId, locationId: loc.id }, { lock: true });
          const systemQty = current?.quantity ?? 0;
          const difference = round3(line.countedQty - systemQty);
          let value = 0;
          if (Math.abs(difference) >= 0.0005) {
            const m = await post(q, ctx, { itemId: line.itemId, locationId: loc.id, kind: "count", quantity: difference, movedOn: countedOn, refType: "stock-count", refId: record.id, reason: d.note ?? "Stock count" });
            value = m.value;
          }
          result.push({ itemId: line.itemId, systemQty, countedQty: line.countedQty, difference, value });
        }
        const [saved] = await counts.update(q, { id: record.id }, { lines: result });
        await audit(q, ctx, { module: "inventory", entity: "stock_count", entityId: record.id, ref: loc.code, action: "create", details: { lines: result.filter((l) => l.difference !== 0).length, value: sum(result.map((l) => l.value)) } });
        return saved!;
      });
    },

    async setReorderLevel(ctx: Ctx, itemId: string, level: number, locationId?: string | null) {
      const qty = zQty.parse(level);
      return db.tx(async (q) => {
        const loc = await resolveLocation(q, ctx.workspaceId, locationId);
        await q.query(
          `insert into in_stock (workspace_id, item_id, location_id, reorder_level) values ($1, $2, $3, $4)
           on conflict (workspace_id, item_id, location_id) do update set reorder_level = excluded.reorder_level`,
          [ctx.workspaceId, itemId, loc.id, qty],
        );
        return { itemId, locationId: loc.id, reorderLevel: qty };
      });
    },

    /** Stock on hand per item and location (or totalled per item without a location). */
    async balances(ctx: Ctx, query: { locationId?: string; itemIds?: string[]; nonZero?: boolean } = {}) {
      const { rows } = await db.query(
        `select ${stock.cols("s")}, l.code as location_code, l.name as location_name from in_stock s join in_locations l on l.id = s.location_id
         where s.workspace_id = $1 and ($2::uuid is null or s.location_id = $2) and ($3::text[] is null or s.item_id = any($3))
           and (not $4::boolean or s.quantity <> 0)
         order by s.item_id, l.name`,
        [ctx.workspaceId, query.locationId ?? null, query.itemIds ?? null, query.nonZero ?? false],
      );
      const items = await describe(db, ctx.workspaceId, rows.map((r) => r.itemId));
      return rows.map((r) => ({ ...stock.map(r), locationCode: r.location_code as string, locationName: r.location_name as string, item: items.get(r.itemId) ?? null }));
    },

    /** Movements for an item (all locations, or one), oldest first, with the running balance. */
    async ledger(ctx: Ctx, itemId: string, query: { locationId?: string; from?: string; to?: string; limit?: number } = {}) {
      const { rows } = await db.query(
        `select ${movements.cols("m")} from in_movements m
         where m.workspace_id = $1 and m.item_id = $2 and ($3::uuid is null or m.location_id = $3)
           and ($4::date is null or m.moved_on >= $4) and ($5::date is null or m.moved_on <= $5)
         order by m.seq limit $6`,
        [ctx.workspaceId, itemId, query.locationId ?? null, query.from ?? null, query.to ?? null, query.limit ?? 1000],
      );
      return rows.map(movements.map);
    },

    /** Value of stock on hand, by location, and in total. */
    async valuation(ctx: Ctx) {
      const { rows } = await db.query(
        `select l.id, l.code, l.name, coalesce(sum(s.value), 0)::float8 as value, count(s.item_id) filter (where s.quantity <> 0)::int as items
         from in_locations l left join in_stock s on s.location_id = l.id
         where l.workspace_id = $1 group by l.id, l.code, l.name order by l.name`,
        [ctx.workspaceId],
      );
      return { total: sum(rows.map((r) => Number(r.value))), locations: rows.map((r) => ({ locationId: r.id, code: r.code, name: r.name, value: Number(r.value), items: r.items })) };
    },

    /** Items at or below their reorder level. */
    async lowStock(ctx: Ctx, locationId?: string) {
      const { rows } = await db.query(
        `select ${stock.cols("s")} from in_stock s where s.workspace_id = $1 and s.reorder_level > 0 and s.quantity <= s.reorder_level
           and ($2::uuid is null or s.location_id = $2) order by (s.quantity / nullif(s.reorder_level, 0)), s.item_id`,
        [ctx.workspaceId, locationId ?? null],
      );
      const items = await describe(db, ctx.workspaceId, rows.map((r) => r.itemId));
      return rows.map((r) => {
        const s = stock.map(r);
        return { ...s, shortBy: round3(s.reorderLevel - s.quantity), item: items.get(s.itemId) ?? null };
      });
    },

    /** Movements made by a document (e.g. a goods receipt), to show on it. */
    byReference: (ctx: Ctx, refType: string, refId: string) => movements.find(db, { workspaceId: ctx.workspaceId, refType, refId }, { orderBy: "seq" }),

    /** For purchasing (goods receipts) and manufacturing (materials and output). */
    stockPort: (): StockPort => port,

    withTx: (q: Queryable) => createInventory({ ...options, db: inTransaction(q) }),
  };
}

export function inventoryRoutes(service: Inventory): RouteGroup {
  const location = z.object({ locationId: z.string().optional() });
  return {
    prefix: "inventory",
    routes: [
      route.get("locations", "inventory.view", (ctx) => service.locations.list(ctx)),
      route.post("locations", "inventory.settings", (ctx, { body }) => service.locations.create(ctx, body as LocationInput)),
      route.put("locations/:id", "inventory.settings", (ctx, { params, body }) => service.locations.update(ctx, params.id!, body as LocationInput)),
      route.get("stock", "inventory.view", (ctx, { query }) =>
        service.balances(ctx, z.object({ locationId: z.string().optional(), nonZero: z.enum(["true", "false"]).transform((v) => v === "true").optional() }).parse(query)),
      ),
      route.get("valuation", "inventory.view", (ctx) => service.valuation(ctx)),
      route.get("low-stock", "inventory.view", (ctx, { query }) => service.lowStock(ctx, location.parse(query).locationId)),
      route.get("ledger/:itemId", "inventory.view", (ctx, { params, query }) =>
        service.ledger(ctx, params.itemId!, z.object({ locationId: z.string().optional(), from: zDate.optional(), to: zDate.optional() }).parse(query)),
      ),
      route.post("receive", "inventory.move", (ctx, { body }) => service.receive(ctx, body as z.input<typeof zReceiveInput>)),
      route.post("issue", "inventory.move", (ctx, { body }) => service.issue(ctx, body as z.input<typeof zIssueInput>)),
      route.post("transfer", "inventory.move", (ctx, { body }) => service.transfer(ctx, body as z.input<typeof zTransferInput>)),
      route.post("adjust", "inventory.adjust", (ctx, { body }) => service.adjust(ctx, body as z.input<typeof zAdjustInput>)),
      route.post("counts", "inventory.adjust", (ctx, { body }) => service.count(ctx, body as z.input<typeof zCountInput>)),
      route.put("reorder/:itemId", "inventory.settings", (ctx, { params, body }) => {
        const d = z.object({ level: zQty, locationId: z.string().nullish() }).parse(body);
        return service.setReorderLevel(ctx, params.itemId!, d.level, d.locationId);
      }),
    ],
  };
}
