import { z } from "zod";
import { isDate } from "./dates";
import { CashflowError, type Cashflow } from "./service";

export interface CashflowContext {
  /** The company whose clients this person works with. Clients of other companies are invisible. */
  tenantId: string;
  /** Limits this person to some clients. Leave out for all of the company's clients. */
  clientIds?: string[];
  readOnly?: boolean;
  /** The signed-in person's name or email, recorded in the audit log. */
  actor?: string;
}

type Maybe<T> = T | null | Promise<T | null>;

export interface HandlerOptions {
  cashflow: Cashflow;
  /** Where the handler is mounted, e.g. "/api/cashflow". */
  basePath: string;
  /** Identifies the signed-in user. Return null to refuse the request. */
  getContext(request: Request): Maybe<CashflowContext>;
  /** Identifies a server sending income to POST {basePath}/income. Leave out to switch that endpoint off. */
  getIngestContext?(request: Request): Maybe<{ tenantId: string; actor?: string }>;
}

const MAX = 1_000_000_000_000;
const date = z
  .string()
  .refine(isDate, "Use a real date as YYYY-MM-DD.")
  .refine((d) => d >= "1970" && d < "2200", "The date is out of range.");
const month = z.string().regex(/^(19[7-9]\d|2[01]\d\d)-(0[1-9]|1[0-2])$/, "Use a month as YYYY-MM.");
const name = z.string().trim().min(1, "Enter a name.").max(80, "Use 80 characters or fewer.");
const amount = z.number("Enter an amount.").min(-MAX, "That amount is too large.").max(MAX, "That amount is too large.");
const view = z.enum(["week", "month"]);
const id = z.uuid();
const currency = z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code, such as USD.");

const period = z.object({ view, start: date });
const entry = z.object({ itemId: id, date, amount, note: z.string().trim().max(500).default("") });

const schemas = {
  report: z.object({ view, month, today: date }),
  settings: z
    .object({
      currency,
      weekStart: z.int().min(0).max(6),
      yearStartMonth: z.int().min(1).max(12),
      openingBalance: amount,
      openingDate: date,
      minimumBalance: amount,
    })
    .partial(),
  category: z.object({ name, kind: z.enum(["income", "expense"]) }),
  rename: z.object({ name }),
  item: z.object({ categoryId: id, name }),
  itemChanges: z.object({ name, categoryId: id }).partial(),
  plan: z.object({ itemId: id, view, start: date, amount: amount.min(0, "A plan can't be negative.") }),
  move: z
    .object({
    from: period,
    to: period,
    items: z
      .array(z.object({ itemId: id, amount: amount.positive("Enter an amount above 0.") }))
      .max(500),
    commitmentIds: z.array(id).max(500).optional(),
    reason: z.string().trim().max(200).optional(),
  })
    .refine((m) => m.items.length + (m.commitmentIds?.length ?? 0) > 0, "Choose at least one thing to move."),
  versions: z.object({ itemId: id }),
  clients: z.object({ today: date, archived: z.enum(["include"]).optional(), refresh: z.enum(["no"]).optional() }),
  client: z.object({
    id: z.string().regex(/^[\w.:-]{1,100}$/, "Use letters, digits, dots, colons, dashes or underscores.").optional(),
    name,
    currency: currency.optional(),
    weekStart: z.int().min(0).max(6).optional(),
    yearStartMonth: z.int().min(1).max(12).optional(),
  }),
  clientChanges: z.object({ name, archived: z.boolean() }).partial(),
  commitments: z.object({ from: date, to: date, itemId: id.optional(), text: z.string().trim().max(200).optional() }),
  commitment: z.object({
    itemId: id,
    reference: z.string().trim().min(1, "Enter a reference, such as PO 123.").max(80),
    party: z.string().trim().max(120).default(""),
    amount: amount.positive("Enter an amount above 0."),
    date,
    note: z.string().trim().max(500).default(""),
  }),
  commitmentChanges: z
    .object({
      itemId: id,
      reference: z.string().trim().min(1, "Enter a reference, such as PO 123.").max(80),
      party: z.string().trim().max(120),
      amount: amount.positive("Enter an amount above 0."),
      note: z.string().trim().max(500),
    })
    .partial(),
  reschedule: z.object({ date, reason: z.string().trim().max(200).default("") }),
  cancel: z.object({ cancelled: z.boolean(), reason: z.string().trim().max(200).default("") }),
  payment: z.object({ date, amount: amount.positive("Enter an amount above 0."), note: z.string().trim().max(500).default("") }),
  restore: z.object({ itemId: id, version: z.int().min(1) }),
  audit: z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    before: z.coerce.number().int().positive().optional(),
    group: z.enum(["plan", "commitment", "entry", "item", "category", "client", "income", "settings"]).optional(),
  }),
  copy: z.object({ from: month, to: z.array(month).min(1).max(12) }),
  entries: z.object({ itemId: id, from: date, to: date }),
  entry,
  import: z.object({ entries: z.array(entry).min(1).max(5000) }),
  search: z.object({
    from: date.optional(),
    to: date.optional(),
    itemId: id.optional(),
    text: z.string().trim().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(20_000).default(500),
  }),
  repeat: z
    .object({ itemId: id, amount: amount.min(0, "A plan can't be negative."), from: date, to: date, every: z.int().min(1).max(52), unit: view })
    .refine((r) => r.to >= r.from, "The last date must be after the first.")
    .refine((r) => Number(r.to.slice(0, 4)) - Number(r.from.slice(0, 4)) <= 10, "Plan 10 years ahead at most."),
  source: z.object({ counted: z.boolean(), itemId: id }).partial(),
  income: z.object({
    /** The host app's id for the client the records belong to. */
    clientId: z.string().min(1).max(100),
    records: z
      .array(
        z.object({
          source: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/, 'Use a short lowercase name, such as "invoice".'),
          externalId: z.string().min(1).max(200),
          date,
          amount,
          description: z.string().max(500).optional(),
          currency: currency.optional(),
          status: z.enum(["active", "void"]).optional(),
        }),
      )
      .min(1)
      .max(500),
  }),
};

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });

/** Handles every module request. Uses the standard Request and Response, so it works in any modern framework. */
export function createCashflowHandler({ cashflow, basePath, getContext, getIngestContext }: HandlerOptions) {
  const base = basePath.replace(/\/$/, "");

  async function route(request: Request): Promise<unknown> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(`${base}/`)) throw new CashflowError(404, "Not found.");
    const parts = url.pathname.slice(base.length + 1).split("/").map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        throw new CashflowError(400, "The address is not valid.");
      }
    });

    // A cross-site form can't send JSON, so this also blocks forged requests.
    const isJson = request.headers.get("content-type")?.startsWith("application/json");
    if (["POST", "PUT", "PATCH"].includes(request.method) && !isJson) {
      throw new CashflowError(415, "Send the request as application/json.");
    }
    const body = async <S extends z.ZodType>(schema: S): Promise<z.output<S>> =>
      schema.parse(
        await request.json().catch(() => {
          throw new CashflowError(400, "The request body is not valid JSON.");
        }),
      );
    const query = <S extends z.ZodType>(schema: S): z.output<S> => schema.parse(Object.fromEntries(url.searchParams));

    if (request.method === "POST" && parts.join("/") === "income") {
      const context = await getIngestContext?.(request);
      if (!context) throw new CashflowError(401, "Missing or wrong key.");
      const { clientId, records } = await body(schemas.income);
      await cashflow.requireClient(context.tenantId, clientId);
      return cashflow.recordIncome(clientId, records, context.actor ?? "Connected app");
    }

    const context = await getContext(request);
    if (!context) throw new CashflowError(401, "Sign in again to continue.");
    const actor = context.actor ?? null;
    const writable = () => {
      if (context.readOnly) throw new CashflowError(403, "You can view this cash flow but not change it.");
    };
    if (parts[0] !== "clients") throw new CashflowError(404, "Not found.");
    const [, clientId, resource, target] = parts;

    // The company's client list.
    if (!clientId) {
      if (request.method === "GET") {
        const { today, archived, refresh } = query(schemas.clients);
        const list = await cashflow.listClients(context.tenantId, {
          today,
          ids: context.clientIds,
          ...(refresh === "no" ? { batch: 0 } : {}),
        });
        return archived ? list : { ...list, clients: list.clients.filter((c) => !c.archived) };
      }
      if (request.method === "POST") {
        writable();
        if (context.clientIds) throw new CashflowError(403, "Only people who can see every client can add one.");
        return cashflow.createClient(context.tenantId, await body(schemas.client), actor);
      }
      throw new CashflowError(404, "Not found.");
    }

    if (context.clientIds && !context.clientIds.includes(clientId)) throw new CashflowError(404, "That client doesn't exist.");
    await cashflow.requireClient(context.tenantId, clientId);
    const ws = clientId;
    const call = `${request.method} ${resource ?? ""}${target ? "/:id" : ""}${parts[4] ? `/${parts[4]}` : ""}`;

    if (call === "GET report") {
      return { ...(await cashflow.report(ws, query(schemas.report))), readOnly: context.readOnly ?? false };
    }
    if (call === "GET entries") return cashflow.listEntries(ws, query(schemas.entries));
    if (call === "GET audit") return cashflow.listAudit(ws, query(schemas.audit));
    if (call === "GET plan-versions") return cashflow.listPlanVersions(ws, query(schemas.versions).itemId);
    if (call === "GET search") return cashflow.searchEntries(ws, query(schemas.search));
    if (call === "GET commitments") return cashflow.listCommitments(ws, query(schemas.commitments));
    if (call === "GET commitments/:id/history") return cashflow.commitmentHistory(ws, id.parse(target));
    // Syncing only mirrors what the host app already holds, so read-only viewers may trigger it.
    if (call === "POST sync") return cashflow.syncIncome(ws);
    writable();

    const byId = () => id.parse(target);
    switch (call) {
      case "PATCH ":
        return cashflow.updateClient(context.tenantId, ws, await body(schemas.clientChanges), actor);
      case "PATCH settings":
        return cashflow.updateSettings(ws, await body(schemas.settings), actor);
      case "POST categories":
        return cashflow.addCategory(ws, await body(schemas.category), actor);
      case "PATCH categories/:id":
        return cashflow.renameCategory(ws, byId(), (await body(schemas.rename)).name, actor);
      case "DELETE categories/:id":
        return cashflow.removeCategory(ws, byId(), actor);
      case "POST items":
        return cashflow.addItem(ws, await body(schemas.item), actor);
      case "PATCH items/:id":
        return cashflow.updateItem(ws, byId(), await body(schemas.itemChanges), actor);
      case "DELETE items/:id":
        return cashflow.removeItem(ws, byId(), actor);
      case "PUT plans":
        return cashflow.setPlan(ws, await body(schemas.plan), actor);
      case "POST copy-plan": {
        const { from, to } = await body(schemas.copy);
        return cashflow.copyPlan(ws, from, to, actor);
      }
      case "POST move-plan":
        return cashflow.movePlans(ws, await body(schemas.move), actor);
      case "POST restore-plan": {
        const { itemId, version } = await body(schemas.restore);
        return cashflow.restorePlan(ws, itemId, version, actor);
      }
      case "POST repeat-plan":
        return cashflow.repeatPlan(ws, await body(schemas.repeat), actor);
      case "POST commitments":
        return cashflow.addCommitment(ws, await body(schemas.commitment), actor);
      case "PATCH commitments/:id":
        return cashflow.updateCommitment(ws, byId(), await body(schemas.commitmentChanges), actor);
      case "POST commitments/:id/reschedule":
        return cashflow.rescheduleCommitment(ws, byId(), await body(schemas.reschedule), actor);
      case "POST commitments/:id/cancel":
        return cashflow.setCommitmentCancelled(ws, byId(), await body(schemas.cancel), actor);
      case "POST commitments/:id/pay":
        return cashflow.payCommitment(ws, byId(), await body(schemas.payment), actor);
      case "POST import":
        return cashflow.importEntries(ws, (await body(schemas.import)).entries, actor);
      case "PATCH entries/:id":
        return cashflow.updateEntry(ws, byId(), await body(schemas.entry), actor);
      case "POST entries":
        return cashflow.addEntry(ws, await body(schemas.entry), actor);
      case "DELETE entries/:id":
        return cashflow.removeEntry(ws, byId(), actor);
      case "PATCH sources/:id":
        return cashflow.updateSource(ws, target!, await body(schemas.source), actor);
      default:
        throw new CashflowError(404, "Not found.");
    }
  }

  return async function handle(request: Request): Promise<Response> {
    try {
      return json((await route(request)) ?? { ok: true });
    } catch (error) {
      if (error instanceof CashflowError) return json({ error: error.message }, error.status);
      if (error instanceof z.ZodError) {
        const issue = error.issues[0]!;
        return json({ error: issue.message, field: issue.path.join(".") }, 400);
      }
      console.error("[cashflow]", error);
      return json({ error: "Something went wrong on the server. Try again." }, 500);
    }
  };
}
