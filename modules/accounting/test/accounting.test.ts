import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createAccounting, manifest } from "@erp/accounting";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("accounting", () => {
  let pool: Pool;
  let gl: ReturnType<typeof createAccounting>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    gl = createAccounting({ db: pool });
    await gl.setupChart(ctx);
  });

  const capital = { date: "2026-04-01", narration: "Owner puts in money", lines: [{ account: "bank", debit: 100000 }, { account: "capital", credit: 100000 }], post: true };
  const sale = { date: "2026-04-05", narration: "Cash sale", lines: [{ account: "cash", debit: 11800 }, { account: "sales", credit: 10000 }, { account: "gst_output", credit: 1800 }], post: true };
  const rent = { date: "2026-04-10", narration: "April rent", lines: [{ account: "5200", debit: 20000 }, { account: "bank", credit: 20000 }], post: true };

  it("refuses unbalanced journals and unknown accounts", async () => {
    await rejects(gl.create(ctx, { narration: "x", lines: [{ account: "cash", debit: 10 }, { account: "sales", credit: 9 }] }), /must be equal\. The difference is 1/);
    await rejects(gl.create(ctx, { narration: "x", lines: [{ account: "cash", debit: 10, credit: 10 }, { account: "sales", credit: 0 }] }), /not both/);
    await rejects(gl.create(ctx, { narration: "x", lines: [{ account: "nope", debit: 1 }, { account: "sales", credit: 1 }] }), /no account "nope"/);
    expect((await gl.setupChart(ctx)).length).toBe(21); // running it again adds nothing
  });

  it("drafts, posts and numbers journals; posted ones only reverse", async () => {
    const draft = await gl.create(ctx, { ...capital, post: false });
    expect([draft.number, draft.status, draft.total]).toEqual(["JV-2026-27-0001", "draft", 100000]);
    expect((await gl.trialBalance(ctx, "2026-04-30")).lines).toEqual([]);
    const posted = await gl.post(ctx, draft.id);
    expect(posted.status).toBe("posted");
    await rejects(gl.updateDraft(ctx, draft.id, capital), /only drafts/);
    const back = await gl.reverse(ctx, draft.id, { date: "2026-04-02", reason: "Wrong bank" });
    expect(back.lines[0]).toMatchObject({ credit: 100000, debit: 0 });
    expect((await gl.get(ctx, draft.id)).status).toBe("reversed");
    expect((await gl.trialBalance(ctx, "2026-04-30")).lines.every((l) => l.debit === 0 && l.credit === 0)).toBe(true);
    await rejects(gl.reverse(ctx, draft.id), /can't go from "reversed"/);
  });

  it("builds the ledger, trial balance, profit & loss and balance sheet", async () => {
    for (const j of [capital, sale, rent]) await gl.create(ctx, j);
    const bank = await gl.ledger(ctx, "bank", { from: "2026-04-05", to: "2026-04-30" });
    expect([bank.opening, bank.closing, bank.entries.length]).toEqual([100000, 80000, 1]);
    const tb = await gl.trialBalance(ctx, "2026-04-30");
    expect([tb.debit, tb.credit, tb.balanced]).toEqual([111800, 111800, true]);
    const pl = await gl.profitAndLoss(ctx, { from: "2026-04-01", to: "2026-04-30" });
    expect([pl.totalIncome, pl.totalExpenses, pl.profit]).toEqual([10000, 20000, -10000]);
    const bs = await gl.balanceSheet(ctx, "2026-04-30");
    expect([bs.totalAssets, bs.totalLiabilitiesAndEquity, bs.balanced]).toEqual([91800, 91800, true]);
    expect(bs.equity.find((e) => e.name === "Profit so far")?.amount).toBe(-10000);
  });

  it("keeps closed periods closed", async () => {
    await gl.setLockDate(ctx, { lockDate: "2026-04-30" });
    await rejects(gl.create(ctx, rent), /closed up to 2026-04-30/);
    const draft = await gl.create(ctx, { ...rent, post: false });
    await rejects(gl.post(ctx, draft.id), /closed/);
  });

  it("lets other modules post by key and reverse by source", async () => {
    const poster = gl.poster();
    await pool.query("begin");
    await poster.post(pool, ctx, { ...sale, source: "sales", sourceRef: "INV-0001" });
    await pool.query("commit");
    const undone = await poster.reverseSource(pool, ctx, "sales", "INV-0001", "Cancelled");
    expect(undone.length).toBe(1);
    expect((await gl.trialBalance(ctx)).lines.every((l) => l.debit === 0 && l.credit === 0)).toBe(true);
    expect(await gl.accounts(otherCtx)).toEqual([]);
  });

  it("guards account changes", async () => {
    await gl.create(ctx, rent);
    const rentAcc = (await gl.accounts(ctx)).find((a) => a.code === "5200")!;
    await rejects(gl.saveAccount(ctx, { ...rentAcc, type: "asset" }), /type can't change/);
    await rejects(gl.saveAccount(ctx, { code: "5200", name: "Dup", type: "expense" }), /already exists/);
    expect((await gl.saveAccount(ctx, { code: "5400", name: "Internet", type: "expense" })).code).toBe("5400");
  });
});
