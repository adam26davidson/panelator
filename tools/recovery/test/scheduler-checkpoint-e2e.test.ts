import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isHeld } from "../../scheduler/src/recovery/hold.ts";
import { rebuildRestoredIndex, reconcile } from "../../scheduler/src/recovery/reconcile.ts";
import { HEAD, PARTY_NAME, SECRET_TEXT, TREE_A, snapshotTree } from "../../scheduler/test/helpers/synthetic-state.ts";
import { realCaptureFs } from "../src/capture-fs.ts";
import { capture, restoreSet } from "../src/capture.ts";
import { writerCheckpoint } from "../src/method-writer-checkpoint.ts";
import { layoutSchedulerState } from "../src/restore-layout.ts";
import { METHODS, world } from "./capture-helpers.ts";
import { AT, plan, syntheticExport } from "./checkpoint-world.ts";
import { cleanTemp, mainCatalog, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const IDS = ["scheduler-work-state", "scheduler-notification-state", "scheduler-approvals", "scheduler-events", "scheduler-questions", "scheduler-saved-patches", "scheduler-parameters", "scheduler-actions"];

describe("spec 457 AC-14: end to end, offline", () => {
  it("exports, captures, restores, lays out held, rebuilds the index and reconciles, touching nothing of the source", async () => {
    const w = world();
    let beforeExport: Record<string, string> | null = null;
    const { root, dest } = await syntheticExport((r) => { beforeExport = snapshotTree(r); });
    writeFileSync(join(root, "events/index.sqlite"), "NOT A DATABASE");
    const methods = { ...METHODS, "writer-checkpoint": writerCheckpoint({ root, export: dest, now: () => AT + 60_000, max_age_s: 3600 }) };
    w.repo.init();
    const res = capture({ plan: plan(root, IDS, { "scheduler-events": [join(root, "events/index.sqlite")] }), allow: IDS, staging: w.staging, state: w.state, limits: w.request([]).limits }, { ...w.deps, methods });
    expect(res.outcome).toBe("stored");
    const set = join(tempDir(), "set");
    expect(restoreSet({ fs: realCaptureFs, repository: w.repo }, (res as { point: string }).point!, set)).toEqual({ outcome: "verified" });
    const target = join(tempDir(), "state");
    const laid = layoutSchedulerState({ fs: realCaptureFs, now: () => AT + 120_000 }, { set, catalog: mainCatalog(), target, point: "p-e2e" });
    expect(laid).toMatchObject({ outcome: "held", datasets: IDS.length });
    expect(isHeld({ recoveryHold: join(target, "recovery-hold.json") })).toBe(true);
    expect(rebuildRestoredIndex(target)).toEqual({ files: 2, events: 5, skipped: 0 });
    const report = await reconcile(target, {
      observed_at: "2026-12-26T00:00:00Z",
      issues: [{ number: 1, open: true, in_progress: true, needs_decision: false, pr: { number: 101, head_sha: HEAD(1), state: "open" } }, { number: 2, open: true, in_progress: true, needs_decision: false, pr: null }],
      sent: [], approvals: { parties: [PARTY_NAME] }, deployment: { console_tree: TREE_A },
    });
    expect(report.release).toBe("held");
    expect(report.checkpoint).toEqual({ generation: "gen-one", at: "2026-12-25T12:00:00Z" });
    expect(report.items.filter((i) => i.kind === "log").every((i) => i.finding === "at-checkpoint")).toBe(true);
    expect(JSON.stringify(report)).not.toContain(SECRET_TEXT);
    expect(isHeld({ recoveryHold: join(target, "recovery-hold.json") })).toBe(true);
    // the synthetic state root is as it was before the export (apart from the test's own index file).
    const after = snapshotTree(root) as Record<string, unknown>;
    delete after["events/index.sqlite"];
    expect(after).toEqual(beforeExport);
  }, 60_000);
});
