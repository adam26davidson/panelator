import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { standingWorld } from "./helpers/e2e-routes.ts";
import { appendAdvisoryRow } from "../src/filer/advisory-ledger.ts";

async function world() {
  const w = await standingWorld({});
  await appendAdvisoryRow(w.paths, { id: "GHSA-a", ref: "1", title: "T", severity: "high", paths: ["a.ts"], created_at: "2026-12-01T00:00:00Z", state: "public", at: "2026-12-01T00:00:00Z", by: "disclosure-check", issue: 5 });
  return w;
}
const deps = { startCommit: null, isAncestor: async () => false, consoleCommit: async () => null };
const targetReports = (w: Awaited<ReturnType<typeof world>>) => w.notifications.filter((n) => n.label === "security-target-missed");

describe("the tick's advisory follow step (spec 555 AC-9)", () => {
  it("runs no step when the dependency is absent", async () => {
    const w = await world();
    w.setNow(new Date("2026-12-27T10:00:00Z"));
    await w.scheduler.tick();
    await expect(readFile(w.paths.advisoryFollow, "utf8")).rejects.toThrow();
    expect(targetReports(w)).toEqual([]);
  });

  it("runs the step when supplied, and a failing read does not stop the tick", async () => {
    const w = await world();
    w.deps.advisoryFollow = deps;
    w.setNow(new Date("2026-12-27T10:00:00Z"));
    await expect(w.scheduler.tick()).resolves.toBeDefined();
    expect(JSON.parse(await readFile(w.paths.advisoryFollow, "utf8")).followed_at).toBe("2026-12-27T10:00:00.000Z");
  });

  it("a throwing notifier does not stop the tick", async () => {
    const w = await world();
    w.deps.advisoryFollow = deps;
    const real = w.deps.notifier;
    w.deps.notifier = { ...real, notify: async (n, e) => { if (n.label === "security-target-missed") throw new Error("boom"); return real.notify(n, e); } };
    w.setNow(new Date("2026-12-27T10:00:00Z"));
    await expect(w.scheduler.tick()).resolves.toBeDefined();
    expect(targetReports(w)).toEqual([]);
  });
});
