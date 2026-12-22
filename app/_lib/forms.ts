/*
 * Turning screen forms into request bodies and paths. Pure, so screens.test.ts can check it.
 */
import { pick } from "./bench";
import type { FieldSpec } from "./screens";

export type Row = Record<string, unknown>;

/* ---------- Values in and out ---------- */

/** "{name}" and "{lines.0.id}" read from `from`; a string that is only one placeholder keeps the value's type. */
export function fillIn(value: unknown, from: Row): unknown {
  if (typeof value === "string") {
    const whole = /^\{([\w.]+)\}$/.exec(value);
    if (whole) return pick(from, whole[1]!);
    return value.replace(/\{([\w.]+)\}/g, (_, k: string) => encodeURIComponent(String(pick(from, k) ?? "")));
  }
  if (Array.isArray(value)) return value.map((v) => fillIn(v, from));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillIn(v, from)]));
  return value;
}

export const label = (template: string, row: Row) => template.replace(/\{([\w.]+)\}/g, (_, k: string) => String(pick(row, k) ?? "")).trim();

export function setDeep(target: Row, path: string, value: unknown) {
  const keys = path.split(".");
  let at: Record<string, unknown> | unknown[] = target;
  keys.forEach((k, i) => {
    const last = i === keys.length - 1;
    const key = /^\d+$/.test(k) ? Number(k) : k;
    const box = at as Record<string | number, unknown>;
    if (last) box[key] = value;
    else {
      if (box[key] == null || typeof box[key] !== "object") box[key] = /^\d+$/.test(keys[i + 1]!) ? [] : {};
      at = box[key] as Record<string, unknown>;
    }
  });
}

export const initial = (f: FieldSpec) => (typeof f.default === "function" ? (f.default as () => unknown)() : f.default);

export function toValue(f: FieldSpec, raw: unknown): unknown {
  if (f.type === "checkbox") return !!raw;
  if (f.type === "lines") return ((raw as Row[]) ?? []).map((line) => body(f.fields ?? [], line)).filter((l) => Object.keys(l).length);
  if (raw === "" || raw == null) return undefined;
  if (f.type === "number" || f.type === "money") return Number(raw);
  if (f.type === "list") {
    const parts = String(raw).split(",").map((s) => s.trim()).filter(Boolean);
    return parts.every((p) => /^-?\d+(\.\d+)?$/.test(p)) ? parts.map(Number) : parts;
  }
  return raw;
}

/** The JSON body for a form: typed values, dotted keys nested, files spread into fileName / contentType / data. */
export function body(fields: FieldSpec[], values: Row, base: Row = {}): Row {
  const out: Row = structuredClone(base);
  for (const f of fields) {
    const v = toValue(f, values[f.key]);
    if (v === undefined) continue;
    if (f.type === "file") Object.assign(out, v as Row);
    else setDeep(out, f.key, v);
  }
  return out;
}

/** Fills {placeholders} in a path from the record, then the form, and drops form keys the path used. */
export function route(path: string, record: Row, values: Row) {
  const used: string[] = [];
  const filled = path.replace(/\{([\w.]+)\}/g, (_, k: string) => {
    const fromRecord = pick(record, k);
    if (fromRecord != null) return encodeURIComponent(String(fromRecord));
    used.push(k);
    return encodeURIComponent(String(values[k] ?? ""));
  });
  return { path: filled, used };
}

export const startValues = (fields: FieldSpec[], from?: Row) =>
  Object.fromEntries(
    fields.map((f) => {
      const v = from ? pick(from, f.key) : undefined;
      if (v != null) return [f.key, f.type === "list" && Array.isArray(v) ? v.join(", ") : v];
      const d = initial(f);
      return [f.key, f.type === "lines" ? ((d as Row[] | undefined) ?? []).map((l) => ({ ...Object.fromEntries((f.fields ?? []).map((s) => [s.key, initial(s) ?? ""])), ...l })) : f.type === "list" && Array.isArray(d) ? d.join(", ") : (d ?? "")];
    }),
  );
