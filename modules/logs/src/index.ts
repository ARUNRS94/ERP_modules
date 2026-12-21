import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineTable, route, toDb, zDate, type Ctx, type Db, type ModuleManifest, type Pool, type RouteGroup } from "@erp/core";

/**
 * Application logs: what the app did and what went wrong, kept in the database so an
 * administrator can read them without server access. Separate from the audit log, which records
 * who changed which record and is kept for good; logs are for fixing problems and are cleared
 * after a while.
 */
export const LEVELS = ["debug", "info", "warn", "error"] as const;
export type Level = (typeof LEVELS)[number];
const rank = (l: Level) => LEVELS.indexOf(l);

export interface LogEntry {
  id: number;
  /** Null for problems outside any workspace (the server starting, a database outage). */
  workspaceId: string | null;
  at: string;
  level: Level;
  /** Where it came from: "http", "quotations", "browser", "cron"… */
  source: string;
  message: string;
  requestId: string | null;
  actor: string | null;
  data: Record<string, unknown> | null;
  stack: string | null;
}

const entries = defineTable<LogEntry>("lg_entries", {
  id: "int",
  workspaceId: "text",
  at: "time",
  level: "text",
  source: "text",
  message: "text",
  requestId: "text",
  actor: "text",
  data: "json",
  stack: "text",
});

export const manifest: ModuleManifest = {
  name: "logs",
  dependsOn: ["core"],
  permissions: {
    "logs.view": "Read the app's logs",
    "logs.write": "Send log entries (e.g. errors from the browser)",
    "logs.manage": "Clear old logs",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table lg_entries (
  id bigint generated always as identity primary key,
  workspace_id text,
  at timestamptz not null default now(),
  level text not null check (level in ('debug', 'info', 'warn', 'error')),
  source text not null,
  message text not null,
  request_id text,
  actor text,
  data jsonb,
  stack text
);
create index lg_entries_recent_idx on lg_entries (workspace_id, id desc);
create index lg_entries_level_idx on lg_entries (workspace_id, level, id desc);
create index lg_entries_request_idx on lg_entries (request_id) where request_id is not null;
`,
    },
  ],
};

export interface LogInput {
  level: Level;
  source: string;
  message: string;
  data?: Record<string, unknown> | null;
  /** An Error to keep the stack of. */
  error?: unknown;
  requestId?: string | null;
}

/** What is known about the request being handled, so entries written during it are tied to it. */
export interface RequestScope {
  requestId: string;
  workspaceId: string | null;
  actor: string | null;
}

export interface LogsOptions {
  db: Pool | Db;
  /** Entries below this level are dropped. Default "info". */
  minLevel?: Level;
  /** Keys whose values are replaced with "[hidden]" before saving. Default: passwords, tokens, secrets, cookies, OTPs, card and account numbers. */
  redact?: RegExp;
  /** Where to report when the log itself can't be written. Default console.error. */
  fallback?(error: unknown, entry: LogInput): void;
}

const REDACT = /pass(word)?|secret|token|authori[sz]ation|cookie|otp|pin$|cvv|card.?number|account.?number|api.?key/i;
const MAX_DATA = 8_000;

/** Copies `data` with secret-looking keys hidden and long values cut, so a log never holds a password. */
export function scrub(data: unknown, redact: RegExp = REDACT, depth = 0): unknown {
  if (data === null || data === undefined) return null;
  if (typeof data === "string") return data.length > 1000 ? `${data.slice(0, 1000)}…` : data;
  if (typeof data !== "object") return data;
  if (depth > 4) return "[…]";
  if (Array.isArray(data)) return data.slice(0, 50).map((v) => scrub(v, redact, depth + 1));
  if (data instanceof Error) return { name: data.name, message: data.message };
  return Object.fromEntries(Object.entries(data as Record<string, unknown>).map(([k, v]) => [k, redact.test(k) ? "[hidden]" : scrub(v, redact, depth + 1)]));
}

export const zLogQuery = z.object({
  /** The lowest level to show: "warn" shows warnings and errors. */
  level: z.enum(LEVELS).optional(),
  source: z.string().trim().max(60).optional(),
  search: z.string().trim().max(200).optional(),
  requestId: z.string().trim().max(100).optional(),
  from: zDate.optional(),
  to: zDate.optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const zClientLog = z.object({
  level: z.enum(["info", "warn", "error"]),
  source: z.string().trim().min(1, "Say where it came from.").max(60).default("client"),
  message: z.string().trim().min(1, "Enter a message.").max(2000),
  data: z.record(z.string(), z.unknown()).nullish(),
  stack: z.string().max(8000).nullish(),
});

export type Logs = ReturnType<typeof createLogs>;

export function createLogs(options: LogsOptions) {
  const db = toDb(options.db);
  const minLevel = options.minLevel ?? "info";
  const redact = options.redact ?? REDACT;
  const fallback = options.fallback ?? ((error, entry) => console.error("Couldn't write a log entry", entry.message, error));
  const scope = new AsyncLocalStorage<RequestScope>();

  /** Writes an entry. Never throws: a broken log must not break the work being logged. */
  async function write(ctx: Partial<Pick<Ctx, "workspaceId" | "actor">> | null, input: LogInput): Promise<void> {
    if (rank(input.level) < rank(minLevel)) return;
    const current = scope.getStore();
    const err = input.error instanceof Error ? input.error : null;
    let data = input.data ? (scrub(input.data, redact) as Record<string, unknown>) : null;
    if (input.error !== undefined && !err) data = { ...data, error: scrub(input.error, redact) };
    if (data && JSON.stringify(data).length > MAX_DATA) data = { truncated: true, keys: Object.keys(data).slice(0, 40) };
    try {
      await entries.insert(db, {
        workspaceId: ctx?.workspaceId ?? current?.workspaceId ?? null,
        level: input.level,
        source: input.source.slice(0, 60),
        message: (input.message || err?.message || "(no message)").slice(0, 2000),
        requestId: input.requestId ?? current?.requestId ?? null,
        actor: ctx?.actor ?? current?.actor ?? null,
        data,
        stack: err?.stack?.slice(0, 8000) ?? null,
      });
    } catch (error) {
      fallback(error, input);
    }
  }

  const levelFns = (ctx: Partial<Pick<Ctx, "workspaceId" | "actor">> | null, source: string) => ({
    debug: (message: string, data?: Record<string, unknown>) => write(ctx, { level: "debug", source, message, data }),
    info: (message: string, data?: Record<string, unknown>) => write(ctx, { level: "info", source, message, data }),
    warn: (message: string, data?: Record<string, unknown>) => write(ctx, { level: "warn", source, message, data }),
    error: (message: string, error?: unknown, data?: Record<string, unknown>) => write(ctx, { level: "error", source, message, error, data }),
  });

  return {
    write,

    /** A logger for one place in the code: log.info("Sent quotation", { quoteNo }). */
    logger: (source: string, ctx?: Partial<Pick<Ctx, "workspaceId" | "actor">>) => levelFns(ctx ?? null, source),

    /** The request being handled, if any (inside logRequests). */
    current: () => scope.getStore() ?? null,

    /** Runs `fn` with entries tied to this request. logRequests does this for you. */
    within: <T>(s: RequestScope, fn: () => T) => scope.run(s, fn),

    /** For createHandler's onError: keeps unexpected errors with their stack and the request they happened in. */
    errorReporter: (source = "server") => (error: unknown) => {
      void write(null, { level: "error", source, message: error instanceof Error ? error.message : "Unexpected error", error });
    },

    async list(ctx: Pick<Ctx, "workspaceId">, query: z.input<typeof zLogQuery> = {}) {
      const d = zLogQuery.parse(query);
      const levels = d.level ? LEVELS.slice(rank(d.level)) : [...LEVELS];
      const { rows } = await db.query(
        `select ${entries.cols("e")} from lg_entries e
         where e.workspace_id = $1 and e.level = any($2::text[]) and ($3::text is null or e.source = $3)
           and ($4::text is null or e.message ilike '%' || $4 || '%') and ($5::text is null or e.request_id = $5)
           and ($6::date is null or e.at >= $6::date) and ($7::date is null or e.at < $7::date + 1)
           and ($8::bigint is null or e.id < $8)
         order by e.id desc limit $9`,
        [ctx.workspaceId, levels, d.source ?? null, d.search || null, d.requestId ?? null, d.from ?? null, d.to ?? null, d.before ?? null, d.limit],
      );
      const list = rows.map(entries.map);
      return { entries: list, next: list.length === d.limit ? list[list.length - 1]!.id : null };
    },

    /** Counts for the last `hours`: by level, the busiest sources and the most frequent errors. */
    async summary(ctx: Pick<Ctx, "workspaceId">, hours = 24) {
      const h = z.number().int().min(1).max(24 * 90).parse(hours);
      const since = `${h} hours`;
      const [levels, sources, errors] = await Promise.all([
        db.query(`select level, count(*)::int as n from lg_entries where workspace_id = $1 and at > now() - $2::interval group by level`, [ctx.workspaceId, since]),
        db.query(
          `select source, count(*)::int as n, count(*) filter (where level = 'error')::int as errors from lg_entries
           where workspace_id = $1 and at > now() - $2::interval group by source order by n desc limit 10`,
          [ctx.workspaceId, since],
        ),
        db.query(
          `select source, message, count(*)::int as n, max(at) as last from lg_entries
           where workspace_id = $1 and level = 'error' and at > now() - $2::interval group by source, message order by n desc, last desc limit 10`,
          [ctx.workspaceId, since],
        ),
      ]);
      const byLevel = Object.fromEntries(LEVELS.map((l) => [l, 0])) as Record<Level, number>;
      for (const r of levels.rows) byLevel[r.level as Level] = r.n;
      return {
        hours: h,
        byLevel,
        total: Object.values(byLevel).reduce((a, b) => a + b, 0),
        sources: sources.rows.map((r) => ({ source: r.source, entries: r.n, errors: r.errors })),
        topErrors: errors.rows.map((r) => ({ source: r.source, message: r.message, count: r.n, lastAt: new Date(r.last).toISOString() })),
      };
    },

    /** Entries a browser or another app sends in. */
    async record(ctx: Pick<Ctx, "workspaceId" | "actor">, input: z.input<typeof zClientLog>) {
      const d = zClientLog.parse(input);
      await write(ctx, { level: d.level, source: d.source, message: d.message, data: d.data ?? null, error: d.stack ? Object.assign(new Error(d.message), { stack: d.stack }) : undefined });
      return { saved: rank(d.level) >= rank(minLevel) };
    },

    /** Clears entries older than `olderThanDays`, optionally only up to a level ("info" keeps warnings and errors). */
    async purge(ctx: Pick<Ctx, "workspaceId">, input: { olderThanDays: number; upToLevel?: Level }) {
      const d = z.object({ olderThanDays: z.coerce.number().int().min(1, "Keep at least a day of logs.").max(3650), upToLevel: z.enum(LEVELS).default("error") }).parse(input);
      const { rows } = await db.query(
        "delete from lg_entries where workspace_id = $1 and at < now() - make_interval(days => $2) and level = any($3::text[]) returning 1",
        [ctx.workspaceId, d.olderThanDays, LEVELS.slice(0, rank(d.upToLevel) + 1)],
      );
      return { removed: rows.length };
    },
  };
}

export interface RequestLogOptions {
  logs: Logs;
  /** The workspace and person for a request, if known before it runs (e.g. from the session). */
  who?(request: Request): Partial<Pick<Ctx, "workspaceId" | "actor">> | null | Promise<Partial<Pick<Ctx, "workspaceId" | "actor">> | null>;
  /**
   * Which requests to keep: "problems" (default) keeps refusals, failures and slow ones; "writes" also
   * keeps every change (POST, PUT, PATCH, DELETE); "all" keeps reads too.
   */
  record?: "problems" | "writes" | "all";
  /** Requests slower than this are kept as warnings. Default 2000 ms. */
  slowMs?: number;
  source?: string;
}

const REQUEST_ID = /^[A-Za-z0-9._-]{8,100}$/;

/**
 * Wraps a Request → Response handler (such as createHandler's) so each request gets an id
 * (sent back as x-request-id), errors during it are tied to it, and the ones worth keeping are logged.
 */
export function logRequests(handler: (request: Request) => Promise<Response>, options: RequestLogOptions) {
  const record = options.record ?? "problems";
  const slowMs = options.slowMs ?? 2000;
  const source = options.source ?? "http";
  return async function logged(request: Request): Promise<Response> {
    const incoming = request.headers.get("x-request-id");
    const requestId = incoming && REQUEST_ID.test(incoming) ? incoming : randomUUID();
    const who = (await Promise.resolve(options.who?.(request)).catch(() => null)) ?? null;
    const s: RequestScope = { requestId, workspaceId: who?.workspaceId ?? null, actor: who?.actor ?? null };
    const started = performance.now();
    const response = await options.logs.within(s, () => handler(request));
    const ms = Math.round(performance.now() - started);
    const { pathname } = new URL(request.url);
    const status = response.status;
    // Failures are errors; refusals of who you are (401, 403, 429) and slow answers are warnings.
    const level: Level = status >= 500 ? "error" : status === 401 || status === 403 || status === 429 || ms > slowMs ? "warn" : "info";
    const keep = level !== "info" || record === "all" || (record === "writes" && request.method !== "GET");
    if (keep && s.workspaceId) {
      let error: string | undefined;
      if (status >= 400) error = await response.clone().json().then((b: { error?: string }) => b?.error, () => undefined);
      await options.logs.write(
        { workspaceId: s.workspaceId, actor: s.actor },
        { level, source, message: `${request.method} ${pathname} → ${status} in ${ms} ms`, requestId, data: { method: request.method, path: pathname, status, ms, ...(error ? { error } : {}) } },
      );
    }
    const headers = new Headers(response.headers);
    headers.set("x-request-id", requestId);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}

export function logRoutes(service: Logs): RouteGroup {
  return {
    prefix: "logs",
    routes: [
      route.get("", "logs.view", (ctx, { query }) => service.list(ctx, query)),
      route.get("summary", "logs.view", (ctx, { query }) => service.summary(ctx, z.coerce.number().default(24).parse(query.hours ?? undefined))),
      route.post("", "logs.write", (ctx, { body }) => service.record(ctx, body as z.input<typeof zClientLog>)),
      route.del("", "logs.manage", (ctx, { query }) => service.purge(ctx, { olderThanDays: Number(query.olderThanDays), upToLevel: query.upToLevel as Level | undefined })),
    ],
  };
}
