"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useApi, type Api } from "./api";
import { Commitments } from "./Commitments";
import { addMonths, monthOf, yearStart } from "../dates";
import type { Period, Report, ReportItem, View } from "../types";
import { useHostTheme } from "./adopt-theme";
import { AuditLog } from "./AuditLog";
import { EntriesDialog } from "./EntriesDialog";
import { EntryList } from "./EntryList";
import { formatDate, moneyFormat, rangeLabel, today, total, weekLabel } from "./format";
import { Grid, type Show } from "./Grid";
import { MoveDialog } from "./MoveDialog";
import { PlanHistory } from "./PlanHistory";
import { RepeatDialog } from "./RepeatDialog";
import { SettingsDialog } from "./SettingsDialog";

export interface CashflowTheme {
  accent?: string;
  onAccent?: string;
  surface?: string;
  radius?: string;
  income?: string;
  expense?: string;
  /** Background of category rows. */
  band?: string;
}

export interface CashflowProps {
  /** Which client's cash flow to show: an id from the client list, or your own app's id if you created it with one. */
  clientId: string;
  /** Where createCashflowHandler is mounted. */
  apiPath?: string;
  /** Show the client's name above the toolbar. Turn off if your page already shows it. */
  showName?: boolean;
  /** Overrides for anything not picked up from the page correctly. */
  theme?: CashflowTheme;
  /** A BCP 47 language tag, such as "en-IN". Defaults to the browser's. */
  locale?: string;
  defaultView?: View;
  /** Extra request headers, for apps that sign requests with a token. */
  headers?: Record<string, string>;
  className?: string;
}

export type { Api };

type Tab = "plan" | "commitments" | "entries" | "history";

const themeVariables: Record<keyof CashflowTheme, string> = {
  accent: "--cf-accent",
  onAccent: "--cf-on-accent",
  surface: "--cf-surface",
  radius: "--cf-radius",
  income: "--cf-income",
  expense: "--cf-expense",
  band: "--cf-band",
};

export function Cashflow({
  clientId,
  apiPath = "/api/cashflow",
  showName = true,
  theme,
  locale,
  defaultView = "week",
  headers,
  className,
}: CashflowProps) {
  const root = useRef<HTMLDivElement>(null);
  useHostTheme(root);

  const [view, setView] = useState<View>(defaultView);
  const [tab, setTab] = useState<Tab>("plan");
  const [month, setMonth] = useState(() => monthOf(today()));
  const [show, setShow] = useState<Show>("both");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [entries, setEntries] = useState<{ item?: ReportItem; period?: Period } | null>(null);
  const [moving, setMoving] = useState<{ itemId?: string; period?: Period } | null>(null);
  const [historyOf, setHistoryOf] = useState<ReportItem | null>(null);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const api = useApi(`${apiPath}/clients/${encodeURIComponent(clientId)}`, headers);

  // Only the newest request may update the screen.
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const next = await api<Report>("GET", `report?view=${view}&month=${month}&today=${today()}`);
      if (current === request.current) {
        setReport(next);
        setError(null);
      }
    } catch (e) {
      if (current === request.current) setError((e as Error).message);
    }
  }, [api, view, month]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    setNotice(null);
  }, [tab, view, month]);

  const sync = useCallback(async () => {
    try {
      await api("POST", "sync", {});
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }, [api, load]);

  // Pull from the host app once, when the module opens.
  const synced = useRef(false);
  useEffect(() => {
    if (report?.canSync && !synced.current) {
      synced.current = true;
      void sync();
    }
  }, [report?.canSync, sync]);

  /** Runs a change, then refreshes. Errors are shown above the table. */
  const change = useCallback(
    async (method: string, path: string, body?: unknown) => {
      setNotice(null);
      try {
        const result = await api(method, path, body);
        await load();
        return result;
      } catch (e) {
        setError((e as Error).message);
        return null;
      }
    },
    [api, load],
  );

  const style = useMemo(() => {
    const variables: Record<string, string> = {};
    for (const [key, name] of Object.entries(themeVariables)) {
      const value = theme?.[key as keyof CashflowTheme];
      if (value) variables[name] = value;
    }
    return variables as CSSProperties;
  }, [theme]);

  const step = view === "week" ? 1 : 12;

  // Weeks: last month's plan into this one. Months: this month's plan (or the
  // first month's, in another year) into the rest of the year.
  let copyFrom = addMonths(month, -1);
  let copyTo = [month];
  if (report && view === "month") {
    const first = yearStart(month, report.settings.yearStartMonth);
    const year = Array.from({ length: 12 }, (_, i) => addMonths(first, i));
    copyFrom = year.includes(monthOf(today())) ? monthOf(today()) : first;
    copyTo = year.filter((m) => m > copyFrom);
  }

  const copyPlan = async () => {
    const result = (await change("POST", "copy-plan", { from: copyFrom, to: copyTo })) as { copied: number } | null;
    if (result) {
      setNotice(
        result.copied
          ? "Plan copied. Items that already had a plan were left alone."
          : "Nothing to copy. Either there is no plan to copy from, or every item already has one.",
      );
    }
  };

  return (
    <div ref={root} className={`cf ${className ?? ""}`} style={style}>
      {showName && (
        <h1 className="cf-client-title">
          {report?.client.name ?? " "}
          {report?.client.archived && <span className="cf-note"> (archived)</span>}
        </h1>
      )}
      <div className="cf-toolbar">
        <div className="cf-segment" role="group" aria-label="Show by">
          {(["week", "month"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={tab === "plan" && view === v}
              onClick={() => {
                setView(v);
                setTab("plan");
              }}
            >
              {v === "week" ? "Weeks" : "Months"}
            </button>
          ))}
          <button type="button" aria-pressed={tab === "commitments"} onClick={() => setTab("commitments")}>
            Commitments
          </button>
          <button type="button" aria-pressed={tab === "entries"} onClick={() => setTab("entries")}>
            Entries
          </button>
          <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>
            History
          </button>
        </div>
        {tab === "plan" && (
          <>
            <div className="cf-period">
              <button
                type="button"
                className="cf-icon"
                aria-label={view === "week" ? "Previous month" : "Previous year"}
                onClick={() => setMonth(addMonths(month, -step))}
              >
                ‹
              </button>
              <h2 aria-live="polite">{report ? rangeLabel(report, locale) : " "}</h2>
              <button
                type="button"
                className="cf-icon"
                aria-label={view === "week" ? "Next month" : "Next year"}
                onClick={() => setMonth(addMonths(month, step))}
              >
                ›
              </button>
              {month !== monthOf(today()) && (
                <button type="button" className="cf-quiet" onClick={() => setMonth(monthOf(today()))}>
                  Today
                </button>
              )}
            </div>
            <label className="cf-show">
              Show
              <select value={show} onChange={(e) => setShow(e.target.value as Show)}>
                <option value="both">Planned and actual</option>
                <option value="planned">Planned</option>
                <option value="actual">Actual</option>
              </select>
            </label>
          </>
        )}
        <div className="cf-actions">
          {report?.canSync && (
            <button type="button" className="cf-button" onClick={() => void sync()}>
              Sync income
            </button>
          )}
          {report && !report.readOnly && (
            <>
              {tab === "plan" && (
                <PlanMenu>
                  <button type="button" onClick={() => setMoving({})}>
                    Move plans to later
                  </button>
                  <button type="button" onClick={() => setRepeatOpen(true)}>
                    Repeat a plan
                  </button>
                  {copyTo.length > 0 && (
                    <button type="button" onClick={() => void copyPlan()}>
                      {view === "week"
                        ? "Copy last month's plan"
                        : `Copy ${formatDate(`${copyFrom}-01`, locale, { month: "long" })} plan to rest of year`}
                    </button>
                  )}
                </PlanMenu>
              )}
              <button type="button" className="cf-button" onClick={() => setSettingsOpen(true)}>
                Settings
              </button>
              <button type="button" className="cf-button cf-primary" onClick={() => setEntries({})}>
                Add entry
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="cf-message cf-error" role="alert">
          <span>{error}</span>
          <button type="button" className="cf-quiet" onClick={() => void load()}>
            Reload
          </button>
        </div>
      )}
      {notice && (
        <div className="cf-message" role="status">
          <span>{notice}</span>
          <button type="button" className="cf-quiet" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      {report ? (
        <>
          <LowBalance report={report} locale={locale} />
          {tab === "commitments" ? (
            <Commitments report={report} locale={locale} api={api} onChanged={load} />
          ) : tab === "entries" ? (
            <EntryList report={report} locale={locale} api={api} onChanged={load} />
          ) : tab === "history" ? (
            <AuditLog report={report} locale={locale} api={api} />
          ) : (
            <>
              <Summary report={report} locale={locale} />
              <Grid
                report={report}
                show={show}
                locale={locale}
                change={change}
                onOpenEntries={(item, period) => setEntries({ item, period })}
                onOpenHistory={setHistoryOf}
              />
            </>
          )}
          {moving && (
            <MoveDialog
              report={report}
              locale={locale}
              itemId={moving.itemId}
              period={moving.period}
              api={api}
              onMoved={async (message) => {
                await load();
                setMoving(null);
                setNotice(message);
              }}
              onClose={() => setMoving(null)}
            />
          )}
          {historyOf && (
            <PlanHistory
              report={report}
              item={historyOf}
              locale={locale}
              api={api}
              onChanged={load}
              onClose={() => setHistoryOf(null)}
            />
          )}
          {repeatOpen && <RepeatDialog report={report} api={api} onChanged={load} onClose={() => setRepeatOpen(false)} />}
          {entries && (
            <EntriesDialog
              key={`${entries.item?.id}${entries.period?.from}`}
              report={report}
              item={entries.item}
              period={entries.period}
              locale={locale}
              api={api}
              onChanged={load}
              onMove={(itemId, period) => {
                setEntries(null);
                setMoving({ itemId, period });
              }}
              onClose={() => setEntries(null)}
            />
          )}
          {settingsOpen && (
            <SettingsDialog report={report} api={api} onChanged={load} onClose={() => setSettingsOpen(false)} locale={locale} />
          )}
        </>
      ) : (
        !error && <p className="cf-loading">Loading cash flow…</p>
      )}
    </div>
  );
}

/** A menu that closes after a choice, on Escape, or when focus leaves it. */
function PlanMenu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const close = () => {
    if (ref.current) ref.current.open = false;
  };
  return (
    <details
      ref={ref}
      className="cf-menu"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        close();
        ref.current?.querySelector("summary")?.focus();
      }}
    >
      <summary className="cf-button">Change plans</summary>
      <div onClick={close}>{children}</div>
    </details>
  );
}

function LowBalance({ report, locale }: { report: Report; locale?: string }) {
  const { firstBelow, lowest } = report.outlook;
  if (!firstBelow) return null;
  const money = moneyFormat(report, locale);
  const { minimumBalance } = report.settings;
  const week = (p: Period) => weekLabel(p, locale);
  return (
    <div className="cf-message cf-error" role="status">
      <span>
        <strong>Low balance ahead.</strong> On the current plan, the balance drops below{" "}
        {minimumBalance === 0 ? "zero" : `your minimum of ${money.full(minimumBalance)}`} in {week(firstBelow)}, closing at{" "}
        {money.full(firstBelow.amount)}.
        {lowest.from !== firstBelow.from && ` The lowest point is ${money.full(lowest.amount)} in ${week(lowest)}.`}
      </span>
    </div>
  );
}

function Summary({ report, locale }: { report: Report; locale?: string }) {
  const money = moneyFormat(report, locale);
  const sum = (kind: string, key: "planned" | "actual") =>
    total(report.categories.filter((c) => c.kind === kind).flatMap((c) => c.items.flatMap((i) => i[key])));
  const last = report.closing[report.closing.length - 1];
  return (
    <dl className="cf-summary">
      <div>
        <dt>Balance today</dt>
        <dd>{money.full(report.balanceToday)}</dd>
      </div>
      <div>
        <dt>Income</dt>
        <dd>{money.full(sum("income", "actual"))}</dd>
        <dd className="cf-note">of {money.full(sum("income", "planned"))} planned</dd>
      </div>
      <div>
        <dt>Expenses</dt>
        <dd>{money.full(sum("expense", "actual"))}</dd>
        <dd className="cf-note">of {money.full(sum("expense", "planned"))} planned</dd>
      </div>
      <div>
        <dt>Lowest in next 12 months</dt>
        <dd className={report.outlook.firstBelow ? "cf-bad" : undefined}>{money.full(report.outlook.lowest.amount)}</dd>
        <dd className="cf-note">projected for {weekLabel(report.outlook.lowest, locale)}</dd>
      </div>
      {last && (
        <div>
          <dt>{last.projected ? "Projected closing balance" : "Closing balance"}</dt>
          <dd className={last.amount < 0 ? "cf-bad" : undefined}>{money.full(last.amount)}</dd>
          {last.projected && <dd className="cf-note">if the rest goes to plan</dd>}
        </div>
      )}
    </dl>
  );
}
