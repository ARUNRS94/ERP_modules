import { beforeEach, describe, expect, it } from "vitest";
import { manifest as core, toDb, type Pool } from "@erp/core";
import { createEmployees, manifest } from "@erp/employees";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("employees", () => {
  let pool: Pool;
  let hr: ReturnType<typeof createEmployees>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    hr = createEmployees({ db: pool });
  });

  async function tree() {
    const head = await hr.saveDesignation(ctx, { name: "Ops Head" });
    const site = await hr.saveDesignation(ctx, { name: "Site Manager", reportsTo: head.id });
    const barista = await hr.saveDesignation(ctx, { name: "Barista", reportsTo: site.id });
    return { head, site, barista };
  }

  it("keeps designations as a tree, without loops", async () => {
    const { head, site, barista } = await tree();
    const t = await hr.designationTree(ctx);
    expect(t.map((n) => n.name)).toEqual(["Ops Head"]);
    expect(t[0]!.below[0]!.below[0]!.name).toBe("Barista");
    await rejects(hr.saveDesignation(ctx, { id: head.id, name: "Ops Head", reportsTo: barista.id }), /Barista is below this designation/);
    await rejects(hr.saveDesignation(ctx, { name: "site manager" }), /already exists/);
    expect(site.reportsTo).toBe(head.id);
  });

  it("numbers employees and gives them a manager from the designation above", async () => {
    const { head, site, barista } = await tree();
    const asha = await hr.create(ctx, { name: "Asha", designationId: head.id, joinDate: "2024-04-01" });
    const ravi = await hr.create(ctx, { name: "Ravi", designationId: site.id, email: "ravi@acme.test" });
    const mani = await hr.create(ctx, { name: "Mani", designationId: barista.id });
    expect([asha.code, ravi.code, mani.code]).toEqual(["EMP-0001", "EMP-0002", "EMP-0003"]);
    expect(ravi.managerId).toBe(asha.id);
    expect(mani.managerId).toBe(ravi.id);
    const got = await hr.get(ctx, mani.id);
    expect(got.managers.map((m) => m.name)).toEqual(["Ravi", "Asha"]);
    expect((await hr.orgChart(ctx))[0]!.below[0]!.below[0]!.name).toBe("Mani");
    expect(await hr.list(otherCtx)).toEqual([]);
    await rejects(hr.create(ctx, { name: "Dup", email: "RAVI@acme.test" }), /Ravi already has the email/);
  });

  it("refuses a manager who reports to the employee", async () => {
    const asha = await hr.create(ctx, { name: "Asha" });
    const ravi = await hr.create(ctx, { name: "Ravi", managerId: asha.id });
    await rejects(hr.update(ctx, asha.id, { name: "Asha", managerId: ravi.id }), /Ravi reports to this employee/);
    await rejects(hr.update(ctx, asha.id, { name: "Asha", managerId: asha.id }), /reports to this employee/);
  });

  it("hides PAN and bank details without permission, and keeps them on update", async () => {
    const e = await hr.create(ctx, { name: "Asha", pan: "abcde1234f", bankAccount: "123456789012", ifsc: "HDFC0001234" });
    expect(e.pan).toBe("ABCDE1234F");
    const clerk = { ...ctx, permissions: ["employees.view", "employees.manage"] };
    expect((await hr.list(clerk))[0]).toMatchObject({ pan: "••••234F", bankAccount: "••••9012" });
    await hr.update(clerk, e.id, { name: "Asha K" });
    expect((await hr.get(ctx, e.id))).toMatchObject({ name: "Asha K", pan: "ABCDE1234F", bankAccount: "123456789012" });
    await rejects(hr.create(ctx, { name: "X", pan: "123" }), /10-character PAN/);
    await rejects(hr.create(ctx, { name: "X", ifsc: "HDFC1234" }), /11-character IFSC/);
  });

  it("moves through notice to exit, handing reportees up", async () => {
    const asha = await hr.create(ctx, { name: "Asha", joinDate: "2024-01-01" });
    const ravi = await hr.create(ctx, { name: "Ravi", managerId: asha.id, joinDate: "2024-01-01" });
    const mani = await hr.create(ctx, { name: "Mani", managerId: ravi.id });
    await hr.setStatus(ctx, ravi.id, { status: "on_notice", exitDate: "2026-12-31" });
    await rejects(hr.setStatus(ctx, ravi.id, { status: "exited", exitDate: "2023-01-01" }), /before they joined/);
    const gone = await hr.setStatus(ctx, ravi.id, { status: "exited", exitDate: "2026-12-31" });
    expect(gone).toMatchObject({ status: "exited", exitDate: "2026-12-31" });
    expect((await hr.get(ctx, mani.id)).managerId).toBe(asha.id);
    await rejects(hr.update(ctx, mani.id, { name: "Mani", managerId: ravi.id }), /Ravi has left/);
    const dir = hr.directory();
    expect((await dir.list(toDb(pool), "acme", { activeOn: "2027-01-15" })).map((x) => x.name)).toEqual(["Asha", "Mani"]);
  });
});
