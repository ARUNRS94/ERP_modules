import type { Step } from "./scenarios";

/* Runs scenario steps. Used by the test bench in the browser and by the tests on the server. */

export type Vars = Record<string, unknown>;

/** Sends a request under /api/erp and returns its status and parsed JSON (or text). */
export type Send = (method: string, path: string, body: string | undefined, as?: string) => Promise<{ status: number; data: unknown }>;

export interface StepResult {
  status: number;
  ms: number;
  data: unknown;
  /** Passed: a 2xx (or the expected refusal) with every check met. */
  ok: boolean;
  /** Why it didn't pass, in plain words. */
  problem: string | null;
  saved: Vars;
}

/** Thrown when a step needs a value an earlier step hasn't saved yet. */
export class MissingValue extends Error {}

const TOKEN = /\{\{(\w+)\}\}/g;

/** Replaces {{name}} in strings; a string that is only "{{name}}" takes the value itself (a number stays a number). */
export function fill<T>(value: T, vars: Vars): T {
  if (typeof value === "string") {
    const whole = /^\{\{(\w+)\}\}$/.exec(value);
    const get = (name: string) => {
      if (!(name in vars) || vars[name] == null) throw new MissingValue(name);
      return vars[name];
    };
    if (whole) return get(whole[1]!) as T;
    return value.replace(TOKEN, (_, name: string) => String(get(name))) as T;
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, vars)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, vars)])) as T;
  return value;
}

/** The names of the values a step uses. */
export function needs(step: Pick<Step, "path" | "body">): string[] {
  const text = step.path + JSON.stringify(step.body ?? "");
  return [...new Set([...text.matchAll(TOKEN)].map((m) => m[1]!))].filter((n) => n !== "run");
}

/** Reads "lines.0.id" from a response. */
export function pick(data: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((at, key) => (at == null ? undefined : (at as Record<string, unknown>)[key]), data);
}

export const hasBody = (method: string) => method !== "GET" && method !== "DELETE";

/** A short code for this run, so codes that must be unique (SKUs, role keys) don't clash. */
export const runCode = () => Math.random().toString(36).slice(2, 6);

/**
 * Runs one step. `body` is the (possibly edited) JSON text to send instead of the step's own body.
 * Problems with the request itself (a missing value, bad JSON) come back as status 0.
 */
export async function runStep(step: Step, vars: Vars, send: Send, body?: string): Promise<StepResult> {
  const started = Date.now();
  const fail = (problem: string): StepResult => ({ status: 0, ms: 0, data: null, ok: false, problem, saved: {} });
  let path: string;
  let payload: string | undefined;
  try {
    path = fill(step.path, vars);
    if (hasBody(step.method)) {
      const raw = body ?? JSON.stringify(step.body ?? {});
      payload = JSON.stringify(fill(JSON.parse(raw), vars));
    }
  } catch (e) {
    if (e instanceof MissingValue) return fail(`Needs {{${e.message}}}: run the step that makes it first.`);
    return fail("The body isn't valid JSON. Check for a missing comma or quote.");
  }

  let status: number;
  let data: unknown;
  try {
    ({ status, data } = await send(step.method, path, payload, step.as ? fill(step.as, vars) : undefined));
  } catch (e) {
    return fail(`The request didn't reach the server: ${(e as Error).message}`);
  }
  const ms = Date.now() - started;

  let problem: string | null = null;
  const message = (data as { error?: string } | null)?.error;
  if (step.expect) {
    if (status !== step.expect) problem = status < 400 ? `Expected it to be refused (${step.expect}), but it went through.` : `Expected ${step.expect}, got ${status}: ${message ?? ""}`;
  } else if (status >= 400) {
    problem = message ?? `The server answered ${status}.`;
  }
  if (!problem && step.check) {
    for (const [path, want] of Object.entries(step.check)) {
      const got = pick(data, path);
      if (JSON.stringify(got) !== JSON.stringify(fill(want, vars))) {
        problem = `Expected ${path} to be ${JSON.stringify(want)}, got ${JSON.stringify(got)}.`;
        break;
      }
    }
  }

  const saved: Vars = {};
  if (!problem && status < 400) {
    for (const [name, at] of Object.entries(step.save ?? {})) {
      const value = pick(data, at);
      if (value == null) {
        problem = `The response has no ${at} to keep as {{${name}}}.`;
        break;
      }
      saved[name] = value;
    }
  }
  return { status, ms, data, ok: !problem, problem, saved };
}

const NUMBER_KEYS = ["number", "ref", "invoiceNo", "orderNo", "quoteNo", "enquiryNo", "leadNo", "paymentNo", "poNo", "grnNo", "moNo", "indentNo", "expenseNo", "projectNo", "label", "code"];
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** What a response is about, in a few words: "INV-00001, ₹11,800, issued". */
export function describe(data: unknown): string {
  if (Array.isArray(data)) return data.length === 1 ? "1 record" : `${data.length} records`;
  if (!data || typeof data !== "object") return "";
  const d = data as Record<string, unknown>;
  const parts: string[] = [];
  const no = NUMBER_KEYS.map((k) => d[k]).find((v) => typeof v === "string" && v);
  if (no) parts.push(String(no));
  const name = [d.name, d.title, d.clientName].find((v) => typeof v === "string" && v);
  if (name && name !== no) parts.push(String(name));
  const money = [d.grandTotal, d.total, d.amount].find((v) => typeof v === "number");
  if (typeof money === "number") parts.push(inr(money));
  if (typeof d.status === "string") parts.push(d.status.replace(/_/g, " "));
  if (d.voided === true) parts.push("voided");
  if (d.active === false) parts.push("inactive");
  return parts.join(", ");
}
