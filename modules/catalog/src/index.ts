import { z } from "zod";
import {
  audit,
  conflict,
  defineTable,
  inTransaction,
  invalid,
  notFound,
  route,
  today,
  toDb,
  zDate,
  zListQuery,
  zMoney,
  zName,
  zOptRef,
  zOptText,
  zPercent,
  zText,
  type Ctx,
  type Db,
  type ItemDirectory,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

/** A category of items, expenses or cost heads; subcategories point at their parent. */
export interface Category {
  id: string;
  workspaceId: string;
  /** What the category groups: "item", "material", "expense", "cost_head", or your own type. */
  type: string;
  name: string;
  parentId: string | null;
  /** Documents in this category must reference another record, e.g. a vendor PO needs a sales order. */
  requiresReference: boolean;
  active: boolean;
}

/** An HSN / SAC code (or any tax class) with its default rate. */
export interface TaxCode {
  id: string;
  workspaceId: string;
  code: string;
  description: string;
  rate: number;
  active: boolean;
}

export interface Unit {
  workspaceId: string;
  code: string;
  name: string;
}

export interface Item {
  id: string;
  workspaceId: string;
  sku: string;
  name: string;
  description: string | null;
  /** product (sold), material (bought and consumed), service. */
  kind: "product" | "material" | "service";
  categoryId: string | null;
  subcategoryId: string | null;
  taxCodeId: string | null;
  uom: string;
  salePrice: number;
  purchasePrice: number;
  /** Size or dimensions, e.g. "120 x 60 cm". */
  size: string | null;
  imageUrl: string | null;
  notes: string | null;
  /** Default variant attributes, e.g. { Colour: "Natural" }. */
  attributes: Record<string, string>;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A value in a variant master: kind "Type", "Size", "Colour"… */
export interface Attribute {
  id: string;
  workspaceId: string;
  kind: string;
  name: string;
  active: boolean;
}

/** A dated price: a sale or purchase rate, for everyone or for one customer or vendor. */
export interface Price {
  id: string;
  workspaceId: string;
  itemId: string;
  list: "sale" | "purchase";
  partyId: string | null;
  rate: number;
  minQty: number;
  effectiveFrom: string;
  createdAt: string;
  createdBy: string | null;
}

const categories = defineTable<Category>("ct_categories", {
  id: "text",
  workspaceId: "text",
  type: "text",
  name: "text",
  parentId: "text",
  requiresReference: "bool",
  active: "bool",
});
const taxCodes = defineTable<TaxCode>("ct_tax_codes", {
  id: "text",
  workspaceId: "text",
  code: "text",
  description: "text",
  rate: "num",
  active: "bool",
});
const units = defineTable<Unit>("ct_units", { workspaceId: "text", code: "text", name: "text" });
const items = defineTable<Item>("ct_items", {
  id: "text",
  workspaceId: "text",
  sku: "text",
  name: "text",
  description: "text",
  kind: "text",
  categoryId: "text",
  subcategoryId: "text",
  taxCodeId: "text",
  uom: "text",
  salePrice: "num",
  purchasePrice: "num",
  size: "text",
  imageUrl: "text",
  notes: "text",
  attributes: "json",
  active: "bool",
  createdAt: "time",
  updatedAt: "time",
});
const attributes = defineTable<Attribute>("ct_attributes", {
  id: "text",
  workspaceId: "text",
  kind: "text",
  name: "text",
  active: "bool",
});
const prices = defineTable<Price>("ct_prices", {
  id: "text",
  workspaceId: "text",
  itemId: "text",
  list: "text",
  partyId: "text",
  rate: "num",
  minQty: "num",
  effectiveFrom: "date",
  createdAt: "time",
  createdBy: "text",
});

export const manifest: ModuleManifest = {
  name: "catalog",
  dependsOn: ["core"],
  permissions: {
    "catalog.view": "See items, categories and prices",
    "catalog.manage": "Add and change items and prices",
    "catalog.masters": "Change categories, tax codes, units and attributes",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table ct_categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  type text not null,
  name text not null,
  parent_id uuid references ct_categories(id),
  requires_reference boolean not null default false,
  active boolean not null default true
);
create unique index ct_categories_name_uq on ct_categories
  (workspace_id, type, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

create table ct_tax_codes (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  description text not null,
  rate numeric(5,2) not null check (rate between 0 and 100),
  active boolean not null default true,
  unique (workspace_id, code)
);

create table ct_units (
  workspace_id text not null,
  code text not null,
  name text not null,
  primary key (workspace_id, code)
);

create table ct_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  sku text not null,
  name text not null,
  description text,
  kind text not null default 'product' check (kind in ('product', 'material', 'service')),
  category_id uuid references ct_categories(id),
  subcategory_id uuid references ct_categories(id),
  tax_code_id uuid references ct_tax_codes(id),
  uom text not null default 'nos',
  sale_price numeric(14,4) not null default 0,
  purchase_price numeric(14,4) not null default 0,
  size text,
  image_url text,
  notes text,
  attributes jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, sku)
);
create index ct_items_name_idx on ct_items (workspace_id, lower(name));

create table ct_attributes (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  kind text not null,
  name text not null,
  active boolean not null default true
);
create unique index ct_attributes_uq on ct_attributes (workspace_id, lower(kind), lower(name));

create table ct_prices (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  item_id uuid not null references ct_items(id) on delete cascade,
  list text not null check (list in ('sale', 'purchase')),
  party_id text,
  rate numeric(14,4) not null check (rate >= 0),
  min_qty numeric(14,3) not null default 0,
  effective_from date not null,
  created_at timestamptz not null default now(),
  created_by text
);
create index ct_prices_lookup_idx on ct_prices (workspace_id, item_id, list, party_id, effective_from desc);
`,
    },
  ],
};

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

export const zCategoryInput = z.object({
  type: zText(30).min(1).default("item"),
  name: zName(120),
  parentId: zOptRef,
  requiresReference: z.boolean().default(false),
});
export const zTaxCodeInput = z.object({ code: zText(20).min(1, "Enter the code."), description: zName(250), rate: zPercent });
export const zItemInput = z.object({
  sku: zText(60).min(1, "Enter the SKU or code."),
  name: zName(),
  description: zOptText(4000),
  kind: z.enum(["product", "material", "service"]).default("product"),
  categoryId: zOptRef,
  subcategoryId: zOptRef,
  taxCodeId: zOptRef,
  uom: zText(16).min(1).default("nos"),
  salePrice: zMoney.min(0).default(0),
  purchasePrice: zMoney.min(0).default(0),
  size: zOptText(120),
  imageUrl: zOptText(2000),
  notes: zOptText(4000),
  attributes: z.record(z.string().max(40), z.string().max(120)).default({}),
});
export const zPriceInput = z.object({
  list: z.enum(["sale", "purchase"]),
  partyId: zOptRef,
  rate: zMoney.min(0),
  minQty: z.number().min(0).default(0),
  effectiveFrom: zDate.optional(),
});
export type CategoryInput = z.input<typeof zCategoryInput>;
export type TaxCodeInput = z.input<typeof zTaxCodeInput>;
export type ItemInput = z.input<typeof zItemInput>;
export type PriceInput = z.input<typeof zPriceInput>;

/** What a document line needs from an item, ready to drop into a quotation, order or PO. */
export interface LineDefaults {
  itemId: string;
  sku: string;
  name: string;
  description: string | null;
  uom: string;
  unitPrice: number;
  taxCode: string | null;
  taxRate: number;
  attributes: Record<string, string>;
}

/* ------------------------------------------------------------------ */
/* Service                                                             */
/* ------------------------------------------------------------------ */

export interface CatalogOptions {
  db: Pool | Db;
}

export type Catalog = ReturnType<typeof createCatalog>;

export function createCatalog(options: CatalogOptions) {
  const db = toDb(options.db);
  const log = (q: Queryable, ctx: Ctx, entity: string, id: string, ref: string, action: string, details?: Record<string, unknown>) =>
    audit(q, ctx, { module: "catalog", entity, entityId: id, ref, action, details });

  async function item(q: Queryable, ctx: Ctx, id: string) {
    const it = await items.one(q, { workspaceId: ctx.workspaceId, id });
    if (!it) throw notFound("Item");
    return it;
  }

  async function checkCategory(q: Queryable, ctx: Ctx, id: string | null, parentId?: string | null) {
    if (!id) return;
    const c = await categories.one(q, { workspaceId: ctx.workspaceId, id });
    if (!c) throw notFound("Category");
    if (parentId !== undefined && c.parentId !== parentId) throw invalid("The subcategory doesn't belong to the chosen category.", "subcategoryId");
  }

  /** The rate on `on`: the party's own price first, then the general price list, then the item's price. */
  async function priceFor(q: Queryable, ctx: Ctx, itemId: string, list: "sale" | "purchase", partyId: string | null, on: string, qty = 0) {
    const { rows } = await q.query(
      `select rate::float8 as rate from ct_prices
       where workspace_id = $1 and item_id = $2 and list = $3 and effective_from <= $4 and min_qty <= $6
         and (party_id = $5 or party_id is null)
       order by (party_id is null), effective_from desc, min_qty desc limit 1`,
      [ctx.workspaceId, itemId, list, on, partyId, qty],
    );
    if (rows[0]) return Number(rows[0].rate);
    const it = await item(q, ctx, itemId);
    return list === "sale" ? it.salePrice : it.purchasePrice;
  }

  return {
    /* ---- Categories ---- */
    categories: {
      list: (ctx: Ctx, type?: string) =>
        db.tx((q) => categories.find(q, { workspaceId: ctx.workspaceId, type }, { orderBy: "parent_id nulls first, name" })),
      async create(ctx: Ctx, input: CategoryInput) {
        const d = zCategoryInput.parse(input);
        return db.tx(async (q) => {
          if (d.parentId) {
            const parent = await categories.one(q, { workspaceId: ctx.workspaceId, id: d.parentId });
            if (!parent) throw notFound("Parent category");
            if (parent.type !== d.type) throw invalid("A subcategory must have the same type as its parent.");
          }
          const c = await categories.insert(q, { ...d, workspaceId: ctx.workspaceId });
          await log(q, ctx, "category", c.id, c.name, "create", { type: c.type });
          return c;
        });
      },
      async update(ctx: Ctx, id: string, input: { name?: string; requiresReference?: boolean; active?: boolean }) {
        const d = z.object({ name: zName(120).optional(), requiresReference: z.boolean().optional(), active: z.boolean().optional() }).parse(input);
        return db.tx(async (q) => {
          const [c] = await categories.update(q, { workspaceId: ctx.workspaceId, id }, d);
          if (!c) throw notFound("Category");
          await log(q, ctx, "category", id, c.name, "update", d);
          return c;
        });
      },
    },

    /* ---- Tax codes (HSN / SAC) ---- */
    taxCodes: {
      list: (ctx: Ctx) => db.tx((q) => taxCodes.find(q, { workspaceId: ctx.workspaceId }, { orderBy: "code" })),
      async save(ctx: Ctx, input: TaxCodeInput) {
        const d = zTaxCodeInput.parse(input);
        return db.tx(async (q) => {
          const existing = await taxCodes.one(q, { workspaceId: ctx.workspaceId, code: d.code });
          const t = existing
            ? (await taxCodes.update(q, { id: existing.id }, { description: d.description, rate: d.rate, active: true }))[0]!
            : await taxCodes.insert(q, { ...d, workspaceId: ctx.workspaceId });
          await log(q, ctx, "tax_code", t.id, t.code, existing ? "update" : "create", { rate: t.rate });
          return t;
        });
      },
      async setActive(ctx: Ctx, id: string, active: boolean) {
        const [t] = await taxCodes.update(db, { workspaceId: ctx.workspaceId, id }, { active });
        if (!t) throw notFound("Tax code");
        return t;
      },
    },

    /* ---- Units ---- */
    units: {
      list: (ctx: Ctx) => db.tx((q) => units.find(q, { workspaceId: ctx.workspaceId }, { orderBy: "code" })),
      async save(ctx: Ctx, input: { code: string; name: string }) {
        const d = z.object({ code: zText(16).min(1), name: zName(60) }).parse(input);
        const { rows } = await db.query(
          `insert into ct_units (workspace_id, code, name) values ($1, $2, $3)
           on conflict (workspace_id, code) do update set name = excluded.name returning ${units.cols("ct_units")}`,
          [ctx.workspaceId, d.code, d.name],
        );
        return units.map(rows[0]);
      },
      async remove(ctx: Ctx, code: string) {
        const used = await items.one(db, { workspaceId: ctx.workspaceId, uom: code });
        if (used) throw conflict(`Unit ${code} is used by ${used.name}.`);
        await units.remove(db, { workspaceId: ctx.workspaceId, code });
      },
    },

    /* ---- Variant attributes (Type / Size / Colour…) ---- */
    attributes: {
      list: (ctx: Ctx, kind?: string) =>
        db.tx((q) => attributes.find(q, { workspaceId: ctx.workspaceId, kind }, { orderBy: "kind, name" })),
      async add(ctx: Ctx, input: { kind: string; name: string }) {
        const d = z.object({ kind: zName(40), name: zName(120) }).parse(input);
        return db.tx(async (q) => {
          const a = await attributes.insert(q, { ...d, workspaceId: ctx.workspaceId });
          await log(q, ctx, "attribute", a.id, `${a.kind}: ${a.name}`, "create");
          return a;
        });
      },
      async setActive(ctx: Ctx, id: string, active: boolean) {
        const [a] = await attributes.update(db, { workspaceId: ctx.workspaceId, id }, { active });
        if (!a) throw notFound("Attribute");
        return a;
      },
    },

    /* ---- Items ---- */
    items: {
      get: (ctx: Ctx, id: string) => item(db, ctx, id),
      async list(ctx: Ctx, query: z.input<typeof zListQuery> & { kind?: Item["kind"]; categoryId?: string; active?: boolean } = {}) {
        const { search, limit, offset } = zListQuery.parse(query);
        const { rows } = await db.query(
          `select ${items.cols("i")}, t.code as "taxCode", t.rate::float8 as "taxRate" from ct_items i
           left join ct_tax_codes t on t.id = i.tax_code_id
           where i.workspace_id = $1 and ($2::text is null or i.kind = $2)
             and ($3::uuid is null or i.category_id = $3 or i.subcategory_id = $3)
             and ($4::boolean is null or i.active = $4)
             and ($5::text is null or i.name ilike '%' || $5 || '%' or i.sku ilike '%' || $5 || '%')
           order by i.name limit $6 offset $7`,
          [ctx.workspaceId, query.kind ?? null, query.categoryId ?? null, query.active ?? null, search || null, limit, offset],
        );
        return rows.map((r) => ({ ...items.map(r), taxCode: r.taxCode as string | null, taxRate: r.taxRate === null ? null : Number(r.taxRate) }));
      },
      async create(ctx: Ctx, input: ItemInput) {
        const d = zItemInput.parse(input);
        return db.tx(async (q) => {
          await checkCategory(q, ctx, d.categoryId);
          await checkCategory(q, ctx, d.subcategoryId, d.categoryId);
          if (d.taxCodeId && !(await taxCodes.one(q, { workspaceId: ctx.workspaceId, id: d.taxCodeId }))) throw notFound("Tax code");
          const it = await items.insert(q, { ...d, workspaceId: ctx.workspaceId });
          await log(q, ctx, "item", it.id, it.sku, "create", { name: it.name });
          return it;
        });
      },
      async update(ctx: Ctx, id: string, input: Partial<ItemInput> & { active?: boolean }) {
        const d = zItemInput.partial().extend({ active: z.boolean().optional() }).parse(input);
        return db.tx(async (q) => {
          const before = await item(q, ctx, id);
          await checkCategory(q, ctx, d.categoryId ?? null);
          if (d.subcategoryId) await checkCategory(q, ctx, d.subcategoryId, d.categoryId ?? before.categoryId);
          const [it] = await items.update(q, { id }, { ...d, updatedAt: new Date().toISOString() });
          await log(q, ctx, "item", id, it!.sku, "update", { changed: Object.keys(d) });
          return it!;
        });
      },
    },

    /* ---- Prices ---- */
    prices: {
      async set(ctx: Ctx, itemId: string, input: PriceInput) {
        const d = zPriceInput.parse(input);
        return db.tx(async (q) => {
          const it = await item(q, ctx, itemId);
          const p = await prices.insert(q, {
            ...d,
            effectiveFrom: d.effectiveFrom ?? today(ctx),
            itemId,
            workspaceId: ctx.workspaceId,
            createdBy: ctx.actor ?? null,
          });
          await log(q, ctx, "price", p.id, it.sku, "create", { list: p.list, partyId: p.partyId, rate: p.rate, from: p.effectiveFrom });
          return p;
        });
      },
      history: (ctx: Ctx, itemId: string) =>
        db.tx((q) => prices.find(q, { workspaceId: ctx.workspaceId, itemId }, { orderBy: "list, party_id nulls first, effective_from desc" })),
      priceFor: (ctx: Ctx, itemId: string, list: "sale" | "purchase", partyId: string | null = null, on?: string, qty = 0) =>
        db.tx((q) => priceFor(q, ctx, itemId, list, partyId, on ?? today(ctx), qty)),
    },

    /** Fills a document line from an item: name, unit, price for the party on the date, HSN and tax %. */
    async lineDefaults(ctx: Ctx, itemId: string, opts: { list?: "sale" | "purchase"; partyId?: string | null; on?: string; qty?: number } = {}): Promise<LineDefaults> {
      return db.tx(async (q) => {
        const it = await item(q, ctx, itemId);
        const tax = it.taxCodeId ? await taxCodes.one(q, { id: it.taxCodeId }) : null;
        return {
          itemId: it.id,
          sku: it.sku,
          name: it.name,
          description: it.description,
          uom: it.uom,
          unitPrice: await priceFor(q, ctx, it.id, opts.list ?? "sale", opts.partyId ?? null, opts.on ?? today(ctx), opts.qty ?? 0),
          taxCode: tax?.code ?? null,
          taxRate: tax?.rate ?? 0,
          attributes: it.attributes ?? {},
        };
      });
    },

    /** Item names for other modules' lists (inventory, manufacturing, indents). */
    directory(): ItemDirectory {
      return {
        async describe(q, workspaceId, ids) {
          if (!ids.length) return new Map();
          const { rows } = await q.query(
            `select id::text, sku, name, uom from ct_items where workspace_id = $1 and id::text = any($2::text[])`,
            [workspaceId, [...ids]],
          );
          return new Map(rows.map((r) => [r.id as string, { sku: r.sku as string, name: r.name as string, uom: r.uom as string }]));
        },
      };
    },

    /** Category details for purchasing (whether a PO in the category needs a reference). */
    categoryDirectory() {
      return {
        async get(q: Queryable, workspaceId: string, id: string) {
          const c = await categories.one(q, { workspaceId, id });
          return c && { id: c.id, name: c.name, type: c.type, requiresReference: c.requiresReference, active: c.active };
        },
      };
    },

    withTx: (q: Queryable) => createCatalog({ ...options, db: inTransaction(q) }),
  };
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

export function catalogRoutes(service: Catalog): RouteGroup {
  const active = z.object({ active: z.boolean() });
  const itemQuery = zListQuery.extend({
    kind: z.enum(["product", "material", "service"]).optional(),
    categoryId: z.string().optional(),
    active: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  });
  return {
    prefix: "catalog",
    routes: [
      route.get("items", "catalog.view", (ctx, { query }) => service.items.list(ctx, itemQuery.parse(query))),
      route.post("items", "catalog.manage", (ctx, { body }) => service.items.create(ctx, body as ItemInput)),
      route.get("items/:id", "catalog.view", (ctx, { params }) => service.items.get(ctx, params.id!)),
      route.patch("items/:id", "catalog.manage", (ctx, { params, body }) => service.items.update(ctx, params.id!, body as ItemInput)),
      route.get("items/:id/prices", "catalog.view", (ctx, { params }) => service.prices.history(ctx, params.id!)),
      route.post("items/:id/prices", "catalog.manage", (ctx, { params, body }) => service.prices.set(ctx, params.id!, body as PriceInput)),
      route.get("items/:id/line", "catalog.view", (ctx, { params, query }) => {
        const q = z
          .object({ list: z.enum(["sale", "purchase"]).optional(), partyId: z.string().optional(), on: zDate.optional(), qty: z.coerce.number().optional() })
          .parse(query);
        return service.lineDefaults(ctx, params.id!, q);
      }),
      route.get("categories", "catalog.view", (ctx, { query }) => service.categories.list(ctx, query.type)),
      route.post("categories", "catalog.masters", (ctx, { body }) => service.categories.create(ctx, body as CategoryInput)),
      route.patch("categories/:id", "catalog.masters", (ctx, { params, body }) => service.categories.update(ctx, params.id!, body as any)),
      route.get("tax-codes", "catalog.view", (ctx) => service.taxCodes.list(ctx)),
      route.post("tax-codes", "catalog.masters", (ctx, { body }) => service.taxCodes.save(ctx, body as TaxCodeInput)),
      route.post("tax-codes/:id/active", "catalog.masters", (ctx, { params, body }) => service.taxCodes.setActive(ctx, params.id!, active.parse(body).active)),
      route.get("units", "catalog.view", (ctx) => service.units.list(ctx)),
      route.post("units", "catalog.masters", (ctx, { body }) => service.units.save(ctx, body as any)),
      route.del("units/:code", "catalog.masters", (ctx, { params }) => service.units.remove(ctx, params.code!)),
      route.get("attributes", "catalog.view", (ctx, { query }) => service.attributes.list(ctx, query.kind)),
      route.post("attributes", "catalog.masters", (ctx, { body }) => service.attributes.add(ctx, body as any)),
      route.post("attributes/:id/active", "catalog.masters", (ctx, { params, body }) => service.attributes.setActive(ctx, params.id!, active.parse(body).active)),
    ],
  };
}
