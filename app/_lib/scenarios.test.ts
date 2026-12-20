import { describe, expect, test } from "vitest";
import { createHandler } from "@erp/core";
import { testDb } from "../../test/db";
import { runCode, runStep, type Send, type Vars } from "./bench";
import { ACTOR_HEADER, contextFor, manifests, wire, WORKSPACE_HEADER } from "./erp";
import { SCENARIOS } from "./scenarios";

// Every scenario on the test bench must pass against the real modules, each in its own workspace.
describe("test bench scenarios", async () => {
  const pool = await testDb(manifests);
  const handler = createHandler({ basePath: "/api/erp", getContext: contextFor, groups: wire(pool).groups });

  for (const scenario of SCENARIOS) {
    test(scenario.module, async () => {
      const workspace = `t-${scenario.module}`;
      const send: Send = async (method, path, body, as) => {
        const headers: Record<string, string> = { [WORKSPACE_HEADER]: workspace };
        if (body !== undefined) headers["content-type"] = "application/json";
        if (as) headers[ACTOR_HEADER] = as;
        const res = await handler(new Request(`http://x/api/erp${path}`, { method, headers, body }));
        const text = await res.text();
        return { status: res.status, data: text ? JSON.parse(text) : null };
      };
      const problems: string[] = [];
      // Twice in the same workspace: people press "Run all again" without starting over.
      for (const round of [1, 2]) {
        const vars: Vars = { run: runCode() };
        for (const [i, step] of scenario.steps.entries()) {
          const r = await runStep(step, vars, send);
          Object.assign(vars, r.saved);
          if (!r.ok) problems.push(`run ${round}, ${i + 1}. ${step.title} (${step.method} ${step.path}) → ${r.status}: ${r.problem}`);
        }
      }
      expect(problems).toEqual([]);
    }, 60_000);
  }
});
