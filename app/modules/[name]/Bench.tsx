"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { describe, fill, hasBody, MissingValue, runCode, runStep, type StepResult, type Vars } from "../../_lib/bench";
import { send, useWorkspace } from "../../_lib/client";
import type { Scenario, Step } from "../../_lib/scenarios";

interface RouteInfo {
  method: string;
  path: string;
}

const pretty = (data: unknown) => (typeof data === "string" ? data : JSON.stringify(data, null, 2));
const short = (v: unknown) => {
  const s = String(v);
  return /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(s) ? `${s.slice(0, 8)}…` : s;
};
const bodyText = (step: Step) => (hasBody(step.method) ? JSON.stringify(step.body ?? {}, null, 2) : "");

/** A path with each {{value}} shown filled in (or still to come). */
function PathView({ path, vars }: { path: string; vars: Vars }) {
  const parts = path.split(/(\{\{\w+\}\})/);
  return (
    <code className="step-path">
      {parts.map((p, i) => {
        const m = /^\{\{(\w+)\}\}$/.exec(p);
        if (!m) return <Fragment key={i}>{p}</Fragment>;
        const v = vars[m[1]!];
        return v == null ? (
          <span key={i} className="token pending" title="Made by an earlier step">
            {p}
          </span>
        ) : (
          <span key={i} className="token" title={String(v)}>
            {short(v)}
          </span>
        );
      })}
    </code>
  );
}

type State = { result?: StepResult; running?: boolean };

export function Bench({ scenario, routes, titles }: { scenario: Scenario; routes: RouteInfo[]; titles: Record<string, string> }) {
  const { steps } = scenario;
  const { workspace, fresh } = useWorkspace();
  const [vars, setVars] = useState<Vars>(() => ({ run: runCode() }));
  const [states, setStates] = useState<State[]>(() => steps.map(() => ({})));
  const [bodies, setBodies] = useState<string[]>(() => steps.map(bodyText));
  const [busy, setBusy] = useState(false);
  const varsRef = useRef(vars);
  varsRef.current = vars;

  const reset = useCallback(() => {
    const v = { run: runCode() };
    varsRef.current = v;
    setVars(v);
    setStates(steps.map(() => ({})));
  }, [steps]);

  // A new workspace means the saved ids no longer exist.
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (workspace && seen.current && seen.current !== workspace) reset();
    seen.current = workspace;
  }, [workspace, reset]);

  async function run(i: number) {
    setStates((s) => s.map((x, j) => (j === i ? { ...x, running: true } : x)));
    const edited = bodies[i] !== bodyText(steps[i]!) ? bodies[i] : undefined;
    const result = await runStep(steps[i]!, varsRef.current, send, edited);
    varsRef.current = { ...varsRef.current, ...result.saved };
    setVars(varsRef.current);
    setStates((s) => s.map((x, j) => (j === i ? { result } : x)));
    return result;
  }

  async function runAll() {
    setBusy(true);
    reset();
    for (let i = 0; i < steps.length; i++) await run(i);
    setBusy(false);
  }

  async function runNext() {
    const i = states.findIndex((s) => !s.result?.ok);
    if (i < 0) return;
    setBusy(true);
    await run(i);
    setBusy(false);
  }

  const done = states.filter((s) => s.result).length;
  const passed = states.filter((s) => s.result?.ok).length;
  const failed = done - passed;
  const saved = Object.entries(vars).filter(([k]) => k !== "run");
  const allDone = done === steps.length;

  return (
    <section className="bench" aria-labelledby="bench-title">
      <div className="bench-head">
        <div>
          <h2 id="bench-title">Test this module</h2>
          <p>{scenario.summary}</p>
        </div>
        <div className="bench-actions">
          <button type="button" className="button" onClick={runAll} disabled={busy}>
            {busy ? "Running…" : done ? "Run all again" : "Run all steps"}
          </button>
          <button type="button" className="button quiet" onClick={runNext} disabled={busy || passed === steps.length}>
            Run the next step
          </button>
        </div>
      </div>

      <ul className="legend">
        <li>
          <span className="mark pass" aria-hidden="true">✓</span> Worked, or was blocked as it should be
        </li>
        <li>
          <span className="mark fail" aria-hidden="true">✕</span> Something is wrong: open “Show the API call” to see why
        </li>
        <li>Each step does one thing, as a person using the app would. Later steps use what earlier ones made.</li>
      </ul>

      <div className="tally" aria-live="polite">
        <div className="tally-bar" role="img" aria-label={`${passed} passed, ${failed} failed, ${steps.length - done} not run`}>
          {states.map((s, i) => (
            <span key={i} className={s.running ? "running" : s.result ? (s.result.ok ? "pass" : "fail") : ""} />
          ))}
        </div>
        <div className="tally-text">
          <p>
            <strong>
              {done === 0
                ? `${steps.length} steps, not run yet.`
                : `${passed} of ${steps.length} worked${failed ? `, ${failed} failed` : ""}${allDone ? "." : `, ${steps.length - done} still to run.`}`}
            </strong>
            {done > 0 && !busy && (
              <>
                {" "}
                <button type="button" className="link-button" onClick={reset}>
                  Clear results
                </button>
              </>
            )}
          </p>
          <p className="workspace">
            Your own test data ({workspace ?? "…"}).{" "}
            <button type="button" className="link-button" onClick={fresh} disabled={busy}>
              Start over with empty data
            </button>
          </p>
        </div>
      </div>

      <ol className="steps">
        {steps.map((step, i) => {
          const { result, running } = states[i]!;
          const refused = result?.ok && step.expect;
          const mark = running ? "running" : result ? (result.ok ? "pass" : "fail") : "idle";
          const edited = bodies[i] !== bodyText(step);
          const message = (result?.data as { error?: string } | null)?.error;
          const about = result?.ok && !refused ? describe(result.data) : "";
          const outcome = !result
            ? null
            : refused
              ? `Blocked, as it should be: “${message}”`
              : result.ok
                ? `${step.method === "GET" ? "Shown" : "Done"}${about ? `: ${about}` : "."}`
                : `Didn't work: ${result.problem}`;
          return (
            <li key={i} className={`step ${mark}`}>
              <span className="step-no" aria-hidden="true">
                {mark === "pass" ? "✓" : mark === "fail" ? "✕" : i + 1}
              </span>
              <div className="step-main">
                <div className="step-top">
                  <h3>
                    {step.title}
                    {step.from && <span className="from">uses {titles[step.from] ?? step.from}</span>}
                    {step.as && <span className="from">as {step.as.replace("@demo", "")}</span>}
                    {step.expect && <span className="from warn">should be blocked</span>}
                  </h3>
                  <button type="button" className="button small quiet" onClick={() => run(i)} disabled={busy || running} aria-label={`Run step ${i + 1}: ${step.title}`}>
                    {running ? "…" : result ? "Again" : "Run"}
                  </button>
                </div>
                {step.note && <p className="step-note">{step.note}</p>}
                {outcome && <p className={`outcome ${result!.ok ? "good" : "bad"}`}>{outcome}</p>}

                <details className="step-tech">
                  <summary>Show the API call{edited ? " (body edited)" : ""}</summary>
                  <p className="step-call">
                    <span className={`method ${step.method}`}>{step.method}</span>
                    <PathView path={step.path} vars={vars} />
                    {result && result.status > 0 && (
                      <span className={`status ${result.status < 400 ? "good" : "bad"}`}>
                        {result.status} <span className="muted">in {result.ms} ms</span>
                      </span>
                    )}
                  </p>
                  {hasBody(step.method) && (
                    <label className="step-body">
                      Request body (you can change it, then press Run)
                      <textarea
                        value={bodies[i]}
                        onChange={(e) => setBodies((b) => b.map((x, j) => (j === i ? e.target.value : x)))}
                        spellCheck={false}
                        rows={Math.min(12, bodies[i]!.split("\n").length + 1)}
                      />
                      {edited && (
                        <button type="button" className="link-button" onClick={() => setBodies((b) => b.map((x, j) => (j === i ? bodyText(step) : x)))}>
                          Put the sample body back
                        </button>
                      )}
                    </label>
                  )}
                  {result && Object.keys(result.saved).length > 0 && (
                    <p className="kept">
                      Kept for later steps:{" "}
                      {Object.entries(result.saved).map(([k, v]) => (
                        <code key={k} title={String(v)}>
                          {k} = {short(v)}
                        </code>
                      ))}
                    </p>
                  )}
                  {result && result.status > 0 && (
                    <div className="step-response">
                      Response
                      <pre>{pretty(result.data)}</pre>
                    </div>
                  )}
                </details>
              </div>
            </li>
          );
        })}
      </ol>

      <AnyRoute routes={routes} vars={saved} />
    </section>
  );
}

/** Any route of the module, with ids from the steps offered for its :params. */
function AnyRoute({ routes, vars }: { routes: RouteInfo[]; vars: [string, unknown][] }) {
  const [index, setIndex] = useState(0);
  const route = routes[index];
  const names = useMemo(() => (route ? [...route.path.matchAll(/:(\w+)/g)].map((m) => m[1]!) : []), [route]);
  const [params, setParams] = useState<Record<string, string>>({});
  const [body, setBody] = useState("{}");
  const [reply, setReply] = useState<{ status: number; data: unknown } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!route) return null;

  async function go(event: React.FormEvent) {
    event.preventDefault();
    const missing = names.find((n) => !params[n]?.trim());
    if (missing) {
      setReply({ status: 0, data: `Fill in :${missing} first.` });
      return;
    }
    let payload: string | undefined;
    if (hasBody(route!.method)) {
      try {
        payload = JSON.stringify(fill(JSON.parse(body || "{}"), Object.fromEntries(vars)));
      } catch (e) {
        setReply({ status: 0, data: e instanceof MissingValue ? `No {{${e.message}}} has been kept yet.` : "The body isn't valid JSON." });
        return;
      }
    }
    const path = route!.path.replace("/api/erp", "").replace(/:(\w+)/g, (_, n: string) => encodeURIComponent(params[n]!.trim()));
    setBusy(true);
    setReply(await send(route!.method, path, payload).catch((e: Error) => ({ status: 0, data: e.message })));
    setBusy(false);
  }

  return (
    <details className="any-route">
      <summary>For developers: call any route of this module yourself</summary>
      <form onSubmit={go}>
        <label>
          Route
          <select
            value={index}
            onChange={(e) => {
              setIndex(Number(e.target.value));
              setReply(null);
              setBody("{}");
            }}
          >
            {routes.map((r, i) => (
              <option key={i} value={i}>
                {r.method} {r.path.replace("/api/erp", "")}
              </option>
            ))}
          </select>
        </label>
        {names.map((n) => (
          <label key={n}>
            :{n}
            <input list="kept-values" value={params[n] ?? ""} onChange={(e) => setParams((p) => ({ ...p, [n]: e.target.value }))} placeholder="Pick a kept id or type one" spellCheck={false} />
          </label>
        ))}
        <datalist id="kept-values">
          {vars.map(([k, v]) => (
            <option key={k} value={String(v)}>
              {k}
            </option>
          ))}
        </datalist>
        {hasBody(route.method) && (
          <label>
            JSON body <span className="muted">— {"{{name}}"} uses a kept value</span>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} spellCheck={false} />
          </label>
        )}
        <button className="button small" disabled={busy}>
          {busy ? "Sending…" : "Send"}
        </button>
      </form>
      {reply && (
        <div className="step-result" aria-live="polite">
          <p className={reply.status > 0 && reply.status < 400 ? "good" : "bad"}>
            {reply.status > 0 ? <span className={`status ${reply.status < 400 ? "good" : "bad"}`}>{reply.status}</span> : null}
          </p>
          <pre>{pretty(reply.data)}</pre>
        </div>
      )}
    </details>
  );
}
