import { beforeEach, describe, expect, it } from "vitest";
import { listAudit, manifest as core, toDb, type Pool } from "@erp/core";
import { COMMON_SETTINGS, createSettings, manifest, type SettingDef } from "@erp/settings";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

describe("settings", () => {
  let pool: Pool;
  let settings: ReturnType<typeof createSettings>;

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    settings = createSettings({ db: pool });
  });

  it("checks the app's own definitions", () => {
    const bad: SettingDef = { key: "x", label: "X", group: "G", scope: "workspace", type: "number", min: 5, default: 1 };
    expect(() => createSettings({ db: pool, definitions: [bad] })).toThrow(/default for "x"/);
    expect(() => createSettings({ db: pool, definitions: [COMMON_SETTINGS[0]!, COMMON_SETTINGS[0]!] })).toThrow(/Two settings/);
  });

  it("starts with the defaults", async () => {
    const v = await settings.values(ctx);
    expect(v["company.state"]).toBe("Tamil Nadu");
    expect(v["money.yearStarts"]).toBe("4");
    expect(v["person.pageSize"]).toBe(25);
    const list = await settings.list(ctx);
    expect(list.company.every((s) => !s.changed)).toBe(true);
    expect(list.mine.map((s) => s.key)).toEqual(["person.theme", "person.pageSize", "person.emailMe"]);
  });

  it("validates each value by its type", async () => {
    await rejects(settings.set(ctx, { "company.gstin": "33AAB" }), /15-character GSTIN/);
    await rejects(settings.set(ctx, { "money.currency": "XYZ" }), /choose one of/);
    await rejects(settings.set(ctx, { "locale.timeZone": "Mars/Base" }), /time zone such as/);
    await rejects(settings.set(ctx, { "company.email": "not-an-email" }), /valid email/);
    await rejects(settings.setMine(ctx, { "person.pageSize": 5 }), /10 or more/);
    await rejects(settings.setMine(ctx, { "person.pageSize": 12.5 }), /whole number/);
    await rejects(settings.set(ctx, { "nope.key": 1 }), /no setting called nope.key/);
    await rejects(settings.set(ctx, { "person.theme": "dark" }), /personal setting/);
    await rejects(settings.setMine(ctx, { "company.name": "X" }), /company setting/);
    await rejects(settings.set(ctx, {}), /Choose a setting/);
  });

  it("saves company settings per workspace, audited with what changed", async () => {
    const r = await settings.set(ctx, { "company.name": "Acme Interiors", "company.gstin": "33AABCM1234F1Z5", "company.state": "Tamil Nadu" });
    expect(r.changed).toEqual(["company.name", "company.gstin"]);
    expect(r.settings.find((s) => s.key === "company.name")).toMatchObject({ value: "Acme Interiors", changed: true, updatedBy: ctx.actor });
    expect(await settings.get(ctx, "company.name")).toBe("Acme Interiors");
    expect(await settings.get(otherCtx, "company.name")).toBe("");
    const [event] = await listAudit(toDb(pool), ctx, { module: "settings" });
    expect(event!.details).toEqual({ changes: { "company.name": { from: "", to: "Acme Interiors" }, "company.gstin": { from: "", to: "33AABCM1234F1Z5" } } });
  });

  it("stores nothing for a value set back to its default", async () => {
    await settings.set(ctx, { "money.currency": "USD" });
    await settings.reset(ctx, "money.currency");
    const { rows } = await pool.query("select count(*)::int as n from set_values");
    expect(rows[0].n).toBe(0);
    await rejects(settings.reset(ctx, "person.theme"), /not found/);
  });

  it("keeps each person's own settings apart", async () => {
    await settings.setMine(ctx, { "person.theme": "dark", "person.pageSize": 50 });
    const ravi = { ...ctx, actor: "ravi@acme.test" };
    expect(await settings.get(ravi, "person.theme")).toBe("system");
    expect(await settings.get(ctx, "person.theme")).toBe("dark");
    expect((await settings.values(ctx))["person.pageSize"]).toBe(50);
    await rejects(settings.setMine({ ...ctx, actor: null }, { "person.theme": "dark" }), /Sign in/);
    // Personal changes aren't company business, so they aren't audited.
    expect(await listAudit(toDb(pool), ctx, { module: "settings" })).toEqual([]);
  });
});
