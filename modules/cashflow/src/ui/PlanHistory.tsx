"use client";

import { useCallback, useEffect, useState } from "react";
import type { PlanVersion, Report, ReportItem } from "../types";
import type { Api } from "./Cashflow";
import { describer, formatTime } from "./describe";
import { Dialog } from "./Dialog";
import { formatDate, moneyFormat } from "./format";

interface Props {
  report: Report;
  item: ReportItem;
  locale?: string;
  api: Api;
  onChanged(): Promise<void>;
  onClose(): void;
}

export function PlanHistory({ report, item, locale, api, onChanged, onClose }: Props) {
  const [versions, setVersions] = useState<PlanVersion[] | null>(null);
  const [comparing, setComparing] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const describe = describer(report, locale);

  const load = useCallback(async () => {
    try {
      setVersions(await api<PlanVersion[]>("GET", `plan-versions?itemId=${item.id}`));
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    }
  }, [api, item.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const restore = async (version: number) => {
    setBusy(true);
    setMessage(null);
    try {
      await api("POST", "restore-plan", { itemId: item.id, version });
      await Promise.all([load(), onChanged()]);
      setComparing(null);
      setMessage({ text: `Plan restored from version ${version}. The plan it replaced is still in the list.` });
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  const current = versions?.[0];
  return (
    <Dialog title={`${item.name}: plan history`} onClose={onClose}>
      {message && (
        <p className={`cf-message ${message.bad ? "cf-error" : ""}`} role={message.bad ? "alert" : "status"}>
          {message.text}
        </p>
      )}
      {!versions ? (
        !message && <p className="cf-note">Loading versions…</p>
      ) : versions.length === 0 ? (
        <p className="cf-note">Nothing has been planned for {item.name} yet.</p>
      ) : (
        <ol className="cf-versions">
          {versions.map((v) => (
            <li key={v.version}>
              <div>
                <strong>Version {v.version}</strong>
                {v === current && " (current)"}
                <span className="cf-note">
                  {" "}
                  {formatTime(v.event.at, locale)}
                  {v.event.actor && `, ${v.event.actor}`}
                </span>
                {v !== current && (
                  <button
                    type="button"
                    className="cf-quiet"
                    aria-expanded={comparing === v.version}
                    onClick={() => setComparing(comparing === v.version ? null : v.version)}
                  >
                    {comparing === v.version ? "Hide comparison" : "Compare with current"}
                  </button>
                )}
              </div>
              <p>{describe(v.event)}</p>
              {v.event.details.reason && <p className="cf-note">Reason: {v.event.details.reason}</p>}
              {comparing === v.version && current && (
                <Comparison version={v} current={current} report={report} locale={locale}>
                  {!report.readOnly && !item.archived && (
                    <button type="button" className="cf-button" disabled={busy} onClick={() => void restore(v.version)}>
                      Restore version {v.version}
                    </button>
                  )}
                </Comparison>
              )}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}

interface ComparisonProps {
  version: PlanVersion;
  current: PlanVersion;
  report: Report;
  locale?: string;
  children: React.ReactNode;
}

function Comparison({ version, current, report, locale, children }: ComparisonProps) {
  const differs = (a: Record<string, number>, b: Record<string, number>) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((k) => (a[k] ?? 0) !== (b[k] ?? 0));
  // Months are easier to take in, but a move between two weeks of one month only shows by date.
  const months = differs(version.months, current.months);
  const byMonth = months.length > 0;
  const keys = byMonth ? months : differs(version.dates, current.dates);
  if (!keys.length) return <p className="cf-note">This version is the same as the current plan.</p>;
  const [then, now] = byMonth ? [version.months, current.months] : [version.dates, current.dates];
  const money = moneyFormat(report, locale, [...Object.values(then), ...Object.values(now)]);
  return (
    <div className="cf-comparison">
      <table className="cf-list">
        <thead>
          <tr>
            <th scope="col">{byMonth ? "Month" : "Date"}</th>
            <th scope="col">Version {version.version}</th>
            <th scope="col">Current</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k}>
              <td>
                {byMonth
                  ? formatDate(`${k}-01`, locale, { month: "long", year: "numeric" })
                  : formatDate(k, locale, { day: "numeric", month: "long", year: "numeric" })}
              </td>
              <td>{money.full(then[k] ?? 0)}</td>
              <td>{money.full(now[k] ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {children}
    </div>
  );
}
