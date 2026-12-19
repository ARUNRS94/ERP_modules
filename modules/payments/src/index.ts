import { z } from "zod";
import {
  audit,
  conflict,
  defineTable,
  EPSILON,
  ErpError,
  inTransaction,
  invalid,
  nextNumber,
  notFound,
  round2,
  route,
  today,
  toDb,
  zDate,
  zListQuery,
  zOptRef,
  zOptText,
  zPositive,
  zText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type PaidLookup,
  type PartyDirectory,
  type PayableSource,
  type Pool,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

export type Direction = "in" | "out";
export const DEFAULT_MODES = ["upi", "bank_transfer", "cash", "card", "cheque", "other"] as const;

export interface Payment {
  id: string;
  workspaceId: string;
  paymentNo: string;
  /** in = received from a customer, out = paid to a vendor or payee. */
  direction: Direction;
  partyId: string | null;
  partyName: string;
  /** The document it settles, e.g. ("sales-order", id, "SO-00012"); null when on account. */
  againstType: string | null;
  againstId: string | null;
  againstNo: string | null;
  paymentDate: string;
  amount: number;
  mode: string;
  reference: string | null;
  remarks: string | null;
  /** Received before the document was invoiced. */
  isAdvance: boolean;
  voided: boolean;
  voidReason: string | null;
  voidedAt: string | null;
  voidedBy: string | null;
  createdAt: string;
  createdBy: string | null;
}

const payments = defineTable<Payment>("pm_payments", {
  id: "text",
  workspaceId: "text",
  paymentNo: "text",
  direction: "text",
  partyId: "text",
  partyName: "text",
  againstType: "text",
  againstId: "text",
  againstNo: "text",
  paymentDate: "date",
  amount: "num",
  mode: "text",
  reference: "text",
  remarks: "text",
  isAdvance: "bool",
  voided: "bool",
  voidReason: "text",
  voidedAt: "time",
  voidedBy: "text",
  createdAt: "time",
  createdBy: "text",
});

export const manifest: ModuleManifest = {
  name: "payments",
  dependsOn: ["core"],
  permissions: {
    "payments.view": "See receipts and payments",
    "payments.receive": "Record money received",
    "payments.pay": "Record money paid out",
    "payments.void": "Void receipts and payments",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table pm_payments (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  payment_no text not null,
  direction text not null check (direction in ('in', 'out')),
  party_id text,
  party_name text not null,
  against_type text,
  against_id text,
  against_no text,
  payment_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  mode text not null,
  reference text,
  remarks text,
  is_advance boolean not null default false,
  voided boolean not null default false,
  void_reason text,
  voided_at timestamptz,
  voided_by text,
  created_at timestamptz not null default now(),
  created_by text,
  unique (workspace_id, payment_no),
  check ((against_type is null) = (against_id is null))
);
create index pm_payments_against_idx on pm_payments (workspace_id, against_type, against_id) where not voided;
create index pm_payments_party_idx on pm_payments (workspace_id, direction, party_id);
create index pm_payments_date_idx on pm_payments (workspace_id, payment_date desc);
`,
    },
  ],
};

export const zPaymentInput = z.object({
  direction: z.enum(["in", "out"]),
  /** Needed for payments on account; taken from the document otherwise. */
  partyId: zOptRef,
  /** For a payee with no record (petty cash, a driver). */
  partyName: zOptText(200),
  against: z.object({ type: zText(40).min(1), id: zText(100).min(1) }).nullish(),
  paymentDate: zDate.optional(),
  amount: zPositive,
  mode: zText(30).min(1, "Choose how it was paid."),
  reference: zOptText(120),
  remarks: zOptText(2000),
  /** Record it even though it looks like a duplicate. */
  allowDuplicate: z.boolean().default(false),
});
export type PaymentInput = z.input<typeof zPaymentInput>;

/** A kind of document payments can be recorded against. */
export interface PayableDocType {
  /** Which way money moves for this document: in for sales orders and invoices, out for POs and bills. */
  direction: Direction;
  source: PayableSource;
  /** Shown in messages, e.g. "order". Defaults to the type key. */
  label?: string;
}

export interface PaymentsOptions {
  db: Pool | Db;
  /** Document types by key, e.g. { "sales-order": { direction: "in", source: salesOrders.payable() } }. */
  documents?: Record<string, PayableDocType>;
  /** Names for payments on account. */
  customers?: PartyDirectory;
  vendors?: PartyDirectory;
  modes?: readonly string[];
  /** Default "RCPT-{seq:5}". */
  receiptPattern?: string;
  /** Default "PAY-{seq:5}". */
  paymentPattern?: string;
  yearStartMonth?: number;
}

export type Payments = ReturnType<typeof createPayments>;

export function createPayments(options: PaymentsOptions) {
  const db = toDb(options.db);
  const documents = options.documents ?? {};
  const modes = options.modes ?? DEFAULT_MODES;

  async function paidAgainst(q: Queryable, workspaceId: string, type: string, id: string) {
    const { rows } = await q.query(
      `select coalesce(sum(amount), 0)::float8 as paid from pm_payments
       where workspace_id = $1 and against_type = $2 and against_id = $3 and not voided`,
      [workspaceId, type, id],
    );
    return Number(rows[0].paid);
  }

  async function record(ctx: Ctx, input: PaymentInput) {
    const d = zPaymentInput.parse(input);
    if (!modes.includes(d.mode)) throw invalid(`Choose one of: ${modes.join(", ")}.`, "mode");
    return db.tx(async (q) => {
      let party: { id: string | null; name: string };
      let against: { type: string; id: string; no: string; doc: PayableDocType; total: number; invoiced: boolean } | null = null;

      if (d.against) {
        const type = documents[d.against.type];
        if (!type) throw invalid(`Payments can't be recorded against "${d.against.type}".`, "against");
        if (type.direction !== d.direction) throw invalid(`A ${type.label ?? d.against.type} takes money ${type.direction === "in" ? "in" : "out"}, not ${d.direction}.`, "direction");
        // Lock the document so two payments at once can't both pass the balance check.
        const doc = await type.source.get(q, ctx.workspaceId, d.against.id, true);
        if (!doc) throw notFound(type.label ?? "Document");
        if (doc.blocked) throw conflict(doc.blocked);
        if (d.partyId && doc.partyId && d.partyId !== doc.partyId) throw invalid(`${doc.no} belongs to ${doc.partyName}.`, "partyId");
        const balance = round2(doc.total - (await paidAgainst(q, ctx.workspaceId, d.against.type, d.against.id)));
        if (d.amount > balance + EPSILON) {
          throw conflict(
            balance > EPSILON
              ? `That is more than the ${balance.toFixed(2)} still due on ${doc.no}. Record the extra on account.`
              : `${doc.no} is already fully paid. Record the payment on account instead.`,
          );
        }
        party = { id: doc.partyId, name: doc.partyName };
        against = { type: d.against.type, id: d.against.id, no: doc.no, doc: type, total: doc.total, invoiced: doc.invoiced ?? false };
      } else {
        const directory = d.direction === "in" ? options.customers : options.vendors;
        const found = d.partyId && directory ? await directory.get(q, ctx.workspaceId, d.partyId) : null;
        if (d.partyId && directory && !found) throw notFound(d.direction === "in" ? "Customer" : "Vendor");
        const name = found?.name ?? d.partyName;
        if (!name) throw invalid("Choose who the payment is from or to.", "partyId");
        party = { id: d.partyId, name };
      }

      // Same reference, or the same party, amount and date, is probably entered twice.
      if (!d.allowDuplicate) {
        const { rows } = await q.query(
          `select payment_no from pm_payments where workspace_id = $1 and direction = $2 and not voided and (
             ($3::text is not null and lower(reference) = lower($3))
             or (coalesce(party_id, party_name) = coalesce($4, $5) and amount = $6 and payment_date = $7))`,
          [ctx.workspaceId, d.direction, d.reference, party.id, party.name, d.amount, d.paymentDate ?? today(ctx)],
        );
        if (rows.length) {
          throw new ErpError(
            409,
            `This looks like ${rows.map((r) => r.payment_no).join(", ")} (same reference, or same ${d.direction === "in" ? "payer" : "payee"}, amount and date). Record it anyway if it is a separate payment.`,
            "allowDuplicate",
          );
        }
      }

      const paymentDate = d.paymentDate ?? today(ctx);
      const paymentNo = await nextNumber(
        q,
        ctx,
        d.direction === "in" ? "payments.receipt" : "payments.payment",
        d.direction === "in" ? (options.receiptPattern ?? "RCPT-{seq:5}") : (options.paymentPattern ?? "PAY-{seq:5}"),
        paymentDate,
        options,
      );
      const p = await payments.insert(q, {
        workspaceId: ctx.workspaceId,
        paymentNo,
        direction: d.direction,
        partyId: party.id,
        partyName: party.name,
        againstType: against?.type ?? null,
        againstId: against?.id ?? null,
        againstNo: against?.no ?? null,
        paymentDate,
        amount: d.amount,
        mode: d.mode,
        reference: d.reference,
        remarks: d.remarks,
        isAdvance: d.direction === "in" && !!against && !against.invoiced,
        createdBy: ctx.actor ?? null,
      });
      await audit(q, ctx, {
        module: "payments",
        entity: "payment",
        entityId: p.id,
        ref: paymentNo,
        action: "create",
        details: { direction: d.direction, party: party.name, against: against?.no ?? "on account", amount: d.amount, mode: d.mode, reference: d.reference, duplicateConfirmed: d.allowDuplicate || undefined },
      });
      if (against?.doc.source.afterPayment) {
        await against.doc.source.afterPayment(q, ctx, against.id, { total: against.total, paid: await paidAgainst(q, ctx.workspaceId, against.type, against.id), paymentNo });
      }
      return p;
    });
  }

  return {
    record,
    modes: () => modes,

    async get(ctx: Ctx, id: string) {
      const p = await payments.one(db, { workspaceId: ctx.workspaceId, id });
      if (!p) throw notFound("Payment");
      return p;
    },

    async list(
      ctx: Ctx,
      query: z.input<typeof zListQuery> & {
        direction?: Direction;
        partyId?: string;
        againstType?: string;
        againstId?: string;
        mode?: string;
        from?: string;
        to?: string;
        includeVoided?: boolean;
      } = {},
    ) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${payments.cols("p")} from pm_payments p
         where p.workspace_id = $1 and ($2::text is null or p.direction = $2) and ($3::text is null or p.party_id = $3)
           and ($4::text is null or p.against_type = $4) and ($5::text is null or p.against_id = $5)
           and ($6::text is null or p.mode = $6) and ($7::date is null or p.payment_date >= $7) and ($8::date is null or p.payment_date <= $8)
           and ($9::boolean or not p.voided)
           and ($10::text is null or p.payment_no ilike '%' || $10 || '%' or p.party_name ilike '%' || $10 || '%'
                or p.reference ilike '%' || $10 || '%' or p.against_no ilike '%' || $10 || '%')
         order by p.payment_date desc, p.payment_no desc limit $11 offset $12`,
        [
          ctx.workspaceId, query.direction ?? null, query.partyId ?? null, query.againstType ?? null, query.againstId ?? null,
          query.mode ?? null, query.from ?? null, query.to ?? null, query.includeVoided ?? false, search || null, limit, offset,
        ],
      );
      return rows.map(payments.map);
    },

    /** Voids a payment (it stays on record). A reason is required. */
    async void(ctx: Ctx, id: string, reason: string) {
      const why = z.string().trim().min(1, "Give a reason for voiding.").max(1000).parse(reason);
      return db.tx(async (q) => {
        const p = await payments.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true });
        if (!p) throw notFound("Payment");
        if (p.voided) throw conflict(`${p.paymentNo} is already voided.`);
        const [voided] = await payments.update(q, { id }, { voided: true, voidReason: why, voidedAt: new Date().toISOString(), voidedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "payments", entity: "payment", entityId: id, ref: p.paymentNo, action: "void", details: { reason: why, amount: p.amount, against: p.againstNo } });
        return voided!;
      });
    },

    /** Paid so far against each of the given documents. */
    async balances(ctx: Ctx, type: string, ids: string[]) {
      if (!ids.length) return new Map<string, number>();
      const { rows } = await db.query(
        `select against_id, sum(amount)::float8 as paid from pm_payments
         where workspace_id = $1 and against_type = $2 and against_id = any($3::text[]) and not voided group by against_id`,
        [ctx.workspaceId, type, ids],
      );
      return new Map(rows.map((r) => [r.against_id as string, Number(r.paid)]));
    },

    /** Money received and paid by a party: against documents, and on account (not yet allocated). */
    async partySummary(ctx: Ctx, partyId: string, direction: Direction) {
      const { rows } = await db.query(
        `select coalesce(sum(amount), 0)::float8 as total, coalesce(sum(amount) filter (where against_id is null), 0)::float8 as on_account,
                count(*)::int as count, max(payment_date)::text as last
         from pm_payments where workspace_id = $1 and party_id = $2 and direction = $3 and not voided`,
        [ctx.workspaceId, partyId, direction],
      );
      const r = rows[0];
      return { total: Number(r.total), onAccount: Number(r.on_account), count: r.count as number, lastPaymentDate: r.last as string | null };
    },

    /**
     * Every receipt (credit) and payment (debit) in a period with a running balance, optionally for one
     * document number: the accounting view of money in and out.
     */
    async ledger(ctx: Ctx, query: { from?: string; to?: string; againstNo?: string; partyId?: string } = {}) {
      const { rows } = await db.query(
        `select ${payments.cols("p")} from pm_payments p
         where p.workspace_id = $1 and not p.voided and ($2::date is null or p.payment_date >= $2) and ($3::date is null or p.payment_date <= $3)
           and ($4::text is null or p.against_no = $4) and ($5::text is null or p.party_id = $5)
         order by p.payment_date, p.created_at`,
        [ctx.workspaceId, query.from ?? null, query.to ?? null, query.againstNo ?? null, query.partyId ?? null],
      );
      let balance = 0;
      const entries = rows.map(payments.map).map((p) => {
        const credit = p.direction === "in" ? p.amount : 0;
        const debit = p.direction === "out" ? p.amount : 0;
        balance = round2(balance + credit - debit);
        return { ...p, credit, debit, balance };
      });
      return {
        entries,
        totalIn: round2(entries.reduce((a, e) => a + e.credit, 0)),
        totalOut: round2(entries.reduce((a, e) => a + e.debit, 0)),
        net: balance,
      };
    },

    /** For other modules: how much has been paid against one of their documents. */
    paidLookup(): PaidLookup {
      return { paidAgainst };
    },

    /** Feeds money received into the cash flow module (pass it in its incomeProviders). */
    cashflowIncome(source = "payment") {
      return {
        source,
        async list({ workspaceId, from }: { workspaceId: string; from: string }) {
          const { rows } = await db.query(
            `select id::text as "externalId", payment_date::text as date, amount::float8 as amount,
                    party_name || coalesce(' · ' || against_no, '') as description
             from pm_payments where workspace_id = $1 and direction = 'in' and not voided and payment_date >= $2`,
            [workspaceId, from],
          );
          return rows as { externalId: string; date: string; amount: number; description: string }[];
        },
      };
    },

    withTx: (q: Queryable) => createPayments({ ...options, db: inTransaction(q) }),
  };
}

export function paymentRoutes(service: Payments): RouteGroup {
  const listQuery = zListQuery.extend({
    direction: z.enum(["in", "out"]).optional(),
    partyId: z.string().optional(),
    againstType: z.string().optional(),
    againstId: z.string().optional(),
    mode: z.string().optional(),
    from: zDate.optional(),
    to: zDate.optional(),
    includeVoided: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  });
  return {
    prefix: "payments",
    routes: [
      route.get("", "payments.view", (ctx, { query }) => service.list(ctx, listQuery.parse(query))),
      route.get("modes", "payments.view", () => service.modes()),
      route.get("ledger", "payments.view", (ctx, { query }) =>
        service.ledger(ctx, z.object({ from: zDate.optional(), to: zDate.optional(), againstNo: z.string().optional(), partyId: z.string().optional() }).parse(query)),
      ),
      route.post("receipts", "payments.receive", (ctx, { body }) => service.record(ctx, { ...(body as object), direction: "in" } as PaymentInput)),
      route.post("payouts", "payments.pay", (ctx, { body }) => service.record(ctx, { ...(body as object), direction: "out" } as PaymentInput)),
      route.get(":id", "payments.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.post(":id/void", "payments.void", (ctx, { params, body }) => service.void(ctx, params.id!, z.object({ reason: z.string() }).parse(body).reason)),
    ],
  };
}
