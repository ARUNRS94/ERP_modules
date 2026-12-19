"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { addDays, addMonths, monthOf, monthPeriod, sameDayIn, weeksOf } from "../dates";
import type { Commitment, CommitmentHistory, Report } from "../types";
import type { Api } from "./Cashflow";
import { Dialog } from "./Dialog";
import { ItemOptions } from "./EntryForm";
import { formatDate, moneyFormat, parseAmount, today, total, type Money } from "./format";
import { formatTime } from "./describe";

type OutcomeKey = "on-time" | "late" | "pushed" | "overdue" | "upcoming" | "cancelled";

interface Outcome {
  key: OutcomeKey;
  label: string;
}

const dayCount = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** How a commitment turned out compared with the date it was first planned for. */
export function outcomeOf(c: Commitment, now: string): Outcome {
  if (c.cancelled) return { key: "cancelled", label: "Cancelled" };
  if (c.paid >= c.amount) {
    const late = dayCount(c.originalDate, c.paidDate ?? c.originalDate);
    return late <= 0 ? { key: "on-time", label: "On time" } : { key: "late", label: `Settled ${days(late)} late` };
  }
  if (c.dueDate < now) return { key: "overdue", label: `Overdue ${days(dayCount(c.dueDate, now))}` };
  if (c.dueDate > c.originalDate) {
    return { key: "pushed", label: `Pushed ${days(dayCount(c.originalDate, c.dueDate))}${c.moves > 1 ? `, ${c.moves} times` : ""}` };
  }
  return { key: "upcoming", label: c.paid > 0 ? "Part paid" : "Upcoming" };
}

const TILES: { key: OutcomeKey | "all"; label: string }[] = [
  { key: "all", label: "Planned" },
  { key: "on-time", label: "On time" },
  { key: "late", label: "Settled late" },
  { key: "pushed", label: "Pushed later" },
  { key: "overdue", label: "Overdue" },
  { key: "upcoming", label: "Still to come" },
  { key: "cancelled", label: "Cancelled" },
];

type Range = { from: string; to: string };

function ranges(now: string, weekStart: number): { label: string; range: Range }[] {
  const month = monthOf(now);
  const weeks = [-1, 0, 1].flatMap((i) => weeksOf(addMonths(month, i), weekStart));
  // Full weeks, not ones clipped to the month.
  const thisWeek = weeks.find((w) => now >= w.from && now <= w.to)!;
  const start = addDays(thisWeek.to, -6);
  return [
    { label: "Last week", range: { from: addDays(start, -7), to: addDays(start, -1) } },
    { label: "This week", range: { from: start, to: addDays(start, 6) } },
    { label: "Next week", range: { from: addDays(start, 7), to: addDays(start, 13) } },
    { label: "Last month", range: monthPeriod(addMonths(month, -1)) },
    { label: "This month", range: monthPeriod(month) },
    { label: "Next month", range: monthPeriod(addMonths(month, 1)) },
  ];
}

interface Props {
  report: Report;
  locale?: string;
  api: Api;
  onChanged(): Promise<void>;
}

export function Commitments({ report, locale, api, onChanged }: Props) {
  const now = today();
  const quick = useMemo(() => ranges(now, report.settings.weekStart), [now, report.settings.weekStart]);
  const [range, setRange] = useState<Range>(quick[4]!.range);
  const [filter, setFilter] = useState<OutcomeKey | "all">("all");
  const [text, setText] = useState("");
  const [list, setList] = useState<Commitment[] | null>(null);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [dialog, setDialog] = useState<{ kind: "add" | "pay" | "push" | "history" | "edit"; commitment?: Commitment } | null>(null);

  const items = useMemo(() => new Map(report.categories.flatMap((c) => c.items.map((i) => [i.id, { ...i, kind: c.kind }]))), [report]);
  const search = useDeferredValue(text.trim());

  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const params = new URLSearchParams({ from: range.from, to: range.to });
      if (search) params.set("text", search);
      const next = await api<Commitment[]>("GET", `commitments?${params}`);
      if (current === request.current) setList(next);
    } catch (e) {
      if (current === request.current) setMessage({ text: (e as Error).message, bad: true });
    }
  }, [api, range, search]);
  useEffect(() => {
    void load();
  }, [load, report]);

  const rows = useMemo(() => (list ?? []).map((c) => ({ c, outcome: outcomeOf(c, now) })), [list, now]);
  const money = moneyFormat(report, locale, (list ?? []).map((c) => c.amount));
  const shown = filter === "all" ? rows.filter((r) => r.outcome.key !== "cancelled") : rows.filter((r) => r.outcome.key === filter);
  const date = (iso: string) =>
    formatDate(iso, locale, { day: "numeric", month: "short", ...(iso.slice(0, 4) === now.slice(0, 4) ? {} : { year: "numeric" }) });
  const inRange = (d: string) => d >= range.from && d <= range.to;

  const run = async (action: () => Promise<unknown>, done: string) => {
    setMessage(null);
    try {
      await action();
      setDialog(null);
      await onChanged(); // a fresh report also reloads the list
      setMessage({ text: done });
      return true;
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
      return false;
    }
  };

  const quickLabel = quick.find((q) => q.range.from === range.from && q.range.to === range.to)?.label;

  return (
    <section className="cf-commitments" aria-label="Commitments">
      <div className="cf-filters">
        <label>
          Period
          <select
            value={quickLabel ?? ""}
            onChange={(e) => {
              const pick = quick.find((q) => q.label === e.target.value);
              if (pick) setRange(pick.range);
            }}
          >
            {!quickLabel && <option value="">Chosen dates</option>}
            {quick.map((q) => (
              <option key={q.label}>{q.label}</option>
            ))}
          </select>
        </label>
        <label>
          From
          <input type="date" className="cf-input" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
        </label>
        <label>
          To
          <input type="date" className="cf-input" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
        </label>
        <label className="cf-grow">
          Search
          <input type="search" className="cf-input" placeholder="PO number, supplier, customer" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {!report.readOnly && (
          <button type="button" className="cf-button cf-primary" onClick={() => setDialog({ kind: "add" })}>
            Add commitment
          </button>
        )}
      </div>

      <div className="cf-tiles" role="group" aria-label="Planned against what happened">
        {TILES.map((t) => {
          const matching = t.key === "all" ? rows.filter((r) => r.outcome.key !== "cancelled") : rows.filter((r) => r.outcome.key === t.key);
          if (t.key === "cancelled" && !matching.length) return null;
          return (
            <button
              key={t.key}
              type="button"
              className="cf-tile"
              data-outcome={t.key}
              aria-pressed={filter === t.key}
              onClick={() => setFilter(t.key)}
            >
              <span>{t.label}</span>
              <strong>{matching.length}</strong>
              <small>{money.full(total(matching.map((r) => r.c.amount)))}</small>
            </button>
          );
        })}
      </div>

      {message && (
        <p className={`cf-message ${message.bad ? "cf-error" : ""}`} role={message.bad ? "alert" : "status"}>
          {message.text}
        </p>
      )}

      {list === null ? (
        <p className="cf-loading">Loading commitments…</p>
      ) : !rows.length ? (
        <div className="cf-empty">
          <p>
            <strong>No commitments in these dates.</strong>
          </p>
          <p className="cf-note">
            A commitment is a payment or receipt you expect on a date, such as purchase order PO 123 or invoice INV-2041. It counts
            in the plan, and when it is paid late or pushed to another week, this page shows the difference.
          </p>
        </div>
      ) : !shown.length ? (
        <p className="cf-note cf-empty">None of these in the chosen dates.</p>
      ) : (
        <div className="cf-scroll">
          <table className="cf-table cf-commitment-table">
            <thead>
              <tr>
                <th scope="col">Reference</th>
                <th scope="col">Item</th>
                <th scope="col" className="cf-num">Amount</th>
                <th scope="col">Planned for</th>
                <th scope="col">Now due</th>
                <th scope="col">Paid</th>
                <th scope="col">Outcome</th>
                <th scope="col">
                  <span className="cf-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ c, outcome }) => {
                const item = items.get(c.itemId);
                const open = !c.cancelled && c.paid < c.amount;
                return (
                  <tr key={c.id} data-outcome={outcome.key}>
                    <th scope="row">
                      <button type="button" className="cf-link" onClick={() => setDialog({ kind: "history", commitment: c })}>
                        {c.reference}
                      </button>
                      {c.party && <span className="cf-note cf-block">{c.party}</span>}
                    </th>
                    <td>
                      {item?.name}
                      <span className="cf-note cf-block">{item?.kind === "income" ? "Money in" : "Money out"}</span>
                    </td>
                    <td className="cf-num">{money.full(c.amount)}</td>
                    <td>
                      {date(c.originalDate)}
                      {!inRange(c.originalDate) && <span className="cf-note cf-block">moved in from then</span>}
                    </td>
                    <td>
                      {c.dueDate === c.originalDate ? (
                        <span className="cf-note">Same</span>
                      ) : (
                        <>
                          <span className={c.dueDate > c.originalDate ? "cf-later" : undefined}>{date(c.dueDate)}</span>
                          <span className="cf-note cf-block">
                            {c.dueDate > c.originalDate ? `+${days(dayCount(c.originalDate, c.dueDate))}` : `${days(dayCount(c.dueDate, c.originalDate))} earlier`}
                            {c.moves > 1 && `, moved ${c.moves} times`}
                          </span>
                        </>
                      )}
                    </td>
                    <td>
                      {c.paid > 0 ? (
                        <>
                          {money.full(c.paid)}
                          <span className="cf-note cf-block">{c.paidDate && date(c.paidDate)}</span>
                        </>
                      ) : (
                        <span className="cf-note">Nothing yet</span>
                      )}
                    </td>
                    <td>
                      <span className="cf-badge" data-outcome={outcome.key}>
                        {outcome.label}
                      </span>
                    </td>
                    <td>
                      <div className="cf-row-actions">
                      {!report.readOnly && open && (
                        <>
                          <button type="button" className="cf-button cf-small" onClick={() => setDialog({ kind: "pay", commitment: c })}>
                            {item?.kind === "income" ? "Record receipt" : "Record payment"}
                          </button>
                          <button type="button" className="cf-button cf-small" onClick={() => setDialog({ kind: "push", commitment: c })}>
                            Push
                          </button>
                        </>
                      )}
                      {!report.readOnly && (
                        <button type="button" className="cf-quiet" onClick={() => setDialog({ kind: "edit", commitment: c })}>
                          Edit
                        </button>
                      )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {dialog?.kind === "add" && (
        <CommitmentForm
          report={report}
          onClose={() => setDialog(null)}
          onSubmit={(body) => run(() => api("POST", "commitments", body), `Added ${body.reference}, ${money.full(body.amount)} due ${date(body.date)}.`)}
        />
      )}
      {dialog?.kind === "edit" && dialog.commitment && (
        <CommitmentForm
          report={report}
          commitment={dialog.commitment}
          onClose={() => setDialog(null)}
          onSubmit={({ date: _date, ...body }) => run(() => api("PATCH", `commitments/${dialog.commitment!.id}`, body), `Saved ${body.reference}.`)}
          onCancelToggle={(reason) =>
            run(
              () => api("POST", `commitments/${dialog.commitment!.id}/cancel`, { cancelled: !dialog.commitment!.cancelled, reason }),
              dialog.commitment!.cancelled ? `Reopened ${dialog.commitment!.reference}.` : `Cancelled ${dialog.commitment!.reference}. It no longer counts in the plan.`,
            )
          }
        />
      )}
      {dialog?.kind === "pay" && dialog.commitment && (
        <PayDialog
          report={report}
          commitment={dialog.commitment}
          money={money}
          income={items.get(dialog.commitment.itemId)?.kind === "income"}
          onClose={() => setDialog(null)}
          onSubmit={(body) =>
            run(() => api("POST", `commitments/${dialog.commitment!.id}/pay`, body), `Recorded ${money.full(body.amount)} for ${dialog.commitment!.reference}.`)
          }
        />
      )}
      {dialog?.kind === "push" && dialog.commitment && (
        <PushDialog
          commitment={dialog.commitment}
          locale={locale}
          onClose={() => setDialog(null)}
          onSubmit={(body) =>
            run(() => api("POST", `commitments/${dialog.commitment!.id}/reschedule`, body), `${dialog.commitment!.reference} is now due ${date(body.date)}.`)
          }
        />
      )}
      {dialog?.kind === "history" && dialog.commitment && (
        <HistoryDialog commitment={dialog.commitment} api={api} money={money} locale={locale} onClose={() => setDialog(null)} />
      )}
    </section>
  );
}

interface CommitmentBody {
  itemId: string;
  reference: string;
  party: string;
  amount: number;
  date: string;
  note: string;
}

function CommitmentForm({
  report,
  commitment,
  onClose,
  onSubmit,
  onCancelToggle,
}: {
  report: Report;
  commitment?: Commitment;
  onClose(): void;
  onSubmit(body: CommitmentBody): Promise<boolean>;
  onCancelToggle?(reason: string): Promise<boolean>;
}) {
  const [form, setForm] = useState({
    itemId: commitment?.itemId ?? "",
    reference: commitment?.reference ?? "",
    party: commitment?.party ?? "",
    amount: commitment ? String(commitment.amount) : "",
    date: commitment?.dueDate ?? today(),
    note: commitment?.note ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const amount = parseAmount(form.amount);
    if (!amount || amount <= 0) return setError("Enter an amount above 0.");
    setBusy(true);
    setError(null);
    await onSubmit({ ...form, amount });
    setBusy(false);
  };

  return (
    <Dialog title={commitment ? `Edit ${commitment.reference}` : "Add commitment"} onClose={onClose}>
      <form className="cf-form" onSubmit={(e) => void submit(e)}>
        <label>
          Reference
          <input required maxLength={80} placeholder="PO 123" value={form.reference} onChange={set("reference")} />
        </label>
        <label>
          Supplier or customer (optional)
          <input maxLength={120} value={form.party} onChange={set("party")} />
        </label>
        <label className="cf-wide">
          Item
          <select required value={form.itemId} onChange={set("itemId")}>
            <option value="" disabled>
              Choose an item
            </option>
            <ItemOptions report={report} keep={commitment?.itemId} />
          </select>
        </label>
        <label>
          Amount ({report.settings.currency})
          <input required inputMode="decimal" autoComplete="off" value={form.amount} onChange={set("amount")} />
        </label>
        {commitment ? (
          <p className="cf-note">To change the date, use Push. The date it was first planned for stays as it is.</p>
        ) : (
          <label>
            Due on
            <input required type="date" value={form.date} onChange={set("date")} />
          </label>
        )}
        <label className="cf-wide">
          Note (optional)
          <input maxLength={500} value={form.note} onChange={set("note")} />
        </label>
        <button type="submit" className="cf-button cf-primary" disabled={busy}>
          {commitment ? "Save" : "Add commitment"}
        </button>
        {commitment && onCancelToggle && (
          <button type="button" className="cf-button" disabled={busy} onClick={() => void onCancelToggle(form.note === commitment.note ? "" : form.note)}>
            {commitment.cancelled ? "Reopen commitment" : "Cancel commitment"}
          </button>
        )}
      </form>
      {error && <p className="cf-message cf-error" role="alert">{error}</p>}
    </Dialog>
  );
}

function PayDialog({
  report,
  commitment: c,
  money,
  income,
  onClose,
  onSubmit,
}: {
  report: Report;
  commitment: Commitment;
  money: Money;
  income: boolean;
  onClose(): void;
  onSubmit(body: { date: string; amount: number; note: string }): Promise<boolean>;
}) {
  const left = total([c.amount, -c.paid]);
  const [amount, setAmount] = useState(String(left));
  const [date, setDate] = useState(today());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title={`${income ? "Record receipt" : "Record payment"} for ${c.reference}`} onClose={onClose}>
      <form
        className="cf-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const value = parseAmount(amount);
          if (!value || value <= 0) return setError("Enter an amount above 0.");
          await onSubmit({ date, amount: value, note });
        }}
      >
        <p className="cf-note cf-wide">
          {money.full(left)} {c.paid ? `left of ${money.full(c.amount)}` : "due"}. This adds an entry to the actual figures.
        </p>
        <label>
          Amount ({report.settings.currency})
          <input required inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          {income ? "Received on" : "Paid on"}
          <input required type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="cf-wide">
          Note (optional)
          <input maxLength={500} placeholder={[c.reference, c.party].filter(Boolean).join(", ")} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="submit" className="cf-button cf-primary">
          {income ? "Record receipt" : "Record payment"}
        </button>
      </form>
      {error && <p className="cf-message cf-error" role="alert">{error}</p>}
    </Dialog>
  );
}

function PushDialog({
  commitment: c,
  locale,
  onClose,
  onSubmit,
}: {
  commitment: Commitment;
  locale?: string;
  onClose(): void;
  onSubmit(body: { date: string; reason: string }): Promise<boolean>;
}) {
  const now = today();
  const base = c.dueDate > now ? c.dueDate : now;
  const options = [
    { label: "A week later", date: addDays(base, 7) },
    { label: "Two weeks later", date: addDays(base, 14) },
    { label: "A month later", date: sameDayIn(base, addMonths(monthOf(base), 1)) },
  ];
  const [date, setDate] = useState(options[0]!.date);
  const [reason, setReason] = useState("");
  const show = (iso: string) => formatDate(iso, locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  return (
    <Dialog title={`Push ${c.reference}`} onClose={onClose}>
      <form
        className="cf-form"
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmit({ date, reason });
        }}
      >
        <p className="cf-note cf-wide">
          Due {show(c.dueDate)}
          {c.dueDate !== c.originalDate && `, first planned for ${show(c.originalDate)}`}.
        </p>
        <fieldset className="cf-wide cf-choices">
          <legend>New date</legend>
          {options.map((o) => (
            <label key={o.label} className="cf-check">
              <input type="radio" name="push" checked={date === o.date} onChange={() => setDate(o.date)} />
              {o.label}, {show(o.date)}
            </label>
          ))}
          <label className="cf-check">
            <input type="radio" name="push" checked={!options.some((o) => o.date === date)} onChange={() => setDate(addDays(base, 1))} />
            Another date
            <input
              type="date"
              className="cf-input"
              aria-label="Another date"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
          </label>
        </fieldset>
        <label className="cf-wide">
          Reason (optional, kept in the history)
          <input maxLength={200} placeholder="Supplier asked for more time" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="submit" className="cf-button cf-primary">
          Push to {formatDate(date, locale, { day: "numeric", month: "short" })}
        </button>
      </form>
    </Dialog>
  );
}

function HistoryDialog({
  commitment: c,
  api,
  money,
  locale,
  onClose,
}: {
  commitment: Commitment;
  api: Api;
  money: Money;
  locale?: string;
  onClose(): void;
}) {
  const [history, setHistory] = useState<CommitmentHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<CommitmentHistory>("GET", `commitments/${c.id}/history`).then(setHistory, (e: Error) => setError(e.message));
  }, [api, c.id]);
  const date = (iso: string) => formatDate(iso, locale, { day: "numeric", month: "short", year: "numeric" });
  const outcome = outcomeOf(c, today());
  return (
    <Dialog title={`${c.reference}${c.party ? `, ${c.party}` : ""}`} onClose={onClose}>
      <dl className="cf-facts">
        <div>
          <dt>Amount</dt>
          <dd>{money.full(c.amount)}</dd>
        </div>
        <div>
          <dt>First planned for</dt>
          <dd>{date(c.originalDate)}</dd>
        </div>
        <div>
          <dt>Now due</dt>
          <dd>{date(c.dueDate)}</dd>
        </div>
        <div>
          <dt>Outcome</dt>
          <dd>
            <span className="cf-badge" data-outcome={outcome.key}>
              {outcome.label}
            </span>
          </dd>
        </div>
      </dl>
      {c.note && <p className="cf-note">{c.note}</p>}
      {error && <p className="cf-message cf-error" role="alert">{error}</p>}
      {!history ? (
        !error && <p className="cf-loading">Loading…</p>
      ) : (
        <ol className="cf-timeline">
          <li>
            <strong>Planned for {date(c.originalDate)}</strong>
          </li>
          {[
            ...history.moves.map((m) => ({
              key: `m${m.at}`,
              at: m.at,
              text: `Moved from ${date(m.from)} to ${date(m.to)}`,
              detail: [m.reason, m.actor && `by ${m.actor}`, formatTime(m.at, locale)].filter(Boolean).join(". "),
            })),
            ...history.payments.map((p) => ({
              key: `p${p.id}`,
              at: `${p.date}T23:59:59Z`,
              text: `${money.full(p.amount)} on ${date(p.date)}`,
              detail: p.note,
            })),
          ]
            .sort((a, b) => a.at.localeCompare(b.at))
            .map((e) => (
              <li key={e.key}>
                {e.text}
                {e.detail && <span className="cf-note cf-block">{e.detail}</span>}
              </li>
            ))}
          {c.cancelled && <li>Cancelled</li>}
        </ol>
      )}
    </Dialog>
  );
}
