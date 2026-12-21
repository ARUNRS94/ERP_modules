import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, type Pool } from "@erp/core";
import { createEmployees, manifest as employeesManifest } from "@erp/employees";
import { createAccounting, manifest as accountingManifest } from "@erp/accounting";
import { computePay, createPayroll, manifest } from "@erp/payroll";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("payroll", () => {
  let pool: Pool;
  let py: ReturnType<typeof createPayroll>;
  let gl: ReturnType<typeof createAccounting>;
  let asha: string;
  let ravi: string;
  let cl: string;
  let lop: string;

  beforeEach(async () => {
    pool = await testDb([core, employeesManifest, accountingManifest, manifest]);
    const hr = createEmployees({ db: pool });
    gl = createAccounting({ db: pool });
    await gl.setupChart(ctx);
    py = createPayroll({ db: pool, people: hr.directory(), poster: gl.poster() });
    asha = (await hr.create(ctx, { name: "Asha", joinDate: "2024-01-01" })).id;
    ravi = (await hr.create(ctx, { name: "Ravi", joinDate: "2026-04-01", email: "ravi@acme.test" })).id;
    await hr.create(ctx, { name: "Mani", joinDate: "2026-01-01" }); // no salary structure
    await py.saveStructure(ctx, { employeeId: asha, basic: 40000, hra: 16000, special: 10000, ptState: "KA", tds: 3000 });
    await py.saveStructure(ctx, { employeeId: ravi, basic: 15000, hra: 6000, ptState: "KA" });
    cl = (await py.saveLeaveType(ctx, { code: "cl", name: "Casual leave", daysPerYear: 12 })).id;
    lop = (await py.saveLeaveType(ctx, { code: "LOP", name: "Unpaid leave", daysPerYear: 0, paid: false })).id;
  });

  it("works out PF, ESI, PT and TDS", () => {
    const small = computePay({ basic: 15000, hra: 6000, special: 0, pf: true, esi: true, ptState: "KA", tds: 0 }, 28, 30, false);
    expect([small.gross, small.deductions.pf, small.deductions.esi, small.deductions.professionalTax, small.net, small.employer.esi]).toEqual([19600, 1680, 147, 0, 17773, 637]);
    const big = computePay({ basic: 40000, hra: 16000, special: 10000, pf: true, esi: true, ptState: "KA", tds: 3000 }, 28, 28, true);
    expect([big.gross, big.deductions.pf, big.deductions.esi, big.deductions.professionalTax, big.net]).toEqual([66000, 1800, 0, 300, 60900]);
  });

  it("tracks leave balances and refuses overlaps and overdrawing", async () => {
    const l = await py.requestLeave(ctx, { employeeId: ravi, leaveTypeId: cl, fromDate: "2026-04-06", toDate: "2026-04-08" });
    expect(l.days).toBe(3);
    await rejects(py.requestLeave(ctx, { employeeId: ravi, leaveTypeId: cl, fromDate: "2026-04-08", toDate: "2026-04-08", halfDay: true }), /already has leave/);
    await rejects(py.requestLeave(ctx, { employeeId: ravi, leaveTypeId: cl, fromDate: "2026-05-01", toDate: "2026-05-10" }), /has 9 CL left/);
    await rejects(py.setLeaveStatus({ ...ctx, actor: "ravi@acme.test" }, l.id, "approved"), /your own leave/);
    await py.setLeaveStatus(ctx, l.id, "approved");
    const b = (await py.balances(ctx, ravi, "2026-06-01")).find((x) => x.code === "CL")!;
    expect([b.used, b.left, b.year]).toEqual([3, 9, "2026-27"]);
  });

  it("runs a month with loss of pay, posts the journal and closes the month", async () => {
    await py.markAttendance(ctx, { marks: [{ employeeId: ravi, date: "2026-04-14", mark: "absent" }] });
    const unpaid = await py.requestLeave(ctx, { employeeId: ravi, leaveTypeId: lop, fromDate: "2026-04-20", toDate: "2026-04-20" });
    await py.setLeaveStatus(ctx, unpaid.id, "approved");
    const run = await py.createRun(ctx, { month: "2026-04" });
    expect([run.employees, run.gross, run.net, run.employerCost]).toEqual([2, 85600, 78773, 4117]);
    expect(run.skipped).toEqual([{ code: "EMP-0003", name: "Mani", reason: "No salary structure" }]);
    const full = await py.run(ctx, run.id);
    expect(full.payslips.find((s) => s.name === "Ravi")).toMatchObject({ paidDays: 28, lopDays: 2, net: 17773 });
    await rejects(py.createRun(ctx, { month: "2026-04" }), /already a salary run/);
    await py.setRunStatus(ctx, run.id, "approved");
    const tb = await gl.trialBalance(ctx, "2026-04-30");
    expect([tb.debit, tb.balanced]).toEqual([89717, true]);
    await rejects(py.markAttendance(ctx, { marks: [{ employeeId: ravi, date: "2026-04-15", mark: "absent" }] }), /already approved/);
    await rejects(py.recalculate(ctx, run.id), /send it back to draft/);
    expect((await py.setRunStatus(ctx, run.id, "paid", { paidOn: "2026-05-01" })).paidOn).toBe("2026-05-01");
    await rejects(py.deleteRun(ctx, run.id), /stays on record/);
  });

  it("pays joiners from their join date and keeps workspaces apart", async () => {
    const run = await py.createRun(ctx, { month: "2026-03" });
    expect(run.employees).toBe(1); // Ravi joined in April
    expect(await py.runs(otherCtx)).toEqual([]);
    await rejects(py.run(otherCtx, run.id), /not found/i);
  });
});
