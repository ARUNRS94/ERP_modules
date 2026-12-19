"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import type { ClientList, ClientStatus, ClientSummary } from "../types";
import { useHostTheme } from "./adopt-theme";
import { useApi } from "./api";
import { Dialog } from "./Dialog";
import { formatDate, today, weekLabel } from "./format";
import { formatTime } from "./describe";

const PAGE = 50;

interface Common {
  /** Where createCashflowHandler is mounted. */
  apiPath?: string;
  locale?: string;
  /** Extra request headers, for apps that sign requests with a token. */
  headers?: Record<string, string>;
  /** The address of a client's page, used for links. */
  clientHref(id: string): string;
  /** Called instead of following the link, for apps that route on the client. */
  onSelect?(id: string): void;
  className?: string;
  style?: CSSProperties;
}

/** Polls the client list while figures are still being worked out. */
function useClients(apiPath: string, headers: Record<string, string> | undefined, archived: boolean, refresh = true) {
  const api = useApi(`${apiPath}/clients`, headers);
  const [list, setList] = useState<ClientList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const next = await api<ClientList>("GET", `?today=${today()}${archived ? "&archived=include" : ""}${refresh ? "" : "&refresh=no"}`);
      if (current === request.current) {
        setList(next);
        setError(null);
      }
    } catch (e) {
      if (current === request.current) setError((e as Error).message);
    }
  }, [api, archived, refresh]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!list?.pending || !refresh) return;
    const timer = setTimeout(() => void load(), 400);
    return () => clearTimeout(timer);
  }, [list, load]);
  return { api, list, error, load };
}

const STATUS: Record<ClientStatus, string> = { attention: "Needs attention", watch: "Watch", ok: "On track" };

function reasons(c: ClientSummary, locale?: string): string[] {
  const f = c.figures;
  if (!f) return [];
  const money = moneyOf(c, locale);
  return [
    f.overdue.count > 0 && `${f.overdue.count} overdue, ${money(f.overdue.amount)}`,
    f.firstBelow && `Below ${f.minimumBalance ? "minimum" : "zero"} from ${weekLabel(f.firstBelow, locale)}`,
    f.pushed > 0 && `${f.pushed} pushed this month`,
  ].filter((x): x is string => !!x);
}

const formats = new Map<string, Intl.NumberFormat>();
function moneyOf(c: Pick<ClientSummary, "currency">, locale?: string) {
  const key = `${locale}|${c.currency}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, { style: "currency", currency: c.currency, maximumFractionDigits: 0 });
    formats.set(key, format);
  }
  return (amount: number) => format.format(amount);
}

const RANK: Record<ClientStatus, number> = { attention: 0, watch: 1, ok: 2 };
type Sort = "status" | "name" | "lowest" | "overdue" | "recent";
type Filter = ClientStatus | "all" | "archived";

function sorted(clients: ClientSummary[], sort: Sort) {
  const by = {
    status: (c: ClientSummary) => [c.figures ? RANK[c.figures.status] : 3, c.figures?.lowest.amount ?? 0],
    name: () => [0],
    lowest: (c: ClientSummary) => [c.figures ? c.figures.lowest.amount - c.figures.minimumBalance : Infinity],
    overdue: (c: ClientSummary) => [-(c.figures?.overdue.amount ?? 0)],
    recent: (c: ClientSummary) => [-(c.figures?.lastChange ? Date.parse(c.figures.lastChange) : 0)],
  }[sort];
  return [...clients].sort((a, b) => {
    const x = by(a);
    const y = by(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
    return a.name.localeCompare(b.name);
  });
}

function ClientLink({ id, children, clientHref, onSelect, ...rest }: { id: string; children: React.ReactNode; className?: string; "aria-current"?: "page" } & Pick<Common, "clientHref" | "onSelect">) {
  return (
    <a
      href={clientHref(id)}
      onClick={(e: MouseEvent) => {
        if (!onSelect || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onSelect(id);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

/** Every client of the company, worst first, with the figures that tell you where to look. */
export function CashflowPortfolio({ apiPath = "/api/cashflow", locale, headers, clientHref, onSelect, className, style }: Common) {
  const root = useRef<HTMLDivElement>(null);
  useHostTheme(root);
  const [filter, setFilter] = useState<Filter>("all");
  const { api, list, error, load } = useClients(apiPath, headers, filter === "archived");
  const [text, setText] = useState("");
  const [sort, setSort] = useState<Sort>("status");
  const [shown, setShown] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const search = useDeferredValue(text.trim().toLowerCase());

  const clients = list?.clients ?? [];
  const active = clients.filter((c) => !c.archived);
  const count = (s: ClientStatus) => active.filter((c) => c.figures?.status === s).length;
  const rows = useMemo(() => {
    const matching = clients.filter(
      (c) =>
        (filter === "archived" ? c.archived : !c.archived && (filter === "all" || c.figures?.status === filter)) &&
        (!search || c.name.toLowerCase().includes(search) || c.id.toLowerCase() === search),
    );
    return sorted(matching, sort);
  }, [clients, filter, search, sort]);

  useEffect(() => setShown(PAGE), [filter, search, sort]);

  const tiles: { key: Filter; label: string; value: number }[] = [
    { key: "all", label: "All clients", value: active.length },
    { key: "attention", label: STATUS.attention, value: count("attention") },
    { key: "watch", label: STATUS.watch, value: count("watch") },
    { key: "ok", label: STATUS.ok, value: count("ok") },
  ];
  const month = formatDate(`${today().slice(0, 7)}-01`, locale, { month: "long" });

  return (
    <div ref={root} className={`cf cf-portfolio ${className ?? ""}`} style={style}>
      <div className="cf-tiles cf-status-tiles" role="group" aria-label="Show clients">
        {tiles.map((t) => (
          <button key={t.key} type="button" className="cf-tile" data-status={t.key} aria-pressed={filter === t.key} onClick={() => setFilter(t.key)}>
            <span>{t.label}</span>
            <strong>{list ? t.value : "–"}</strong>
          </button>
        ))}
      </div>

      <div className="cf-filters">
        <label className="cf-grow">
          Find a client
          <input type="search" className="cf-input" placeholder="Name" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <label>
          Sort by
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="status">Needs attention first</option>
            <option value="lowest">Closest to minimum balance</option>
            <option value="overdue">Most overdue</option>
            <option value="recent">Recently changed</option>
            <option value="name">Name</option>
          </select>
        </label>
        <button type="button" className="cf-button" aria-pressed={filter === "archived"} onClick={() => setFilter(filter === "archived" ? "all" : "archived")}>
          {filter === "archived" ? "Show current clients" : "Show archived"}
        </button>
        <button type="button" className="cf-button cf-primary" onClick={() => setAdding(true)}>
          Add client
        </button>
      </div>

      {error && (
        <div className="cf-message cf-error" role="alert">
          <span>{error}</span>
          <button type="button" className="cf-quiet" onClick={() => void load()}>
            Reload
          </button>
        </div>
      )}
      {list && list.pending > 0 && (
        <p className="cf-message" role="status">
          Updating figures for {list.pending} {list.pending === 1 ? "client" : "clients"}…
        </p>
      )}

      {!list ? (
        !error && <p className="cf-loading">Loading clients…</p>
      ) : !clients.length && filter !== "archived" ? (
        <div className="cf-empty">
          <p>
            <strong>No clients yet.</strong>
          </p>
          <p className="cf-note">Add a client to plan their cash flow. Each client has their own plan, entries and commitments.</p>
          <button type="button" className="cf-button cf-primary" onClick={() => setAdding(true)}>
            Add client
          </button>
        </div>
      ) : !rows.length ? (
        <p className="cf-note cf-empty">No clients match.</p>
      ) : (
        <>
          <div className="cf-scroll">
            <table className="cf-table cf-client-table">
              <thead>
                <tr>
                  <th scope="col">Client</th>
                  <th scope="col" className="cf-num">Balance today</th>
                  <th scope="col" className="cf-num">In, {month}</th>
                  <th scope="col" className="cf-num">Out, {month}</th>
                  <th scope="col" className="cf-num">Lowest ahead</th>
                  <th scope="col" className="cf-num">Overdue</th>
                  <th scope="col" className="cf-num">Pushed</th>
                  <th scope="col">Last change</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((c) => {
                  const f = c.figures;
                  const money = moneyOf(c, locale);
                  const why = reasons(c, locale);
                  return (
                    <tr key={c.id} data-status={f?.status}>
                      <th scope="row">
                        <span className="cf-dot" data-status={f?.status ?? "pending"} aria-hidden="true" />
                        <ClientLink id={c.id} clientHref={clientHref} onSelect={onSelect} className="cf-client-name">
                          {c.name}
                        </ClientLink>
                        <span className="cf-note cf-block">
                          {c.archived ? "Archived" : f ? (why.length ? why.join("; ") : STATUS[f.status]) : "Updating…"}
                        </span>
                      </th>
                      {f ? (
                        <>
                          <td className={`cf-num ${f.balanceToday < f.minimumBalance ? "cf-bad" : ""}`}>{money(f.balanceToday)}</td>
                          <td className="cf-num">
                            {money(f.month.incomeActual)}
                            <span className="cf-note cf-block">of {money(f.month.incomePlanned)}</span>
                          </td>
                          <td className="cf-num">
                            {money(f.month.expenseActual)}
                            <span className="cf-note cf-block">of {money(f.month.expensePlanned)}</span>
                          </td>
                          <td className={`cf-num ${f.firstBelow ? "cf-bad" : ""}`}>
                            {money(f.lowest.amount)}
                            <span className="cf-note cf-block">{weekLabel(f.lowest, locale)}</span>
                          </td>
                          <td className={`cf-num ${f.overdue.count ? "cf-bad" : ""}`}>
                            {f.overdue.count ? (
                              <>
                                {money(f.overdue.amount)}
                                <span className="cf-note cf-block">{f.overdue.count === 1 ? "1 item" : `${f.overdue.count} items`}</span>
                              </>
                            ) : (
                              <span className="cf-note">None</span>
                            )}
                          </td>
                          <td className="cf-num">{f.pushed || <span className="cf-note">None</span>}</td>
                          <td className="cf-note">{f.lastChange ? formatTime(f.lastChange, locale) : "No changes"}</td>
                        </>
                      ) : (
                        <td colSpan={7} className="cf-note">
                          {c.archived ? "" : "Working out figures…"}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > shown && (
            <p className="cf-more">
              <span className="cf-note">
                Showing {shown} of {rows.length}.
              </span>{" "}
              <button type="button" className="cf-button" onClick={() => setShown(shown + PAGE)}>
                Show {Math.min(PAGE, rows.length - shown)} more
              </button>
            </p>
          )}
        </>
      )}

      {adding && (
        <AddClient
          onClose={() => setAdding(false)}
          onAdd={async (body) => {
            const { id } = await api<{ id: string }>("POST", "", body);
            setAdding(false);
            if (onSelect) onSelect(id);
            else window.location.href = clientHref(id);
          }}
        />
      )}
    </div>
  );
}

function AddClient({ onClose, onAdd }: { onClose(): void; onAdd(body: { name: string; currency?: string }): Promise<void> }) {
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Add client" onClose={onClose}>
      <form
        className="cf-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onAdd({ name: name.trim(), ...(currency.trim() ? { currency: currency.trim().toUpperCase() } : {}) });
          } catch (x) {
            setError((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <label className="cf-wide">
          Client name
          <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Currency (optional)
          <input maxLength={3} placeholder="Same as usual" value={currency} onChange={(e) => setCurrency(e.target.value)} />
        </label>
        <p className="cf-note cf-wide">The client starts with income and expense categories you can change in their settings.</p>
        <button type="submit" className="cf-button cf-primary" disabled={busy}>
          Add client
        </button>
      </form>
      {error && <p className="cf-message cf-error" role="alert">{error}</p>}
    </Dialog>
  );
}

/** A side list for moving between clients, with the same status dots as the client list. */
export function ClientNav({
  apiPath = "/api/cashflow",
  headers,
  currentId,
  clientHref,
  onSelect,
  allHref,
  className,
  style,
}: Omit<Common, "locale"> & { currentId?: string; /** The address of the full client list. */ allHref?: string }) {
  const root = useRef<HTMLElement>(null);
  useHostTheme(root);
  // Names straight away, with the status dots worked out so far. The client list fills in the rest.
  const { list } = useClients(apiPath, headers, false, false);
  const [text, setText] = useState("");
  const search = text.trim().toLowerCase();
  const clients = sorted(
    (list?.clients ?? []).filter((c) => !search || c.name.toLowerCase().includes(search)),
    "name",
  );
  // Keep the open client in view when the list is long.
  useEffect(() => {
    // Scroll only the list, not the page around it.
    const ul = root.current?.querySelector("ul");
    const current = ul?.querySelector('[aria-current="page"]');
    if (!ul || !current) return;
    const offset = current.getBoundingClientRect().top - ul.getBoundingClientRect().top;
    if (offset < 0 || offset > ul.clientHeight - current.clientHeight) ul.scrollTop += offset - ul.clientHeight / 2;
  }, [list, currentId]);
  return (
    <nav ref={root} className={`cf cf-nav ${className ?? ""}`} style={style} aria-label="Clients">
      {allHref && (
        <a className="cf-nav-all" href={allHref}>
          All clients
        </a>
      )}
      <input type="search" className="cf-input" aria-label="Find a client" placeholder="Find a client" value={text} onChange={(e) => setText(e.target.value)} />
      <ul>
        {clients.map((c) => (
          <li key={c.id}>
            <ClientLink id={c.id} clientHref={clientHref} onSelect={onSelect} aria-current={c.id === currentId ? "page" : undefined}>
              <span className="cf-dot" data-status={c.figures?.status ?? "pending"} aria-hidden="true" />
              <span>{c.name}</span>
              {c.figures && c.figures.status !== "ok" && <span className="cf-hidden">, {STATUS[c.figures.status]}</span>}
            </ClientLink>
          </li>
        ))}
        {list && !clients.length && <li className="cf-note">No clients match.</li>}
      </ul>
    </nav>
  );
}
