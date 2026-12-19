"use client";

import { useCallback, useEffect, useState } from "react";
import type { Entry, EntryInput, Period, Report, ReportItem } from "../types";
import type { Api } from "./Cashflow";
import { Dialog } from "./Dialog";
import { EntryForm } from "./EntryForm";
import { defaultEntryDate, formatDate, moneyFormat, periodLabel } from "./format";

interface Props {
  report: Report;
  /** Both set: the entries behind one table cell. Neither: a blank form. */
  item?: ReportItem;
  period?: Period;
  locale?: string;
  api: Api;
  onChanged(): Promise<void>;
  onMove(itemId: string, period: Period): void;
  onClose(): void;
}

export function EntriesDialog({ report, item, period, locale, api, onChanged, onMove, onClose }: Props) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const money = moneyFormat(report, locale, entries?.map((e) => e.amount));
  const canEdit = !report.readOnly && !item?.archived;
  const planned = item?.planned[report.periods.findIndex((p) => p.from === period?.from)] ?? 0;
  const shortDate = (date: string) => formatDate(date, locale, { day: "numeric", month: "short" });

  const load = useCallback(async () => {
    if (!item || !period) return;
    try {
      setEntries(await api<Entry[]>("GET", `entries?itemId=${item.id}&from=${period.from}&to=${period.to}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [api, item, period]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await action();
      await Promise.all([load(), onChanged()]);
      setSaved(done);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (entry: EntryInput) => {
    const amount = moneyFormat(report, locale, [entry.amount]).full(entry.amount);
    if (!editing) return run(() => api("POST", "entries", entry), `Added ${amount} on ${shortDate(entry.date)}.`);
    const ok = await run(() => api("PATCH", `entries/${editing.id}`, entry), `Saved ${amount} on ${shortDate(entry.date)}.`);
    if (ok) setEditing(null);
    return ok;
  };

  return (
    <Dialog title={item && period ? `${item.name}, ${periodLabel(report.view, period, locale)}` : "Add entry"} onClose={onClose}>
      {item && period && planned > 0 && (
        <p className="cf-planned-line">
          Planned: {moneyFormat(report, locale, [planned]).full(planned)}
          {canEdit && (
            <button type="button" className="cf-quiet" onClick={() => onMove(item.id, period)}>
              Move to later
            </button>
          )}
        </p>
      )}
      {item && (
        <div className="cf-entries">
          {entries === null ? (
            !error && <p className="cf-note">Loading entries…</p>
          ) : entries.length === 0 ? (
            <p className="cf-note">Nothing recorded in this period yet.</p>
          ) : (
            <ul>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <span>{shortDate(entry.date)}</span>
                  <span className="cf-entry-note">
                    {entry.note || (entry.source ? "" : "No note")}
                    {entry.source && (
                      <span className="cf-note">
                        {" "}
                        {report.sources.find((s) => s.source === entry.source)?.label ?? entry.source}
                        {!entry.counted && ", not counted"}
                      </span>
                    )}
                  </span>
                  <strong>{money.full(entry.amount)}</strong>
                  <span className="cf-row-actions">
                    {canEdit && !entry.source && (
                      <>
                        <button
                          type="button"
                          className="cf-quiet"
                          disabled={busy}
                          aria-label={`Edit entry of ${money.full(entry.amount)}`}
                          onClick={() => setEditing(entry)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="cf-quiet"
                          disabled={busy}
                          aria-label={`Delete entry of ${money.full(entry.amount)}`}
                          onClick={() => {
                            if (editing?.id === entry.id) setEditing(null);
                            void run(() => api("DELETE", `entries/${entry.id}`), `Deleted ${money.full(entry.amount)}.`);
                          }}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {canEdit && (
        <EntryForm
          key={editing?.id ?? "new"}
          report={report}
          initial={editing ?? { itemId: item?.id ?? "", date: defaultEntryDate(period) }}
          fixedItem={!!item && !editing}
          submitLabel={editing ? "Save entry" : "Add entry"}
          busy={busy}
          onInvalid={setError}
          onSubmit={save}
          onCancel={editing ? () => setEditing(null) : undefined}
        />
      )}
      {error && <p className="cf-message cf-error" role="alert">{error}</p>}
      {saved && <p className="cf-message" role="status">{saved}</p>}
    </Dialog>
  );
}
