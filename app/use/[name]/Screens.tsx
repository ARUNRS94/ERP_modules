"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Card, DataTable, Drawer, EmptyState, Field, Illustration, Modal, Pill, Skeleton, Stamp, Steps, Tabs, Tick, Toaster, labelFor, useToast, type Column } from "@erp/ui";
import { describe, pick } from "../../_lib/bench";
import { body, fillIn, initial, label, route, startValues, type Row } from "../../_lib/forms";
import { send, useWorkspace, workspaceHeaders } from "../../_lib/client";
import { screenFor, type ActionSpec, type ColumnSpec, type FieldSpec, type FormSpec, type ScreenSpec, type ViewSpec } from "../../_lib/screens";

/* ---------- Who is acting ---------- */

const PEOPLE = [
  { key: "", label: "You (admin)", hint: "visitor@demo" },
  { key: "manager@demo", label: "The manager", hint: "manager@demo" },
  { key: "owner@demo", label: "The owner", hint: "owner@demo" },
];

type Result = { status: number; data: unknown };

const errorOf = (r: Result) => (r.data as { error?: string; field?: string } | null) ?? {};

/* ---------- Showing values ---------- */

const MONEY = /(total|amount|price|gross|net|basic|hra|special|tds|debit|credit|balance|budget|cost|value|due|paid|outstanding|profit|income|expenses|employerCost|deductions|opening|closing|receivable|payable|limit)$/i;
const STATUS = /^(status|state|level)$/;
const HIDE = /^(workspaceId|passwordHash|tokenHash|sha256)$/;
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;

const words = (key: string) => labelFor(key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const date = (s: string) => {
  const d = new Date(s.length === 10 ? `${s}T00:00:00` : s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString("en-IN", s.length === 10 ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};
const isUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(v);

function cell(key: string, v: unknown, type?: ColumnSpec["type"]): ReactNode {
  if (v == null || v === "") return <span className="muted">—</span>;
  if (type === "count" && Array.isArray(v)) return v.length;
  if (type === "status" || (!type && STATUS.test(key) && typeof v === "string")) return <Pill key={String(v)} status={String(v)} />;
  if (type === "bool" || typeof v === "boolean") return v ? "Yes" : "No";
  if (type === "money" || (!type && typeof v === "number" && MONEY.test(key))) return typeof v === "number" ? inr(v) : String(v);
  if (type === "date" || (typeof v === "string" && ISO.test(v))) return date(String(v));
  if (Array.isArray(v)) return v.every((x) => typeof x !== "object") ? v.join(", ") : `${v.length} ${v.length === 1 ? "item" : "items"}`;
  if (typeof v === "object") return <span className="muted">{Object.keys(v).length} details</span>;
  if (typeof v === "number") return v.toLocaleString("en-IN");
  return String(v);
}

const PREFER = [/^(number|code|sku|ref|month|key)$|No$/, /^(name|title|label|itemName|payeeName|partyName|customerName|vendorName|fileName|narration|message|description|sentence)$/, /date$|Date$|^(at|createdAt)$/, /^(status|state|level)$/, MONEY, /(quantity|qty|count|days|score)$/i];

/** Sensible columns from the data itself, when a view doesn't name them. */
function autoColumns(rows: Row[]): ColumnSpec[] {
  const keys = [...new Set(rows.slice(0, 5).flatMap((r) => Object.keys(r)))].filter((k) => !HIDE.test(k) && !rows.every((r) => isUuid(r[k]) || r[k] == null) && rows.some((r) => typeof r[k] !== "object" || r[k] === null));
  const chosen: string[] = [];
  for (const re of PREFER) for (const k of keys) if (re.test(k) && !chosen.includes(k) && chosen.length < 7) chosen.push(k);
  for (const k of keys) if (!chosen.includes(k) && chosen.length < 5) chosen.push(k);
  return chosen.map((k) => ({ key: k, label: words(k) }));
}

const asColumns = (spec: ColumnSpec[]): Column<Row>[] => spec.map((c) => ({ key: c.key, label: c.label, num: c.type === "money" || c.type === "number", render: (r) => cell(c.key, pick(r, c.key), c.type) }));

/** Any response, laid out: figures as a list, lists as tables, groups under headings. */
function Auto({ data, depth = 0 }: { data: unknown; depth?: number }): ReactNode {
  if (data == null || data === "") return <p className="muted">Nothing here.</p>;
  if (typeof data === "string") return <pre className="use-text">{data.length > 4000 ? `${data.slice(0, 4000)}…` : data}</pre>;
  if (Array.isArray(data)) {
    if (!data.length) return <p className="muted">None.</p>;
    if (data.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
      const rows = data as Row[];
      return <DataTable columns={asColumns(autoColumns(rows))} rows={rows.map((r, i) => ({ ...r, __k: i }))} rowKey="__k" />;
    }
    return <p>{data.map(String).join(", ")}</p>;
  }
  if (typeof data !== "object") return <p>{String(data)}</p>;
  const entries = Object.entries(data as Row).filter(([k, v]) => !HIDE.test(k) && !(isUuid(v) && /id$/i.test(k)));
  const flat = entries.filter(([, v]) => v == null || typeof v !== "object" || (Array.isArray(v) && v.every((x) => typeof x !== "object")));
  const nested = entries.filter(([, v]) => v != null && typeof v === "object" && !(Array.isArray(v) && v.every((x) => typeof x !== "object")));
  return (
    <div className="use-auto">
      {flat.length > 0 && (
        <dl className="use-facts">
          {flat.map(([k, v]) => (
            <div key={k}>
              <dt>{words(k)}</dt>
              <dd>{cell(k, v)}</dd>
            </div>
          ))}
        </dl>
      )}
      {nested.map(([k, v]) => (
        <section key={k} className="use-nested">
          {depth < 3 ? (
            <>
              <h4>{words(k)}</h4>
              <Auto data={v} depth={depth + 1} />
            </>
          ) : (
            <p className="muted">{words(k)}: more detail</p>
          )}
        </section>
      ))}
    </div>
  );
}

/* ---------- Inputs ---------- */

function useOptions(f: FieldSpec, as: string, open: boolean) {
  const [options, setOptions] = useState<{ value: string; label: string }[] | null>(null);
  useEffect(() => {
    if (!f.lookup || !open) return;
    let live = true;
    send("GET", f.lookup.path, undefined, as || undefined).then((r) => {
      const rows = (f.lookup!.rows ? pick(r.data, f.lookup!.rows) : r.data) as Row[];
      if (live) setOptions(Array.isArray(rows) ? rows.map((row) => ({ value: String(pick(row, f.lookup!.value ?? "id")), label: label(f.lookup!.label, row) || String(pick(row, f.lookup!.value ?? "id")) })) : []);
    });
    return () => {
      live = false;
    };
  }, [f.lookup, as, open]);
  return options;
}

function Input({ f, id, value, onChange, as }: { f: FieldSpec; id: string; value: unknown; onChange: (v: unknown) => void; as: string }) {
  const options = useOptions(f, as, true);
  const common = { id, className: "ui-input", required: f.required, "aria-required": f.required || undefined };
  switch (f.type) {
    case "textarea":
      return <textarea {...common} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "checkbox":
      return (
        <label className="ui-check">
          <input id={id} type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
          {f.label}
        </label>
      );
    case "select":
      return (
        <select {...common} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {f.options?.map((o) => (
            <option key={o} value={o}>
              {labelFor(o)}
            </option>
          ))}
        </select>
      );
    case "lookup":
      return (
        <select {...common} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} disabled={!options}>
          <option value="">{!options ? "Loading…" : options.length ? "Choose…" : "None yet: add one first"}</option>
          {options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "file":
      return (
        <input
          id={id}
          type="file"
          className="ui-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return onChange(undefined);
            const reader = new FileReader();
            reader.onload = () => onChange({ fileName: file.name, contentType: file.type || "application/octet-stream", data: String(reader.result) });
            reader.readAsDataURL(file);
          }}
        />
      );
    default: {
      const type = f.type === "money" || f.type === "number" ? "number" : f.type === "date" ? "date" : f.type === "month" ? "month" : f.type === "email" ? "email" : "text";
      return <input {...common} type={type} step={f.type === "money" ? "0.01" : f.type === "number" ? "any" : undefined} inputMode={f.type === "money" || f.type === "number" ? "decimal" : undefined} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    }
  }
}

function Lines({ f, value, onChange, as }: { f: FieldSpec; value: Row[]; onChange: (v: Row[]) => void; as: string }) {
  const fresh = () => Object.fromEntries((f.fields ?? []).map((s) => [s.key, initial(s) ?? ""]));
  const lines = value.length ? value : [fresh()];
  const set = (i: number, k: string, v: unknown) => onChange(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <fieldset className="use-lines">
      <legend>{f.label}</legend>
      {lines.map((line, i) => (
        <div className="use-line" key={i}>
          {(f.fields ?? []).map((s) => (
            <Field key={s.key} label={s.label} hint={s.hint}>
              {(id) => <Input f={s} id={id} value={line[s.key]} onChange={(v) => set(i, s.key, v)} as={as} />}
            </Field>
          ))}
          {lines.length > 1 && (
            <Button variant="ghost" size="small" onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label={`Remove line ${i + 1}`}>
              Remove
            </Button>
          )}
        </div>
      ))}
      <Button variant="secondary" size="small" onClick={() => onChange([...lines, fresh()])}>
        Add a line
      </Button>
    </fieldset>
  );
}

function Form({ fields, values, setValues, errors, as }: { fields: FieldSpec[]; values: Row; setValues: (v: Row) => void; errors: Record<string, string>; as: string }) {
  return (
    <div className="ui-form">
      {fields.map((f) =>
        f.type === "lines" ? (
          <div key={f.key} className="ui-field--wide">
            <Lines f={f} value={(values[f.key] as Row[]) ?? []} onChange={(v) => setValues({ ...values, [f.key]: v })} as={as} />
            {errors[f.key] && <span className="ui-error">{errors[f.key]}</span>}
          </div>
        ) : f.type === "checkbox" ? (
          <div key={f.key} className="ui-field">
            <Input f={f} id={`f-${f.key}`} value={values[f.key]} onChange={(v) => setValues({ ...values, [f.key]: v })} as={as} />
          </div>
        ) : (
          <Field key={f.key} label={f.required ? `${f.label} *` : f.label} hint={f.hint} error={errors[f.key] ?? null} wide={f.wide}>
            {(id) => <Input f={f} id={id} value={values[f.key]} onChange={(v) => setValues({ ...values, [f.key]: v })} as={as} />}
          </Field>
        ),
      )}
    </div>
  );
}

/* ---------- Downloads ---------- */

async function download(path: string, as: string) {
  const headers = workspaceHeaders(as || undefined);
  const res = await fetch(`/api/erp${path}`, { headers });
  if (!res.ok) {
    const text = await res.text();
    throw new Error((() => {
      try {
        return JSON.parse(text).error;
      } catch {
        return `The server answered ${res.status}.`;
      }
    })());
  }
  const name = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)/.exec(res.headers.get("content-disposition") ?? "");
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = decodeURIComponent(name?.[1] ?? name?.[2] ?? "download");
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- One record ---------- */

function Record({ view, row, as, onClose, onChanged }: { view: ViewSpec; row: Row; as: string; onClose: () => void; onChanged: (data?: unknown) => void }) {
  const toast = useToast();
  const [record, setRecord] = useState<Row | null>(view.detail ? null : row);
  const [failed, setFailed] = useState<string | null>(null);
  const [acting, setActing] = useState<ActionSpec | null>(null);
  const [values, setValues] = useState<Row>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [stamp, setStamp] = useState<{ text: string; n: number; tone: "good" | "bad" | "info" } | null>(null);

  const load = useCallback(async () => {
    if (!view.detail) return setRecord(row);
    const r = await send("GET", route(view.detail, row, {}).path, undefined, as || undefined);
    if (r.status >= 400) setFailed(errorOf(r).error ?? `The server answered ${r.status}.`);
    else setRecord(r.data as Row);
  }, [view.detail, row, as]);
  useEffect(() => {
    load();
  }, [load]);

  const visible = (view.actions ?? []).filter((a) => !a.when || (record && Object.entries(a.when).every(([k, allowed]) => allowed.includes(pick(record, k) ?? null))));

  async function run(a: ActionSpec, formValues: Row = {}) {
    if (!record) return;
    setBusy(true);
    setErrors({});
    try {
      const { path, used } = route(a.path, record, formValues);
      if (a.download) {
        await download(path, as);
        toast("Downloaded.", "good");
        return;
      }
      const fields = (a.fields ?? []).filter((f) => !used.includes(f.key));
      const payload = a.method === "DELETE" ? undefined : JSON.stringify(body(fields, formValues, (fillIn(a.body ?? {}, record) as Row) ?? {}));
      const r = await send(a.method ?? "POST", path, payload, as || undefined);
      if (r.status >= 400) {
        const e = errorOf(r);
        if (e.field) setErrors({ [e.field]: e.error ?? "Check this." });
        toast(e.error ?? `Refused (${r.status}).`, "bad");
        return;
      }
      setActing(null);
      const what = describe(r.data);
      toast(`${a.label}: done${what ? ` (${what})` : ""}.`, "good");
      if (a.stamp) setStamp({ text: a.stamp, n: Date.now(), tone: a.variant === "danger" ? "bad" : "good" });
      if (a.closes) {
        onChanged();
        onClose();
        return;
      }
      await load();
      onChanged(r.data);
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  }

  const title = record && view.name ? label(view.name, record) : view.title;
  const status = record ? (pick(record, "status") ?? pick(record, "state")) : null;

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="use-record-title">
          {title || "Record"}
          {typeof status === "string" && <Pill key={status} status={status} />}
        </span>
      }
    >
      {stamp && (
        <div className="use-stamp" aria-live="polite">
          <Stamp key={stamp.n} tone={stamp.tone}>
            {stamp.text}
          </Stamp>
        </div>
      )}
      {failed && <p className="use-bad">{failed}</p>}
      {!record && !failed && <Skeleton lines={6} />}
      {record && (
        <>
          {view.steps && typeof status === "string" && (
            <div className="use-steps">
              <Steps steps={view.steps} current={status} />
            </div>
          )}
          {visible.length > 0 && (
            <div className="use-actions" role="group" aria-label="What you can do">
              {visible.map((a) => (
                <Button
                  key={a.label}
                  variant={a.variant ?? "primary"}
                  size="small"
                  busy={busy && acting === a}
                  onClick={() => {
                    if (a.fields?.length) {
                      setActing(a);
                      setErrors({});
                      setValues(startValues(a.fields, a.prefill ? record : undefined));
                    } else {
                      setActing(a);
                      run(a);
                    }
                  }}
                >
                  {a.label}
                </Button>
              ))}
            </div>
          )}
          {acting?.fields?.length ? (
            <Card className="use-act">
              <h3>{acting.label}</h3>
              {acting.note && <p className="muted">{acting.note}</p>}
              <Form fields={acting.fields} values={values} setValues={setValues} errors={errors} as={as} />
              <div className="use-act-buttons">
                <Button busy={busy} variant={acting.variant === "danger" ? "danger" : "primary"} onClick={() => run(acting, values)}>
                  {acting.label}
                </Button>
                <Button variant="ghost" onClick={() => setActing(null)}>
                  Never mind
                </Button>
              </div>
            </Card>
          ) : (
            visible.find((a) => a.note) && <p className="muted use-note">{visible.find((a) => a.note)!.note}</p>
          )}
          <Auto data={record} />
        </>
      )}
    </Drawer>
  );
}

/* ---------- One view ---------- */

/** One of a view's step-by-step forms. What it remembers fills the same-named fields of later forms. */
function InlineForm({ spec, as, memory, remember }: { spec: FormSpec; as: string; memory: Row; remember: (values: Row) => void }) {
  const toast = useToast();
  const [values, setValues] = useState<Row>(() => ({ ...startValues(spec.fields), ...Object.fromEntries(spec.fields.filter((f) => memory[f.key] != null).map((f) => [f.key, memory[f.key]])) }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ data: unknown; ok: boolean } | null>(null);

  useEffect(() => {
    setValues((v) => {
      const known = spec.fields.filter((f) => memory[f.key] != null && memory[f.key] !== v[f.key]);
      return known.length ? { ...v, ...Object.fromEntries(known.map((f) => [f.key, memory[f.key]])) } : v;
    });
  }, [memory, spec.fields]);

  async function submit() {
    setErrors({});
    const { path, used } = route(spec.path, {}, values);
    const fields = spec.fields.filter((f) => !used.includes(f.key));
    const missing = fields.find((f) => f.required && f.type !== "checkbox" && (values[f.key] === "" || values[f.key] == null));
    if (missing) return setErrors({ [missing.key]: `Fill in ${missing.label.toLowerCase()}.` });
    setBusy(true);
    const r = await send(spec.method ?? "POST", path, JSON.stringify(body(fields, values, spec.body ?? {})), as || undefined);
    setBusy(false);
    if (r.status >= 400) {
      const e = errorOf(r);
      setErrors(e.field ? { [e.field.split(".")[0]!]: e.error ?? "Check this." } : {});
      setResult({ data: r.data, ok: false });
      toast(e.error ?? `Refused (${r.status}).`, "bad");
      return;
    }
    setResult({ data: r.data, ok: true });
    toast(`${spec.label}: done.`, "good");
    if (spec.remember) {
      const kept = Object.entries(spec.remember).map(([name, at]) => [name, pick(r.data, at)] as const).filter(([, v]) => v != null);
      if (kept.length) remember(Object.fromEntries(kept));
    }
  }

  return (
    <Card>
      <h3 className="use-form-title">{spec.label}</h3>
      {spec.note && <p className="muted">{spec.note}</p>}
      <Form fields={spec.fields} values={values} setValues={setValues} errors={errors} as={as} />
      <div className="use-act-buttons">
        <Button busy={busy} onClick={submit}>
          {spec.label}
        </Button>
      </div>
      {result && (
        <div className={result.ok ? "use-result" : "use-result use-result--bad"}>
          <Auto data={result.data} />
        </div>
      )}
    </Card>
  );
}

function View({ view, as, refreshKey, onDone, memory, remember }: { view: ViewSpec; as: string; refreshKey: number; onDone: () => void; memory: Row; remember: (values: Row) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Row>(() => startValues(view.list?.filters ?? []));
  const [open, setOpen] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  const [values, setValues] = useState<Row>(() => startValues(view.create?.fields ?? []));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<{ data: unknown; ok: boolean } | null>(null);
  const [report, setReport] = useState<unknown>(undefined);
  const [params, setParams] = useState<Row>(() => startValues(view.report?.params ?? []));
  const rowKey = view.list?.rowKey ?? "id";

  const loadList = useCallback(async () => {
    if (!view.list) return;
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v !== "" && v != null) q.set(k, String(v));
    const r = await send("GET", `${view.list.path}${q.size ? `?${q}` : ""}`, undefined, as || undefined);
    if (r.status >= 400) {
      setListError(errorOf(r).error ?? `The server answered ${r.status}.`);
      setRows([]);
      return;
    }
    setListError(null);
    const list = view.list.rows ? pick(r.data, view.list.rows) : r.data;
    setRows(Array.isArray(list) ? (list as Row[]) : []);
  }, [view.list, filters, as]);

  const runReport = useCallback(
    async (p: Row = params) => {
      if (!view.report) return;
      const missing = view.report.params.find((f) => f.required && (p[f.key] === "" || p[f.key] == null));
      if (missing) return setReport(null);
      const { path, used } = route(view.report.path, {}, p);
      if (path.includes("//")) return setReport(null);
      const q = new URLSearchParams();
      for (const f of view.report.params) if (!used.includes(f.key) && p[f.key] !== "" && p[f.key] != null) q.set(f.key, String(p[f.key]));
      const r = await send("GET", `${path}${q.size ? `?${q}` : ""}`, undefined, as || undefined);
      if (r.status >= 400) {
        setReport(null);
        toast(errorOf(r).error ?? `The server answered ${r.status}.`, "bad");
      } else setReport(r.data);
    },
    [view.report, params, as, toast],
  );

  useEffect(() => {
    loadList();
    // A report with every question answered runs straight away.
    if (view.report && !view.report.params.some((f) => f.required && !initial(f)) && !view.report.path.includes("{")) runReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [as, refreshKey, view.key]);

  async function create() {
    if (!view.create) return;
    setBusy(true);
    setErrors({});
    const { path, used } = route(view.create.path, {}, values);
    const fields = view.create.fields.filter((f) => !used.includes(f.key));
    const missing = fields.find((f) => f.required && f.type !== "checkbox" && (values[f.key] === "" || values[f.key] == null || (Array.isArray(values[f.key]) && !(values[f.key] as unknown[]).length)));
    if (missing) {
      setErrors({ [missing.key]: `Fill in ${missing.label.toLowerCase()}.` });
      setBusy(false);
      return;
    }
    const r = await send(view.create.method ?? "POST", path, JSON.stringify(body(fields, values, view.create.body ?? {})), as || undefined);
    setBusy(false);
    if (r.status >= 400) {
      const e = errorOf(r);
      setErrors(e.field ? { [e.field.split(".")[0]!]: e.error ?? "Check this." } : {});
      toast(e.error ?? `Refused (${r.status}).`, "bad");
      return;
    }
    const data = r.data as Row | null;
    const what = describe(data);
    const ok = !(data && typeof data === "object" && "ok" in data && data.ok === false);
    toast(ok ? `${view.create.label}: done${what ? ` (${what})` : ""}.` : String((data as Row).message ?? "Some rows need fixing."), ok ? "good" : "bad");
    setResult({ data, ok });
    setAdding(!!view.list && !ok);
    if (ok) setValues(startValues(view.create.fields));
    const id = data && typeof data === "object" && !Array.isArray(data) ? data[rowKey] : undefined;
    if (id != null) setFlash(new Set([String(id)]));
    await loadList();
    if (view.report) runReport();
    onDone();
  }

  const columns = useMemo(() => asColumns(view.list?.columns ?? autoColumns(rows ?? [])), [view.list?.columns, rows]);
  // Rows need unique keys even when the data repeats one (due dates of different filings).
  const keyed = useMemo(() => {
    const seen = new Set<string>();
    return (rows ?? []).map((r, i) => {
      let k = String(r[rowKey] ?? i);
      if (seen.has(k)) k = `${k}#${i}`;
      seen.add(k);
      return { ...r, __k: k };
    });
  }, [rows, rowKey]);

  const createForm = view.create && <Form fields={view.create.fields} values={values} setValues={setValues} errors={errors} as={as} />;
  const opensRecords = !!(view.detail || view.actions?.length || view.name);

  return (
    <div className="use-view ui-enter">
      <div className="use-view-head">
        <div className="use-view-art">
          <Illustration name={view.art ?? "inbox"} />
        </div>
        <div>
          <h2>{view.title}</h2>
          <p>{view.intro}</p>
        </div>
        <div className="use-view-buttons">
          {view.create && view.list && <Button onClick={() => (setAdding(true), setResult(null))}>{view.create.label}</Button>}
        </div>
      </div>

      {/* Forms without a list sit on the page; with a list they open in a dialog. */}
      {view.create && !view.list && (
        <Card>
          <h3 className="use-form-title">{view.create.label}</h3>
          {createForm}
          <div className="use-act-buttons">
            <Button busy={busy} onClick={create}>
              {view.create.label}
            </Button>
          </div>
        </Card>
      )}

      {result && !adding && (
        <Card className={result.ok ? "use-result" : "use-result use-result--bad"}>
          <div className="use-result-head">
            {result.ok && <Tick size={36} />}
            <strong>{result.ok ? "Saved" : "Not saved"}</strong>
            <Button variant="ghost" size="small" onClick={() => setResult(null)}>
              Hide
            </Button>
          </div>
          <Auto data={result.data} />
        </Card>
      )}

      {view.forms && (
        <div className="use-forms ui-stagger">
          {view.forms.map((f) => (
            <InlineForm key={f.label} spec={f} as={as} memory={memory} remember={remember} />
          ))}
        </div>
      )}

      {view.report && (
        <section className="use-report" aria-label={`${view.title} report`}>
          {view.report.params.length > 0 && (
            <div className="use-params">
              <Form fields={view.report.params} values={params} setValues={setParams} errors={{}} as={as} />
              <Button variant="secondary" onClick={() => runReport(params)}>
                Show
              </Button>
            </div>
          )}
          {report === undefined ? <Skeleton lines={4} /> : report === null ? <p className="muted">Answer the questions above, then press Show.</p> : <Auto data={report} />}
        </section>
      )}

      {view.list && (
        <section aria-label={view.title}>
          {view.list.filters && view.list.filters.length > 0 && (
            <form
              className="use-filters"
              onSubmit={(e) => {
                e.preventDefault();
                loadList();
              }}
            >
              <Form fields={view.list.filters} values={filters} setValues={setFilters} errors={{}} as={as} />
              <Button variant="secondary" type="submit">
                Filter
              </Button>
            </form>
          )}
          {listError && <p className="use-bad">{listError}</p>}
          {rows === null ? (
            <Skeleton lines={5} />
          ) : rows.length === 0 ? (
            <EmptyState art={view.art ?? "inbox"} title={view.list.empty} action={view.create && <Button onClick={() => setAdding(true)}>{view.create.label}</Button>}>
              {listActions(view).length > 0 && <ListActions view={view} as={as} after={loadList} />}
            </EmptyState>
          ) : (
            <>
              {listActions(view).length > 0 && <ListActions view={view} as={as} after={loadList} />}
              <DataTable columns={columns} rows={keyed} rowKey="__k" flash={flash} onOpen={opensRecords ? (r) => setOpen(r) : undefined} selected={open ? String(open.__k) : null} caption={view.title} />
              <p className="muted use-count">
                {rows.length} {rows.length === 1 ? "row" : "rows"}
                {opensRecords ? ". Click one to open it." : "."}
              </p>
            </>
          )}
        </section>
      )}

      {view.create && view.list && (
        <Modal
          open={adding}
          onClose={() => setAdding(false)}
          title={view.create.label}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button busy={busy} onClick={create}>
                {view.create.label}
              </Button>
            </>
          }
        >
          {createForm}
          {result && !result.ok && (
            <div className="use-result use-result--bad">
              <Auto data={result.data} />
            </div>
          )}
        </Modal>
      )}

      {open && (
        <Record
          view={view}
          row={open}
          as={as}
          onClose={() => setOpen(null)}
          onChanged={(data) => {
            const id = data && typeof data === "object" && !Array.isArray(data) ? (data as Row)[rowKey] : undefined;
            if (id != null) setFlash(new Set([String(id)]));
            loadList();
          }}
        />
      )}
    </div>
  );
}

/** Actions that don't need a record (no placeholders): "Add the standard chart", "Mark all read". */
const listActions = (view: ViewSpec) => (view.actions ?? []).filter((a) => !a.when && !/\{/.test(a.path));

function ListActions({ view, as, after }: { view: ViewSpec; as: string; after: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <div className="use-list-actions">
      {listActions(view).map((a) => (
        <Button
          key={a.label}
          variant={a.variant ?? "secondary"}
          size="small"
          busy={busy === a.label}
          onClick={async () => {
            setBusy(a.label);
            const r = await send(a.method ?? "POST", a.path, a.method === "DELETE" ? undefined : JSON.stringify(a.body ?? {}), as || undefined);
            setBusy(null);
            toast(r.status >= 400 ? (errorOf(r).error ?? "Refused.") : `${a.label}: done.`, r.status >= 400 ? "bad" : "good");
            after();
          }}
        >
          {a.label}
        </Button>
      ))}
    </div>
  );
}

/* ---------- The page ---------- */

/** The descriptions hold functions (today's date), so the page passes only the module's name. */
export function Screens({ module, title }: { module: string; title: string }) {
  const spec = screenFor(module);
  if (!spec) return null;
  return (
    <Toaster>
      <Inner spec={spec} title={title} />
    </Toaster>
  );
}

function Inner({ spec, title }: { spec: ScreenSpec; title: string }) {
  const { workspace, fresh } = useWorkspace();
  const [tab, setTab] = useState(spec.views[0]!.key);
  const [as, setAs] = useState("");
  const [refresh, setRefresh] = useState(0);
  // What step-by-step forms remembered (a sign-in token), shared by the module's tabs.
  const [memory, setMemory] = useState<Row>({});
  const order = useRef(spec.views.map((v) => v.key));
  const [direction, setDirection] = useState<"left" | "right">("right");
  const view = spec.views.find((v) => v.key === tab)!;

  if (!workspace) return <Skeleton lines={8} />;
  return (
    <div className="use">
      <div className="use-bar">
        <label className="use-person">
          <span>Acting as</span>
          <select className="ui-input" value={as} onChange={(e) => setAs(e.target.value)}>
            {PEOPLE.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label} · {p.hint}
              </option>
            ))}
          </select>
        </label>
        <p className="muted use-ws">
          Your own practice data ({workspace}).{" "}
          <button className="linklike" onClick={() => (fresh(), setRefresh((n) => n + 1))}>
            Start with an empty one
          </button>
        </p>
      </div>
      {spec.views.length > 1 && (
        <Tabs
          label={`${title} screens`}
          value={tab}
          tabs={spec.views.map((v) => ({ key: v.key, label: v.title }))}
          onChange={(k) => {
            setDirection(order.current.indexOf(k) > order.current.indexOf(tab) ? "right" : "left");
            setTab(k);
          }}
        />
      )}
      <Fragment key={`${tab}-${workspace}`}>
        <div className={direction === "right" ? "ui-enter--right" : "ui-enter--left"}>
          <View view={view} as={as} refreshKey={refresh} onDone={() => undefined} memory={memory} remember={(v) => setMemory((m) => ({ ...m, ...v }))} />
        </div>
      </Fragment>
    </div>
  );
}
