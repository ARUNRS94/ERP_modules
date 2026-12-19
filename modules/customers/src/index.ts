import { z } from "zod";
import {
  audit,
  conflict,
  defineTable,
  inTransaction,
  nextNumber,
  notFound,
  route,
  today,
  toDb,
  zEmail,
  zListQuery,
  zName,
  zOptText,
  zPositive,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Party,
  type PartyDirectory,
  type Pool,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

export interface Customer {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  /** company | individual */
  kind: string;
  contactPerson: string | null;
  mobile: string | null;
  email: string | null;
  taxId: string | null;
  pan: string | null;
  billingAddress: string | null;
  billingPincode: string | null;
  shippingAddress: string | null;
  shippingPincode: string | null;
  state: string | null;
  country: string | null;
  paymentTermsDays: number | null;
  creditLimit: number | null;
  notes: string | null;
  active: boolean;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

/** An installation, delivery or service location of a customer. */
export interface Site {
  id: string;
  customerId: string;
  name: string;
  address: string | null;
  contactPerson: string | null;
  contactMobile: string | null;
  active: boolean;
}

const customers = defineTable<Customer>("cu_customers", {
  id: "text",
  workspaceId: "text",
  code: "text",
  name: "text",
  kind: "text",
  contactPerson: "text",
  mobile: "text",
  email: "text",
  taxId: "text",
  pan: "text",
  billingAddress: "text",
  billingPincode: "text",
  shippingAddress: "text",
  shippingPincode: "text",
  state: "text",
  country: "text",
  paymentTermsDays: "int",
  creditLimit: "num",
  notes: "text",
  active: "bool",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
  updatedBy: "text",
});

const sites = defineTable<Site>("cu_sites", {
  id: "text",
  customerId: "text",
  name: "text",
  address: "text",
  contactPerson: "text",
  contactMobile: "text",
  active: "bool",
});

export const manifest: ModuleManifest = {
  name: "customers",
  dependsOn: ["core"],
  permissions: { "customers.view": "See customers", "customers.manage": "Add and change customers" },
  migrations: [
    {
      name: "001_init",
      sql: `
create table cu_customers (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  name text not null,
  kind text not null default 'company' check (kind in ('company', 'individual')),
  contact_person text,
  mobile text,
  email text,
  tax_id text,
  pan text,
  billing_address text,
  billing_pincode text,
  shipping_address text,
  shipping_pincode text,
  state text,
  country text,
  payment_terms_days int,
  credit_limit numeric(14,2),
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  updated_by text,
  unique (workspace_id, code)
);
create index cu_customers_name_idx on cu_customers (workspace_id, lower(name));
create index cu_customers_mobile_idx on cu_customers (workspace_id, mobile);

create table cu_sites (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references cu_customers(id) on delete cascade,
  name text not null,
  address text,
  contact_person text,
  contact_mobile text,
  active boolean not null default true
);
create index cu_sites_customer_idx on cu_sites (customer_id);
`,
    },
  ],
};

export const zCustomerInput = z.object({
  code: zOptText(30),
  name: zName(),
  kind: z.enum(["company", "individual"]).default("company"),
  contactPerson: zOptText(120),
  mobile: zOptText(20),
  email: zEmail,
  taxId: zOptText(20),
  pan: zOptText(20),
  billingAddress: zOptText(1000),
  billingPincode: zOptText(12),
  shippingAddress: zOptText(1000),
  shippingPincode: zOptText(12),
  state: zOptText(80),
  country: zOptText(80),
  paymentTermsDays: z.number().int().min(0).max(365).nullish().transform((v) => v ?? null),
  creditLimit: zPositive.nullish().transform((v) => v ?? null),
  notes: zOptText(4000),
});
export type CustomerInput = z.input<typeof zCustomerInput>;

export const zSiteInput = z.object({
  name: zName(160),
  address: zOptText(1000),
  contactPerson: zOptText(120),
  contactMobile: zOptText(20),
});
export type SiteInput = z.input<typeof zSiteInput>;

export interface CustomersOptions {
  db: Pool | Db;
  /** Number pattern for customer codes. Default "CUST-{seq:5}". */
  codePattern?: string;
  /** If set, a new customer whose mobile is already on file is refused. Default false. */
  uniqueMobile?: boolean;
}

export type Customers = ReturnType<typeof createCustomers>;

export function createCustomers(options: CustomersOptions) {
  const db = toDb(options.db);
  const codePattern = options.codePattern ?? "CUST-{seq:5}";
  const ws = (ctx: Ctx) => ctx.workspaceId;

  async function get(ctx: Ctx, id: string) {
    const c = await customers.one(db, { workspaceId: ws(ctx), id });
    if (!c) throw notFound("Customer");
    return { ...c, sites: await sites.find(db, { customerId: id }, { orderBy: "name" }) };
  }

  async function ownSite(q: Queryable, ctx: Ctx, siteId: string) {
    const { rows } = await q.query(
      `select s.id from cu_sites s join cu_customers c on c.id = s.customer_id where s.id = $1 and c.workspace_id = $2`,
      [siteId, ws(ctx)],
    );
    if (!rows[0]) throw notFound("Site");
  }

  return {
    get,

    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { active?: boolean } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${customers.cols("c")} from cu_customers c
         where c.workspace_id = $1 and ($2::boolean is null or c.active = $2)
           and ($3::text is null or c.name ilike '%' || $3 || '%' or c.code ilike '%' || $3 || '%'
                or c.mobile ilike '%' || $3 || '%' or c.email ilike '%' || $3 || '%')
         order by c.name limit $4 offset $5`,
        [ws(ctx), query.active ?? null, search || null, limit, offset],
      );
      return rows.map(customers.map);
    },

    async create(ctx: Ctx, input: CustomerInput) {
      const d = zCustomerInput.parse(input);
      return db.tx(async (q) => {
        if (options.uniqueMobile && d.mobile) {
          const same = await customers.one(q, { workspaceId: ws(ctx), mobile: d.mobile });
          if (same) throw conflict(`A customer with mobile ${d.mobile} already exists (${same.code}).`);
        }
        const code = d.code ?? (await nextNumber(q, ctx, "customers.customer", codePattern, today(ctx)));
        const c = await customers.insert(q, { ...d, code, workspaceId: ws(ctx), createdBy: ctx.actor ?? null, updatedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "customers", entity: "customer", entityId: c.id, ref: code, action: "create" });
        return c;
      });
    },

    async update(ctx: Ctx, id: string, input: Partial<CustomerInput>) {
      const d = zCustomerInput.partial().parse(input);
      return db.tx(async (q) => {
        const before = await customers.one(q, { workspaceId: ws(ctx), id }, { lock: true });
        if (!before) throw notFound("Customer");
        const [c] = await customers.update(q, { id }, { ...d, code: d.code ?? undefined, updatedAt: new Date().toISOString(), updatedBy: ctx.actor ?? null });
        const changed = Object.keys(d).filter((k) => (before as any)[k] !== (d as any)[k]);
        await audit(q, ctx, { module: "customers", entity: "customer", entityId: id, ref: before.code, action: "update", details: { changed } });
        return c!;
      });
    },

    async setActive(ctx: Ctx, id: string, active: boolean) {
      return db.tx(async (q) => {
        const [c] = await customers.update(q, { workspaceId: ws(ctx), id }, { active, updatedAt: new Date().toISOString(), updatedBy: ctx.actor ?? null });
        if (!c) throw notFound("Customer");
        await audit(q, ctx, { module: "customers", entity: "customer", entityId: id, ref: c.code, action: active ? "activate" : "deactivate" });
        return c;
      });
    },

    async addSite(ctx: Ctx, customerId: string, input: SiteInput) {
      const d = zSiteInput.parse(input);
      return db.tx(async (q) => {
        const c = await customers.one(q, { workspaceId: ws(ctx), id: customerId });
        if (!c) throw notFound("Customer");
        const s = await sites.insert(q, { ...d, customerId });
        await audit(q, ctx, { module: "customers", entity: "site", entityId: s.id, ref: c.code, action: "create", details: { name: s.name } });
        return s;
      });
    },

    async updateSite(ctx: Ctx, siteId: string, input: Partial<SiteInput> & { active?: boolean }) {
      const d = zSiteInput.partial().extend({ active: z.boolean().optional() }).parse(input);
      return db.tx(async (q) => {
        await ownSite(q, ctx, siteId);
        const [s] = await sites.update(q, { id: siteId }, d);
        await audit(q, ctx, { module: "customers", entity: "site", entityId: siteId, action: "update", details: d });
        return s!;
      });
    },

    /** Checks a site belongs to the customer (used by modules that record a site on a document). */
    async assertSite(ctx: Ctx, customerId: string, siteId: string) {
      const s = await sites.one(db, { id: siteId, customerId });
      const c = s && (await customers.one(db, { id: customerId, workspaceId: ws(ctx) }));
      if (!c) throw notFound("Site of this customer");
      return s!;
    },

    /** The PartyDirectory other modules use to copy customer details onto documents. */
    directory(): PartyDirectory {
      return {
        async get(q, workspaceId, id) {
          const c = await customers.one(q, { workspaceId, id });
          return c && toParty(c);
        },
      };
    },

    withTx: (q: Queryable) => createCustomers({ ...options, db: inTransaction(q) }),
  };
}

export function toParty(c: Customer): Party {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    taxId: c.taxId,
    email: c.email,
    mobile: c.mobile,
    state: c.state,
    billingAddress: c.billingAddress,
    billingPincode: c.billingPincode,
    shippingAddress: c.shippingAddress || c.billingAddress,
    shippingPincode: c.shippingPincode || c.billingPincode,
    paymentTerms: c.paymentTermsDays === null ? null : `${c.paymentTermsDays} days`,
    active: c.active,
  };
}

export function customerRoutes(service: Customers): RouteGroup {
  const listQuery = zListQuery.extend({ active: z.enum(["true", "false"]).transform((v) => v === "true").optional() });
  return {
    prefix: "customers",
    routes: [
      route.get("", "customers.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "customers.manage", (ctx, { body }) => service.create(ctx, body as CustomerInput)),
      route.get(":id", "customers.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.patch(":id", "customers.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as CustomerInput)),
      route.post(":id/active", "customers.manage", (ctx, { params, body }) =>
        service.setActive(ctx, params.id!, z.object({ active: z.boolean() }).parse(body).active),
      ),
      route.post(":id/sites", "customers.manage", (ctx, { params, body }) => service.addSite(ctx, params.id!, body as SiteInput)),
      route.patch("sites/:siteId", "customers.manage", (ctx, { params, body }) => service.updateSite(ctx, params.siteId!, body as SiteInput)),
    ],
  };
}
