"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AuditEvent, AuditPage, Report } from "../types";
import type { Api } from "./Cashflow";
import { describer, formatTime } from "./describe";

const GROUPS = [
  ["", "All changes"],
  ["plan", "Plans"],
  ["commitment", "Commitments"],
  ["entry", "Entries"],
  ["income", "Income from your app"],
  ["item", "Items"],
  ["category", "Categories"],
  ["settings", "Settings"],
  ["client", "Client"],
] as const;

export function AuditLog({ report, locale, api }: { report: Report; locale?: string; api: Api }) {
  const [group, setGroup] = useState("");
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const describe = describer(report, locale);

  const request = useRef(0);
  const load = useCallback(
    async (before?: number) => {
      const current = ++request.current;
      try {
        const page = await api<AuditPage>("GET", `audit?limit=50${group ? `&group=${group}` : ""}${before ? `&before=${before}` : ""}`);
        if (current !== request.current) return;
        setEvents((old) => (before && old ? [...old, ...page.events] : page.events));
        setMore(page.more);
        setError(null);
      } catch (e) {
        if (current === request.current) setError((e as Error).message);
      }
    },
    [api, group],
  );
  // `report` is a dependency so a change made while this is open shows up.
  useEffect(() => {
    void load();
  }, [load, report]);

  // Apps that don't say who is signed in would only get an empty column.
  const showActor = events?.some((e) => e.actor);

  return (
    <>
      <div className="cf-filters cf-audit-filter">
        <label>
          Show
          <select value={group} onChange={(e) => setGroup(e.target.value)}>
            {GROUPS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="cf-message cf-error" role="alert">{error}</p>}
      {!events ? (
        !error && <p className="cf-loading">Loading history…</p>
      ) : events.length === 0 ? (
        <p className="cf-loading">Nothing here yet. Changes are recorded from now on.</p>
      ) : (
        <div className="cf-scroll">
          <table className="cf-list cf-audit">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">What changed</th>
                {showActor && <th scope="col">Who</th>}
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td>{formatTime(e.at, locale)}</td>
                  <td>
                    {describe(e)}
                    {e.details.reason && <div className="cf-note">Reason: {e.details.reason}</div>}
                  </td>
                  {showActor && <td>{e.actor ?? "Not recorded"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {more && events && (
        <button type="button" className="cf-button cf-more" onClick={() => void load(events[events.length - 1]!.id)}>
          Show older changes
        </button>
      )}
    </>
  );
}
