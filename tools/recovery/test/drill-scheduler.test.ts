// Spec 465 AC-17 (scheduler family) and AC-20: the synthetic scheduler state captured, drilled, laid out held, its index
// rebuilt and reconciled by the scheduler's own code, and never released; a tick on a copy of the target calls nothing.
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isHeld } from "../../scheduler/src/recovery/hold.ts";
import { rebuildRestoredIndex, reconcile } from "../../scheduler/src/recovery/reconcile.ts";
import { HEAD, PARTY_NAME, TREE_A } from "../../scheduler/test/helpers/synthetic-state.ts";
import { routes, setup } from "../../scheduler/test/helpers/loop-harness.ts";
import { schedulerLayoutCheck } from "../src/drill-checks.ts";
import type { Check } from "../src/drill.ts";
import { writerCheckpoint } from "../src/method-writer-checkpoint.ts";
import { METHODS } from "./capture-helpers.ts";
import { AT, plan, syntheticExport } from "./checkpoint-world.ts";
import { POLICY, captureAt, drill, onBothBackends, removeMachine, worldOn } from "./drill-helpers.ts";
import { hooked } from "./method-helpers.ts";
import { cleanTemp, mainCatalog, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const T = 180_000;
const IDS = ["scheduler-work-state", "scheduler-notification-state", "scheduler-approvals", "scheduler-events", "scheduler-questions", "scheduler-saved-patches", "scheduler-parameters", "scheduler-actions"];

onBothBackends("spec 465 AC-17 and AC-20 scheduler family", (make) => {
  it("is laid out held, its index rebuilt, reconciled and never released; a tick on a copy calls nothing", async () => {
    const b = make();
    const w = worldOn(b.repo);
    const { root, dest } = await syntheticExport();
    writeFileSync(join(root, "events/index.sqlite"), "NOT A DATABASE");
    const methods = { ...METHODS, "writer-checkpoint": writerCheckpoint({ root, export: dest, now: () => AT + 60_000, max_age_s: 3600 }) };
    const p = { ...plan(root, IDS, { "scheduler-events": [join(root, "events/index.sqlite")] }), policy_version: POLICY.version };
    captureAt(w, IDS.map((id) => ({ dataset: id, sources: [] })), "2026-12-25T13:00:00Z", methods, p);
    removeMachine(w);
    rmSync(root, { recursive: true, force: true });
    rmSync(dest, { recursive: true, force: true });

    const catalog = mainCatalog();
    let expected = -1;
    const counts: Check = { name: "manifest-counts", applies: (d) => d.id === "scheduler-events", run: (ctx) => { expected = ctx.dataset.counts.lines ?? -1; return { status: "passed", codes: [] }; } };
    const kept = join(tempDir(), "kept");
    let reportRelease = "";
    const layout = schedulerLayoutCheck({
      catalog, now: () => AT + 120_000,
      after: async (target) => {
        const codes: string[] = [];
        if (!isHeld({ recoveryHold: join(target, "recovery-hold.json") })) codes.push("not-held");
        const idx = rebuildRestoredIndex(target);
        if (idx.events !== expected || expected < 1) codes.push("index-differs");
        const report = await reconcile(target, {
          observed_at: "2026-12-26T00:00:00Z",
          issues: [{ number: 1, open: true, in_progress: true, needs_decision: false, pr: { number: 101, head_sha: HEAD(1), state: "open" } }, { number: 2, open: true, in_progress: true, needs_decision: false, pr: null }],
          sent: [], approvals: { parties: [PARTY_NAME] }, deployment: { console_tree: TREE_A },
        });
        reportRelease = report.release;
        if (report.release !== "held") codes.push("released");
        if (!isHeld({ recoveryHold: join(target, "recovery-hold.json") })) codes.push("not-held");
        cpSync(target, kept, { recursive: true });
        return codes.length === 0 ? { status: "passed", codes: [] } : { status: "failed", codes };
      },
    });

    // AC-20: at every call at which the laid-out target holds a file, it holds the hold.
    const work = join(tempDir(), "work");
    let looked = 0;
    const fs = hooked(() => {
      if (!existsSync(work)) return;
      for (const c of readdirSync(work).filter((n) => n.startsWith("check-"))) {
        const state = join(work, c, "state");
        if (existsSync(state) && readdirSync(state).length > 0) { looked++; expect(existsSync(join(state, "recovery-hold.json"))).toBe(true); }
      }
    });
    const cat = { ...catalog, datasets: catalog.datasets.filter((d) => IDS.includes(d.id)) };
    const full = await drill(b.again(), cat, [counts, layout], { work }, { fs });
    expect(full.outcome).toBe("verified");
    expect(full.datasets.map((d) => d.id)).toEqual(cat.datasets.filter((d) => d.treatment === "protect").map((d) => d.id));
    expect(full.datasets.filter((d) => d.state === "restore-verified").map((d) => d.id)).toContain(IDS[0]);
    expect(full.datasets.some((d) => d.state === "check-failed")).toBe(false);
    expect(reportRelease).toBe("held");
    expect(looked).toBeGreaterThan(3);
    expect(readdirSync(work)).toEqual([]);

    // a sample that selects every dataset runs it again with a fresh check object
    const again = schedulerLayoutCheck({ catalog, now: () => AT + 120_000 });
    const sample = await drill(b.again(), cat, [again], { kind: "sample", sample: { count: IDS.length, seed: "s" } });
    expect(sample.outcome).toBe("verified");
    expect(sample.coverage["restore-verified"]).toBe(1);

    // AC-20: Scheduler.tick() on a copy of the laid-out target calls none of the recording dependencies.
    expect(isHeld({ recoveryHold: join(kept, "recovery-hold.json") })).toBe(true);
    const h = await setup(routes([]));
    h.allowErrors(/recovery hold/);
    cpSync(kept, h.paths.root, { recursive: true, force: true });
    const calls: string[] = [];
    const d = h.deps as unknown as Record<string, unknown>;
    for (const k of ["notifier", "fetchOrigin", "fastForward", "probeHost", "probeHarness", "unitActive", "stopUnit", "scanChildren"]) {
      const v = d[k];
      if (typeof v === "function") d[k] = async (...a: unknown[]) => { calls.push(k); return (v as (...x: unknown[]) => unknown)(...a); };
    }
    h.deps.notifier = { notify: async () => { calls.push("notify"); } };
    const info = await h.s.tick();
    expect(info.errors).toEqual(["recovery hold"]);
    expect(calls).toEqual([]);
    expect(h.gh.calls).toEqual([]);
    expect(h.started).toEqual([]);
    expect(readFileSync(h.paths.recoveryHold, "utf8")).toContain("panelator-recovery-hold");
  }, T);
});
