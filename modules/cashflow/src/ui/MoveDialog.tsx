"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { addMonths, monthOf, monthPeriod, weeksOf } from "../dates";
import type { Commitment, Period, Report, View } from "../types";
import type { Api } from "./Cashflow";
import { Dialog } from "./Dialog";
import { moneyFormat, parseAmount, periodLabel, today, total, weekLabel } from "./format";

interface Props {
  report: Report;
  locale?: string;
  /** Preselects one item and period, when opened from a table cell. */
  itemId?: string;
  period?: Period;
  api: Api;
  onMoved(message: string): Promise<void>;
  onClose(): void;
}

export function MoveDialog({ report, locale, itemId, period, api, onMoved, onClose }: Props) {
  const money = moneyFormat(report, locale);
  const items = report.categories.flatMap((c) => c.items.filter((i) => !i.archived));
  // Plans that aren't commitments; commitments are listed one by one.
  const plain = (item: (typeof items)[number], i: number) => total([item.planned[i]!, -item.committed[i]!]);
  const planned = report.periods.map((_, i) => items.some((item) => item.planned[i]! > 0));
  const now = today();

  const [sourceIndex, setSourceIndex] = useState(() => {
    const preset = report.periods.findIndex((p) => p.from === period?.from);
    if (preset >= 0) return preset;
    const current = report.periods.findIndex((p) => now >= p.from && now <= p.to);
    return planned[current] ? current : planned.indexOf(true);
  });
  const [targetView, setTargetView] = useState<View>(report.view);
  const [targetStart, setTargetStart] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // What is planned but not yet paid or received is what usually needs moving.
  const defaults = (index: number) =>
    Object.fromEntries(
      items
        .filter((i) => plain(i, index) > 0)
        .map((i) => {
          const left = Math.min(plain(i, index), Math.max(0, total([i.planned[index]!, -i.actual[index]!])));
          return [i.id, { on: itemId ? i.id === itemId : left > 0, amount: String(left || plain(i, index)) }];
        }),
    );
  const [choices, setChoices] = useState(() => defaults(sourceIndex));

  const source = report.periods[sourceIndex];
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!source) return;
    let live = true;
    api<Commitment[]>("GET", `commitments?from=${source.from}&to=${source.to}`)
      .then((list) => {
        if (!live) return;
        const open = list.filter(
          (c) => !c.cancelled && c.paid < c.amount && c.dueDate >= source.from && c.dueDate <= source.to && items.some((i) => i.id === c.itemId),
        );
        setCommitments(open);
        setPicked(new Set(open.filter((c) => !itemId || c.itemId === itemId).map((c) => c.id)));
      })
      .catch(() => live && setCommitments([]));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, source?.from, source?.to]);
  const targets = useMemo(() => {
    if (!source) return [];
    const first = monthOf(source.to > now ? source.to : now);
    const list =
      targetView === "month"
        ? Array.from({ length: 24 }, (_, i) => monthPeriod(addMonths(first, i)))
        : Array.from({ length: 7 }, (_, i) => weeksOf(addMonths(first, i), report.settings.weekStart)).flat();
    return list.filter((p) => p.from > source.to && p.to >= now);
  }, [source, targetView, now, report.settings.weekStart]);
  const target = targets.find((p) => p.from === targetStart) ?? targets[0];
  const label = (view: View, p: Period) => (view === "week" ? weekLabel(p, locale) : periodLabel("month", p, locale));

  if (!source) {
    return (
      <Dialog title="Move plans" onClose={onClose}>
        <p className="cf-note">Nothing is planned in these {report.view}s. Go to the {report.view} you want to move from first.</p>
      </Dialog>
    );
  }

  const rows = items.filter((i) => choices[i.id] && plain(i, sourceIndex) > 0);
  const chosen = rows.filter((i) => choices[i.id]!.on);
  const pickedList = commitments.filter((c) => picked.has(c.id));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    if (!chosen.length && !pickedList.length) return setError("Choose at least one thing to move.");
    const moving: { itemId: string; amount: number }[] = [];
    for (const item of chosen) {
      const amount = parseAmount(choices[item.id]!.amount);
      const most = plain(item, sourceIndex);
      if (!amount || amount < 0 || amount > most) {
        return setError(`For ${item.name}, enter an amount up to ${money.full(most)}.`);
      }
      moving.push({ itemId: item.id, amount });
    }
    setBusy(true);
    setError(null);
    try {
      await api("POST", "move-plan", {
        from: { view: report.view, start: source.from },
        to: { view: targetView, start: target.from },
        items: moving,
        commitmentIds: pickedList.map((c) => c.id),
        ...(reason.trim() ? { reason } : {}),
      });
      const sum = total([...moving.map((m) => m.amount), ...pickedList.map((c) => c.amount - c.paid)]);
      await onMoved(
        `Moved ${moneyFormat(report, locale, [sum]).full(sum)} to ${label(targetView, target)}. To undo it, select an item's name and restore an earlier version.`,
      );
    } catch (x) {
      setError((x as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog title="Move plans" onClose={onClose}>
      <form className="cf-form" onSubmit={(e) => void submit(e)}>
        <label className="cf-wide">
          From
          <select
            value={sourceIndex}
            onChange={(e) => {
              const index = Number(e.target.value);
              setSourceIndex(index);
              setChoices(defaults(index));
            }}
          >
            {report.periods.map((p, i) => (
              <option key={p.from} value={i} disabled={!planned[i]}>
                {label(report.view, p)}
                {!planned[i] && " (nothing planned)"}
              </option>
            ))}
          </select>
        </label>

        {commitments.length > 0 && (
          <fieldset className="cf-wide cf-move-items">
            <legend>Commitments due then</legend>
            {commitments.map((c) => (
              <div key={c.id}>
                <label className="cf-check">
                  <input
                    type="checkbox"
                    checked={picked.has(c.id)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(c.id);
                      else next.delete(c.id);
                      setPicked(next);
                    }}
                  />
                  {c.reference}
                </label>
                <span className="cf-note">
                  {items.find((i) => i.id === c.itemId)?.name}
                  {c.party && `, ${c.party}`}
                </span>
                <span>{money.full(c.amount - c.paid)}</span>
              </div>
            ))}
          </fieldset>
        )}

        <fieldset className="cf-wide cf-move-items" hidden={!rows.length}>
          <legend>{commitments.length ? "Other plans" : "What to move"}</legend>
          {rows.map((item) => {
            const choice = choices[item.id]!;
            const set = (change: Partial<typeof choice>) => setChoices({ ...choices, [item.id]: { ...choice, ...change } });
            return (
              <div key={item.id}>
                <label className="cf-check">
                  <input type="checkbox" checked={choice.on} onChange={(e) => set({ on: e.target.checked })} />
                  {item.name}
                </label>
                <span className="cf-note">
                  {money.full(plain(item, sourceIndex))} planned, {money.full(item.actual[sourceIndex]!)} actual
                </span>
                <input
                  aria-label={`Amount of ${item.name} to move`}
                  inputMode="decimal"
                  autoComplete="off"
                  disabled={!choice.on}
                  value={choice.amount}
                  onChange={(e) => set({ amount: e.target.value })}
                />
              </div>
            );
          })}
        </fieldset>

        <label>
          To a
          <select
            value={targetView}
            onChange={(e) => {
              setTargetView(e.target.value as View);
              setTargetStart("");
            }}
          >
            <option value="week">Week</option>
            <option value="month">Month</option>
          </select>
        </label>
        <label>
          {targetView === "week" ? "Which week" : "Which month"}
          <select value={target?.from ?? ""} onChange={(e) => setTargetStart(e.target.value)}>
            {targets.map((p) => (
              <option key={p.from} value={p.from}>
                {label(targetView, p)}
              </option>
            ))}
          </select>
        </label>
        <label className="cf-wide">
          Reason (optional, kept in the history)
          <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <p className="cf-note cf-wide">Amounts are added to anything already planned there. Commitments keep the date they were first due, so you can compare later. Actual entries stay where they are.</p>
        <button type="submit" className="cf-button cf-primary" disabled={busy}>
          Move plans
        </button>
      </form>
      {error && <p className="cf-message cf-error" role="alert">{error}</p>}
    </Dialog>
  );
}
