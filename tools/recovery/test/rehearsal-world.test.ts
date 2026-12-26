// Spec 483 AC-11 to AC-15: the rehearsal on a synthetic laptop, on both backends.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HOLD_EXIT_CODE, holdExit } from "../../scheduler/src/recovery/hold.ts";
import { runRehearsal, type RehearsalRecord } from "../src/rehearsal.ts";
import { RUNBOOK } from "../src/runbook-steps.ts";
import { generateDummyKey, keyFileOf } from "./dummy-keys.ts";
import { stepClock } from "./drill-helpers.ts";
import { cleanTemp, mainRegister, tempDir } from "./helpers.ts";
import { ALL, DRILL_START, buildWorld, onBackends, rehearsalOf, repoFiles, type RBackend, type World } from "./rehearsal-world.ts";

afterEach(cleanTemp);
const T = 240_000;
const statement = (key: boolean) => ({ evidence: "synthetic", holdings: { "backup-repository-key": key ? 2 : 0, "account-access": 2, "rig-network-settings": 1 } });
const tree = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : []);

async function go(world: World, o: { key: string | null; held_key?: boolean; before_layout?: (s: string) => void }) {
  const r = rehearsalOf(world, o);
  const clock = stepClock(DRILL_START, 1000);
  const res = await runRehearsal({
    runbook: RUNBOOK, catalog: world.catalog, register: mainRegister(), statement: statement(o.held_key ?? o.key !== null), rto_s: 14400, at: "2026-12-25T14:00:00Z",
    actions: r.actions, rollbacks: r.rollbacks, clock: clock.now,
  });
  if (!res.ok) throw new Error(res.code);
  return { r, rec: res.record as RehearsalRecord, readings: clock.readings() };
}
const stage = (rec: RehearsalRecord, id: string) => rec.stages.find((s) => s.id === id)!;

onBackends("spec 483 AC-11 to AC-15", (make: () => RBackend) => {
  it("AC-11: a whole recovery on the replacement host, completed held", async () => {
    const b = make();
    const world = await buildWorld(b);
    for (const d of world.gone) expect(existsSync(d)).toBe(false);
    const { r, rec } = await go(world, { key: b.key });
    expect(rec.stages.filter((s) => s.id !== "release").map((s) => s.outcome)).toEqual(Array(9).fill("passed"));
    expect(stage(rec, "release").outcome).toBe("operator-only");
    expect(rec.outcome).toBe("completed-held");
    expect(rec.point).toBe("latest");
    expect(r.drill!.kind).toBe("full");
    expect(rec.loss).toEqual(r.drill!.loss.map((l) => ({ priority: l.priority, window_s: l.window_s, rpo_s: l.rpo_s, met: l.met })));
    expect(rec.loss.length).toBeGreaterThan(0);
    expect(r.clone.map((x) => `${x.object} ${x.name}`).join("\n")).toBe(world.sourceRefs);
    const state = join(r.repl, "state");
    expect(existsSync(join(state, "recovery-hold.json"))).toBe(true);
    expect(holdExit({ recoveryHold: join(state, "recovery-hold.json") })?.code).toBe(HOLD_EXIT_CODE);
    expect(r.laid!.rebuilt).toBeGreaterThan(0);
    expect(r.report).toMatchObject({ release: "held" });
    expect(r.report!.held).toBeGreaterThan(0);
    expect(rec.held).toEqual({ hold: true, items: r.report!.held });
    const gaps = rec.gaps.map((g) => g.code);
    expect(gaps).toEqual(expect.arrayContaining(["external-truth-unavailable", "operator-release-pending", "reissue-pending"]));
    expect(gaps).not.toContain("stage-stopped");
    expect(rec.stages.reduce((n, s) => n + s.elapsed_s, 0)).toBe(rec.timing.total_s);
    expect(rec.stages.filter((s) => s.id !== "release").every((s) => s.elapsed_s === 1)).toBe(true);
    expect(rec.timing).toMatchObject({ total_s: 9, met: true });
    expect(rec.coverage!["planned-not-in-point"]).toBe(0);
    expect(rec.coverage!["restored-verified"]).toBe(ALL.length);
    expect(existsSync(join(state, "recovery-hold.json"))).toBe(true);
    expect(tree(r.repl).filter((n) => !/^(set|clone|state)(\/|$)/.test(n))).toEqual([]);
    for (const d of world.gone) expect(existsSync(d)).toBe(false);
  }, T);

  it("AC-12: no holding of the key stops at recover-access and leaves everything as it was", async () => {
    const b = make();
    const world = await buildWorld(b);
    const before = repoFiles(b.repo.location);
    const { r, rec } = await go(world, { key: null });
    expect(rec.stopped_at).toBe("recover-access");
    expect(stage(rec, "recover-access").codes).toEqual(["key-missing"]);
    expect(rec.stages.slice(2, 9).every((s) => s.outcome === "not-reached")).toBe(true);
    expect(tree(r.repl)).toEqual([]);
    expect(repoFiles(b.repo.location)).toEqual(before);
    expect(rec.holdings.find((h) => h.class === "backup-repository-key")!.state).toBe("missing");
    expect(rec.gaps.map((g) => g.code)).toEqual(expect.arrayContaining(["key-missing", "stage-stopped"]));
  }, T);

  it("AC-12: a holding of another key stops at open-repository with wrong-key", async () => {
    const b = make();
    const world = await buildWorld(b);
    const before = repoFiles(b.repo.location);
    const { r, rec } = await go(world, { key: generateDummyKey() });
    expect(rec.stopped_at).toBe("open-repository");
    expect(stage(rec, "open-repository").codes).toEqual(["wrong-key"]);
    expect(stage(rec, "restore-set").outcome).toBe("not-reached");
    expect(tree(r.repl)).toEqual([]);
    expect(repoFiles(b.repo.location)).toEqual(before);
  }, T);

  it("AC-13: a damaged latest point falls back to the older one", async () => {
    const b = make();
    const world = await buildWorld(b);
    b.damageSinceMark();
    const { rec } = await go(world, { key: b.key });
    expect(rec.outcome).toBe("completed-held");
    expect(rec.point).toBe("older");
    expect(rec.gaps.map((g) => g.code)).toContain("point-fallback");
    expect(Math.min(...rec.loss.map((l) => l.window_s))).toBeGreaterThanOrEqual(5400 - 1);
  }, T);

  it("AC-14: a layout target that is not empty stops there and rolls back in reverse", async () => {
    const b = make();
    const world = await buildWorld(b);
    const before = repoFiles(b.repo.location);
    const { r, rec } = await go(world, { key: b.key, before_layout: (s) => { mkdirSync(s, { recursive: true }); writeFileSync(join(s, "kept.txt"), "kept\n"); } });
    expect(rec.stopped_at).toBe("layout-scheduler");
    expect(r.log.filter((l) => l.startsWith("back "))).toEqual(["back layout-scheduler", "back restore-source", "back restore-set", "back open-repository", "back recover-access", "back prepare-host"]);
    expect(rec.stages.slice(0, 6).every((s) => s.rolled_back)).toBe(true);
    expect(tree(r.repl)).toEqual(["state", "state/kept.txt"]);
    expect(repoFiles(b.repo.location)).toEqual(before);
    expect(readFileSync(keyFileOf(r.holding), "utf8")).toBe(b.key);
  }, T);

  it("AC-15: a capture that leaves one dataset out is counted as planned, not in the point", async () => {
    const b = make();
    const world = await buildWorld(b, { left_out: ["hil-last-good"] });
    const { rec } = await go(world, { key: b.key });
    expect(rec.outcome).toBe("completed-held");
    expect(rec.coverage!["planned-not-in-point"]).toBe(1);
    expect(rec.gaps.find((g) => g.code === "planned-not-in-point")!.count).toBe(1);
    expect(rec.coverage!["out-of-scope"]).toBe(2);
    expect(rec.coverage!["rebuilt"]).toBeGreaterThan(0);
    expect(rec.gaps.find((g) => g.code === "out-of-scope")!.count).toBe(2);
  }, T);
});

describe("spec 483 AC-16: the tests of this spec", () => {
  it("import no network module and call no fetch", () => {
    const here = new URL(".", import.meta.url).pathname;
    const files = readdirSync(here).filter((f) => /^(runbook|rehearsal)-.*\.ts$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const f of files) {
      const t = readFileSync(join(here, f), "utf8");
      expect(/(?:from|import)\s+["']node:(net|tls|dgram|http|https|http2)["']/.test(t), f).toBe(false);
      expect(t.includes(["fet", "ch("].join("")), f).toBe(false);
    }
    const w = readFileSync(join(here, "rehearsal-world.ts"), "utf8");
    expect(w.match(/exportHosting\(/g)).toHaveLength(1);
  });
});
