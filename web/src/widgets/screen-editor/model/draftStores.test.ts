import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DraftStores } from "./draftStores";

const p = (id: string, name = "clock", version = "1.0.0") => ({
  id,
  widget: { namespace: "panelator", name, version },
});

describe("DraftStores (spec 378 AC-18)", () => {
  it("keeps a placement's Store across a change of config, size, position and order", () => {
    const d = new DraftStores();
    const first = d.reconcile(0, [p("a"), p("b")]);
    const second = d.reconcile(0, [p("b"), p("a")]);
    expect(second.get("a")).toBe(first.get("a"));
    expect(second.get("b")).toBe(first.get("b"));
    expect(first.get("a")).not.toBe(first.get("b"));
  });

  it("drops the Store of a removed placement, and a later placement of that id starts empty", () => {
    const d = new DraftStores();
    const a = d.reconcile(0, [p("a")]).get("a");
    a?.set("k", new Uint8Array([1]));
    d.reconcile(0, []);
    const again = d.reconcile(0, [p("a")]).get("a");
    expect(again).not.toBe(a);
    expect(again?.entries().size).toBe(0);
  });

  it("drops the Store when the id names another widget: namespace, name or version", () => {
    for (const other of [
      { id: "a", widget: { namespace: "other", name: "clock", version: "1.0.0" } },
      p("a", "text"),
      p("a", "clock", "2.0.0"),
    ]) {
      const d = new DraftStores();
      const a = d.reconcile(0, [p("a")]).get("a");
      expect(d.reconcile(0, [other]).get("a")).not.toBe(a);
    }
  });

  it("drops every Store when another draft is opened or the draft is cleared, and on dropAll", () => {
    const d = new DraftStores();
    const a = d.reconcile(0, [p("a")]).get("a");
    expect(d.reconcile(1, [p("a")]).get("a")).not.toBe(a);
    const b = d.reconcile(1, [p("a")]).get("a");
    d.dropAll();
    expect(d.reconcile(1, [p("a")]).get("a")).not.toBe(b);
  });
});

describe("what keeps the stores (spec 378 AC-18)", () => {
  const src = join(import.meta.dirname, "..", "..", "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const path = join(dir, f);
      return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(f) ? [path] : [];
    });

  it("only usePreview imports the module that keeps them", () => {
    const importers = files(src)
      .filter((f) => !/draftStores(\.test)?\.ts$/.test(f))
      .filter((f) => /from\s+["'][^"']*draftStores["']/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(src.length + 1));
    expect(importers).toEqual(["widgets/screen-editor/model/usePreview.ts"]);
  });

  it("the screen config type has no store member", () => {
    const wire = readFileSync(join(src, "shared", "api", "wire.gen.ts"), "utf8");
    const config = /export interface ScreenConfig \{[^}]*\}/.exec(wire)?.[0] ?? "";
    const placement = /export interface Placement \{[\s\S]*?\n\}/.exec(wire)?.[0] ?? "";
    expect(config).not.toBe("");
    expect(config).not.toMatch(/store/i);
    expect(placement).not.toMatch(/store/i);
  });
});
