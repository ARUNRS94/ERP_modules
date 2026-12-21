import { beforeEach, describe, expect, it } from "vitest";
import { createHandler, listAudit, manifest as core, route, toDb, type Pool } from "@erp/core";
import { createLogs, fingerprint, logRequests, logRoutes, manifest, newRef, scrub } from "@erp/logs";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("logs", () => {
  let pool: Pool;
  let logs: ReturnType<typeof createLogs>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    logs = createLogs({ db: pool });
  });

  it("keeps entries per workspace, newest first, and drops debug by default", async () => {
    const log = logs.logger("quotations", ctx);
    await log.debug("Working out totals");
    await log.info("Sent quotation", { quoteNo: "E-00001-1" });
    await log.warn("Customer has no email");
    await logs.logger("quotations", otherCtx).info("Elsewhere");
    const { entries } = await logs.list(ctx);
    expect(entries.map((e) => e.message)).toEqual(["Customer has no email", "Sent quotation"]);
    expect(entries[1]!.data).toEqual({ quoteNo: "E-00001-1" });
    expect(entries[1]!.actor).toBe(ctx.actor);
  });

  it("filters by lowest level, source, words and date, and pages", async () => {
    const q = logs.logger("quotations", ctx);
    const p = logs.logger("payments", ctx);
    await q.info("one");
    await q.error("two", new Error("boom"));
    await p.warn("three");
    expect((await logs.list(ctx, { level: "warn" })).entries.map((e) => e.message)).toEqual(["three", "two"]);
    expect((await logs.list(ctx, { source: "quotations" })).entries).toHaveLength(2);
    expect((await logs.list(ctx, { search: "THR" })).entries).toHaveLength(1);
    expect((await logs.list(ctx, { to: "2000-01-01" })).entries).toHaveLength(0);
    const page = await logs.list(ctx, { limit: 2 });
    expect(page.next).toBe(page.entries[1]!.id);
    expect((await logs.list(ctx, { before: page.next! })).entries.map((e) => e.message)).toEqual(["one"]);
    const err = (await logs.list(ctx, { level: "error" })).entries[0]!;
    expect(err.stack).toMatch(/Error: boom/);
  });

  it("never stores passwords or tokens", async () => {
    await logs.logger("auth", ctx).info("Sign in", { email: "a@b.c", password: "hunter22", nested: { apiKey: "k", Authorization: "Bearer x" } });
    const [e] = (await logs.list(ctx)).entries;
    expect(e!.data).toEqual({ email: "a@b.c", password: "[hidden]", nested: { apiKey: "[hidden]", Authorization: "[hidden]" } });
    expect(scrub("x".repeat(2000))).toBe(`${"x".repeat(120)}… (2000 characters)`);
    // Freshmakers' list: password-change fields, pay, bank and ID numbers too.
    expect(scrub({ current: "a", next: "b", nextStep: "ok", salary: 1, bankName: "x", aadhaar: "1", pan: "p", panel: "ok" })).toEqual({
      current: "[hidden]", next: "[hidden]", nextStep: "ok", salary: "[hidden]", bankName: "[hidden]", aadhaar: "[hidden]", pan: "[hidden]", panel: "ok",
    });
    expect(scrub(Array.from({ length: 35 }, (_, i) => i))).toHaveLength(31);
  });

  it("never throws when the log can't be written", async () => {
    const failed: unknown[] = [];
    const broken = createLogs({ db: { query: () => Promise.reject(new Error("db down")), tx: () => Promise.reject(new Error("db down")) }, fallback: (e) => failed.push(e) });
    await broken.logger("x", ctx).error("still fine");
    expect(failed).toHaveLength(1);
  });

  it("summarises the last day and clears old entries", async () => {
    const q = logs.logger("quotations", ctx);
    await q.error("PDF failed");
    await q.error("PDF failed");
    await q.info("ok");
    const s = await logs.summary(ctx);
    expect(s.byLevel).toEqual({ debug: 0, info: 1, warn: 0, error: 2 });
    expect(s.topErrors[0]).toMatchObject({ message: "PDF failed", count: 2 });
    await pool.query("update lg_entries set at = now() - interval '40 days' where message = 'ok'");
    await rejects(logs.purge(ctx, { olderThanDays: 0 }), /at least a day/);
    expect(await logs.purge(ctx, { olderThanDays: 30, upToLevel: "info" })).toEqual({ removed: 1 });
    expect((await logs.list(ctx)).entries).toHaveLength(2);
  });

  it("ties requests and their errors together, and sends the request id back", async () => {
    const handler = createHandler({
      basePath: "/api",
      getContext: () => ({ ...ctx, permissions: ["logs.*"] }),
      groups: [
        logRoutes(logs),
        {
          prefix: "demo",
          routes: [
            route.post("ok", null, () => ({ fine: true })),
            route.get("crash", null, () => {
              throw new Error("Division by zero");
            }),
            route.get("secret", "nobody.has.this", () => 1),
          ],
        },
      ],
      onError: logs.errorReporter(),
    });
    const handle = logRequests(handler, { logs, who: () => ctx, record: "writes" });
    const ok = await handle(new Request("http://x/api/demo/ok", { method: "POST", headers: { "content-type": "application/json", "x-request-id": "req-12345678" }, body: "{}" }));
    expect(ok.headers.get("x-request-id")).toBe("req-12345678");
    const crash = await handle(new Request("http://x/api/demo/crash"));
    expect(crash.status).toBe(500);
    const id = crash.headers.get("x-request-id")!;
    await handle(new Request("http://x/api/demo/secret"));
    await new Promise((r) => setTimeout(r, 20));
    const tied = (await logs.list(ctx, { requestId: id })).entries;
    expect(tied.map((e) => e.level).sort()).toEqual(["error", "error"]);
    expect(tied.find((e) => e.source === "server")!.stack).toMatch(/Division by zero/);
    const all = (await logs.list(ctx)).entries.map((e) => e.message);
    expect(all).toContain("POST /api/demo/ok → 200 in " + all.find((m) => m.startsWith("POST"))!.split(" in ")[1]);
    expect(all.some((m) => m.startsWith("GET /api/demo/secret → 403")), all.join("\n")).toBe(true);

    // Over HTTP, a browser can send its own errors in.
    const sent = await handle(new Request("http://x/api/logs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ level: "error", source: "browser", message: "Chart failed to draw" }) }));
    expect(await sent.json()).toEqual({ saved: true });

    // A failure tells the person a reference, which finds the problem.
    const body = await (await handle(new Request("http://x/api/demo/crash"))).json();
    expect(body.error).toMatch(/^Something went wrong on the server\. Try again\. Reference: [A-HJ-NP-Z2-9]{8}$/);
    const [problem] = await logs.problems(ctx, { search: body.ref.toLowerCase() });
    expect(problem).toMatchObject({ source: "server", message: "Division by zero", method: "GET", path: "/api/demo/crash", status: 500, times: 2, ref: body.ref });
    expect((await logs.problem(ctx, problem!.id)).refs).toEqual([id, body.ref]);
  });

  it("makes references people can read out", () => {
    for (let i = 0; i < 50; i++) expect(newRef()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(fingerprint({ source: "server", path: "/orders/12", message: "Line 3 failed" })).toBe(fingerprint({ source: "server", path: "/orders/907", message: "Line 41 failed" }));
  });

  it("counts the same problem again instead of repeating it, per person and day", async () => {
    const p = { source: "server" as const, method: "GET", path: "/orders/1", message: "boom 1" };
    await logs.recordProblem(ctx, { ...p, ref: "AAAAAAAA" });
    await logs.recordProblem(ctx, { ...p, path: "/orders/2", ref: "BBBBBBBB" });
    await logs.recordProblem({ ...ctx, actor: "ravi@acme.test" }, { ...p, ref: "CCCCCCCC" });
    const list = await logs.problems(ctx);
    expect(list.map((x) => [x.actor, x.times, x.ref])).toEqual([["ravi@acme.test", 1, "CCCCCCCC"], [ctx.actor, 2, "BBBBBBBB"]]);
    // A day later it starts a new row.
    await pool.query("update lg_problems set last_at = now() - interval '2 days'");
    await logs.recordProblem(ctx, { ...p, ref: "DDDDDDDD" });
    expect(await logs.problems(ctx, { search: "boom" })).toHaveLength(3);
  });

  it("takes reports from people and errors from the app, within limits", async () => {
    await rejects(logs.report(ctx, { message: "bad" }), /Say what went wrong/);
    const r = await logs.report(ctx, { message: "The GRN for PO-00012 won't save", path: "/grn/new", steps: ["10:01 page: /grn/new", "10:02 click: Save"], device: { screen: "390x844" } });
    expect(r.message).toBe(`Thank you, your report was sent. Reference: ${r.ref}`);
    const [p] = await logs.problems(ctx, { source: "report" });
    expect(await logs.problem(ctx, p!.id)).toMatchObject({ path: "/grn/new", details: { steps: ["10:01 page: /grn/new", "10:02 click: Save"], device: { screen: "390x844" } } });
    const e = await logs.clientError(ctx, { kind: "screen", message: "Cannot read properties of undefined", stack: "at Grn.tsx:12", path: "/grn/new", version: "abc123" });
    expect((await logs.problems(ctx, { search: e.ref }))[0]).toMatchObject({ source: "app" });
    await pool.query(`insert into lg_problems (workspace_id, source, message, actor, fingerprint) select 'acme', 'report', 'x', $1, 'f' || g from generate_series(1, 19) g`, [ctx.actor]);
    await rejects(logs.report(ctx, { message: "One more report" }), /many reports in the last hour/);
  });

  it("marks problems resolved, with a note, in the audit log", async () => {
    await logs.recordProblem(ctx, { source: "server", message: "PDF timed out", ref: "AAAAAAAA" });
    const [p] = await logs.problems(ctx);
    const done = await logs.resolve(ctx, p!.id, { resolved: true, note: "Raised the PDF timeout" });
    expect(done).toMatchObject({ resolvedBy: ctx.actor, note: "Raised the PDF timeout" });
    expect(await logs.problems(ctx)).toEqual([]);
    expect(await logs.problems(ctx, { state: "resolved" })).toHaveLength(1);
    // Resolved problems start a new row if they happen again.
    await logs.recordProblem(ctx, { source: "server", message: "PDF timed out", ref: "BBBBBBBB" });
    expect(await logs.problems(ctx, { state: "all" })).toHaveLength(2);
    expect((await listAudit(toDb(pool), ctx, { module: "logs" }))[0]).toMatchObject({ action: "resolve", ref: "AAAAAAAA" });
    expect((await logs.summary(ctx)).openProblems).toEqual({ server: 1, app: 0, report: 0 });
    await rejects(logs.problem(otherCtx, p!.id), /Problem not found/);
  });

  it("prints JSON lines for the host's log search when asked", async () => {
    const lines: string[] = [];
    const original = console.warn;
    console.warn = (line: string) => void lines.push(line);
    try {
      await createLogs({ db: pool, echo: "warn", version: "abc1234" }).logger("stock", ctx).warn("Count differs", { itemId: "ply", token: "t" });
    } finally {
      console.warn = original;
    }
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: "warn", version: "abc1234", source: "stock", message: "Count differs", itemId: "ply", token: "[hidden]", workspace: "acme" });
  });

  it("gives up on a slow write instead of holding the request", async () => {
    const failed: unknown[] = [];
    const slow = createLogs({ db: { query: () => new Promise(() => {}), tx: () => new Promise(() => {}) }, timeoutMs: 30, fallback: (e) => failed.push(e) });
    await slow.logger("x", ctx).error("stuck");
    expect(String(failed[0])).toMatch(/timed out/);
  });
});
