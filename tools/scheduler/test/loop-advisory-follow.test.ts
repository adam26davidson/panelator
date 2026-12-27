import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { standingWorld } from "./helpers/e2e-routes.ts";
import { appendAdvisoryRow } from "../src/filer/advisory-ledger.ts";
import { PUBLISH_CAPABILITY_MARKER, PUBLISH_CAPABILITY_TITLE } from "../src/filer/input.ts";
import { listClaims } from "../src/state/claims.ts";
import { listPaused, writePaused } from "../src/state/paused.ts";
import type { Question } from "../src/types.ts";
import { routes, setup, comment, pausedState, record, waiting, firstStep, settled, BOT_LOGIN, ME } from "./helpers/loop-harness.ts";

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

describe("a capability answer on a capability issue (spec 555 AC-10)", () => {
  const capQ: Question = { kind: "capability", question: "Grant the permission?", options: [{ label: "grant", cost: "two minutes" }], recommendation: "grant" };
  async function answered(title: string, body: string) {
    const rs = routes([{ ...waiting(), title, body }], {}, { 7: [comment(500, BOT_LOGIN, "2026-10-12T08:00:00Z", "q"), comment(501, ME, "2026-10-12T09:00:00Z", "Granted.")] });
    rs.push({ method: "PATCH", path: /^\/repos\/o\/r\/issues\/7$/, reply: () => ({ body: {} }) });
    const { s, gh, paths } = await setup(rs, 1, firstStep);
    await writePaused(paths, record({ question: capQ, asking_stage: "spec", state: { ...pausedState(), askingStage: "spec", question: capQ } }));
    const t = await s.tick();
    await settled(s);
    const comments = gh.calls.filter((c) => c.method === "POST" && c.url === "/repos/o/r/issues/7/comments").map((c) => String((c.body as { body: string }).body));
    const closed = gh.calls.filter((c) => c.method === "PATCH" && c.url === "/repos/o/r/issues/7");
    return { t, comments, closed, claims: await listClaims(paths), paused: await listPaused(paths) };
  }
  it("closes the publication capability issue with its own comment and the closed marker", async () => {
    const r = await answered(PUBLISH_CAPABILITY_TITLE, `Capability needed\n\n${PUBLISH_CAPABILITY_MARKER}`);
    expect(r.t.claimed).toEqual([]);
    expect(r.claims).toEqual([]);
    expect(r.paused).toEqual([]);
    expect(r.closed).toHaveLength(1);
    expect(r.comments).toHaveLength(1);
    expect(r.comments[0]).toContain("publishes the advisories that wait for it at its next follow run");
    expect(r.comments[0]).toContain("<!-- panelator-capability-closed -->");
  });
  it("keeps the filer's own comment on the filer's capability issue", async () => {
    const r = await answered("The GitHub App cannot create draft security advisories", "Capability needed\n\n<!-- panelator-capability:security-advisories -->");
    expect(r.closed).toHaveLength(1);
    expect(r.comments).toHaveLength(1);
    expect(r.comments[0]).toContain("retries the held security findings now");
    expect(r.comments[0]).not.toContain("publishes the advisories");
  });
});
