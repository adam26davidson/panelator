import { describe, expect, it } from "vitest";
import { standingWorld } from "./helpers/e2e-routes.ts";
import { appendAdvisoryRow } from "../src/filer/advisory-ledger.ts";

const listings = (w: Awaited<ReturnType<typeof standingWorld>>) => w.mock.calls.filter((c) => c.method === "GET" && c.url.startsWith("/repos/o/r/security-advisories")).length;
const notices = (w: Awaited<ReturnType<typeof standingWorld>>) => w.notifications.filter((n) => n.label === "security-advisories");
async function world() {
  const w = await standingWorld({});
  await appendAdvisoryRow(w.paths, { id: "GHSA-a", ref: "1", title: "T", severity: "high", paths: ["a.ts"], created_at: "2026-12-01T00:00:00Z", state: "new", at: "2026-12-01T00:00:00Z", by: "filer" });
  return w;
}

describe("the tick's advisory step (spec 549 AC-5, AC-8)", () => {
  it("runs no step and lists nothing when the dependency is absent", async () => {
    const w = await world();
    w.setNow(new Date("2026-12-27T10:00:00Z"));
    await w.scheduler.tick();
    expect(listings(w)).toBe(0);
    expect(notices(w)).toEqual([]);
  });

  it("waits for 09:00 UTC, runs once a UTC day, and runs again the next day", async () => {
    const w = await world();
    w.deps.advisoryNotice = { hourUtc: 9 };
    w.setNow(new Date("2026-12-27T08:59:00Z"));
    await w.scheduler.tick();
    expect(listings(w)).toBe(0);
    w.setNow(new Date("2026-12-27T09:05:00Z"));
    await w.scheduler.tick();
    expect(notices(w)).toHaveLength(1);
    expect(notices(w)[0]).toMatchObject({ issue: 0, gate: "security" });
    const after = listings(w);
    expect(after).toBeGreaterThan(0);
    w.setNow(new Date("2026-12-27T15:00:00Z"));
    await w.scheduler.tick();
    expect(listings(w)).toBe(after);
    expect(notices(w)).toHaveLength(1);
    w.setNow(new Date("2026-12-28T09:00:00Z"));
    await w.scheduler.tick();
    expect(notices(w)).toHaveLength(2);
  });

  it("a failing notice does not stop the tick, and runs again on the next one", async () => {
    const w = await world();
    w.deps.advisoryNotice = { hourUtc: 9 };
    const real = w.deps.notifier;
    let fail = true;
    w.deps.notifier = { ...real, notify: async (n, e) => { if (fail && n.label === "security-advisories") throw new Error("boom"); return real.notify(n, e); } };
    w.setNow(new Date("2026-12-27T09:05:00Z"));
    await expect(w.scheduler.tick()).resolves.toBeDefined();
    expect(notices(w)).toEqual([]);
    fail = false;
    w.setNow(new Date("2026-12-27T09:10:00Z"));
    await w.scheduler.tick();
    expect(notices(w)).toHaveLength(1);
  });
});
