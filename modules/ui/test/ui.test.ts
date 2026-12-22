import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as ui from "@erp/ui";
import { KINDS, PIECES } from "@erp/ui/gallery";

const css = readFileSync(new URL("../src/ui.css", import.meta.url), "utf8");

describe("ui gallery", () => {
  it("lists real exports and classes", () => {
    for (const p of PIECES) {
      for (const name of p.uses ?? []) expect(ui, `${p.key} uses ${name}`).toHaveProperty(name);
      for (const c of p.classes ?? []) expect(css, `${p.key} needs .${c}`).toMatch(new RegExp(`\\.${c}(?![\\w-])`));
    }
  });

  it("has unique keys, every kind, and something to copy", () => {
    expect(new Set(PIECES.map((p) => p.key)).size).toBe(PIECES.length);
    for (const k of KINDS) expect(PIECES.some((p) => p.kind === k.key), k.key).toBe(true);
    for (const p of PIECES) expect(p.code.length, p.key).toBeGreaterThan(5);
  });

  it("colours statuses alike across modules", () => {
    expect(["approved", "paid", "posted", "picked"].map(ui.toneFor)).toEqual(["good", "good", "good", "good"]);
    expect(["pending", "draft", "on_notice"].map(ui.toneFor)).toEqual(["warn", "warn", "warn"]);
    expect(["rejected", "cancelled", "overdue"].map(ui.toneFor)).toEqual(["bad", "bad", "bad"]);
    expect(ui.labelFor("on_notice")).toBe("On notice");
    expect(ui.inr(123456.5)).toBe("₹1,23,456.5");
  });

  it("stops motion for people who ask for less", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
  });
});
