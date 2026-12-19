import type { Ctx } from "./context";
import type { Db, Queryable } from "./db";
import { invalid } from "./errors";

/**
 * Document numbers come from patterns such as "PO-{seq:5}" → PO-00012 or "INV/{fy}/{seq:3}" → INV/2026-27/007.
 *
 * Tokens: {seq} or {seq:N} (zero-padded to N digits, required), {fy} → 2026-27, {fy2} → 26-27,
 * {yyyy} → 2026, {yy} → 26, {mm} → 03.
 * A pattern with {fy} restarts at 1 each financial year, one with {mm} each month, one with only {yyyy}
 * or {yy} each calendar year. The year starts in `yearStartMonth` (4 = April, the Indian financial year).
 */
const TOKEN = /\{(seq(?::(\d{1,2}))?|fy|fy2|yyyy|yy|mm)\}/g;

export interface NumberingOptions {
  /** Month the financial year starts in, 1–12. Default 4 (April). */
  yearStartMonth?: number;
}

export function validatePattern(pattern: string) {
  if (!pattern.includes("{seq")) throw invalid("A number pattern needs {seq}, e.g. PO-{seq:5}.", "pattern");
  if (pattern.length > 60) throw invalid("Keep the number pattern to 60 characters or fewer.", "pattern");
  const unknown = pattern.replace(TOKEN, "").match(/\{[^}]*\}/);
  if (unknown) throw invalid(`Unknown token ${unknown[0]} in the number pattern.`, "pattern");
}

/** The financial year a date falls in, as its first calendar year (2027-02-10 with an April start → 2026). */
export function financialYear(date: string, yearStartMonth = 4) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return month >= yearStartMonth ? year : year - 1;
}

/** The counter a pattern uses on a date: numbers in different periods count separately. */
export function periodOf(pattern: string, date: string, yearStartMonth = 4) {
  if (/\{fy2?\}/.test(pattern)) return `fy${financialYear(date, yearStartMonth)}`;
  if (pattern.includes("{mm}")) return date.slice(0, 7);
  if (/\{yy(yy)?\}/.test(pattern)) return date.slice(0, 4);
  return "";
}

export function formatNumber(pattern: string, seq: number, date: string, yearStartMonth = 4) {
  const fy = financialYear(date, yearStartMonth);
  // A financial year that starts in January is just the calendar year.
  const fyLong = yearStartMonth === 1 ? String(fy) : `${fy}-${String(fy + 1).slice(2)}`;
  const fyShort = yearStartMonth === 1 ? String(fy).slice(2) : `${String(fy).slice(2)}-${String(fy + 1).slice(2)}`;
  return pattern.replace(TOKEN, (_, token: string, width?: string) => {
    if (token.startsWith("seq")) return String(seq).padStart(Number(width ?? 1), "0");
    if (token === "fy") return fyLong;
    if (token === "fy2") return fyShort;
    if (token === "yyyy") return date.slice(0, 4);
    if (token === "yy") return date.slice(2, 4);
    return date.slice(5, 7);
  });
}

/**
 * Allocates the next number for `key` (e.g. "sales.order"). Call it inside the transaction that
 * creates the document: the counter row stays locked until it commits, so numbers are sequential and
 * a rolled-back document gives its number back.
 */
export async function nextNumber(
  q: Queryable,
  ctx: Pick<Ctx, "workspaceId">,
  key: string,
  defaultPattern: string,
  date: string,
  options: NumberingOptions = {},
): Promise<string> {
  const yearStartMonth = options.yearStartMonth ?? 4;
  const { rows } = await q.query(
    "select pattern from erp_number_formats where workspace_id = $1 and key = $2",
    [ctx.workspaceId, key],
  );
  const pattern: string = rows[0]?.pattern ?? defaultPattern;
  const period = periodOf(pattern, date, yearStartMonth);
  const { rows: counter } = await q.query(
    `insert into erp_counters (workspace_id, key, period, value) values ($1, $2, $3, 1)
     on conflict (workspace_id, key, period) do update set value = erp_counters.value + 1
     returning value`,
    [ctx.workspaceId, key, period],
  );
  return formatNumber(pattern, Number(counter[0].value), date, yearStartMonth);
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

/** Matches numbers made from `pattern` on `date`, capturing the sequence. */
function patternRegex(pattern: string, date: string, yearStartMonth: number) {
  let source = "";
  let last = 0;
  for (const m of pattern.matchAll(TOKEN)) {
    source += escapeRegex(pattern.slice(last, m.index));
    source += m[1]!.startsWith("seq") ? "(\\d{1,12})" : escapeRegex(formatNumber(m[0], 0, date, yearStartMonth));
    last = m.index + m[0].length;
  }
  return new RegExp(`^${source}${escapeRegex(pattern.slice(last))}$`);
}

/**
 * After importing a document with its original number, moves the counter past it so the app never
 * issues that number again. Numbers that don't fit the pattern are ignored.
 */
export async function syncCounter(
  q: Queryable,
  ctx: Pick<Ctx, "workspaceId">,
  key: string,
  defaultPattern: string,
  docNo: string,
  date: string,
  options: NumberingOptions = {},
) {
  const yearStartMonth = options.yearStartMonth ?? 4;
  const { rows } = await q.query(
    "select pattern from erp_number_formats where workspace_id = $1 and key = $2",
    [ctx.workspaceId, key],
  );
  const pattern: string = rows[0]?.pattern ?? defaultPattern;
  const match = patternRegex(pattern, date, yearStartMonth).exec(docNo);
  if (!match?.[1]) return;
  await q.query(
    `insert into erp_counters (workspace_id, key, period, value) values ($1, $2, $3, $4)
     on conflict (workspace_id, key, period) do update set value = greatest(erp_counters.value, excluded.value)`,
    [ctx.workspaceId, key, periodOf(pattern, date, yearStartMonth), Number(match[1])],
  );
}

export interface NumberFormat {
  key: string;
  pattern: string;
}

/** Lets a workspace choose its own pattern for a document type. */
export async function setNumberFormat(db: Db, ctx: Pick<Ctx, "workspaceId">, key: string, pattern: string) {
  validatePattern(pattern);
  await db.query(
    `insert into erp_number_formats (workspace_id, key, pattern) values ($1, $2, $3)
     on conflict (workspace_id, key) do update set pattern = excluded.pattern`,
    [ctx.workspaceId, key, pattern],
  );
}

export async function listNumberFormats(db: Db, ctx: Pick<Ctx, "workspaceId">): Promise<NumberFormat[]> {
  const { rows } = await db.query(
    "select key, pattern from erp_number_formats where workspace_id = $1 order by key",
    [ctx.workspaceId],
  );
  return rows;
}
