"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { csvToEntries, entriesToCsv, type CsvItem } from "../csv";
import type { Entry, EntryInput, EntryList as Result, Report } from "../types";
import type { Api } from "./Cashflow";
import { Dialog } from "./Dialog";
import { EntryForm, ItemOptions } from "./EntryForm";
import { formatDate, moneyFormat, today } from "./format";

const SHOWN = 500;
const EXPORTED = 20_000;
const IMPORTED = 5_000;

interface Props {
  report: Report;
  locale?: string;
  api: Api;
  onChanged(): Promise<void>;
}

export function EntryList({ report, locale, api, onChanged }: Props) {
  const [text, setText] = useState("");
  const [itemId, setItemId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);

  const items = useMemo(
    () =>
      report.categories.flatMap((c) =>
        c.items.map((i): CsvItem & { archived: boolean } => ({
          id: i.id,
          name: i.name,
          category: c.name,
          kind: c.kind,
          archived: i.archived,
        })),
      ),
    [report],
  );
  const names = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const search = useDeferredValue(text.trim());
  const filters = useMemo(() => {
    const params = new URLSearchParams();
    if (search) params.set("text", search);
    if (itemId) params.set("itemId", itemId);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return params.toString();
  }, [search, itemId, from, to]);

  // `report` is a dependency so the list follows changes made elsewhere, such as Add entry.
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const next = await api<Result>("GET", `search?limit=${SHOWN}&${filters}`);
      if (current === request.current) setResult(next);
    } catch (e) {
      if (current === request.current) setMessage({ text: (e as Error).message, bad: true });
    }
  }, [api, filters]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 200); // wait for a pause in typing
    return () => clearTimeout(timer);
  }, [load, report]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      await onChanged(); // a fresh report also reloads the list
      setMessage({ text: done });
      return true;
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const all = await api<Result>("GET", `search?limit=${EXPORTED}&${filters}`);
      const url = URL.createObjectURL(new Blob([entriesToCsv(all.entries, items)], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `cash-flow-${today()}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      if (all.count > all.entries.length) {
        setMessage({ text: `The file has the newest ${all.entries.length} of ${all.count} entries. Narrow the dates to export the rest.` });
      }
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  const money = moneyFormat(report, locale, result ? [result.income, result.expense, ...result.entries.map((e) => e.amount)] : []);
  const filtered = !!filters;

  return (
    <>
      <div className="cf-filters">
        <label>
          Search
          <input className="cf-input" type="search" placeholder="Note or item" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <label>
          Item
          <select value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">All items</option>
            <ItemOptions report={report} />
          </select>
        </label>
        <label>
          From
          <input className="cf-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input className="cf-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <div>
          <button type="button" className="cf-button" disabled={busy || !result?.count} onClick={() => void exportCsv()}>
            Export CSV
          </button>
          {!report.readOnly && (
            <button type="button" className="cf-button" onClick={() => setImporting(true)}>
              Import CSV
            </button>
          )}
        </div>
      </div>

      {message && !editing && (
        <p className={`cf-message ${message.bad ? "cf-error" : ""}`} role={message.bad ? "alert" : "status"}>
          {message.text}
        </p>
      )}

      {!result ? (
        !message?.bad && <p className="cf-loading">Loading entries…</p>
      ) : result.count === 0 ? (
        <p className="cf-loading">
          {filtered ? "No entries match. Try a shorter search or wider dates." : "No entries yet. Add one, or import a CSV file."}
        </p>
      ) : (
        <>
          <p className="cf-list-total">
            {result.count === 1 ? "1 entry" : `${result.count} entries`}: {money.full(result.income)} in,{" "}
            {money.full(result.expense)} out.
            {result.count > result.entries.length && ` Showing the newest ${result.entries.length}.`}
          </p>
          <div className="cf-scroll">
            <table className="cf-list">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Item</th>
                  <th scope="col">Note</th>
                  <th scope="col">Amount</th>
                  <th scope="col">
                    <span className="cf-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.entries.map((entry) => {
                  const item = names.get(entry.itemId);
                  const amount = `${item?.kind === "expense" ? "−" : ""}${money.full(entry.amount)}`.replace(/^−-/, "");
                  return (
                    <tr key={entry.id}>
                      <td>{formatDate(entry.date, locale, { day: "numeric", month: "short", year: "numeric" })}</td>
                      <td>{item?.name ?? "Removed item"}</td>
                      <td>
                        {entry.note}
                        {entry.source && (
                          <span className="cf-note">
                            {" "}
                            {report.sources.find((s) => s.source === entry.source)?.label ?? entry.source}
                            {!entry.counted && ", not counted"}
                          </span>
                        )}
                      </td>
                      <td>{amount}</td>
                      <td>
                        {!report.readOnly && !entry.source && (
                          <span className="cf-row-actions">
                            <button
                              type="button"
                              className="cf-quiet"
                              aria-label={`Edit ${item?.name ?? "entry"}, ${amount}`}
                              onClick={() => {
                                setMessage(null);
                                setEditing(entry);
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="cf-quiet"
                              disabled={busy}
                              aria-label={`Delete ${item?.name ?? "entry"}, ${amount}`}
                              onClick={() => void run(() => api("DELETE", `entries/${entry.id}`), `Deleted ${item?.name ?? "entry"}, ${amount}.`)}
                            >
                              Delete
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {editing && (
        <Dialog title="Edit entry" onClose={() => setEditing(null)}>
          <EntryForm
            report={report}
            initial={editing}
            submitLabel="Save entry"
            busy={busy}
            onInvalid={(t) => setMessage({ text: t, bad: true })}
            onSubmit={async (entry) => {
              const ok = await run(() => api("PATCH", `entries/${editing.id}`, entry), "Entry saved.");
              if (ok) setEditing(null);
              return ok;
            }}
          />
          {message?.bad && <p className="cf-message cf-error" role="alert">{message.text}</p>}
        </Dialog>
      )}
      {importing && (
        <ImportDialog
          report={report}
          items={items.filter((i) => !i.archived)}
          onClose={() => setImporting(false)}
          onImport={async (entries) => {
            const { added, skipped } = await api<{ added: number; skipped: number }>("POST", "import", { entries });
            await onChanged();
            setImporting(false);
            setMessage({ text: `Imported ${added}.${skipped ? ` Skipped ${skipped} that were already recorded.` : ""}` });
          }}
        />
      )}
    </>
  );
}

interface ImportProps {
  report: Report;
  items: CsvItem[];
  onImport(entries: EntryInput[]): Promise<void>;
  onClose(): void;
}

function ImportDialog({ report, items, onImport, onClose }: ImportProps) {
  const [file, setFile] = useState<string | null>(null);
  const [dayFirst, setDayFirst] = useState(true);
  const [fallbackItemId, setFallback] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(
    () => (file === null ? null : csvToEntries(file, items, { dayFirst, fallbackItemId })),
    [file, items, dayFirst, fallbackItemId],
  );
  const tooMany = (parsed?.entries.length ?? 0) > IMPORTED;

  return (
    <Dialog title="Import CSV" onClose={onClose}>
      <form
        className="cf-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!parsed?.entries.length) return;
          setBusy(true);
          setError(null);
          try {
            await onImport(parsed.entries);
          } catch (x) {
            setError((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <p className="cf-note cf-wide">
          The file needs Date and Amount columns. Item and Note columns are used if it has them. Use positive amounts for
          expenses too: the item decides whether money goes in or out.
        </p>
        <label className="cf-wide">
          File
          <input
            type="file"
            accept=".csv,text/csv"
            required
            onChange={async (e) => setFile((await e.target.files?.[0]?.text()) ?? null)}
          />
        </label>
        <label>
          Dates like 03/04/2026
          <select value={dayFirst ? "day" : "month"} onChange={(e) => setDayFirst(e.target.value === "day")}>
            <option value="day">Day first (3 April)</option>
            <option value="month">Month first (March 4)</option>
          </select>
        </label>
        <label>
          Item for rows without one
          <select value={fallbackItemId} onChange={(e) => setFallback(e.target.value)}>
            <option value="">None</option>
            <ItemOptions report={report} />
          </select>
        </label>
        {parsed && parsed.problems.length > 0 && (
          <div className="cf-wide">
            <strong>
              {parsed.entries.length === 0 ? "Nothing in this file can be imported yet." : `${parsed.problems.length} rows will be left out.`}
            </strong>
            <ul className="cf-import-problems">
              {parsed.problems.slice(0, 50).map((p) => (
                <li key={p}>{p}</li>
              ))}
              {parsed.problems.length > 50 && <li>And {parsed.problems.length - 50} more.</li>}
            </ul>
          </div>
        )}
        {tooMany && <p className="cf-wide" role="alert">Import at most {IMPORTED} rows at a time. Split the file first.</p>}
        <button type="submit" className="cf-button cf-primary" disabled={busy || !parsed?.entries.length || tooMany}>
          {parsed?.entries.length ? `Import ${parsed.entries.length} ${parsed.entries.length === 1 ? "entry" : "entries"}` : "Import"}
        </button>
      </form>
      {error && <p className="cf-message cf-error" role="alert">{error}</p>}
    </Dialog>
  );
}
