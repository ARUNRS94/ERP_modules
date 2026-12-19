import { z } from "zod";
import {
  audit,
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
  zRef,
  type Ctx,
  type Db,
  type ModuleManifest,
  type PartyDirectory,
  type Pool,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

export interface Vendor {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  /** Free text such as "Material", "Labour", "Printing", "Transport". */
  vendorType: string | null;
  contactPerson: string | null;
  mobile: string | null;
  email: string | null;
  address: string | null;
  state: string | null;
  taxId: string | null;
  pan: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNo: string | null;
  bankIfsc: string | null;
  upiId: string | null;
  paymentTerms: string | null;
  /** Category ids (from the catalog) the vendor supplies. */
  categoryIds: string[];
  /** 1–5, optional. */
  rating: number | null;
  status: "active" | "inactive";
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

const vendors = defineTable<Vendor>("vn_vendors", {
  id: "text",
  workspaceId: "text",
  code: "text",
  name: "text",
  vendorType: "text",
  contactPerson: "text",
  mobile: "text",
  email: "text",
  address: "text",
  state: "text",
  taxId: "text",
  pan: "text",
  bankName: "text",
  bankAccountName: "text",
  bankAccountNo: "text",
  bankIfsc: "text",
  upiId: "text",
  paymentTerms: "text",
  categoryIds: "json",
  rating: "int",
  status: "text",
  notes: "text",
  createdAt: "time",
  createdBy: "text",
  updatedAt: "time",
  updatedBy: "text",
});

export const manifest: ModuleManifest = {
  name: "vendors",
  dependsOn: ["core"],
  permissions: { "vendors.view": "See vendors", "vendors.manage": "Add and change vendors" },
  migrations: [
    {
      name: "001_init",
      sql: `
create table vn_vendors (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  code text not null,
  name text not null,
  vendor_type text,
  contact_person text,
  mobile text,
  email text,
  address text,
  state text,
  tax_id text,
  pan text,
  bank_name text,
  bank_account_name text,
  bank_account_no text,
  bank_ifsc text,
  upi_id text,
  payment_terms text,
  category_ids jsonb not null default '[]'::jsonb,
  rating smallint check (rating between 1 and 5),
  status text not null default 'active' check (status in ('active', 'inactive')),
  notes text,
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  updated_by text,
  unique (workspace_id, code)
);
create index vn_vendors_name_idx on vn_vendors (workspace_id, lower(name));
`,
    },
  ],
};

export const zVendorInput = z.object({
  code: zOptText(30),
  name: zName(),
  vendorType: zOptText(60),
  contactPerson: zOptText(120),
  mobile: zOptText(20),
  email: zEmail,
  address: zOptText(1000),
  state: zOptText(80),
  taxId: zOptText(20),
  pan: zOptText(20),
  bankName: zOptText(120),
  bankAccountName: zOptText(160),
  bankAccountNo: zOptText(40),
  bankIfsc: zOptText(20),
  upiId: zOptText(80),
  paymentTerms: zOptText(200),
  categoryIds: z.array(zRef).max(100).default([]),
  rating: z.number().int().min(1).max(5).nullish().transform((v) => v ?? null),
  notes: zOptText(4000),
});
export type VendorInput = z.input<typeof zVendorInput>;

export interface VendorsOptions {
  db: Pool | Db;
  /** Number pattern for vendor codes. Default "VEN-{seq:4}". */
  codePattern?: string;
}

export type Vendors = ReturnType<typeof createVendors>;

export function createVendors(options: VendorsOptions) {
  const db = toDb(options.db);
  const codePattern = options.codePattern ?? "VEN-{seq:4}";

  async function get(ctx: Ctx, id: string) {
    const v = await vendors.one(db, { workspaceId: ctx.workspaceId, id });
    if (!v) throw notFound("Vendor");
    return v;
  }

  return {
    get,

    async list(ctx: Ctx, query: z.input<typeof zListQuery> & { status?: "active" | "inactive"; categoryId?: string } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${vendors.cols("v")} from vn_vendors v
         where v.workspace_id = $1 and ($2::text is null or v.status = $2)
           and ($3::text is null or v.category_ids ? $3)
           and ($4::text is null or v.name ilike '%' || $4 || '%' or v.code ilike '%' || $4 || '%' or v.mobile ilike '%' || $4 || '%')
         order by v.name limit $5 offset $6`,
        [ctx.workspaceId, query.status ?? null, query.categoryId ?? null, search || null, limit, offset],
      );
      return rows.map(vendors.map);
    },

    async create(ctx: Ctx, input: VendorInput) {
      const d = zVendorInput.parse(input);
      return db.tx(async (q) => {
        const code = d.code ?? (await nextNumber(q, ctx, "vendors.vendor", codePattern, today(ctx)));
        const v = await vendors.insert(q, { ...d, code, workspaceId: ctx.workspaceId, createdBy: ctx.actor ?? null, updatedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "vendors", entity: "vendor", entityId: v.id, ref: code, action: "create" });
        return v;
      });
    },

    async update(ctx: Ctx, id: string, input: Partial<VendorInput>) {
      const d = zVendorInput.partial().parse(input);
      return db.tx(async (q) => {
        const [v] = await vendors.update(q, { workspaceId: ctx.workspaceId, id }, { ...d, code: d.code ?? undefined, updatedAt: new Date().toISOString(), updatedBy: ctx.actor ?? null });
        if (!v) throw notFound("Vendor");
        await audit(q, ctx, { module: "vendors", entity: "vendor", entityId: id, ref: v.code, action: "update", details: { changed: Object.keys(d) } });
        return v;
      });
    },

    async setStatus(ctx: Ctx, id: string, status: "active" | "inactive") {
      return db.tx(async (q) => {
        const [v] = await vendors.update(q, { workspaceId: ctx.workspaceId, id }, { status, updatedAt: new Date().toISOString(), updatedBy: ctx.actor ?? null });
        if (!v) throw notFound("Vendor");
        await audit(q, ctx, { module: "vendors", entity: "vendor", entityId: id, ref: v.code, action: "status", details: { to: status } });
        return v;
      });
    },

    /** The PartyDirectory purchasing, expenses and payments use to copy vendor details. */
    directory(): PartyDirectory {
      return {
        async get(q, workspaceId, id) {
          const v = await vendors.one(q, { workspaceId, id });
          return (
            v && {
              id: v.id,
              code: v.code,
              name: v.name,
              taxId: v.taxId,
              email: v.email,
              mobile: v.mobile,
              state: v.state,
              billingAddress: v.address,
              paymentTerms: v.paymentTerms,
              active: v.status === "active",
            }
          );
        },
      };
    },

    withTx: (q: Queryable) => createVendors({ ...options, db: inTransaction(q) }),
  };
}

export function vendorRoutes(service: Vendors): RouteGroup {
  const listQuery = zListQuery.extend({
    status: z.enum(["active", "inactive"]).optional(),
    categoryId: z.string().max(100).optional(),
  });
  return {
    prefix: "vendors",
    routes: [
      route.get("", "vendors.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.post("", "vendors.manage", (ctx, { body }) => service.create(ctx, body as VendorInput)),
      route.get(":id", "vendors.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.patch(":id", "vendors.manage", (ctx, { params, body }) => service.update(ctx, params.id!, body as VendorInput)),
      route.post(":id/status", "vendors.manage", (ctx, { params, body }) =>
        service.setStatus(ctx, params.id!, z.object({ status: z.enum(["active", "inactive"]) }).parse(body).status),
      ),
    ],
  };
}
