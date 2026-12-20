"use client";

import Link from "next/link";
import { useState } from "react";
import { runCode, runStep, type Vars } from "../_lib/bench";
import { send, useWorkspace } from "../_lib/client";
import type { Scenario } from "../_lib/scenarios";

interface Outcome {
  passed: number;
  failed: number;
  ms: number;
  running: boolean;
  /** Each step run so far: passed or not. */
  marks: boolean[];
  /** The first step that failed, and why. */
  first: string | null;
}

export function AllTests({ scenarios, titles }: { scenarios: Scenario[]; titles: Record<string, string> }) {
  const { workspace, fresh } = useWorkspace();
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [busy, setBusy] = useState(false);

  async function runOne(s: Scenario) {
    const started = Date.now();
    const vars: Vars = { run: runCode() };
    const out: Outcome = { passed: 0, failed: 0, ms: 0, running: true, first: null, marks: [] };
    setOutcomes((o) => ({ ...o, [s.module]: { ...out } }));
    for (const [i, step] of s.steps.entries()) {
      const r = await runStep(step, vars, send);
      Object.assign(vars, r.saved);
      out.marks = [...out.marks, r.ok];
      if (r.ok) out.passed++;
      else {
        out.failed++;
        out.first ??= `step ${i + 1}, “${step.title}”: ${r.problem}`;
      }
      setOutcomes((o) => ({ ...o, [s.module]: { ...out, ms: Date.now() - started } }));
    }
    setOutcomes((o) => ({ ...o, [s.module]: { ...out, ms: Date.now() - started, running: false } }));
  }

  async function runAll() {
    setBusy(true);
    setOutcomes({});
    for (const s of scenarios) await runOne(s);
    setBusy(false);
  }

  const finished = Object.values(outcomes).filter((o) => !o.running);
  const steps = scenarios.reduce((n, s) => n + s.steps.length, 0);
  const passed = finished.reduce((n, o) => n + o.passed, 0);
  const failedModules = finished.filter((o) => o.failed).length;

  return (
    <>
      <div className="all-head">
        <button type="button" className="button" onClick={runAll} disabled={busy}>
          {busy ? "Running…" : finished.length ? "Run every module again" : "Run every module"}
        </button>
        <p aria-live="polite">
          {finished.length === 0
            ? `${scenarios.length} modules, ${steps} steps.`
            : `${finished.length} of ${scenarios.length} modules run: ${passed} steps worked${failedModules ? `, ${failedModules} ${failedModules === 1 ? "module has" : "modules have"} failures` : ""}.`}
        </p>
        <p className="workspace">
          Your own test data ({workspace ?? "…"}).{" "}
          <button type="button" className="link-button" onClick={fresh} disabled={busy}>
            Start over with empty data
          </button>
        </p>
      </div>
      <table className="all-table">
        <thead>
          <tr>
            <th scope="col">Module</th>
            <th scope="col">What the test does</th>
            <th scope="col">Result</th>
            <th scope="col">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {scenarios.map((s) => {
            const o = outcomes[s.module];
            const total = s.steps.length;
            return (
              <tr key={s.module} className={o && !o.running ? (o.failed ? "fail" : "pass") : ""}>
                <th scope="row">
                  <Link href={`/modules/${s.module}#bench-title`}>{titles[s.module] ?? s.module}</Link>
                </th>
                <td>
                  {s.summary}
                  {o?.first && <p className="bad">Failed at {o.first}</p>}
                </td>
                <td className="result">
                  <span className="tally-bar small" role="img" aria-label={o ? `${o.passed} passed, ${o.failed} failed of ${total}` : `${total} steps, not run`}>
                    {s.steps.map((_, i) => (
                      <span key={i} className={!o ? "" : i < o.marks.length ? (o.marks[i] ? "pass" : "fail") : o.running && i === o.marks.length ? "running" : ""} />
                    ))}
                  </span>
                  <span className="muted">{o ? `${o.passed} of ${total} worked${o.running ? "…" : ` in ${(o.ms / 1000).toFixed(1)} s`}` : `${total} steps`}</span>
                </td>
                <td>
                  <button type="button" className="button small quiet" onClick={() => runOne(s)} disabled={busy || o?.running}>
                    Run
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
