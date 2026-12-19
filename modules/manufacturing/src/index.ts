import { z } from "zod";
import {
  assertStatus,
  audit,
  conflict,
  defineTable,
  EPSILON,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  round2,
  round3,
  round4,
  route,
  sum,
  today,
  toDb,
  zDate,
  zListQuery,
  zOptDate,
  zOptRef,
  zOptText,
  zRef,
  zText,
  type Ctx,
  type Db,
  type ItemDirectory,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StockPort,
} from "@erp/core";

export type MoStatus = "planned" | "in_progress" | "completed" | "cancelled";

/** magu's furniture stages; pass your own (e.g. cutting, stitching, finishing). */
export const DEFAULT_STAGES = ["carpentry", "finishing", "packing"] as const;

export interface BomLine {
  id: string;
  workspaceId: string;
  /** The item made. */
  productId: string;
  /** The material used. */
  materialId: string;
  qtyPerUnit: number;
  /** Extra allowed for waste, as a percentage of the quantity. */
  wastagePct: number;
  note: string | null;
}

export interface ManufacturingOrder {
  id: string;
  workspaceId: string;
  moNo: string;
  /** What it is made for, e.g. ("sales-order", id, "SO-00012"); null for stock. */
  sourceType: string | null;
  sourceId: string | null;
  sourceNo: string | null;
  status: MoStatus;
  stage: string | null;
  dueDate: string | null;
  /** Where materials come from and finished goods go (inventory location); null for the default. */
  locationId: string | null;
  notes: string | null;
  startedAt: string | null;
  completedAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

export interface MoOutput {
  id: string;
  moId: string;
  lineNo: number;
  itemId: string | null;
  name: string;
  uom: string;
  quantity: number;
  completedQty: number;
  /** The source line it fulfils (a sales order line). */
  sourceLineId: string | null;
}

export interface MoMaterial {
  id: string;
  moId: string;
  materialId: string;
  plannedQty: number;
  consumedQty: number;
}

export interface Consumption {
  id: string;
  moId: string;
  materialId: string;
  quantity: number;
  unitCost: number;
  value: number;
  consumedOn: string;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
}

const boms = defineTable<BomLine>("mf_boms", {
  id: "text",
  workspaceId: "text",
  productId: "text",
  materialId: "text",
  qtyPerUnit: "num",
  wastagePct: "num",
  note: "text",
});

const mos = defineTable<ManufacturingOrder>("mf_orders", {
  id: "text",
  workspaceId: "text",
  moNo: "text",
  sourceType: "text",
  sourceId: "text",
  sourceNo: "text",
  status: "text",
  stage: "text",
  dueDate: "date",
  locationId: "text",
  notes: "text",
  startedAt: "time",
  completedAt: "time",
  cancelReason: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
});

const outputs = defineTable<MoOutput>("mf_outputs", {
  id: "text",
  moId: "text",
  lineNo: "int",
  itemId: "text",
  name: "text",
  uom: "text",
  quantity: "num",
  completedQty: "num",
  sourceLineId: "text",
});

const materials = defineTable<MoMaterial>("mf_materials", {
  id: "text",
  moId: "text",
  materialId: "text",
  plannedQty: "num",
  consumedQty: "num",
});

const consumptions = defineTable<Consumption>("mf_consumptions", {
  id: "text",
  moId: "text",
  materialId: "text",
  quantity: "num",
  unitCost: "num",
  value: "num",
  consumedOn: "date",
  note: "text",
  createdAt: "time",
  createdBy: "text",
});

export const manifest: ModuleManifest = {
  name: "manufacturing",
  dependsOn: ["core"],
  permissions: {
    "manufacturing.view": "See manufacturing orders and BOMs",
    "manufacturing.manage": "Plan, run and complete manufacturing orders",
    "manufacturing.bom": "Edit bills of materials",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table mf_boms (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  product_id text not null,
  material_id text not null,
  qty_per_unit numeric(14,4) not null check (qty_per_unit > 0),
  wastage_pct numeric(5,2) not null default 0,
  note text
);
create unique index mf_boms_uq on mf_boms (workspace_id, product_id, material_id);

create table mf_orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  mo_no text not null,
  source_type text,
  source_id text,
  source_no text,
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'completed', 'cancelled')),
  stage text,
  due_date date,
  location_id text,
  notes text,
  started_at timestamptz,
  completed_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now()
);
create unique index mf_orders_no_uq on mf_orders (workspace_id, mo_no);
create unique index mf_orders_source_uq on mf_orders (workspace_id, source_type, source_id) where status <> 'cancelled' and source_id is not null;
create index mf_orders_status_idx on mf_orders (workspace_id, status);

create table mf_outputs (
  id uuid primary key default gen_random_uuid(),
  mo_id uuid not null references mf_orders(id) on delete cascade,
  line_no int not null,
  item_id text,
  name text not null,
  uom text not null default 'nos',
  quantity numeric(14,3) not null check (quantity > 0),
  completed_qty numeric(14,3) not null default 0,
  source_line_id text
);
create index mf_outputs_mo_idx on mf_outputs (mo_id);

create table mf_materials (
  id uuid primary key default gen_random_uuid(),
  mo_id uuid not null references mf_orders(id) on delete cascade,
  material_id text not null,
  planned_qty numeric(14,3) not null default 0,
  consumed_qty numeric(14,3) not null default 0,
  unique (mo_id, material_id)
);

create table mf_consumptions (
  id uuid primary key default gen_random_uuid(),
  mo_id uuid not null references mf_orders(id),
  material_id text not null,
  quantity numeric(14,3) not null check (quantity > 0),
  unit_cost numeric(14,4) not null default 0,
  value numeric(14,2) not null default 0,
  consumed_on date not null,
  note text,
  created_at timestamptz not null default now(),
  created_by text
);
create index mf_consumptions_mo_idx on mf_consumptions (mo_id);
`,
    },
  ],
};

/** An order to make things for (sales-orders' productionTarget() provides one). */
export interface ProductionTarget {
  lines(
    q: Queryable,
    workspaceId: string,
    id: string,
  ): Promise<{ orderNo: string; status: string; lines: Array<{ id: string; itemId: string | null; name: string; uom: string; quantity: number; completedQty: number }> }>;
  setCompleted(q: Queryable, ctx: Ctx, id: string, lineId: string, completedQty: number): Promise<void>;
  /** Moves the source along (in production, production done) when it allows that step. */
  setStatus?(q: Queryable, ctx: Ctx, id: string, status: string): Promise<void>;
}

export interface ManufacturingOptions {
  db: Pool | Db;
  /** Materials are issued from stock, and finished goods received into it. */
  stock?: StockPort;
  /** Put finished goods into stock (at the material cost). Default true when stock is set; turn off for made-to-order work that ships straight out. */
  stockOutputs?: boolean;
  items?: ItemDirectory;
  /** What can be manufactured for, e.g. { "sales-order": salesOrders.productionTarget() }. */
  targets?: Record<string, ProductionTarget>;
  /** Source statuses to set when production starts and when everything is made. Default in_production / production_done. */
  targetStatuses?: { started?: string; done?: string };
  stages?: readonly string[];
  numberPattern?: string;
  yearStartMonth?: number;
}

const zOutput = z.object({
  itemId: zOptRef,
  name: zText(200).min(1, "Enter what is made."),
  uom: zText(16).default("nos"),
  quantity: z.number().positive("Quantity must be above 0."),
  sourceLineId: zOptRef,
});

export const zMoInput = z.object({
  dueDate: zOptDate,
  locationId: zOptRef,
  notes: zOptText(2000),
  outputs: z.array(zOutput).min(1, "Add what is to be made."),
});
export type MoInput = z.input<typeof zMoInput>;

export const zBomInput = z.array(
  z.object({ materialId: zRef, qtyPerUnit: z.number().positive("Enter the quantity per unit."), wastagePct: z.number().min(0).max(100).default(0), note: zOptText(500) }),
);

export type Manufacturing = ReturnType<typeof createManufacturing>;

export function createManufacturing(options: ManufacturingOptions) {
  const db = toDb(options.db);
  const stages = options.stages ?? DEFAULT_STAGES;
  const stockOutputs = options.stockOutputs ?? true;
  const started = options.targetStatuses?.started ?? "in_production";
  const done = options.targetStatuses?.done ?? "production_done";

  async function load(q: Queryable, ctx: Ctx, id: string, lock = false) {
    const mo = await mos.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!mo) throw notFound("Manufacturing order");
    return mo;
  }

  const target = (mo: ManufacturingOrder) => (mo.sourceType && mo.sourceId ? options.targets?.[mo.sourceType] : undefined);

  /** Planned material = Σ outputs × BOM quantity per unit × (1 + wastage). */
  async function plan(q: Queryable, workspaceId: string, outs: Array<{ itemId: string | null; quantity: number }>) {
    const ids = [...new Set(outs.map((o) => o.itemId).filter((x): x is string => !!x))];
    const totals = new Map<string, number>();
    if (!ids.length) return totals;
    const { rows } = await q.query(`select ${boms.cols()} from mf_boms where workspace_id = $1 and product_id = any($2)`, [workspaceId, ids]);
    const bom = rows.map(boms.map);
    for (const o of outs) {
      for (const b of bom.filter((x) => x.productId === o.itemId)) {
        totals.set(b.materialId, round3((totals.get(b.materialId) ?? 0) + b.qtyPerUnit * o.quantity * (1 + b.wastagePct / 100)));
      }
    }
    return totals;
  }

  async function insertMo(q: Queryable, ctx: Ctx, d: z.output<typeof zMoInput>, source: { type: string; id: string; no: string } | null) {
    const moNo = await nextNumber(q, ctx, "manufacturing.order", options.numberPattern ?? "MO-{seq:5}", today(ctx), options);
    const mo = await mos.insert(q, {
      workspaceId: ctx.workspaceId,
      moNo,
      sourceType: source?.type ?? null,
      sourceId: source?.id ?? null,
      sourceNo: source?.no ?? null,
      status: "planned",
      dueDate: d.dueDate,
      locationId: d.locationId,
      notes: d.notes,
      createdBy: ctx.actor ?? null,
    }).catch((error) => {
      if ((error as { code?: string }).code === "23505") throw conflict(`${source?.no ?? "That order"} already has a manufacturing order.`);
      throw error;
    });
    await outputs.insertMany(q, d.outputs.map((o, i) => ({ ...o, moId: mo.id, lineNo: i + 1, completedQty: 0 })));
    const planned = await plan(q, ctx.workspaceId, d.outputs);
    if (planned.size) await materials.insertMany(q, [...planned].map(([materialId, plannedQty]) => ({ moId: mo.id, materialId, plannedQty, consumedQty: 0 })));
    await audit(q, ctx, { module: "manufacturing", entity: "manufacturing_order", entityId: mo.id, ref: moNo, action: "create", details: { source: source?.no ?? null, outputs: d.outputs.map((o) => `${o.quantity} × ${o.name}`) } });
    return mo;
  }

  async function setStatus(q: Queryable, ctx: Ctx, mo: ManufacturingOrder, values: Partial<ManufacturingOrder>, action: string, details: Record<string, unknown> = {}) {
    const [updated] = await mos.update(q, { id: mo.id }, { ...values, updatedAt: new Date().toISOString() });
    await audit(q, ctx, { module: "manufacturing", entity: "manufacturing_order", entityId: mo.id, ref: mo.moNo, action, details: { from: mo.status, to: updated!.status, stage: updated!.stage, ...details } });
    return updated!;
  }

  async function start(q: Queryable, ctx: Ctx, mo: ManufacturingOrder) {
    assertStatus(mo.status, ["planned"], `${mo.moNo} is ${mo.status.replace(/_/g, " ")}.`);
    const updated = await setStatus(q, ctx, mo, { status: "in_progress", stage: stages[0] ?? null, startedAt: new Date().toISOString() }, "start");
    await target(mo)?.setStatus?.(q, ctx, mo.sourceId!, started);
    return updated;
  }

  const service = {
    boms: {
      async get(ctx: Ctx, productId: string) {
        const lines = await boms.find(db, { workspaceId: ctx.workspaceId, productId }, { orderBy: "material_id" });
        const items = options.items && lines.length ? await options.items.describe(db, ctx.workspaceId, lines.map((l) => l.materialId)) : new Map();
        return lines.map((l) => ({ ...l, material: items.get(l.materialId) ?? null }));
      },
      /** Replaces a product's BOM. Open (planned) orders are not changed: use replan for those. */
      async set(ctx: Ctx, productId: string, input: z.input<typeof zBomInput>) {
        const lines = zBomInput.parse(input);
        if (lines.some((l) => l.materialId === productId)) throw invalid("A product can't be its own material.");
        if (new Set(lines.map((l) => l.materialId)).size !== lines.length) throw invalid("Each material may appear only once.");
        return db.tx(async (q) => {
          await boms.remove(q, { workspaceId: ctx.workspaceId, productId });
          const saved = lines.length ? await boms.insertMany(q, lines.map((l) => ({ ...l, workspaceId: ctx.workspaceId, productId }))) : [];
          await audit(q, ctx, { module: "manufacturing", entity: "bom", entityId: productId, action: "update", details: { lines: lines.length } });
          return saved;
        });
      },
    },

    async get(ctx: Ctx, id: string) {
      const mo = await load(db, ctx, id);
      const [outs, mats, used] = await Promise.all([
        outputs.find(db, { moId: id }, { orderBy: "line_no" }),
        materials.find(db, { moId: id }, { orderBy: "material_id" }),
        consumptions.find(db, { moId: id }, { orderBy: "created_at" }),
      ]);
      const items = options.items ? await options.items.describe(db, ctx.workspaceId, mats.map((m) => m.materialId)) : new Map();
      const materialCost = sum(used.map((c) => c.value));
      const made = outs.reduce((n, o) => n + o.quantity, 0);
      return {
        ...mo,
        outputs: outs.map((o) => ({ ...o, pendingQty: round3(o.quantity - o.completedQty) })),
        materials: mats.map((m) => ({ ...m, pendingQty: Math.max(0, round3(m.plannedQty - m.consumedQty)), overQty: Math.max(0, round3(m.consumedQty - m.plannedQty)), material: items.get(m.materialId) ?? null })),
        consumptions: used,
        materialCost,
        costPerUnit: made ? round2(materialCost / made) : 0,
        stages,
      };
    },

    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { status?: MoStatus; stage?: string; sourceType?: string; sourceId?: string } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${mos.cols("m")} from mf_orders m
         where m.workspace_id = $1 and ($2::text is null or m.status = $2) and ($3::text is null or m.stage = $3)
           and ($4::text is null or m.source_type = $4) and ($5::text is null or m.source_id = $5)
           and ($6::text is null or m.mo_no ilike '%' || $6 || '%' or m.source_no ilike '%' || $6 || '%')
         order by m.due_date nulls last, m.created_at desc limit $7 offset $8`,
        [ctx.workspaceId, query.status ?? null, query.stage ?? null, query.sourceType ?? null, query.sourceId ?? null, search || null, limit, offset],
      );
      return rows.map(mos.map);
    },

    /** A manufacturing order for stock, or for anything not wired as a target. */
    async create(ctx: Ctx, input: MoInput) {
      const d = zMoInput.parse(input);
      return db.tx((q) => insertMo(q, ctx, d, null));
    },

    /** Plans manufacture of what is still to be made on a source (e.g. a confirmed sales order). One open MO per source. */
    async createFor(ctx: Ctx, sourceType: string, sourceId: string, input: { dueDate?: string | null; locationId?: string | null; notes?: string | null } = {}) {
      const t = options.targets?.[sourceType];
      if (!t) throw invalid(`Manufacturing orders can't be made for "${sourceType}".`, "sourceType");
      return db.tx(async (q) => {
        const src = await t.lines(q, ctx.workspaceId, sourceId);
        const outs = src.lines
          .filter((l) => l.quantity - l.completedQty > EPSILON)
          .map((l) => ({ itemId: l.itemId, name: l.name, uom: l.uom, quantity: round3(l.quantity - l.completedQty), sourceLineId: l.id }));
        if (!outs.length) throw conflict(`Everything on ${src.orderNo} is already made.`);
        const d = zMoInput.parse({ ...input, outputs: outs });
        return insertMo(q, ctx, d, { type: sourceType, id: sourceId, no: src.orderNo });
      });
    },

    /** Recomputes planned materials from the current BOMs and outputs (planned orders only). */
    async replan(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const mo = await load(q, ctx, id, true);
        assertStatus(mo.status, ["planned"], `${mo.moNo} has started: its plan can't be changed.`);
        const outs = await outputs.find(q, { moId: id });
        await materials.remove(q, { moId: id });
        const planned = await plan(q, ctx.workspaceId, outs);
        return planned.size ? materials.insertMany(q, [...planned].map(([materialId, plannedQty]) => ({ moId: id, materialId, plannedQty, consumedQty: 0 }))) : [];
      });
    },

    start: (ctx: Ctx, id: string) => db.tx(async (q) => start(q, ctx, await load(q, ctx, id, true))),

    async setStage(ctx: Ctx, id: string, stage: string) {
      if (!stages.includes(stage)) throw invalid(`Use one of: ${stages.join(", ")}.`, "stage");
      return db.tx(async (q) => {
        const mo = await load(q, ctx, id, true);
        assertStatus(mo.status, ["in_progress"], `${mo.moNo} is ${mo.status.replace(/_/g, " ")}: start it first.`);
        return setStatus(q, ctx, mo, { stage }, "stage");
      });
    },

    /** Records material used. With stock wired, it is issued from stock at the moving average. Starts a planned order. */
    async consume(ctx: Ctx, id: string, input: { lines: Array<{ materialId: string; quantity: number; note?: string | null }>; consumedOn?: string }) {
      const d = z
        .object({ consumedOn: zDate.optional(), lines: z.array(z.object({ materialId: zRef, quantity: z.number().positive(), note: zOptText(500) })).min(1, "Enter what was used.") })
        .parse(input);
      return db.tx(async (q) => {
        let mo = await load(q, ctx, id, true);
        if (mo.status === "planned") mo = await start(q, ctx, mo);
        assertStatus(mo.status, ["in_progress"], `${mo.moNo} is ${mo.status.replace(/_/g, " ")}: material can't be booked to it.`);
        const saved: Consumption[] = [];
        for (const l of d.lines) {
          const cost = options.stock
            ? await options.stock.issue(q, ctx, { itemId: l.materialId, locationId: mo.locationId, quantity: l.quantity, refType: "manufacturing-order", refId: mo.id, refNo: mo.moNo, note: l.note })
            : { unitCost: 0, value: 0 };
          saved.push(await consumptions.insert(q, { moId: id, materialId: l.materialId, quantity: l.quantity, unitCost: cost.unitCost, value: cost.value, consumedOn: d.consumedOn ?? today(ctx), note: l.note, createdBy: ctx.actor ?? null }));
          await q.query(
            `insert into mf_materials (mo_id, material_id, planned_qty, consumed_qty) values ($1, $2, 0, $3)
             on conflict (mo_id, material_id) do update set consumed_qty = mf_materials.consumed_qty + excluded.consumed_qty`,
            [id, l.materialId, l.quantity],
          );
        }
        await audit(q, ctx, { module: "manufacturing", entity: "manufacturing_order", entityId: id, ref: mo.moNo, action: "consume", details: { lines: d.lines, value: sum(saved.map((s) => s.value)) } });
        return saved;
      });
    },

    /**
     * Records finished units. Updates the source line's made quantity, puts the goods into stock at the
     * material cost so far, and completes the order (and moves the source on) when everything is made.
     */
    async complete(ctx: Ctx, id: string, input: { lines: Array<{ outputId: string; quantity: number }> }) {
      const d = z.object({ lines: z.array(z.object({ outputId: zRef, quantity: z.number().positive() })).min(1, "Enter what was made.") }).parse(input);
      return db.tx(async (q) => {
        let mo = await load(q, ctx, id, true);
        if (mo.status === "planned") mo = await start(q, ctx, mo);
        assertStatus(mo.status, ["in_progress"], `${mo.moNo} is ${mo.status.replace(/_/g, " ")}.`);
        const outs = await outputs.find(q, { moId: id }, { orderBy: "line_no", lock: true });
        const t = target(mo);
        const src = t ? await t.lines(q, ctx.workspaceId, mo.sourceId!) : null;
        const { rows } = await q.query("select coalesce(sum(value), 0)::float8 as value from mf_consumptions where mo_id = $1", [id]);
        const unitCost = round4(Number(rows[0].value) / outs.reduce((n, o) => n + o.quantity, 0));
        for (const l of d.lines) {
          const out = outs.find((o) => o.id === l.outputId);
          if (!out) throw notFound("Output line");
          const total = round3(out.completedQty + l.quantity);
          if (total > out.quantity + EPSILON) throw invalid(`Only ${round3(out.quantity - out.completedQty)} ${out.uom} of ${out.name} is still to be made.`);
          await outputs.update(q, { id: out.id }, { completedQty: total });
          out.completedQty = total;
          if (t && src && out.sourceLineId) {
            const line = src.lines.find((x) => x.id === out.sourceLineId);
            if (line) await t.setCompleted(q, ctx, mo.sourceId!, line.id, Math.min(line.quantity, round3(line.completedQty + l.quantity)));
          }
          if (options.stock && stockOutputs && out.itemId) {
            await options.stock.receive(q, ctx, { itemId: out.itemId, locationId: mo.locationId, quantity: l.quantity, unitCost, refType: "manufacturing-order", refId: mo.id, refNo: mo.moNo });
          }
        }
        const finished = outs.every((o) => o.completedQty + EPSILON >= o.quantity);
        const updated = finished
          ? await setStatus(q, ctx, mo, { status: "completed", completedAt: new Date().toISOString() }, "complete", { lines: d.lines })
          : await setStatus(q, ctx, mo, {}, "output", { lines: d.lines });
        if (finished) await t?.setStatus?.(q, ctx, mo.sourceId!, done);
        return updated;
      });
    },

    /** Cancels an order no material has been booked to. */
    async cancel(ctx: Ctx, id: string, reason: string) {
      const why = z.string().trim().min(1, "Give a reason for cancelling.").max(1000).parse(reason);
      return db.tx(async (q) => {
        const mo = await load(q, ctx, id, true);
        assertStatus(mo.status, ["planned", "in_progress"], `${mo.moNo} is ${mo.status.replace(/_/g, " ")}.`);
        const { rows } = await q.query("select 1 from mf_consumptions where mo_id = $1 limit 1", [id]);
        if (rows.length) throw conflict(`Material is booked to ${mo.moNo}. Return it to stock first.`);
        const { rows: made } = await q.query("select 1 from mf_outputs where mo_id = $1 and completed_qty > 0 limit 1", [id]);
        if (made.length) throw conflict(`Units are already made on ${mo.moNo}.`);
        return setStatus(q, ctx, mo, { status: "cancelled", cancelReason: why }, "cancel", { reason: why });
      });
    },

    /** Material still needed by open orders (planned − used), against stock on hand: what to buy. */
    async requirements(ctx: Ctx) {
      const { rows } = await db.query(
        `select mm.material_id, sum(greatest(mm.planned_qty - mm.consumed_qty, 0))::float8 as required, count(distinct mo.id)::int as orders
         from mf_materials mm join mf_orders mo on mo.id = mm.mo_id
         where mo.workspace_id = $1 and mo.status in ('planned', 'in_progress')
         group by mm.material_id having sum(greatest(mm.planned_qty - mm.consumed_qty, 0)) > 0`,
        [ctx.workspaceId],
      );
      const ids = rows.map((r) => r.material_id as string);
      const onHand = options.stock ? await options.stock.available(db, ctx.workspaceId, ids) : new Map<string, number>();
      const items = options.items && ids.length ? await options.items.describe(db, ctx.workspaceId, ids) : new Map();
      return rows
        .map((r) => {
          const available = onHand.get(r.material_id) ?? 0;
          const required = round3(Number(r.required));
          return { materialId: r.material_id as string, material: items.get(r.material_id) ?? null, required, available, shortage: Math.max(0, round3(required - available)), orders: r.orders as number };
        })
        .sort((a, b) => b.shortage - a.shortage);
    },

    /** Open orders by stage, for a production board. */
    async board(ctx: Ctx) {
      const { rows } = await db.query(
        `select case when status = 'in_progress' then coalesce(stage, 'in_progress') else status end as column, count(*)::int as count
         from mf_orders where workspace_id = $1 and status in ('planned', 'in_progress') group by 1`,
        [ctx.workspaceId],
      );
      const counts = new Map(rows.map((r) => [r.column as string, r.count as number]));
      return ["planned", ...stages].map((s) => ({ column: s, count: counts.get(s) ?? 0 }));
    },

    withTx: (q: Queryable) => createManufacturing({ ...options, db: inTransaction(q) }),
  };
  return service;
}

export function manufacturingRoutes(service: Manufacturing): RouteGroup {
  const listQuery = zListQuery.extend({
    status: z.enum(["planned", "in_progress", "completed", "cancelled"]).optional(),
    stage: z.string().optional(),
    sourceType: z.string().optional(),
    sourceId: z.string().optional(),
  });
  return {
    prefix: "manufacturing",
    routes: [
      route.get("orders", "manufacturing.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("orders", "manufacturing.manage", (ctx, { body }) => service.create(ctx, body as MoInput)),
      route.post("orders/for/:sourceType/:sourceId", "manufacturing.manage", (ctx, { params, body }) =>
        service.createFor(ctx, params.sourceType!, params.sourceId!, z.object({ dueDate: zOptDate, locationId: zOptRef, notes: zOptText(2000) }).parse(body ?? {})),
      ),
      route.get("requirements", "manufacturing.view", (ctx) => service.requirements(ctx)),
      route.get("board", "manufacturing.view", (ctx) => service.board(ctx)),
      route.get("boms/:productId", "manufacturing.view", (ctx, { params }) => service.boms.get(ctx, params.productId!)),
      route.put("boms/:productId", "manufacturing.bom", (ctx, { params, body }) => service.boms.set(ctx, params.productId!, body as z.input<typeof zBomInput>)),
      route.get("orders/:id", "manufacturing.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.post("orders/:id/replan", "manufacturing.manage", (ctx, { params }) => service.replan(ctx, params.id!)),
      route.post("orders/:id/start", "manufacturing.manage", (ctx, { params }) => service.start(ctx, params.id!)),
      route.post("orders/:id/stage", "manufacturing.manage", (ctx, { params, body }) => service.setStage(ctx, params.id!, z.object({ stage: z.string() }).parse(body).stage)),
      route.post("orders/:id/consume", "manufacturing.manage", (ctx, { params, body }) => service.consume(ctx, params.id!, body as never)),
      route.post("orders/:id/complete", "manufacturing.manage", (ctx, { params, body }) => service.complete(ctx, params.id!, body as never)),
      route.post("orders/:id/cancel", "manufacturing.manage", (ctx, { params, body }) => service.cancel(ctx, params.id!, z.object({ reason: z.string() }).parse(body).reason)),
    ],
  };
}
