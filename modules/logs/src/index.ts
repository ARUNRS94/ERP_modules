import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import { audit, defineTable, ErpError, fromPgError, invalid, notFound, route, toDb, zDate, type Ctx, type Db, type ModuleManifest, type Pool, type RouteGroup } from "@erp/core";

/**
 * Application logs and a problem log, kept in the database so an administrator can see what went
 * wrong without server access. Separate from the audit log, which records who changed which
 * record and is kept for good.
 *
 * - Log entries: what the app did, by level (debug, info, warn, error), tied to the request.
 * - Problems (from Freshmakers): server failures, errors in the app and problems people report,
 *   grouped so the same error again counts instead of repeating, each with a short reference people
 *   can read out over the phone, and marked resolved when fixed.
 */
export const LEVELS = ["debug", "info", "warn", "error"] as const;
export type Level = (typeof LEVELS)[number];
const rank = (l: Level) => LEVELS.indexOf(l);

export const PROBLEM_SOURCES = ["server", "app", "report"] as const;
export type ProblemSource = (typeof PROBLEM_SOURCES)[number];
export const PROBLEM_STATES = ["open", "resolved"] as const;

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
  version: string | null;
}

export interface Problem {
  id: number;
  workspaceId: string | null;
  source: ProblemSource;
  message: string;
  stack: string | null;
  method: string | null;
  path: string | null;
  status: number | null;
  code: string | null;
  actor: string | null;
  version: string | null;
  userAgent: string | null;
  details: Record<string, unknown> | null;
  /** The references people were shown, newest last: search by any of them. */
  refs: string[];
  /** How many times it happened (the same problem for the same person within a day). */
  times: number;
  fingerprint: string;
  firstAt: string;
  lastAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  note: string | null;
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
  version: "text",
});

const problems = defineTable<Problem>("lg_problems", {
  id: "int",
  workspaceId: "text",
  source: "text",
  message: "text",
  stack: "text",
  method: "text",
  path: "text",
  status: "int",
  code: "text",
  actor: "text",
  version: "text",
  userAgent: "text",
  details: "json",
  refs: "json",
  times: "int",
  fingerprint: "text",
  firstAt: "time",
  lastAt: "time",
  resolvedAt: "time",
  resolvedBy: "text",
  note: "text",
});

export const manifest: ModuleManifest = {
  name: "logs",
  dependsOn: ["core"],
  permissions: {
    "logs.view": "Read the app's logs and problems",
    "logs.write": "Send log entries from another app",
    "logs.manage": "Resolve problems and clear old logs",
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
    {
      name: "002_problems",
      sql: `
alter table lg_entries add column version text;

-- Failures, errors in the app and problems people report, grouped by fingerprint (from Freshmakers' problem_log).
create table lg_problems (
  id bigint generated always as identity primary key,
  workspace_id text,
  source text not null check (source in ('server', 'app', 'report')),
  message text not null,
  stack text,
  method text,
  path text,
  status int,
  code text,
  actor text,
  version text,
  user_agent text,
  details jsonb,
  refs jsonb not null default '[]'::jsonb,
  times int not null default 1,
  fingerprint text not null,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text,
  note text
);
create index lg_problems_last_idx on lg_problems (workspace_id, last_at desc);
create index lg_problems_open_idx on lg_problems (fingerprint) where resolved_at is null;
create index lg_problems_refs_idx on lg_problems using gin (refs);
`,
    },
  ],
};

/* References people can read out: 8 letters and digits, without 0/O and 1/I. */
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newRef = () => Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");

/** Keys whose values never reach a log: passwords (also "current" and "next" in a password change), tokens, pay and bank details, ID numbers. */
export const PRIVATE = /pass|token|secret|auth|cookie|^current$|^next$|otp|^pin$|cvv|card.?n|account.?n|api.?key|salary|rent|bank|ifsc|aadhaar|^pan$/i;
const MAX_DATA = 16_000;

/** A copy fit for the log: private values hidden, long text, lists and objects shortened. */
export function scrub(data: unknown, redact: RegExp = PRIVATE, depth = 0): unknown {
  if (data === null || data === undefined) return null;
  if (typeof data === "string") return data.length > 300 ? `${data.slice(0, 120)}… (${data.length} characters)` : data.replace(/\0/g, "");
  if (typeof data !== "object") return data;
  if (depth > 4) return "…";
  if (data instanceof Error) return { name: data.name, message: data.message };
  if (Array.isArray(data)) return [...data.slice(0, 30).map((v) => scrub(v, redact, depth + 1)), ...(data.length > 30 ? [`… ${data.length - 30} more`] : [])];
  return Object.fromEntries(
    Object.entries(data as Record<string, unknown>)
      .slice(0, 60)
      .map(([k, v]) => [k, redact.test(k) ? "[hidden]" : scrub(v, redact, depth + 1)]),
  );
}

/** Groups problems that differ only in numbers (ids, amounts, line numbers). */
export function fingerprint(p: { source: string; method?: string | null; path?: string | null; message: string }) {
  const sameish = (s: string) => s.replace(/\d+/g, "#");
  return createHash("sha1").update([p.source, p.method ?? "", sameish(p.path ?? ""), sameish(p.message)].join("|")).digest("hex").slice(0, 20);
}

const cut = (s: unknown, n: number) => (s === undefined || s === null || s === "" ? null : String(s).replace(/\0/g, "").slice(0, n));

export interface LogInput {
  level: Level;
  source: string;
  message: string;
  data?: Record<string, unknown> | null;
  /** An Error to keep the stack of. */
  error?: unknown;
  requestId?: string | null;
}

export interface ProblemInput {
  source: ProblemSource;
  message: string;
  stack?: string | null;
  method?: string | null;
  path?: string | null;
  status?: number | null;
  code?: string | null;
  version?: string | null;
  userAgent?: string | null;
  details?: unknown;
  /** The reference shown to the person. Default: the request's. */
  ref?: string;
}

/** What is known about the request being handled, so entries written during it are tied to it. */
export interface RequestScope {
  requestId: string;
  workspaceId: string | null;
  actor: string | null;
  method?: string;
  path?: string;
  userAgent?: string | null;
  /** Writes still going on, awaited before the answer is sent. */
  pending?: Set<Promise<unknown>>;
}

export interface LogsOptions {
  db: Pool | Db;
  /** Entries below this level are dropped. Default "info". */
  minLevel?: Level;
  /** Keys whose values are saved as "[hidden]". Default PRIVATE. */
  redact?: RegExp;
  /** Also print entries at or above this level to the console as one JSON object per line, for the host's log search. Default: off. */
  echo?: Level | false;
  /** The app's version, kept with each entry and problem. Default: the commit (VERCEL_GIT_COMMIT_SHA) or APP_VERSION. */
  version?: string;
  /** Problems not seen for this many days are cleared now and then. Default 120. */
  keepProblemsDays?: number;
  /** A write slower than this is given up, so logging can't make a bad moment worse. Default 3000 ms. */
  timeoutMs?: number;
  /** Where to report when the log itself can't be written. Default console.error. */
  fallback?(error: unknown, what: string): void;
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

/** What the app sends along with an error or a report: where the person was, what they did, on what device. */
const zAbout = {
  path: z.string().max(500).nullish(),
  version: z.string().max(40).nullish(),
  /** Recent pages, clicks and answers, newest last. Never what was typed. */
  steps: z.array(z.string().max(300)).max(50).nullish(),
  device: z.record(z.string(), z.unknown()).nullish(),
};

export const zClientError = z.object({
  /** What kind of error: "screen" (a screen crashed), "error", "promise"… */
  kind: z.string().trim().max(40).default("error"),
  message: z.string().trim().min(1, "Enter a message.").max(2000),
  stack: z.string().max(8000).nullish(),
  ...zAbout,
});

export const zReport = z.object({
  message: z.string("Say what went wrong.").trim().min(5, "Say what went wrong, with any document number.").max(2000),
  ...zAbout,
});

export const zProblemQuery = z.object({
  /** Words in the message, path or person, or a reference (which finds its problem whatever the other filters say). */
  search: z.string().trim().max(200).optional(),
  source: z.enum(PROBLEM_SOURCES).optional(),
  state: z.enum([...PROBLEM_STATES, "all"]).default("open"),
  from: zDate.optional(),
  to: zDate.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

/** How many app errors and reports one person may send an hour. */
const LIMITS = { app: 40, report: 20 };

export type Logs = ReturnType<typeof createLogs>;

export function createLogs(options: LogsOptions) {
  const db = toDb(options.db);
  const minLevel = options.minLevel ?? "info";
  const redact = options.redact ?? PRIVATE;
  const version = (options.version ?? process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.APP_VERSION ?? "dev").slice(0, 12);
  const keepDays = options.keepProblemsDays ?? 120;
  const timeoutMs = options.timeoutMs ?? 3000;
  const fallback = options.fallback ?? ((error, what) => console.error(`Couldn't save ${what}`, error));
  const scope = new AsyncLocalStorage<RequestScope>();
  const json = (data: unknown) => {
    if (data === undefined || data === null) return null;
    const clean = scrub(data, redact) as Record<string, unknown>;
    return JSON.stringify(clean).length > MAX_DATA ? { note: "Too large to keep", keys: Object.keys(clean).slice(0, 40) } : clean;
  };

  function echo(level: Level, line: Record<string, unknown>) {
    if (options.echo === undefined || options.echo === false || rank(level) < rank(options.echo)) return;
    const text = JSON.stringify({ at: new Date().toISOString(), level, version, ...line });
    if (level === "error") console.error(text);
    else if (level === "warn") console.warn(text);
    else console.log(text);
  }

  /** Runs a write with a time limit, never throwing, and lets the request wait for it before answering. */
  function guarded(what: string, work: () => Promise<void>): Promise<void> {
    const run = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const job = work();
      job.catch(() => {}); // if it fails after the time limit, nobody is listening any more
      try {
        await Promise.race([job, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("timed out")), timeoutMs)))]);
      } catch (error) {
        fallback(error, what);
      } finally {
        clearTimeout(timer);
      }
    })();
    const pending = scope.getStore()?.pending;
    if (pending) {
      pending.add(run);
      void run.finally(() => pending.delete(run));
    }
    return run;
  }

  /** Writes an entry. Never throws: a broken log must not break the work being logged. */
  function write(ctx: Partial<Pick<Ctx, "workspaceId" | "actor">> | null, input: LogInput): Promise<void> {
    if (rank(input.level) < rank(minLevel)) return Promise.resolve();
    const current = scope.getStore();
    const err = input.error instanceof Error ? input.error : null;
    let data = input.data ? (json(input.data) as Record<string, unknown>) : null;
    if (input.error !== undefined && !err) data = { ...data, error: scrub(input.error, redact) };
    const row = {
      workspaceId: ctx?.workspaceId ?? current?.workspaceId ?? null,
      level: input.level,
      source: input.source.slice(0, 60),
      message: (input.message || err?.message || "(no message)").slice(0, 2000),
      requestId: input.requestId ?? current?.requestId ?? null,
      actor: ctx?.actor ?? current?.actor ?? null,
      data,
      stack: err?.stack?.slice(0, 8000) ?? null,
      version,
    };
    echo(row.level, { source: row.source, message: row.message, ref: row.requestId, workspace: row.workspaceId, actor: row.actor, ...(data ?? {}), ...(row.stack ? { stack: row.stack } : {}) });
    return guarded("a log entry", async () => void (await entries.insert(db, row)));
  }

  /**
   * Keeps a problem where an administrator can find it. The same failure again for the same person
   * within a day adds to its count and references instead of a new row; reports are always new.
   */
  function recordProblem(ctx: Partial<Pick<Ctx, "workspaceId" | "actor">> | null, p: ProblemInput): Promise<void> {
    const current = scope.getStore();
    const ref = p.ref ?? current?.requestId ?? newRef();
    const workspaceId = ctx?.workspaceId ?? current?.workspaceId ?? null;
    const actor = ctx?.actor ?? current?.actor ?? null;
    const method = p.method ?? (p.source === "server" ? current?.method : null) ?? null;
    const path = cut(p.path ?? (p.source === "server" ? current?.path : null), 500);
    const print = fingerprint({ source: p.source, method, path, message: p.message });
    return guarded("a problem", async () => {
      if (p.source !== "report") {
        const { rows } = await db.query(
          `update lg_problems set times = times + 1, last_at = now(),
             refs = (select coalesce(jsonb_agg(r order by n), '[]'::jsonb) from (select r, n from jsonb_array_elements(refs || to_jsonb($4::text)) with ordinality as e(r, n) order by n desc limit 20) x)
           where id = (select id from lg_problems where fingerprint = $1 and workspace_id is not distinct from $2 and actor is not distinct from $3
                       and resolved_at is null and last_at > now() - interval '1 day' order by id desc limit 1)
           returning id`,
          [print, workspaceId, actor, ref],
        );
        if (rows.length) return;
      }
      await problems.insert(db, {
        workspaceId,
        source: p.source,
        message: cut(p.message, 2000) ?? "(no message)",
        stack: cut(p.stack, 8000),
        method,
        path,
        status: p.status ?? null,
        code: cut(p.code, 40),
        actor,
        version: cut(p.version ?? version, 40),
        userAgent: cut(p.userAgent ?? current?.userAgent, 400),
        details: json(p.details),
        refs: [ref],
        fingerprint: print,
      });
      // Now and then, clear problems nobody has seen for a long time.
      if (Math.random() < 0.02) await db.query("delete from lg_problems where last_at < now() - make_interval(days => $1)", [keepDays]);
    });
  }

  async function recentCount(ctx: Pick<Ctx, "workspaceId" | "actor">, source: ProblemSource) {
    const { rows } = await db.query(
      `select count(*)::int as n from lg_problems where source = $1 and workspace_id is not distinct from $2 and actor is not distinct from $3 and last_at > now() - interval '1 hour'`,
      [source, ctx.workspaceId, ctx.actor ?? null],
    );
    return rows[0].n as number;
  }

  const levelFns = (ctx: Partial<Pick<Ctx, "workspaceId" | "actor">> | null, source: string) => ({
    debug: (message: string, data?: Record<string, unknown>) => write(ctx, { level: "debug", source, message, data }),
    info: (message: string, data?: Record<string, unknown>) => write(ctx, { level: "info", source, message, data }),
    warn: (message: string, data?: Record<string, unknown>) => write(ctx, { level: "warn", source, message, data }),
    error: (message: string, error?: unknown, data?: Record<string, unknown>) => write(ctx, { level: "error", source, message, error, data }),
  });

  const refOf = () => scope.getStore()?.requestId ?? newRef();

  return {
    write,
    recordProblem,
    version,

    /** A logger for one place in the code: log.info("Sent quotation", { quoteNo }). */
    logger: (source: string, ctx?: Partial<Pick<Ctx, "workspaceId" | "actor">>) => levelFns(ctx ?? null, source),

    /** The request being handled, if any (inside logRequests). */
    current: () => scope.getStore() ?? null,

    /** Runs `fn` with entries tied to this request. logRequests does this for you. */
    within: <T>(s: RequestScope, fn: () => T) => scope.run(s, fn),

    /**
     * For createHandler's onError: keeps unexpected errors (and outages and races) as an error entry
     * and a server problem, with the request they happened in.
     */
    errorReporter: (source = "server") => (error: unknown) => {
      const e = error as { message?: string; stack?: string; code?: string; status?: number } | null;
      const message = e?.message || "Unexpected error";
      void write(null, { level: "error", source, message, error });
      void recordProblem(null, { source: "server", message, stack: e?.stack ?? null, code: e?.code ?? null, status: error instanceof ErpError ? error.status : (fromPgError(error)?.status ?? 500) });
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

    /** Counts for the last `hours`: by level, the busiest sources, the most frequent errors and open problems. */
    async summary(ctx: Pick<Ctx, "workspaceId">, hours = 24) {
      const h = z.number().int().min(1).max(24 * 90).parse(hours);
      const since = `${h} hours`;
      const levels = await db.query(`select level, count(*)::int as n from lg_entries where workspace_id = $1 and at > now() - $2::interval group by level`, [ctx.workspaceId, since]);
      const sources = await db.query(
        `select source, count(*)::int as n, count(*) filter (where level = 'error')::int as errors from lg_entries
         where workspace_id = $1 and at > now() - $2::interval group by source order by n desc limit 10`,
        [ctx.workspaceId, since],
      );
      const errors = await db.query(
        `select source, message, count(*)::int as n, max(at) as last from lg_entries
         where workspace_id = $1 and level = 'error' and at > now() - $2::interval group by source, message order by n desc, last desc limit 10`,
        [ctx.workspaceId, since],
      );
      const open = await db.query(`select source, count(*)::int as n, coalesce(sum(times), 0)::int as times from lg_problems where workspace_id = $1 and resolved_at is null group by source`, [ctx.workspaceId]);
      const byLevel = Object.fromEntries(LEVELS.map((l) => [l, 0])) as Record<Level, number>;
      for (const r of levels.rows) byLevel[r.level as Level] = r.n;
      const openProblems = Object.fromEntries(PROBLEM_SOURCES.map((s) => [s, 0])) as Record<ProblemSource, number>;
      for (const r of open.rows) openProblems[r.source as ProblemSource] = r.n;
      return {
        hours: h,
        byLevel,
        total: Object.values(byLevel).reduce((a, b) => a + b, 0),
        sources: sources.rows.map((r) => ({ source: r.source, entries: r.n, errors: r.errors })),
        topErrors: errors.rows.map((r) => ({ source: r.source, message: r.message, count: r.n, lastAt: new Date(r.last).toISOString() })),
        openProblems,
      };
    },

    /** Entries another app sends in. */
    async record(ctx: Pick<Ctx, "workspaceId" | "actor">, input: z.input<typeof zClientLog>) {
      const d = zClientLog.parse(input);
      await write(ctx, { level: d.level, source: d.source, message: d.message, data: d.data ?? null, error: d.stack ? Object.assign(new Error(d.message), { stack: d.stack }) : undefined });
      return { saved: rank(d.level) >= rank(minLevel) };
    },

    /**
     * An error the app caught itself (a screen that crashed, a failed script). Open to people not
     * signed in, since the sign-in page can fail too, so each person may send only so many an hour.
     */
    async clientError(ctx: Pick<Ctx, "workspaceId" | "actor">, input: z.input<typeof zClientError>, userAgent?: string | null) {
      const d = zClientError.parse(input);
      const ref = refOf();
      await write(ctx, { level: "warn", source: "app", message: d.message.slice(0, 300), data: { kind: d.kind, path: d.path ?? null, appVersion: d.version ?? null } });
      if ((await recentCount(ctx, "app")) < LIMITS.app) {
        await recordProblem(ctx, { source: "app", message: d.message, stack: d.stack, path: d.path, code: d.kind, version: d.version, userAgent, details: { steps: d.steps, device: d.device }, ref });
      }
      return { ref };
    },

    /** "Report a problem": what went wrong, in the person's words, with where they were and what they did. */
    async report(ctx: Pick<Ctx, "workspaceId" | "actor">, input: z.input<typeof zReport>, userAgent?: string | null) {
      const d = zReport.parse(input);
      if ((await recentCount(ctx, "report")) >= LIMITS.report) throw invalid("You have sent many reports in the last hour. Try again later.");
      const ref = refOf();
      await write(ctx, { level: "info", source: "report", message: "Problem reported", data: { path: d.path ?? null, ref } });
      await recordProblem(ctx, { source: "report", message: d.message, path: d.path, version: d.version, userAgent, details: { steps: d.steps, device: d.device }, ref });
      const { rows } = await db.query("select 1 from lg_problems where refs ? $1", [ref]);
      if (!rows.length) throw new Error("The problem report couldn't be saved.");
      return { ref, message: `Thank you, your report was sent. Reference: ${ref}` };
    },

    /** Problems, most recent first. A reference finds its problem whatever the other filters say. */
    async problems(ctx: Pick<Ctx, "workspaceId">, query: z.input<typeof zProblemQuery> = {}) {
      const d = zProblemQuery.parse(query);
      const cols = "id, source, message, method, path, status, times, first_at, last_at, resolved_at, actor, refs";
      const map = (r: any) => ({
        id: Number(r.id),
        source: r.source as ProblemSource,
        message: r.message as string,
        method: r.method as string | null,
        path: r.path as string | null,
        status: r.status as number | null,
        times: r.times as number,
        actor: r.actor as string | null,
        firstAt: new Date(r.first_at).toISOString(),
        lastAt: new Date(r.last_at).toISOString(),
        resolved: !!r.resolved_at,
        ref: ((r.refs as string[]) ?? []).at(-1) ?? null,
      });
      if (d.search) {
        const { rows } = await db.query(
          `select ${cols} from lg_problems where workspace_id = $1
             and (message ilike '%' || $2 || '%' or path ilike '%' || $2 || '%' or actor ilike '%' || $2 || '%' or refs ? upper($2))
           order by last_at desc limit $3`,
          [ctx.workspaceId, d.search, d.limit],
        );
        return rows.map(map);
      }
      const { rows } = await db.query(
        `select ${cols} from lg_problems where workspace_id = $1 and ($2::text is null or source = $2)
           and ($3 = 'all' or ($3 = 'open') = (resolved_at is null))
           and ($4::date is null or last_at >= $4::date) and ($5::date is null or last_at < $5::date + 1)
         order by last_at desc limit $6`,
        [ctx.workspaceId, d.source ?? null, d.state, d.from ?? null, d.to ?? null, d.limit],
      );
      return rows.map(map);
    },

    async problem(ctx: Pick<Ctx, "workspaceId">, id: number) {
      const p = Number.isSafeInteger(id) && id > 0 ? await problems.one(db, { workspaceId: ctx.workspaceId, id }) : null;
      if (!p) throw notFound("Problem");
      return p;
    },

    /** Marks a problem fixed (or open again), with a note on what was done. Written to the audit log. */
    async resolve(ctx: Ctx, id: number, input: { resolved: boolean; note?: string | null }) {
      const d = z.object({ resolved: z.boolean(), note: z.string().trim().max(1000).nullish() }).parse(input);
      return db.tx(async (q) => {
        const p = Number.isSafeInteger(id) && id > 0 ? await problems.one(q, { workspaceId: ctx.workspaceId, id }, { lock: true }) : null;
        if (!p) throw notFound("Problem");
        const [row] = await problems.update(q, { id }, {
          resolvedAt: d.resolved ? (p.resolvedAt ?? new Date().toISOString()) : null,
          resolvedBy: d.resolved ? (ctx.actor ?? null) : null,
          note: d.note ?? p.note,
        });
        await audit(q, ctx, { module: "logs", entity: "problem", entityId: String(id), ref: p.refs.at(-1) ?? null, action: d.resolved ? "resolve" : "reopen", details: { note: d.note ?? null } });
        return row!;
      });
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
  /** Requests slower than this are kept as warnings. Default 3000 ms. */
  slowMs?: number;
  /** Requests not worth a line when they succeed, e.g. health checks. */
  skip?(request: Request): boolean;
  source?: string;
}

const REQUEST_ID = /^[A-Za-z0-9._-]{8,100}$/;

/**
 * Wraps a Request → Response handler (such as createHandler's) so each request gets a short
 * reference (sent back as x-request-id, and added to the message of a failure so people can quote
 * it), errors during it are tied to it, and the ones worth keeping are logged. Problems are saved
 * before the answer is sent, since a serverless host may pause right after.
 */
export function logRequests(handler: (request: Request) => Promise<Response>, options: RequestLogOptions) {
  const record = options.record ?? "problems";
  const slowMs = options.slowMs ?? 3000;
  const source = options.source ?? "http";
  return async function logged(request: Request): Promise<Response> {
    const incoming = request.headers.get("x-request-id");
    const requestId = incoming && REQUEST_ID.test(incoming) ? incoming : newRef();
    const who = (await Promise.resolve(options.who?.(request)).catch(() => null)) ?? null;
    const { pathname } = new URL(request.url);
    const s: RequestScope = { requestId, workspaceId: who?.workspaceId ?? null, actor: who?.actor ?? null, method: request.method, path: pathname, userAgent: request.headers.get("user-agent"), pending: new Set() };
    const started = performance.now();
    let response = await options.logs.within(s, () => handler(request));
    const ms = Math.round(performance.now() - started);
    const status = response.status;
    // Failures are errors; refusals of who you are (401, 403, 429) and slow answers are warnings.
    const level: Level = status >= 500 ? "error" : status === 401 || status === 403 || status === 429 || ms > slowMs ? "warn" : "info";
    const keep = !(level === "info" && options.skip?.(request)) && (level !== "info" || record === "all" || (record === "writes" && request.method !== "GET"));
    let body: { error?: string; [k: string]: unknown } | null = null;
    if (status >= 400 && response.headers.get("content-type")?.includes("json")) body = await response.clone().json().catch(() => null);
    if (keep && s.workspaceId) {
      await options.logs.within(s, () =>
        options.logs.write(
          { workspaceId: s.workspaceId ?? undefined, actor: s.actor ?? undefined },
          { level, source, message: `${request.method} ${pathname} → ${status} in ${ms} ms`, requestId, data: { method: request.method, path: pathname, status, ms, ...(ms > slowMs ? { slow: true } : {}), ...(body?.error ? { error: body.error } : {}) } },
        ),
      );
    }
    // Wait for problems and entries written during the request.
    await Promise.all(s.pending!);
    const headers = new Headers(response.headers);
    headers.set("x-request-id", requestId);
    if (status >= 500 && body) {
      // The person can quote the reference, and the administrator finds the problem by it.
      headers.delete("content-length");
      return new Response(JSON.stringify({ ...body, error: `${body.error ?? "Something went wrong."} Reference: ${requestId}`, ref: requestId }), { status, statusText: response.statusText, headers });
    }
    response = new Response(response.body, { status, statusText: response.statusText, headers });
    return response;
  };
}

const userAgent = (request: Request) => request.headers.get("user-agent");

/**
 * Routes. "Report a problem" and app errors need no permission (anyone signed in; app errors also
 * from people not signed in, if the host lets that path through).
 */
export function logRoutes(service: Logs): RouteGroup {
  const id = (raw: string | undefined) => {
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n <= 0) throw notFound("Problem");
    return n;
  };
  return {
    prefix: "logs",
    routes: [
      route.get("", "logs.view", (ctx, { query }) => service.list(ctx, query)),
      route.get("summary", "logs.view", (ctx, { query }) => service.summary(ctx, z.coerce.number().default(24).parse(query.hours ?? undefined))),
      route.post("", "logs.write", (ctx, { body }) => service.record(ctx, body as z.input<typeof zClientLog>)),
      route.del("", "logs.manage", (ctx, { query }) => service.purge(ctx, { olderThanDays: Number(query.olderThanDays), upToLevel: query.upToLevel as Level | undefined })),
      route.post("client-errors", null, (ctx, { body, request }) => service.clientError(ctx, body as z.input<typeof zClientError>, userAgent(request))),
      route.post("problems", null, (ctx, { body, request }) => service.report(ctx, body as z.input<typeof zReport>, userAgent(request))),
      route.get("problems", "logs.view", (ctx, { query }) => service.problems(ctx, query)),
      route.get("problems/:id", "logs.view", (ctx, { params }) => service.problem(ctx, id(params.id))),
      route.put("problems/:id", "logs.manage", (ctx, { params, body }) => service.resolve(ctx, id(params.id), body as { resolved: boolean; note?: string })),
    ],
  };
}
