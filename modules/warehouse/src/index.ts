import { z } from "zod";
import {
  assertTransition,
  audit,
  conflict,
  defineTable,
  invalid,
  nextNumber,
  notFound,
  round3,
  route,
  today,
  toDb,
  zOptDate,
  zOptText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/**
 * Where exactly stock sits inside a warehouse: bins (rack A, shelf 2), batches with expiry dates,
 * putaway, moves between bins, and pick lists that take the earliest expiry first (FEFO), so
 * nothing goes past its date at the back of a shelf. The inventory module still says how much you
 * have in each warehouse; this one says which shelf and which batch.
 */
export const PICK_STATES = ["open", "picked", "cancelled"] as const;
export type PickStatus = (typeof PICK_STATES)[number];
export const PICK_FLOW: StatusMachine<PickStatus> = { open: ["picked", "cancelled"], picked: [], cancelled: [] };

export interface Bin {
  id: string;
  workspaceId: string;
  warehouse: string;
  code: string;
  zone: string | null;
  active: boolean;
}

export interface BinStock {
  binId: string;
  bin: string;
  warehouse: string;
  itemId: string;
  itemName: string;
  batch: string;
  expiry: string | null;
  quantity: number;
}

export interface PickTake {
  binId: string;
  bin: string;
  batch: string;
  expiry: string | null;
  quantity: number;
}
export interface PickLine {
  itemId: string;
  itemName: string;
  quantity: number;
  takes: PickTake[];
}
export interface PickList {
  id: string;
  workspaceId: string;
  number: string;
  ref: string | null;
  warehouse: string;
  status: PickStatus;
  lines: PickLine[];
  createdAt: string;
  pickedBy: string | null;
}

const bins = defineTable<Bin>("wh_bins", { id: "text", workspaceId: "text", warehouse: "text", code: "text", zone: "text", active: "bool" });
const picks = defineTable<PickList>("wh_picks", { id: "text", workspaceId: "text", number: "text", ref: "text", warehouse: "text", status: "text", lines: "json", createdAt: "time", pickedBy: "text" });

export const manifest: ModuleManifest = {
  name: "warehouse",
  dependsOn: ["core"],
  permissions: {
    "warehouse.view": "See bins, batches and pick lists",
    "warehouse.move": "Put away, move and pick stock",
    "warehouse.manage": "Set up bins",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table wh_bins (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  warehouse text not null,
  code text not null,
  zone text,
  active boolean not null default true,
  unique (workspace_id, warehouse, code)
);

create table wh_stock (
  workspace_id text not null,
  bin_id uuid not null references wh_bins(id),
  item_id text not null,
  item_name text not null,
  batch text not null default '',
  expiry date,
  quantity numeric(14,3) not null check (quantity >= 0),
  primary key (bin_id, item_id, batch)
);
create index wh_stock_item_idx on wh_stock (workspace_id, item_id);

create table wh_moves (
  id bigserial primary key,
  workspace_id text not null,
  kind text not null,
  item_id text not null,
  batch text not null default '',
  from_bin uuid,
  to_bin uuid,
  quantity numeric(14,3) not null,
  ref text,
  actor text,
  at timestamptz not null default now()
);
create index wh_moves_recent_idx on wh_moves (workspace_id, at desc);

create table wh_picks (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  number text not null,
  ref text,
  warehouse text not null,
  status text not null default 'open',
  lines jsonb not null,
  created_at timestamptz not null default now(),
  picked_by text,
  unique (workspace_id, number)
);
`,
    },
  ],
};

const zQty = z.number("Enter a quantity.").positive("Enter a quantity above 0.").max(1e9);
const zBatch = z.string().trim().max(40).nullish().transform((v) => v ?? "");
const zBin = z.object({
  id: z.uuid().optional(),
  warehouse: z.string().trim().min(1, "Say which warehouse.").max(60),
  code: z.string().trim().min(1, "Give the bin a code such as A-01-02.").max(30),
  zone: zOptText(40),
  active: z.boolean().default(true),
});
export const zPutaway = z.object({ binId: z.uuid("Pick a bin."), itemId: z.string().trim().min(1).max(100), itemName: z.string().trim().min(1, "Name the item.").max(200), batch: zBatch, expiry: zOptDate, quantity: zQty, ref: zOptText(60) });
export const zMove = z.object({ fromBinId: z.uuid("Pick the bin it is in."), toBinId: z.uuid("Pick where it goes."), itemId: z.string().trim().min(1), batch: zBatch, quantity: zQty });
export const zPick = z.object({ warehouse: z.string().trim().min(1, "Say which warehouse.").max(60), ref: zOptText(60), lines: z.array(z.object({ itemId: z.string().trim().min(1), quantity: zQty })).min(1, "Add at least one item.") });

export type Warehouse = ReturnType<typeof createWarehouse>;

export function createWarehouse(options: { db: Pool | Db }) {
  const db = toDb(options.db);

  async function bin(q: Queryable, ctx: Ctx, id: string) {
    const b = await bins.one(q, { workspaceId: ctx.workspaceId, id });
    if (!b) throw notFound("Bin");
    if (!b.active) throw invalid(`Bin ${b.code} is switched off.`);
    return b;
  }

  async function row(q: Queryable, binId: string, itemId: string, batch: string) {
    const { rows } = await q.query("select item_name as name, expiry::text as expiry, quantity::float8 as qty from wh_stock where bin_id = $1 and item_id = $2 and batch = $3 for update", [binId, itemId, batch]);
    return rows[0] as { name: string; expiry: string | null; qty: number } | undefined;
  }

  async function add(q: Queryable, ctx: Ctx, binId: string, itemId: string, itemName: string, batch: string, expiry: string | null, qty: number) {
    const have = await row(q, binId, itemId, batch);
    if (have && expiry && have.expiry && have.expiry !== expiry) throw conflict(`Batch ${batch || "(none)"} in this bin expires on ${have.expiry}, not ${expiry}. Use a different batch number.`);
    await q.query(
      `insert into wh_stock (workspace_id, bin_id, item_id, item_name, batch, expiry, quantity) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (bin_id, item_id, batch) do update set quantity = wh_stock.quantity + excluded.quantity, expiry = coalesce(wh_stock.expiry, excluded.expiry)`,
      [ctx.workspaceId, binId, itemId, itemName, batch, expiry, qty],
    );
  }

  async function take(q: Queryable, binId: string, code: string, itemId: string, batch: string, qty: number) {
    const have = await row(q, binId, itemId, batch);
    if (!have || have.qty + 1e-9 < qty) throw conflict(`Bin ${code} has only ${have?.qty ?? 0} of that${batch ? ` (batch ${batch})` : ""}, not ${qty}.`);
    const left = round3(have.qty - qty);
    if (left <= 0) await q.query("delete from wh_stock where bin_id = $1 and item_id = $2 and batch = $3", [binId, itemId, batch]);
    else await q.query("update wh_stock set quantity = $4 where bin_id = $1 and item_id = $2 and batch = $3", [binId, itemId, batch, left]);
    return have;
  }

  const log = (q: Queryable, ctx: Ctx, kind: string, m: { itemId: string; batch: string; from?: string | null; to?: string | null; qty: number; ref?: string | null }) =>
    q.query("insert into wh_moves (workspace_id, kind, item_id, batch, from_bin, to_bin, quantity, ref, actor) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
      ctx.workspaceId, kind, m.itemId, m.batch, m.from ?? null, m.to ?? null, m.qty, m.ref ?? null, ctx.actor ?? null,
    ]);

  /** Stock already promised to open pick lists, by bin, item and batch. */
  async function reserved(q: Queryable, ctx: Ctx, warehouse: string) {
    const open = await picks.find(q, { workspaceId: ctx.workspaceId, warehouse, status: "open" });
    const held = new Map<string, number>();
    for (const p of open) for (const l of p.lines) for (const t of l.takes) held.set(`${t.binId}|${l.itemId}|${t.batch}`, (held.get(`${t.binId}|${l.itemId}|${t.batch}`) ?? 0) + t.quantity);
    return held;
  }

  async function stockQuery(q: Queryable, ctx: Ctx, f: { warehouse?: string; itemId?: string; binId?: string; expiringBy?: string }): Promise<BinStock[]> {
    const { rows } = await q.query(
      `select s.bin_id as "binId", b.code as bin, b.warehouse, s.item_id as "itemId", s.item_name as "itemName", s.batch, s.expiry::text as expiry, s.quantity::float8 as quantity
       from wh_stock s join wh_bins b on b.id = s.bin_id
       where s.workspace_id = $1 and ($2::text is null or b.warehouse = $2) and ($3::text is null or s.item_id = $3) and ($4::uuid is null or s.bin_id = $4) and ($5::date is null or s.expiry <= $5)
       order by s.expiry nulls last, s.batch, b.code`,
      [ctx.workspaceId, f.warehouse ?? null, f.itemId ?? null, f.binId ?? null, f.expiringBy ?? null],
    );
    return rows;
  }

  async function loadPick(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const p = z.uuid().safeParse(id).success ? await picks.one(q, { workspaceId: ctx.workspaceId, id }, { lock }) : null;
    if (!p) throw notFound("Pick list");
    return p;
  }

  return {
    bins: (ctx: Ctx, warehouse?: string) => bins.find(db, { workspaceId: ctx.workspaceId, warehouse }, { orderBy: "warehouse, code" }),

    async saveBin(ctx: Ctx, input: z.input<typeof zBin>) {
      const d = zBin.parse(input);
      return db.tx(async (q) => {
        const same = await bins.one(q, { workspaceId: ctx.workspaceId, warehouse: d.warehouse, code: d.code });
        if (same && same.id !== d.id) throw conflict(`${d.warehouse} already has a bin ${d.code}.`);
        if (d.id) {
          const before = await bins.one(q, { workspaceId: ctx.workspaceId, id: d.id });
          if (!before) throw notFound("Bin");
          if (!d.active || before.warehouse !== d.warehouse) {
            const { rows } = await q.query("select 1 from wh_stock where bin_id = $1 limit 1", [d.id]);
            if (rows.length) throw conflict(`Bin ${before.code} still holds stock. Move it out first.`);
          }
          const [b] = await bins.update(q, { id: d.id }, { warehouse: d.warehouse, code: d.code, zone: d.zone, active: d.active });
          return b!;
        }
        const b = await bins.insert(q, { workspaceId: ctx.workspaceId, warehouse: d.warehouse, code: d.code, zone: d.zone, active: d.active });
        await audit(q, ctx, { module: "warehouse", entity: "bin", entityId: b.id, ref: `${d.warehouse} ${d.code}`, action: "create" });
        return b;
      });
    },

    /** Puts received goods on a shelf. */
    async putaway(ctx: Ctx, input: z.input<typeof zPutaway>) {
      const d = zPutaway.parse(input);
      return db.tx(async (q) => {
        const b = await bin(q, ctx, d.binId);
        await add(q, ctx, b.id, d.itemId, d.itemName, d.batch, d.expiry, d.quantity);
        await log(q, ctx, "putaway", { itemId: d.itemId, batch: d.batch, to: b.id, qty: d.quantity, ref: d.ref });
        return stockQuery(q, ctx, { binId: b.id, itemId: d.itemId });
      });
    },

    /** Moves stock from one bin to another in the same warehouse. */
    async move(ctx: Ctx, input: z.input<typeof zMove>) {
      const d = zMove.parse(input);
      if (d.fromBinId === d.toBinId) throw invalid("Pick a different bin to move to.", "toBinId");
      return db.tx(async (q) => {
        const from = await bin(q, ctx, d.fromBinId);
        const to = await bin(q, ctx, d.toBinId);
        if (from.warehouse !== to.warehouse) throw invalid(`Both bins must be in the same warehouse. Use a stock transfer between ${from.warehouse} and ${to.warehouse}.`);
        const held = (await reserved(q, ctx, from.warehouse)).get(`${from.id}|${d.itemId}|${d.batch}`) ?? 0;
        const have = await row(q, from.id, d.itemId, d.batch);
        if (have && held && have.qty - held + 1e-9 < d.quantity) throw conflict(`${held} of it in ${from.code} is on an open pick list. Pick or cancel that first.`);
        const got = await take(q, from.id, from.code, d.itemId, d.batch, d.quantity);
        await add(q, ctx, to.id, d.itemId, got.name, d.batch, got.expiry, d.quantity);
        await log(q, ctx, "move", { itemId: d.itemId, batch: d.batch, from: from.id, to: to.id, qty: d.quantity });
        return stockQuery(q, ctx, { itemId: d.itemId, warehouse: from.warehouse });
      });
    },

    stock: (ctx: Ctx, f: { warehouse?: string; itemId?: string; binId?: string } = {}) => stockQuery(db, ctx, f),

    /** Batches that expire within `days` (default 30), soonest first. Already expired ones come first. */
    async expiring(ctx: Ctx, days = 30) {
      const by = new Date(`${today(ctx)}T00:00:00Z`);
      by.setUTCDate(by.getUTCDate() + Math.max(0, Math.min(days, 3650)));
      const t = today(ctx);
      return (await stockQuery(db, ctx, { expiringBy: by.toISOString().slice(0, 10) })).map((s) => ({ ...s, expired: !!s.expiry && s.expiry < t }));
    },

    moves: async (ctx: Ctx, itemId?: string) =>
      (await db.query(
        `select m.kind, m.item_id as "itemId", m.batch, f.code as "from", t.code as "to", m.quantity::float8 as quantity, m.ref, m.actor, m.at
         from wh_moves m left join wh_bins f on f.id = m.from_bin left join wh_bins t on t.id = m.to_bin
         where m.workspace_id = $1 and ($2::text is null or m.item_id = $2) order by m.at desc, m.id desc limit 200`,
        [ctx.workspaceId, itemId ?? null],
      )).rows,

    /** Makes a pick list for an order: earliest expiry first, skipping expired batches and stock other lists hold. */
    async createPick(ctx: Ctx, input: z.input<typeof zPick>) {
      const d = zPick.parse(input);
      return db.tx(async (q) => {
        const held = await reserved(q, ctx, d.warehouse);
        const t = today(ctx);
        const lines: PickLine[] = [];
        for (const l of d.lines) {
          const rows = (await stockQuery(q, ctx, { warehouse: d.warehouse, itemId: l.itemId })).filter((s) => !s.expiry || s.expiry >= t);
          let need = l.quantity;
          const takes: PickTake[] = [];
          for (const s of rows) {
            const free = round3(s.quantity - (held.get(`${s.binId}|${s.itemId}|${s.batch}`) ?? 0));
            if (free <= 0 || need <= 0) continue;
            const n = Math.min(free, need);
            takes.push({ binId: s.binId, bin: s.bin, batch: s.batch, expiry: s.expiry, quantity: n });
            need = round3(need - n);
          }
          const name = rows[0]?.itemName ?? l.itemId;
          if (need > 0) throw conflict(`${d.warehouse} is short of ${name} by ${need} (expired batches and stock on other pick lists don't count).`);
          lines.push({ itemId: l.itemId, itemName: name, quantity: l.quantity, takes });
        }
        const number = await nextNumber(q, ctx, "warehouse.pick", "PK-{seq:4}", t);
        const p = await picks.insert(q, { workspaceId: ctx.workspaceId, number, ref: d.ref, warehouse: d.warehouse, status: "open", lines });
        await audit(q, ctx, { module: "warehouse", entity: "pick", entityId: p.id, ref: number, action: "create", details: { ref: d.ref } });
        return p;
      });
    },

    picks: (ctx: Ctx, status?: PickStatus) => picks.find(db, { workspaceId: ctx.workspaceId, status }, { orderBy: "created_at desc", limit: 200 }),
    pick: (ctx: Ctx, id: string) => loadPick(db, ctx, id),

    /** The picker took everything on the list: the stock leaves its bins. */
    async confirmPick(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const p = await loadPick(q, ctx, id, true);
        assertTransition(PICK_FLOW, p.status, "picked", "pick list");
        for (const l of p.lines)
          for (const t of l.takes) {
            await take(q, t.binId, t.bin, l.itemId, t.batch, t.quantity);
            await log(q, ctx, "pick", { itemId: l.itemId, batch: t.batch, from: t.binId, qty: t.quantity, ref: p.number });
          }
        const [row] = await picks.update(q, { id }, { status: "picked", pickedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "warehouse", entity: "pick", entityId: id, ref: p.number, action: "picked" });
        return row!;
      });
    },

    async cancelPick(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const p = await loadPick(q, ctx, id, true);
        assertTransition(PICK_FLOW, p.status, "cancelled", "pick list");
        const [row] = await picks.update(q, { id }, { status: "cancelled" });
        await audit(q, ctx, { module: "warehouse", entity: "pick", entityId: id, ref: p.number, action: "cancel" });
        return row!;
      });
    },
  };
}

export function warehouseRoutes(service: Warehouse): RouteGroup {
  return {
    prefix: "warehouse",
    routes: [
      route.get("bins", "warehouse.view", (ctx, { query }) => service.bins(ctx, query.warehouse || undefined)),
      route.post("bins", "warehouse.manage", (ctx, { body }) => service.saveBin(ctx, body as z.input<typeof zBin>)),
      route.get("stock", "warehouse.view", (ctx, { query }) => service.stock(ctx, { warehouse: query.warehouse || undefined, itemId: query.itemId || undefined, binId: query.binId || undefined })),
      route.get("expiring", "warehouse.view", (ctx, { query }) => service.expiring(ctx, query.days ? Number(query.days) || 30 : 30)),
      route.get("moves", "warehouse.view", (ctx, { query }) => service.moves(ctx, query.itemId || undefined)),
      route.post("putaway", "warehouse.move", (ctx, { body }) => service.putaway(ctx, body as z.input<typeof zPutaway>)),
      route.post("move", "warehouse.move", (ctx, { body }) => service.move(ctx, body as z.input<typeof zMove>)),
      route.get("picks", "warehouse.view", (ctx, { query }) => service.picks(ctx, (query.status || undefined) as PickStatus | undefined)),
      route.post("picks", "warehouse.move", (ctx, { body }) => service.createPick(ctx, body as z.input<typeof zPick>)),
      route.get("picks/:id", "warehouse.view", (ctx, { params }) => service.pick(ctx, params.id!)),
      route.post("picks/:id/confirm", "warehouse.move", (ctx, { params }) => service.confirmPick(ctx, params.id!)),
      route.post("picks/:id/cancel", "warehouse.move", (ctx, { params }) => service.cancelPick(ctx, params.id!)),
    ],
  };
}
