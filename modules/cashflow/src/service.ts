import { closingBalances, distribute, spreadMonth, sumByPeriod, type DatedAmount } from "./calc";
import { addDays, addMonths, monthOf, monthPeriod, occurrences, periodsFor, sameDayIn, weeksOf } from "./dates";
import type { AuditEvent, AuditPage, ClientList, ClientSummary, Commitment, CommitmentHistory, Entry, EntryInput, EntryList, IncomeRecord, IncomeSource, Kind, Period, PeriodRef, PlanVersion, Report, Settings, View } from "./types";

export class CashflowError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The part of a pg Pool the module needs. */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}
export interface Pool extends Queryable {
  connect(): Promise<Queryable & { release(error?: boolean): void }>;
}

/** Lets the module pull income from the host app instead of waiting to be told. */
export interface IncomeProvider {
  source: string;
  /** Returns every record dated on or after `from`. Records it stops returning are removed. */
  list(query: { workspaceId: string; from: string }): Promise<Omit<IncomeRecord, "source">[]>;
}

export interface CashflowOptions {
  pool: Pool;
  incomeProviders?: IncomeProvider[];
  /** Used once, when a workspace is first opened. */
  defaults?: {
    currency?: string;
    weekStart?: number;
    yearStartMonth?: number;
    categories?: { name: string; kind: Kind; items?: string[] }[];
  };
}

const DEFAULT_CATEGORIES: { name: string; kind: Kind; items?: string[] }[] = [
  { name: "Income", kind: "income", items: ["Sales"] },
  { name: "Fixed expenses", kind: "expense", items: ["Rent", "Salaries"] },
  { name: "Variable expenses", kind: "expense", items: ["Supplies", "Travel"] },
];

const toMinor = (amount: number) => Math.round(amount * 100);
const toMajor = (amount: number | string) => Number(amount) / 100;

const toEntry = (r: any): Entry => ({
  id: r.id,
  itemId: r.item_id,
  date: r.date,
  amount: toMajor(r.amount),
  note: r.note,
  source: r.source,
  counted: r.counted,
});

// Entries from a source that is switched off stay visible but are left out of totals.
const COUNTED = `(e.source is null or exists (
  select 1 from cf_income_sources s where s.workspace_id = e.workspace_id and s.source = e.source and s.counted))`;

const toCommitment = (r: any): Commitment => ({
  id: r.id,
  itemId: r.item_id,
  reference: r.reference,
  party: r.party,
  amount: toMajor(r.amount),
  originalDate: r.original_date,
  dueDate: r.due_date,
  cancelled: r.cancelled,
  note: r.note,
  paid: toMajor(r.paid),
  paidDate: r.paid_date,
  moves: Number(r.moves),
});

const COMMITMENT_COLUMNS = `c.id, c.item_id, c.reference, c.party, c.amount, c.original_date::text as original_date,
  c.due_date::text as due_date, c.cancelled, c.note,
  coalesce((select sum(e.amount) from cf_entries e where e.commitment_id = c.id), 0) as paid,
  (select max(e.on_date)::text from cf_entries e where e.commitment_id = c.id) as paid_date,
  (select count(*) from cf_commitment_moves m where m.commitment_id = c.id) as moves`;

const toEvent = (r: any): AuditEvent => ({
  id: Number(r.id),
  at: new Date(r.at).toISOString(),
  actor: r.actor,
  action: r.action,
  itemId: r.item_id,
  details: r.details,
});

interface IncomeChange {
  source: string;
  externalId: string;
  change: "added" | "updated" | "removed";
  date: string;
  before?: number;
  after?: number;
}

/** An item's whole plan: hundredths by date. */
type Plan = Record<string, number>;
/** Who is making a change, for the audit log. Null when the host app doesn't say. */
type Actor = string | null;

export type Cashflow = ReturnType<typeof createCashflow>;

export function createCashflow({ pool, incomeProviders = [], defaults = {} }: CashflowOptions) {
  async function transaction<T>(run: (db: Queryable) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query("begin");
      const result = await run(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => (broken = true));
      throw error;
    } finally {
      client.release(broken);
    }
  }

  // ---- Audit log and plan versions ----

  /** Call inside the transaction that makes the change, so neither is saved without the other. */
  async function log(
    db: Queryable,
    workspaceId: string,
    actor: Actor,
    action: string,
    details: Record<string, unknown>,
    itemId: string | null = null,
  ) {
    const { rows } = await db.query(
      `insert into cf_audit (workspace_id, actor, action, item_id, details)
       values ($1, $2, $3, $4, $5::jsonb) returning id`,
      [workspaceId, actor, action, itemId, JSON.stringify(details)],
    );
    return rows[0].id as number;
  }

  async function plansOf(db: Queryable, itemIds: string[]) {
    const plans = new Map(itemIds.map((id): [string, Plan] => [id, {}]));
    const { rows } = await db.query(
      "select item_id, on_date::text as date, amount from cf_plans where item_id = any($1::uuid[]) order by on_date",
      [itemIds],
    );
    for (const r of rows) plans.get(r.item_id)![r.date] = Number(r.amount);
    return plans;
  }

  /** Every change to a plan goes through here: it locks the items, then logs and versions each plan that changed. */
  async function changePlans(
    db: Queryable,
    workspaceId: string,
    itemIds: string[],
    actor: Actor,
    action: string,
    mutate: () => Promise<void>,
    details: (item: { id: string; name: string }, before: Plan, after: Plan) => Record<string, unknown>,
    { alwaysLog = false } = {},
  ) {
    const { rows: items } = await db.query(
      "select id, name from cf_items where workspace_id = $1 and id = any($2::uuid[]) order by id for update",
      [workspaceId, itemIds],
    );
    const ids = items.map((i) => i.id as string);
    const before = await plansOf(db, ids);
    await mutate();
    const after = await plansOf(db, ids);
    let changed = 0;
    for (const item of items) {
      const [old, next] = [before.get(item.id)!, after.get(item.id)!];
      const same = JSON.stringify(old) === JSON.stringify(next);
      if (same && !alwaysLog) continue;
      const auditId = await log(db, workspaceId, actor, action, { item: item.name, ...details(item, old, next) }, item.id);
      if (same) continue;
      changed++;
      await db.query(
        `insert into cf_plan_versions (workspace_id, item_id, version, audit_id, plan)
         select $1, $2, coalesce(max(version), 0) + 1, $3, $4::jsonb from cf_plan_versions where item_id = $2`,
        [workspaceId, item.id, auditId, JSON.stringify(next)],
      );
    }
    return changed;
  }

  const within = (plan: Plan, p: Period) =>
    toMajor(Object.entries(plan).reduce((sum, [date, amount]) => (date >= p.from && date <= p.to ? sum + amount : sum), 0));

  /** Newest first. `group` is the first part of an action, such as "plan" or "entry". */
  async function listAudit(
    workspaceId: string,
    query: { limit: number; before?: number; group?: string },
  ): Promise<AuditPage> {
    const { rows } = await pool.query(
      `select id, at, actor, action, item_id, details from cf_audit
       where workspace_id = $1 and ($2::bigint is null or id < $2::bigint)
         and ($3::text is null or split_part(action, '.', 1) = $3::text)
       order by id desc limit $4`,
      [workspaceId, query.before ?? null, query.group ?? null, query.limit + 1],
    );
    return { events: rows.slice(0, query.limit).map(toEvent), more: rows.length > query.limit };
  }

  async function listPlanVersions(workspaceId: string, itemId: string): Promise<PlanVersion[]> {
    const { rows } = await pool.query(
      `select v.version, v.plan, a.id, a.at, a.actor, a.action, a.item_id, a.details
       from cf_plan_versions v join cf_audit a on a.id = v.audit_id
       where v.workspace_id = $1 and v.item_id = $2 order by v.version desc limit 50`,
      [workspaceId, itemId],
    );
    return rows.map((r) => {
      const months: Plan = {};
      for (const [date, amount] of Object.entries(r.plan as Plan)) {
        months[monthOf(date)] = (months[monthOf(date)] ?? 0) + amount;
      }
      const major = (plan: Plan) => Object.fromEntries(Object.entries(plan).map(([k, v]) => [k, toMajor(v)]));
      return { version: r.version, event: toEvent(r), months: major(months), dates: major(r.plan) };
    });
  }

  /** Brings back an item's whole plan from an earlier version, as a new version. */
  async function restorePlan(workspaceId: string, itemId: string, version: number, actor: Actor = null) {
    await transaction(async (db) => {
      await requireItem(db, workspaceId, itemId);
      const { rows } = await db.query(
        "select plan from cf_plan_versions where workspace_id = $1 and item_id = $2 and version = $3",
        [workspaceId, itemId, version],
      );
      if (!rows.length) throw new CashflowError(404, "That version no longer exists.");
      const plan = Object.entries(rows[0].plan as Plan);
      await changePlans(
        db,
        workspaceId,
        [itemId],
        actor,
        "plan.restore",
        async () => {
          await db.query("delete from cf_plans where item_id = $1", [itemId]);
          await db.query(
            `insert into cf_plans (workspace_id, item_id, on_date, amount)
             select $1, $2, d, a from unnest($3::date[], $4::bigint[]) as t(d, a)`,
            [workspaceId, itemId, plan.map(([d]) => d), plan.map(([, a]) => a)],
          );
        },
        () => ({ version }),
      );
    });
  }

  async function readSettings(workspaceId: string): Promise<Settings | null> {
    const { rows } = await pool.query(
      `select currency, week_start, year_start_month, opening_balance, minimum_balance,
              opening_date::text as opening_date
       from cf_workspaces where id = $1`,
      [workspaceId],
    );
    const row = rows[0];
    return row
      ? {
          currency: row.currency,
          weekStart: row.week_start,
          yearStartMonth: row.year_start_month,
          openingBalance: toMajor(row.opening_balance),
          openingDate: row.opening_date,
          minimumBalance: toMajor(row.minimum_balance),
        }
      : null;
  }

  /** Returns the workspace's settings, setting it up with starter categories on first use. */
  /** The client's settings. Clients are made with createClient. */
  async function open(workspaceId: string): Promise<Settings> {
    const settings = await readSettings(workspaceId);
    if (!settings) throw new CashflowError(404, "That client doesn't exist.");
    return settings;
  }

  // ---- Clients ----

  /** Adds a client with starter categories. Give your own id to match the host app's client id. */
  async function createClient(
    tenantId: string,
    input: { id?: string; name: string; currency?: string; weekStart?: number; yearStartMonth?: number },
    actor: Actor = null,
  ) {
    return transaction(async (db) => {
      const { rows } = await db.query(
        `insert into cf_workspaces (id, tenant_id, name, currency, week_start, year_start_month, opening_date)
         values (coalesce($1, gen_random_uuid()::text), $2, $3, $4, $5, $6, $7) on conflict do nothing returning id`,
        [
          input.id ?? null,
          tenantId,
          input.name,
          input.currency ?? defaults.currency ?? "USD",
          input.weekStart ?? defaults.weekStart ?? 1,
          input.yearStartMonth ?? defaults.yearStartMonth ?? 1,
          `${new Date().getUTCFullYear()}-01-01`,
        ],
      );
      if (!rows.length) throw new CashflowError(409, "A client with that id already exists.");
      const id = rows[0].id as string;
      for (const category of defaults.categories ?? DEFAULT_CATEGORIES) {
        const created = await db.query(
          "insert into cf_categories (workspace_id, name, kind) values ($1, $2, $3) returning id",
          [id, category.name, category.kind],
        );
        for (const item of category.items ?? []) {
          await db.query("insert into cf_items (workspace_id, category_id, name) values ($1, $2, $3)", [
            id,
            created.rows[0].id,
            item,
          ]);
        }
      }
      await log(db, id, actor, "client.add", { name: input.name });
      return { id };
    });
  }

  /** Checks that a client belongs to a company. Throws 404 otherwise, so ids can't be probed. */
  async function requireClient(tenantId: string, id: string) {
    const { rows } = await pool.query("select name, archived from cf_workspaces where id = $1 and tenant_id = $2", [
      id,
      tenantId,
    ]);
    if (!rows.length) throw new CashflowError(404, "That client doesn't exist.");
    return { id, name: rows[0].name as string, archived: rows[0].archived as boolean };
  }

  async function updateClient(
    tenantId: string,
    id: string,
    changes: { name?: string; archived?: boolean },
    actor: Actor = null,
  ) {
    await transaction(async (db) => {
      const { rows } = await db.query(
        "select name, archived from cf_workspaces where id = $1 and tenant_id = $2 for update",
        [id, tenantId],
      );
      const client = rows[0];
      if (!client) throw new CashflowError(404, "That client doesn't exist.");
      if (changes.name && changes.name !== client.name) {
        await db.query("update cf_workspaces set name = $2 where id = $1", [id, changes.name]);
        await log(db, id, actor, "client.rename", { before: client.name, after: changes.name });
      }
      if (changes.archived !== undefined && changes.archived !== client.archived) {
        await db.query("update cf_workspaces set archived = $2 where id = $1", [id, changes.archived]);
        await log(db, id, actor, changes.archived ? "client.archive" : "client.restore", { name: changes.name ?? client.name });
      }
    });
  }

  async function summarise(id: string, today: string): Promise<NonNullable<ClientSummary["figures"]>> {
    const month = monthPeriod(monthOf(today));
    const [r, extra] = await Promise.all([
      report(id, { view: "week", month: monthOf(today), today }),
      pool.query(
        `select
           count(*) filter (where open > 0 and due_date < $2) as overdue,
           coalesce(sum(open) filter (where open > 0 and due_date < $2), 0) as overdue_amount,
           (select count(distinct m.commitment_id) from cf_commitment_moves m
             where m.workspace_id = $1 and m.at >= $3::date and m.to_date > m.from_date) as pushed,
           (select max(at) from cf_audit a where a.workspace_id = $1 and a.action <> 'plan.start') as last_change
         from (select c.due_date, c.amount - coalesce((select sum(e.amount) from cf_entries e where e.commitment_id = c.id), 0) as open
               from cf_commitments c where c.workspace_id = $1 and not c.cancelled) x`,
        [id, today, month.from],
      ),
    ]);
    const sum = (kind: string, key: "planned" | "actual") =>
      toMajor(
        r.categories
          .filter((c) => c.kind === kind)
          .flatMap((c) => c.items.flatMap((i) => i[key]))
          .reduce((a, b) => a + toMinor(b), 0),
      );
    const row = extra.rows[0];
    const overdue = { count: Number(row.overdue), amount: toMajor(row.overdue_amount) };
    const soon = addDays(today, 28);
    const { firstBelow, lowest } = r.outlook;
    const status =
      overdue.count > 0 || (firstBelow && firstBelow.from <= soon) ? "attention" : firstBelow || Number(row.pushed) > 0 ? "watch" : "ok";
    return {
      balanceToday: r.balanceToday,
      minimumBalance: r.settings.minimumBalance,
      month: {
        incomePlanned: sum("income", "planned"),
        incomeActual: sum("income", "actual"),
        expensePlanned: sum("expense", "planned"),
        expenseActual: sum("expense", "actual"),
      },
      lowest,
      firstBelow,
      overdue,
      pushed: Number(row.pushed),
      lastChange: row.last_change ? new Date(row.last_change).toISOString() : null,
      status,
    };
  }

  /**
   * Every client of a company with its headline figures. Figures are kept from the last visit
   * and worked out again, a batch at a time, for clients that changed since or on a new day.
   */
  async function listClients(
    tenantId: string,
    { today, ids, batch = 25 }: { today: string; ids?: string[]; batch?: number },
  ): Promise<ClientList> {
    const query = () =>
      pool.query(
        `select w.id, w.name, w.archived, w.currency, s.data, s.as_of::text as as_of, s.audit_id,
                (select coalesce(max(a.id), 0) from cf_audit a where a.workspace_id = w.id) as latest
         from cf_workspaces w left join cf_client_summaries s on s.workspace_id = w.id
         where w.tenant_id = $1 and ($2::text[] is null or w.id = any($2::text[]))
         order by lower(w.name), w.id`,
        [tenantId, ids ?? null],
      );
    const stale = (r: any) => !r.data || r.as_of !== today || Number(r.audit_id) !== Number(r.latest);
    let { rows } = await query();
    const todo = rows.filter((r) => stale(r) && !r.archived).slice(0, batch);
    if (todo.length) {
      // A few at a time, so one visit doesn't take every database connection.
      for (let i = 0; i < todo.length; i += 4) {
        await Promise.all(
          todo.slice(i, i + 4).map(async (r) => {
            const data = await summarise(r.id, today);
            await pool.query(
              `insert into cf_client_summaries (workspace_id, as_of, audit_id, data) values ($1, $2, $3, $4::jsonb)
               on conflict (workspace_id) do update set as_of = $2, audit_id = $3, data = $4::jsonb`,
              [r.id, today, r.latest, JSON.stringify(data)],
            );
          }),
        );
      }
      ({ rows } = await query());
    }
    return {
      clients: rows.map((r) => ({
        id: r.id,
        name: r.name,
        archived: r.archived,
        currency: r.currency,
        // Archived clients keep their last figures; others wait for fresh ones.
        figures: r.data && (r.archived || !stale(r)) ? r.data : null,
      })),
      pending: rows.filter((r) => stale(r) && !r.archived).length,
    };
  }

  async function plansBetween(db: Queryable, workspaceId: string, from: string, to: string, itemId?: string) {
    const { rows } = await db.query(
      `select item_id, on_date::text as date, amount from cf_plans
       where workspace_id = $1 and on_date between $2 and $3 and ($4::uuid is null or item_id = $4::uuid)`,
      [workspaceId, from, to, itemId ?? null],
    );
    return rows.map((r): DatedAmount => ({ itemId: r.item_id, date: r.date, amount: Number(r.amount) }));
  }

  async function report(
    workspaceId: string,
    { view, month, today }: { view: View; month: string; today: string },
  ): Promise<Omit<Report, "readOnly">> {
    const settings = await open(workspaceId);
    const { weekStart, yearStartMonth, openingDate } = settings;
    const periods = periodsFor(view, month, weekStart, yearStartMonth);
    const from = periods[0]!.from;
    const to = periods[periods.length - 1]!.to;
    const currentWeek = weeksOf(monthOf(today), weekStart).find((w) => today <= w.to)!;
    // Projected balances need everything from the current week on, even if the view starts later.
    const since = from < currentWeek.from ? from : currentWeek.from;
    const comingWeeks = Array.from({ length: 13 }, (_, i) => weeksOf(addMonths(monthOf(today), i), weekStart))
      .flat()
      .filter((w) => w.to >= today);
    const comingEnd = comingWeeks[comingWeeks.length - 1]!.to;
    const until = to > comingEnd ? to : comingEnd;

    const { rows: clientRows } = await pool.query("select name, archived from cf_workspaces where id = $1", [workspaceId]);
    const [lines, plain, entries, totals, sources, commitmentRows] = await Promise.all([
      pool.query(
        `select c.id as category_id, c.name as category, c.kind, c.archived as category_archived,
                i.id, i.name, i.archived
         from cf_categories c left join cf_items i on i.category_id = c.id
         where c.workspace_id = $1 order by (c.kind = 'income') desc, c.position, i.position`,
        [workspaceId],
      ),
      plansBetween(pool, workspaceId, since, until),
      pool.query(
        `select e.item_id, e.on_date::text as date, e.commitment_id is not null as linked, sum(e.amount) as amount
         from cf_entries e
         where e.workspace_id = $1 and e.on_date between $2 and $3 and ${COUNTED}
         group by e.item_id, e.on_date, linked`,
        [workspaceId, since, until],
      ),
      pool.query(
        `select coalesce(sum(signed) filter (where on_date < $3), 0) as before,
                coalesce(sum(signed) filter (where on_date <= $4), 0) as today
         from (select e.on_date, case c.kind when 'income' then e.amount else -e.amount end as signed
               from cf_entries e join cf_items i on i.id = e.item_id join cf_categories c on c.id = i.category_id
               where e.workspace_id = $1 and e.on_date >= $2 and ${COUNTED}) x`,
        [workspaceId, openingDate, since, today],
      ),
      pool.query("select source, label, item_id, counted from cf_income_sources where workspace_id = $1 order by label", [
        workspaceId,
      ]),
      // Open ones of any age, because overdue commitments are still to be paid.
      pool.query(
        `select c.item_id, c.due_date::text as date, c.amount,
                c.amount - coalesce((select sum(e.amount) from cf_entries e where e.commitment_id = c.id), 0) as open
         from cf_commitments c where c.workspace_id = $1 and not c.cancelled and c.due_date <= $2`,
        [workspaceId, until],
      ),
    ]);

    const dated = (r: any, amount: string | number): DatedAmount => ({ itemId: r.item_id, date: r.date, amount: Number(amount) });
    const unlinked = entries.rows.filter((r) => !r.linked).map((r) => dated(r, r.amount));
    const linked = entries.rows.filter((r) => r.linked).map((r) => dated(r, r.amount));
    const committed = commitmentRows.rows.map((r) => dated(r, r.amount));
    const planned = [...plain, ...committed];
    const stillOpen = commitmentRows.rows
      .filter((r) => Number(r.open) > 0)
      .map((r) => dated({ ...r, date: r.date > currentWeek.from ? r.date : currentWeek.from }, r.open));
    const actual = entries.rows.map((r): DatedAmount => ({ itemId: r.item_id, date: r.date, amount: Number(r.amount) }));
    const categories = new Map<string, Report["categories"][number]>();
    const kinds = new Map<string, Kind>();
    const perItem = (rows: DatedAmount[], id: string) =>
      sumByPeriod(
        rows.filter((r) => r.itemId === id),
        periods,
      ).map(toMajor);

    for (const row of lines.rows) {
      let category = categories.get(row.category_id);
      if (!category) {
        category = { id: row.category_id, name: row.category, kind: row.kind, archived: row.category_archived, items: [] };
        categories.set(category.id, category);
      }
      if (!row.id) continue;
      kinds.set(row.id, row.kind);
      const item = {
        id: row.id,
        name: row.name,
        archived: row.archived,
        planned: perItem(planned, row.id),
        actual: perItem(actual, row.id),
        committed: perItem(committed, row.id),
      };
      // Removed items still show in periods where they have history.
      if (!item.archived || [...item.planned, ...item.actual].some((x) => x !== 0)) category.items.push(item);
    }

    const opening = toMinor(settings.openingBalance);
    const closing = (of: Period[]) =>
      closingBalances({
        periods: of,
        today,
        weekStart,
        openingDate,
        startBalance: opening + Number(totals.rows[0].before),
        kinds,
        planned: plain,
        actual: unlinked,
        linked,
        open: stillOpen,
      }).map((c) => c && { ...c, amount: toMajor(c.amount) });
    const coming = closing(comingWeeks).flatMap((c, i) => (c ? [{ ...comingWeeks[i]!, amount: c.amount }] : []));
    const balanceToday = toMajor(opening + Number(totals.rows[0].today));
    return {
      client: { id: workspaceId, name: clientRows[0].name, archived: clientRows[0].archived },
      view,
      periods,
      categories: [...categories.values()].filter((c) => !c.archived || c.items.length > 0),
      closing: closing(periods),
      balanceToday,
      outlook: {
        lowest: coming.reduce((low, w) => (w.amount < low.amount ? w : low), coming[0] ?? { ...currentWeek, amount: balanceToday }),
        firstBelow: coming.find((w) => w.amount < settings.minimumBalance) ?? null,
      },
      settings,
      sources: sources.rows.map(
        (r): IncomeSource => ({ source: r.source, label: r.label, itemId: r.item_id, counted: r.counted }),
      ),
      canSync: incomeProviders.length > 0,
    };
  }

  async function updateSettings(workspaceId: string, changes: Partial<Settings>, actor: Actor = null) {
    const current = await open(workspaceId);
    const next = { ...current, ...changes };
    const changed = (Object.keys(current) as (keyof Settings)[]).filter((k) => current[k] !== next[k]);
    if (!changed.length) return;
    await transaction(async (db) => {
      await db.query(
        `update cf_workspaces set currency = $2, week_start = $3, year_start_month = $4,
           opening_balance = $5, opening_date = $6, minimum_balance = $7 where id = $1`,
        [
          workspaceId,
          next.currency,
          next.weekStart,
          next.yearStartMonth,
          toMinor(next.openingBalance),
          next.openingDate,
          toMinor(next.minimumBalance),
        ],
      );
      const pick = (from: Settings) => Object.fromEntries(changed.map((k) => [k, from[k]]));
      await log(db, workspaceId, actor, "settings.update", { before: pick(current), after: pick(next) });
    });
  }

  // ---- Categories and items ----

  async function addCategory(workspaceId: string, input: { name: string; kind: Kind }, actor: Actor = null) {
    await open(workspaceId);
    return transaction(async (db) => {
      const { rows } = await db.query(
        "insert into cf_categories (workspace_id, name, kind) values ($1, $2, $3) returning id",
        [workspaceId, input.name, input.kind],
      );
      await log(db, workspaceId, actor, "category.add", { category: input.name, kind: input.kind });
      return { id: rows[0].id as string };
    });
  }

  async function renameCategory(workspaceId: string, id: string, name: string, actor: Actor = null) {
    await transaction(async (db) => {
      const { rows } = await db.query(
        "select name from cf_categories where workspace_id = $1 and id = $2 for update",
        [workspaceId, id],
      );
      if (!rows.length) throw new CashflowError(404, "That category no longer exists.");
      if (rows[0].name === name) return;
      await db.query("update cf_categories set name = $2 where id = $1", [id, name]);
      await log(db, workspaceId, actor, "category.rename", { before: rows[0].name, after: name });
    });
  }

  async function removeCategory(workspaceId: string, id: string, actor: Actor = null) {
    await transaction(async (db) => {
      const { rows } = await db.query(
        `update cf_categories c set archived = true where workspace_id = $1 and id = $2 and not archived
           and not exists (select 1 from cf_items i where i.category_id = c.id and not i.archived) returning name`,
        [workspaceId, id],
      );
      if (!rows.length) throw new CashflowError(409, "Move or remove this category's items first.");
      await log(db, workspaceId, actor, "category.remove", { category: rows[0].name });
    });
  }

  async function requireCategory(db: Queryable, workspaceId: string, id: string) {
    const { rows } = await db.query(
      "select name from cf_categories where workspace_id = $1 and id = $2 and not archived for share",
      [workspaceId, id],
    );
    if (!rows.length) throw new CashflowError(404, "That category no longer exists.");
    return rows[0].name as string;
  }

  async function addItem(workspaceId: string, input: { categoryId: string; name: string }, actor: Actor = null) {
    return transaction(async (db) => {
      const category = await requireCategory(db, workspaceId, input.categoryId);
      const { rows } = await db.query(
        "insert into cf_items (workspace_id, category_id, name) values ($1, $2, $3) returning id",
        [workspaceId, input.categoryId, input.name],
      );
      await log(db, workspaceId, actor, "item.add", { item: input.name, category }, rows[0].id);
      return { id: rows[0].id as string };
    });
  }

  async function updateItem(
    workspaceId: string,
    id: string,
    changes: { name?: string; categoryId?: string },
    actor: Actor = null,
  ) {
    await transaction(async (db) => {
      const { rows } = await db.query(
        `select i.name, i.category_id, c.name as category, c.kind from cf_items i
         join cf_categories c on c.id = i.category_id where i.workspace_id = $1 and i.id = $2 for update of i`,
        [workspaceId, id],
      );
      const item = rows[0];
      if (!item) throw new CashflowError(404, "That item no longer exists.");
      if (changes.name && changes.name !== item.name) {
        await db.query("update cf_items set name = $2 where id = $1", [id, changes.name]);
        await log(db, workspaceId, actor, "item.rename", { before: item.name, after: changes.name }, id);
      }
      if (changes.categoryId && changes.categoryId !== item.category_id) {
        const category = await requireCategory(db, workspaceId, changes.categoryId);
        const target = await db.query("select kind from cf_categories where id = $1", [changes.categoryId]);
        // Moving between income and expenses would flip the sign of past entries.
        if (target.rows[0].kind !== item.kind) {
          throw new CashflowError(400, "An item can't move between income and expenses.");
        }
        await db.query("update cf_items set category_id = $2 where id = $1", [id, changes.categoryId]);
        await log(
          db,
          workspaceId,
          actor,
          "item.move",
          { item: changes.name ?? item.name, before: item.category, after: category },
          id,
        );
      }
    });
  }

  async function removeItem(workspaceId: string, id: string, actor: Actor = null) {
    await transaction(async (db) => {
      await requireItem(db, workspaceId, id);
      await changePlans(
        db,
        workspaceId,
        [id],
        actor,
        "item.remove",
        async () => {
          const { rows } = await db.query(
            `update cf_items i set archived = true where id = $1
               and not exists (select 1 from cf_income_sources s where s.item_id = i.id) returning id`,
            [id],
          );
          if (!rows.length) {
            throw new CashflowError(409, "Income from your app goes to this item. Choose another item for it first.");
          }
          // Past plans are history; future ones would keep counting towards the projected balance.
          await db.query("delete from cf_plans where item_id = $1 and on_date > current_date", [id]);
        },
        () => ({}),
        { alwaysLog: true },
      );
    });
  }

  async function requireItem(db: Queryable, workspaceId: string, id: string) {
    const { rows } = await db.query(
      `select c.kind from cf_items i join cf_categories c on c.id = i.category_id
       where i.workspace_id = $1 and i.id = $2 and not i.archived`,
      [workspaceId, id],
    );
    if (!rows.length) throw new CashflowError(404, "That item no longer exists.");
    return rows[0].kind as Kind;
  }

  // ---- Plans ----

  function findPeriod({ view, start }: PeriodRef, weekStart: number): Period {
    const month = monthOf(start);
    const period = view === "month" ? monthPeriod(month) : weeksOf(month, weekStart).find((w) => w.from === start);
    if (!period || period.from !== start) {
      throw new CashflowError(400, "The plan must start on the first day of its period.");
    }
    return period;
  }

  /** Sets an item's plan for the week or month that starts on `start`. */
  async function setPlan(
    workspaceId: string,
    { itemId, view, start, amount }: PeriodRef & { itemId: string; amount: number },
    actor: Actor = null,
  ) {
    const { weekStart } = await open(workspaceId);
    const period = findPeriod({ view, start }, weekStart);

    await transaction(async (db) => {
      await requireItem(db, workspaceId, itemId);
      await changePlans(
        db,
        workspaceId,
        [itemId],
        actor,
        "plan.set",
        async () => {
          const rows =
            view === "week"
              ? [{ date: start, amount: toMinor(amount) }]
              : spreadMonth(
                  toMinor(amount),
                  weeksOf(monthOf(start), weekStart),
                  await plansBetween(db, workspaceId, period.from, period.to, itemId),
                );
          await db.query("delete from cf_plans where item_id = $1 and on_date between $2 and $3", [
            itemId,
            period.from,
            period.to,
          ]);
          await db.query(
            `insert into cf_plans (workspace_id, item_id, on_date, amount)
             select $1, $2, d, a from unnest($3::date[], $4::bigint[]) as t(d, a) where a > 0`,
            [workspaceId, itemId, rows.map((r) => r.date), rows.map((r) => r.amount)],
          );
        },
        (_, before, after) => ({
          period: { view, ...period },
          before: within(before, period),
          after: within(after, period),
        }),
      );
    });
  }

  /** Moves planned amounts from one week or month to a later one. All or nothing. */
  async function movePlans(
    workspaceId: string,
    input: {
      from: PeriodRef;
      to: PeriodRef;
      items: { itemId: string; amount: number }[];
      commitmentIds?: string[];
      reason?: string;
    },
    actor: Actor = null,
  ) {
    const { weekStart } = await open(workspaceId);
    const source = findPeriod(input.from, weekStart);
    const target = findPeriod(input.to, weekStart);
    if (target.from <= source.to) throw new CashflowError(400, "Choose a later week or month to move to.");
    const amounts = new Map(input.items.map((i) => [i.itemId, toMinor(i.amount)]));

    const moved = await transaction(async (db) => {
      for (const id of input.commitmentIds ?? []) {
        const c = await readCommitment(db, workspaceId, id);
        if (c.dueDate < source.from || c.dueDate > source.to) {
          throw new CashflowError(409, "The plan has changed since you opened this. Close it and try again.");
        }
        const to = input.to.view === "month" ? sameDayIn(c.dueDate, monthOf(target.from)) : target.from;
        await moveCommitment(db, workspaceId, id, to, input.reason ?? "", actor);
      }
      if (!amounts.size) return 0;
      for (const id of amounts.keys()) await requireItem(db, workspaceId, id);
      return changePlans(
        db,
        workspaceId,
        [...amounts.keys()],
        actor,
        "plan.move",
        async () => {
          for (const [itemId, amount] of amounts) {
            const rows = await plansBetween(db, workspaceId, source.from, source.to, itemId);
            const available = rows.reduce((sum, r) => sum + r.amount, 0);
            if (amount > available) {
              throw new CashflowError(409, "The plan has changed since you opened this. Close it and try again.");
            }
            // Take the same share from each date, and keep the day of the month when moving to a month.
            const taken = distribute(amount, rows.map((r) => r.amount));
            const arriving = new Map<string, number>();
            rows.forEach((r, i) => {
              const date = input.to.view === "month" ? sameDayIn(r.date, monthOf(target.from)) : target.from;
              arriving.set(date, (arriving.get(date) ?? 0) + taken[i]!);
            });
            await db.query("delete from cf_plans where item_id = $1 and on_date between $2 and $3", [
              itemId,
              source.from,
              source.to,
            ]);
            const left = rows.map((r, i) => ({ date: r.date, amount: r.amount - taken[i]! }));
            const all = [...left, ...[...arriving].map(([date, a]) => ({ date, amount: a }))];
            await db.query(
              `insert into cf_plans (workspace_id, item_id, on_date, amount)
               select $1, $2, d, a from unnest($3::date[], $4::bigint[]) as t(d, a) where a > 0
               on conflict (item_id, on_date) do update set amount = cf_plans.amount + excluded.amount`,
              [workspaceId, itemId, all.map((r) => r.date), all.map((r) => r.amount)],
            );
          }
        },
        (item) => ({
          amount: toMajor(amounts.get(item.id)!),
          from: { view: input.from.view, ...source },
          to: { view: input.to.view, ...target },
          ...(input.reason ? { reason: input.reason } : {}),
        }),
      );
    });
    return { moved: moved + (input.commitmentIds?.length ?? 0) };
  }

  /** Copies a month's plan into other months, for items that have no plan there yet. */
  async function copyPlan(workspaceId: string, fromMonth: string, toMonths: string[], actor: Actor = null) {
    const months = [...new Set(toMonths)];
    return transaction(async (db) => {
      const source = monthPeriod(fromMonth);
      const active = await db.query("select id from cf_items where workspace_id = $1 and not archived", [workspaceId]);
      const activeIds = new Set(active.rows.map((r) => r.id as string));
      const copy = async () => {
        const plan = await plansBetween(db, workspaceId, source.from, source.to);
        for (const month of months) {
          const target = monthPeriod(month);
          const taken = new Set((await plansBetween(db, workspaceId, target.from, target.to)).map((r) => r.itemId));
          // Two days can land on the same date in a shorter month, so add them up.
          const rows = new Map<string, DatedAmount>();
          for (const row of plan) {
            if (taken.has(row.itemId) || !activeIds.has(row.itemId)) continue;
            const date = sameDayIn(row.date, month);
            const key = `${row.itemId} ${date}`;
            rows.set(key, { itemId: row.itemId, date, amount: row.amount + (rows.get(key)?.amount ?? 0) });
          }
          const values = [...rows.values()];
          await db.query(
            `insert into cf_plans (workspace_id, item_id, on_date, amount)
             select $1, i, d, a from unnest($2::uuid[], $3::date[], $4::bigint[]) as t(i, d, a)`,
            [workspaceId, values.map((r) => r.itemId), values.map((r) => r.date), values.map((r) => r.amount)],
          );
        }
      };
      const copied = await changePlans(db, workspaceId, [...activeIds], actor, "plan.copy", copy, (_, before, after) => ({
        from: fromMonth,
        to: months.filter((m) => within(before, monthPeriod(m)) !== within(after, monthPeriod(m))),
      }));
      return { copied };
    });
  }

  /** Plans an amount every so many weeks or months, replacing the item's plan between the two dates. */
  async function repeatPlan(
    workspaceId: string,
    input: { itemId: string; amount: number; from: string; to: string; every: number; unit: View },
    actor: Actor = null,
  ) {
    const dates = occurrences(input.from, input.to, input.every, input.unit);
    await transaction(async (db) => {
      await requireItem(db, workspaceId, input.itemId);
      const { itemId, ...rule } = input;
      await changePlans(
        db,
        workspaceId,
        [itemId],
        actor,
        "plan.repeat",
        async () => {
          await db.query("delete from cf_plans where item_id = $1 and on_date between $2 and $3", [
            itemId,
            input.from,
            input.to,
          ]);
          await db.query(
            `insert into cf_plans (workspace_id, item_id, on_date, amount)
             select $1, $2, d, $4 from unnest($3::date[]) as t(d) where $4::bigint > 0`,
            [workspaceId, itemId, dates, toMinor(input.amount)],
          );
        },
        () => rule,
      );
    });
    return { dates: dates.length };
  }

  // ---- Commitments ----

  async function readCommitment(db: Queryable, workspaceId: string, id: string, lock = false) {
    const { rows } = await db.query(
      `select ${COMMITMENT_COLUMNS}, i.name as item from cf_commitments c join cf_items i on i.id = c.item_id
       where c.workspace_id = $1 and c.id = $2 ${lock ? "for update of c" : ""}`,
      [workspaceId, id],
    );
    if (!rows.length) throw new CashflowError(404, "That commitment no longer exists.");
    return { ...toCommitment(rows[0]), item: rows[0].item as string };
  }

  /** Commitments first planned for, or now due in, the dates given. */
  async function listCommitments(
    workspaceId: string,
    query: { from: string; to: string; itemId?: string; text?: string },
  ): Promise<Commitment[]> {
    const { rows } = await pool.query(
      `select ${COMMITMENT_COLUMNS} from cf_commitments c
       where c.workspace_id = $1 and ((c.original_date between $2 and $3) or (c.due_date between $2 and $3))
         and ($4::uuid is null or c.item_id = $4::uuid)
         and ($5::text is null or position(lower($5::text) in lower(c.reference || ' ' || c.party || ' ' || c.note)) > 0)
       order by c.due_date, c.reference limit 2000`,
      [workspaceId, query.from, query.to, query.itemId ?? null, query.text || null],
    );
    return rows.map(toCommitment);
  }

  async function addCommitment(
    workspaceId: string,
    input: { itemId: string; reference: string; party: string; amount: number; date: string; note: string },
    actor: Actor = null,
  ) {
    return transaction(async (db) => {
      await requireItem(db, workspaceId, input.itemId);
      const { rows } = await db.query(
        `insert into cf_commitments (workspace_id, item_id, reference, party, amount, original_date, due_date, note)
         values ($1, $2, $3, $4, $5, $6, $6, $7) returning id`,
        [workspaceId, input.itemId, input.reference, input.party, toMinor(input.amount), input.date, input.note],
      );
      const { itemId, ...details } = input;
      await log(db, workspaceId, actor, "commitment.add", { item: await itemName(db, itemId), ...details }, itemId);
      return { id: rows[0].id as string };
    });
  }

  async function updateCommitment(
    workspaceId: string,
    id: string,
    changes: { itemId?: string; reference?: string; party?: string; amount?: number; note?: string },
    actor: Actor = null,
  ) {
    await transaction(async (db) => {
      const current = await readCommitment(db, workspaceId, id, true);
      if (changes.itemId && changes.itemId !== current.itemId) await requireItem(db, workspaceId, changes.itemId);
      const next = { ...current, ...changes };
      const fields = ["itemId", "reference", "party", "amount", "note"] as const;
      const changed = fields.filter((k) => current[k] !== next[k]);
      if (!changed.length) return;
      await db.query(
        "update cf_commitments set item_id = $2, reference = $3, party = $4, amount = $5, note = $6 where id = $1",
        [id, next.itemId, next.reference, next.party, toMinor(next.amount), next.note],
      );
      const pick = async (from: typeof current) =>
        Object.fromEntries(
          await Promise.all(changed.map(async (k) => (k === "itemId" ? ["item", await itemName(db, from.itemId)] : [k, from[k]]))),
        );
      await log(
        db,
        workspaceId,
        actor,
        "commitment.update",
        { reference: current.reference, before: await pick(current), after: await pick(next) },
        next.itemId,
      );
    });
  }

  async function moveCommitment(db: Queryable, workspaceId: string, id: string, to: string, reason: string, actor: Actor) {
    const c = await readCommitment(db, workspaceId, id, true);
    if (c.cancelled) throw new CashflowError(409, `${c.reference} is cancelled. Reopen it first.`);
    if (c.paid >= c.amount) throw new CashflowError(409, `${c.reference} is already settled.`);
    if (c.dueDate === to) return;
    await db.query("update cf_commitments set due_date = $2 where id = $1", [id, to]);
    await db.query(
      `insert into cf_commitment_moves (workspace_id, commitment_id, actor, from_date, to_date, reason)
       values ($1, $2, $3, $4, $5, $6)`,
      [workspaceId, id, actor, c.dueDate, to, reason],
    );
    await log(
      db,
      workspaceId,
      actor,
      "commitment.move",
      { reference: c.reference, item: c.item, amount: c.amount - c.paid, from: c.dueDate, to, ...(reason ? { reason } : {}) },
      c.itemId,
    );
  }

  async function rescheduleCommitment(
    workspaceId: string,
    id: string,
    { date, reason }: { date: string; reason: string },
    actor: Actor = null,
  ) {
    await transaction((db) => moveCommitment(db, workspaceId, id, date, reason, actor));
  }

  async function setCommitmentCancelled(
    workspaceId: string,
    id: string,
    { cancelled, reason }: { cancelled: boolean; reason: string },
    actor: Actor = null,
  ) {
    await transaction(async (db) => {
      const c = await readCommitment(db, workspaceId, id, true);
      if (c.cancelled === cancelled) return;
      await db.query("update cf_commitments set cancelled = $2 where id = $1", [id, cancelled]);
      await log(
        db,
        workspaceId,
        actor,
        cancelled ? "commitment.cancel" : "commitment.reopen",
        { reference: c.reference, item: c.item, amount: c.amount, ...(reason ? { reason } : {}) },
        c.itemId,
      );
    });
  }

  /** Records a payment or receipt against a commitment, as an ordinary entry linked to it. */
  async function payCommitment(
    workspaceId: string,
    id: string,
    input: { date: string; amount: number; note: string },
    actor: Actor = null,
  ) {
    return transaction(async (db) => {
      const c = await readCommitment(db, workspaceId, id, true);
      if (c.cancelled) throw new CashflowError(409, `${c.reference} is cancelled. Reopen it first.`);
      await requireItem(db, workspaceId, c.itemId);
      const note = input.note || [c.reference, c.party].filter(Boolean).join(", ");
      const { rows } = await db.query(
        `insert into cf_entries (workspace_id, item_id, on_date, amount, note, commitment_id)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [workspaceId, c.itemId, input.date, toMinor(input.amount), note, id],
      );
      await log(
        db,
        workspaceId,
        actor,
        "commitment.pay",
        { reference: c.reference, item: c.item, amount: input.amount, date: input.date, dueDate: c.dueDate, left: toMajor(toMinor(c.amount - c.paid - input.amount)) },
        c.itemId,
      );
      return { id: rows[0].id as string };
    });
  }

  async function commitmentHistory(workspaceId: string, id: string): Promise<CommitmentHistory> {
    await readCommitment(pool, workspaceId, id);
    const [moves, payments] = await Promise.all([
      pool.query(
        `select at, actor, from_date::text as "from", to_date::text as "to", reason from cf_commitment_moves
         where commitment_id = $1 order by id`,
        [id],
      ),
      pool.query(
        `select e.id, e.item_id, e.on_date::text as date, e.amount, e.note, e.source, true as counted
         from cf_entries e where e.commitment_id = $1 order by e.on_date, e.created_at`,
        [id],
      ),
    ]);
    return {
      moves: moves.rows.map((m) => ({ ...m, at: new Date(m.at).toISOString() })),
      payments: payments.rows.map(toEntry),
    };
  }

  // ---- Actual entries ----

  /** Searches all entries, newest first. Totals cover every match, leaving out sources that are not counted. */
  async function searchEntries(
    workspaceId: string,
    query: { from?: string; to?: string; itemId?: string; text?: string; limit: number },
  ): Promise<EntryList> {
    const where = `e.workspace_id = $1 and ($2::date is null or e.on_date >= $2::date)
      and ($3::date is null or e.on_date <= $3::date) and ($4::uuid is null or e.item_id = $4::uuid)
      and ($5::text is null or position(lower($5::text) in lower(e.note || ' ' || i.name)) > 0)`;
    const params = [workspaceId, query.from ?? null, query.to ?? null, query.itemId ?? null, query.text || null];
    const [list, totals] = await Promise.all([
      pool.query(
        `select e.id, e.item_id, e.on_date::text as date, e.amount, e.note, e.source, ${COUNTED} as counted
         from cf_entries e join cf_items i on i.id = e.item_id
         where ${where} order by e.on_date desc, e.created_at desc, e.id limit $6`,
        [...params, query.limit],
      ),
      pool.query(
        `select count(*) as count,
                coalesce(sum(e.amount) filter (where c.kind = 'income' and ${COUNTED}), 0) as income,
                coalesce(sum(e.amount) filter (where c.kind = 'expense' and ${COUNTED}), 0) as expense
         from cf_entries e join cf_items i on i.id = e.item_id join cf_categories c on c.id = i.category_id
         where ${where}`,
        params,
      ),
    ]);
    const { count, income, expense } = totals.rows[0];
    return {
      entries: list.rows.map(toEntry),
      count: Number(count),
      income: toMajor(income),
      expense: toMajor(expense),
    };
  }

  async function itemName(db: Queryable, id: string) {
    return (await db.query("select name from cf_items where id = $1", [id])).rows[0].name as string;
  }

  async function updateEntry(workspaceId: string, id: string, input: EntryInput, actor: Actor = null) {
    await transaction(async (db) => {
      const { rows } = await db.query(
        `select e.item_id, e.source, e.on_date::text as date, e.amount, e.note, i.name
         from cf_entries e join cf_items i on i.id = e.item_id
         where e.workspace_id = $1 and e.id = $2 for update of e`,
        [workspaceId, id],
      );
      const current = rows[0];
      if (!current) throw new CashflowError(404, "That entry was already removed.");
      if (current.source) throw new CashflowError(409, "This entry comes from your app. Change it where it was created.");
      // An entry may stay on an item that has since been removed.
      if (current.item_id !== input.itemId) await requireItem(db, workspaceId, input.itemId);
      const before = { item: current.name, date: current.date, amount: toMajor(current.amount), note: current.note };
      const after = {
        item: await itemName(db, input.itemId),
        date: input.date,
        amount: toMajor(toMinor(input.amount)),
        note: input.note,
      };
      if (current.item_id === input.itemId && JSON.stringify(before) === JSON.stringify(after)) return;
      await db.query("update cf_entries set item_id = $2, on_date = $3, amount = $4, note = $5 where id = $1", [
        id,
        input.itemId,
        input.date,
        toMinor(input.amount),
        input.note,
      ]);
      await log(db, workspaceId, actor, "entry.update", { before, after }, input.itemId);
    });
  }

  /** Adds many entries at once. Rows that are already recorded are skipped, so a file can be imported again. */
  async function importEntries(workspaceId: string, entries: EntryInput[], actor: Actor = null) {
    await open(workspaceId);
    return transaction(async (db) => {
      // One import at a time, or two copies of the same file could both find nothing recorded.
      await db.query("select 1 from cf_workspaces where id = $1 for update", [workspaceId]);
      for (const itemId of new Set(entries.map((e) => e.itemId))) await requireItem(db, workspaceId, itemId);
      const { rows } = await db.query(
        `with incoming as (
           select *, row_number() over (partition by item_id, on_date, amount, note order by n) as copy
           from unnest($2::uuid[], $3::date[], $4::bigint[], $5::text[]) with ordinality as t(item_id, on_date, amount, note, n)
         )
         insert into cf_entries (workspace_id, item_id, on_date, amount, note)
         select $1, i.item_id, i.on_date, i.amount, i.note from incoming i
         where i.copy > (select count(*) from cf_entries e where e.workspace_id = $1 and e.item_id = i.item_id
                           and e.on_date = i.on_date and e.amount = i.amount and e.note = i.note)
         returning id`,
        [
          workspaceId,
          entries.map((e) => e.itemId),
          entries.map((e) => e.date),
          entries.map((e) => toMinor(e.amount)),
          entries.map((e) => e.note),
        ],
      );
      const result = { added: rows.length, skipped: entries.length - rows.length };
      if (result.added) await log(db, workspaceId, actor, "entry.import", result);
      return result;
    });
  }

  async function listEntries(
    workspaceId: string,
    query: { itemId: string; from: string; to: string },
  ): Promise<Entry[]> {
    const { rows } = await pool.query(
      `select e.id, e.item_id, e.on_date::text as date, e.amount, e.note, e.source, ${COUNTED} as counted
       from cf_entries e where e.workspace_id = $1 and e.item_id = $2 and e.on_date between $3 and $4
       order by e.on_date, e.created_at`,
      [workspaceId, query.itemId, query.from, query.to],
    );
    return rows.map(toEntry);
  }

  async function addEntry(workspaceId: string, input: EntryInput, actor: Actor = null) {
    return transaction(async (db) => {
      await requireItem(db, workspaceId, input.itemId);
      const { rows } = await db.query(
        "insert into cf_entries (workspace_id, item_id, on_date, amount, note) values ($1, $2, $3, $4, $5) returning id",
        [workspaceId, input.itemId, input.date, toMinor(input.amount), input.note],
      );
      const { itemId, ...entry } = input;
      await log(db, workspaceId, actor, "entry.add", { item: await itemName(db, itemId), ...entry }, itemId);
      return { id: rows[0].id as string };
    });
  }

  async function removeEntry(workspaceId: string, id: string, actor: Actor = null) {
    await transaction(async (db) => {
      const { rows } = await db.query(
        `delete from cf_entries where workspace_id = $1 and id = $2 and source is null
         returning item_id, on_date::text as date, amount, note`,
        [workspaceId, id],
      );
      const entry = rows[0];
      if (!entry) {
        throw new CashflowError(409, "This entry comes from your app or was already removed. Change it where it was created.");
      }
      const item = await itemName(db, entry.item_id);
      await log(
        db,
        workspaceId,
        actor,
        "entry.delete",
        { item, date: entry.date, amount: toMajor(entry.amount), note: entry.note },
        entry.item_id,
      );
    });
  }

  // ---- Income from a host app ----

  async function ensureSource(db: Queryable, workspaceId: string, source: string) {
    const found = await db.query("select item_id from cf_income_sources where workspace_id = $1 and source = $2", [
      workspaceId,
      source,
    ]);
    if (found.rows.length) return found.rows[0].item_id as string;

    const category = await db.query(
      `select id from cf_categories where workspace_id = $1 and kind = 'income' and not archived
       order by position limit 1`,
      [workspaceId],
    );
    const categoryId =
      category.rows[0]?.id ??
      (
        await db.query(
          "insert into cf_categories (workspace_id, name, kind) values ($1, 'Income', 'income') returning id",
          [workspaceId],
        )
      ).rows[0].id;
    const words = source.replace(/[-_]+/g, " ");
    const label = `${words[0]!.toUpperCase()}${words.slice(1)}${words.endsWith("s") ? "" : "s"}`;
    const item = await db.query(
      "insert into cf_items (workspace_id, category_id, name) values ($1, $2, $3) returning id",
      [workspaceId, categoryId, label],
    );
    // An invoice and the payment that settles it are the same money, so only
    // the first of the two to arrive is counted until someone chooses otherwise.
    const twin = source === "invoice" ? "payment" : source === "payment" ? "invoice" : null;
    await db.query(
      `insert into cf_income_sources (workspace_id, source, label, item_id, counted)
       values ($1, $2, $3, $4, not exists (
         select 1 from cf_income_sources where workspace_id = $1 and source = $5 and counted))`,
      [workspaceId, source, label, item.rows[0].id, twin],
    );
    return item.rows[0].id as string;
  }

  async function writeIncome(db: Queryable, workspaceId: string, records: IncomeRecord[], changes: IncomeChange[]) {
    // Serialises writers per workspace, so two first-time calls cannot both create a source.
    const { rows } = await db.query("select currency from cf_workspaces where id = $1 for update", [workspaceId]);
    const currency = rows[0].currency as string;
    // If a record appears twice in one call, the last one wins.
    const latest = new Map(records.map((r) => [JSON.stringify([r.source, r.externalId]), r]));
    let saved = 0;
    let removed = 0;
    for (const r of latest.values()) {
      if (r.status === "void") {
        const result = await db.query(
          `delete from cf_entries where workspace_id = $1 and source = $2 and external_id = $3
           returning on_date::text as date, amount`,
          [workspaceId, r.source, r.externalId],
        );
        for (const x of result.rows) {
          changes.push({ source: r.source, externalId: r.externalId, change: "removed", date: x.date, before: toMajor(x.amount) });
        }
        removed += result.rows.length;
        continue;
      }
      if (r.currency && r.currency !== currency) {
        throw new CashflowError(
          422,
          `${r.source} ${r.externalId} is in ${r.currency}, but this cash flow is in ${currency}. Convert it before sending.`,
        );
      }
      const itemId = await ensureSource(db, workspaceId, r.source);
      const existing = await db.query(
        `select on_date::text as date, amount, note from cf_entries
         where workspace_id = $1 and source = $2 and external_id = $3`,
        [workspaceId, r.source, r.externalId],
      );
      const old = existing.rows[0];
      saved++;
      const unchanged =
        old && old.date === r.date && Number(old.amount) === toMinor(r.amount) && old.note === (r.description ?? "");
      if (unchanged) continue;
      await db.query(
        `insert into cf_entries (workspace_id, item_id, on_date, amount, note, source, external_id)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (workspace_id, source, external_id)
         do update set on_date = excluded.on_date, amount = excluded.amount, note = excluded.note`,
        [workspaceId, itemId, r.date, toMinor(r.amount), r.description ?? "", r.source, r.externalId],
      );
      changes.push({
        source: r.source,
        externalId: r.externalId,
        change: old ? "updated" : "added",
        date: r.date,
        ...(old ? { before: toMajor(old.amount) } : {}),
        after: toMajor(toMinor(r.amount)),
      });
    }
    return { saved, removed };
  }

  async function logIncome(db: Queryable, workspaceId: string, actor: Actor, changes: IncomeChange[]) {
    for (const source of new Set(changes.map((c) => c.source))) {
      const own = changes.filter((c) => c.source === source).map(({ source: _, ...c }) => c);
      const count = (change: IncomeChange["change"]) => own.filter((c) => c.change === change).length;
      await log(db, workspaceId, actor, "income.receive", {
        source,
        added: count("added"),
        updated: count("updated"),
        removed: count("removed"),
        records: own.slice(0, 100),
      });
    }
  }

  /** Records invoices, payments or similar as income. All or nothing; safe to repeat. */
  async function recordIncome(workspaceId: string, records: IncomeRecord[], actor: Actor = null) {
    await open(workspaceId);
    return transaction(async (db) => {
      const changes: IncomeChange[] = [];
      const result = await writeIncome(db, workspaceId, records, changes);
      await logIncome(db, workspaceId, actor, changes);
      return result;
    });
  }

  /** Pulls from every registered provider and drops records they no longer return. */
  async function syncIncome(workspaceId: string) {
    const { openingDate: from } = await open(workspaceId);
    const result = { saved: 0, removed: 0 };
    for (const provider of incomeProviders) {
      const listed = await provider.list({ workspaceId, from });
      const records = listed.map((r) => ({ ...r, source: provider.source }));
      await transaction(async (db) => {
        const changes: IncomeChange[] = [];
        const written = await writeIncome(db, workspaceId, records, changes);
        const gone = await db.query(
          `delete from cf_entries where workspace_id = $1 and source = $2 and on_date >= $3
             and not (external_id = any($4::text[])) returning external_id, on_date::text as date, amount`,
          [workspaceId, provider.source, from, records.map((r) => r.externalId)],
        );
        for (const x of gone.rows) {
          changes.push({
            source: provider.source,
            externalId: x.external_id,
            change: "removed",
            date: x.date,
            before: toMajor(x.amount),
          });
        }
        await logIncome(db, workspaceId, null, changes);
        result.saved += written.saved;
        result.removed += written.removed + gone.rows.length;
      });
    }
    return result;
  }

  /** Chooses whether a source counts as income, and which item it appears under. */
  async function updateSource(workspaceId: string, source: string, changes: { counted?: boolean; itemId?: string }, actor: Actor = null) {
    await transaction(async (db) => {
      if (changes.itemId && (await requireItem(db, workspaceId, changes.itemId)) !== "income") {
        throw new CashflowError(400, "Choose an item in an income category.");
      }
      const { rows } = await db.query(
        `update cf_income_sources set counted = coalesce($3::boolean, counted), item_id = coalesce($4::uuid, item_id)
         where workspace_id = $1 and source = $2 returning label`,
        [workspaceId, source, changes.counted ?? null, changes.itemId ?? null],
      );
      if (!rows.length) throw new CashflowError(404, "That income source no longer exists.");
      if (changes.itemId) {
        await db.query("update cf_entries set item_id = $3 where workspace_id = $1 and source = $2", [
          workspaceId,
          source,
          changes.itemId,
        ]);
      }
      await log(db, workspaceId, actor, "income.setting", {
        label: rows[0].label,
        ...(changes.counted === undefined ? {} : { counted: changes.counted }),
        ...(changes.itemId ? { item: await itemName(db, changes.itemId) } : {}),
      });
    });
  }

  return {
    open,
    report,
    updateSettings,
    addCategory,
    renameCategory,
    removeCategory,
    addItem,
    updateItem,
    removeItem,
    setPlan,
    movePlans,
    copyPlan,
    restorePlan,
    createClient,
    requireClient,
    updateClient,
    listClients,
    listCommitments,
    addCommitment,
    updateCommitment,
    rescheduleCommitment,
    setCommitmentCancelled,
    payCommitment,
    commitmentHistory,
    listPlanVersions,
    listAudit,
    repeatPlan,
    listEntries,
    searchEntries,
    addEntry,
    updateEntry,
    importEntries,
    removeEntry,
    recordIncome,
    syncIncome,
    updateSource,
  };
}
