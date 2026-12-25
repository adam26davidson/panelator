import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isHeld, readHold } from "../../scheduler/src/recovery/hold.ts";
import { realCaptureFs, type CaptureFs } from "../src/capture-fs.ts";
import { capture, restoreSet } from "../src/capture.ts";
import { writerCheckpoint } from "../src/method-writer-checkpoint.ts";
import { layoutSchedulerState } from "../src/restore-layout.ts";
import { METHODS, world } from "./capture-helpers.ts";
import { AT, plan, syntheticExport } from "./checkpoint-world.ts";
import { cleanTemp, mainCatalog, tempDir } from "./helpers.ts";
import { hooked } from "./method-helpers.ts";

afterEach(cleanTemp);
const IDS = ["scheduler-work-state", "scheduler-notification-state", "scheduler-approvals", "scheduler-events", "scheduler-questions", "scheduler-saved-patches", "scheduler-parameters", "scheduler-actions"];
const NOW = Date.parse("2026-12-26T00:00:00Z");

/** A captured and restored set of the synthetic state, as `restoreSet` verified it. */
async function restored(ids = IDS) {
  const w = world();
  const { root, dest } = await syntheticExport();
  writeFileSync(join(root, "events/index.sqlite"), "NOT A DATABASE");
  const methods = { ...METHODS, "writer-checkpoint": writerCheckpoint({ root, export: dest, now: () => AT + 60_000, max_age_s: 3600 }) };
  w.repo.init();
  const res = capture({ plan: plan(root, ids, { "scheduler-events": [join(root, "events/index.sqlite")] }), allow: ids, staging: w.staging, state: w.state, limits: w.request([]).limits }, { ...w.deps, methods });
  if (res.outcome !== "stored") throw new Error(`capture: ${JSON.stringify(res)}`);
  const set = join(tempDir(), "set");
  expect(restoreSet({ fs: realCaptureFs, repository: w.repo }, res.point!, set)).toEqual({ outcome: "verified" });
  return { w, root, set, point: res.point!, catalog: mainCatalog() };
}
const lay = (set: string, catalog: ReturnType<typeof mainCatalog>, target: string, fs: CaptureFs = realCaptureFs, point = "pt1") => layoutSchedulerState({ fs, now: () => NOW }, { set, catalog, target, point });
const files = (d: string): string[] => (readdirSync(d, { recursive: true, withFileTypes: true }) as Array<{ isFile(): boolean; parentPath: string; name: string }>).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(d.length + 1)).sort();

describe("spec 457 AC-10: the layout", () => {
  it("lays the set out held, and restores logs, patches, files and directories", async () => {
    const { root, set, catalog } = await restored();
    const target = join(tempDir(), "state");
    const res = lay(set, catalog, target);
    expect(res).toMatchObject({ outcome: "held", datasets: IDS.length, skipped_datasets: 0 });
    expect(JSON.stringify(res)).not.toContain(target);
    expect(JSON.stringify(res)).not.toContain(set);
    expect(isHeld({ recoveryHold: join(target, "recovery-hold.json") })).toBe(true);
    const hold = readHold({ recoveryHold: join(target, "recovery-hold.json") })!;
    expect(hold).toMatchObject({ since: "2026-12-26T00:00:00Z", point: "pt1", generation: "gen-one", checkpoint_at: "2026-12-25T12:00:00Z" });
    expect(hold.positions.map((p) => p.path)).toContain("questions/log.jsonl");
    expect(Object.keys(JSON.parse(readFileSync(join(target, "recovery-hold.json"), "utf8")))).toEqual(["format", "version", "since", "point", "generation", "checkpoint_at", "positions"]);
    expect(existsSync(join(target, "events/index.sqlite"))).toBe(false);
    for (const f of ["patches/issue-1.patch", "questions/log.jsonl", "escalations/1.json", "parameters.json", "parameters/history.jsonl", "events/2026-12.jsonl", "claims/1.json", "telegram/outbox.json", "console/deploy.json"]) expect(readFileSync(join(target, f)), f).toEqual(readFileSync(join(root, f)));
    expect(files(target).some((f) => f.endsWith("checkpoint.json"))).toBe(false);
  });

  it("refuses with nothing written", async () => {
    const { set, catalog } = await restored();
    const out = tempDir();
    const full = join(out, "full"); mkdirSync(full); writeFileSync(join(full, "x"), "x");
    const real = join(out, "real"); mkdirSync(real); symlinkSync(real, join(out, "link"));
    for (const t of [full, join(out, "link"), join(set, "inside"), join(set, ".."), "relative"]) expect(lay(set, catalog, t), t).toEqual({ outcome: "refused", code: "target-invalid" });
    expect(lay(set, { ...catalog, version: 99 } as unknown as typeof catalog, join(out, "a"))).toEqual({ outcome: "refused", code: "catalog-mismatch" });
    expect(lay(join(out, "none"), catalog, join(out, "a"))).toEqual({ outcome: "refused", code: "catalog-mismatch" });
    appendFileSync(join(set, "data/scheduler-approvals/checkpoint.json"), " ");
    expect(lay(set, catalog, join(out, "a"))).toEqual({ outcome: "refused", code: "generation-mismatch" });
    writeFileSync(join(set, "data/scheduler-approvals/checkpoint.json"), "{");
    expect(lay(set, catalog, join(out, "a"))).toEqual({ outcome: "refused", code: "generation-mismatch" });
    expect(existsSync(join(out, "a"))).toBe(false);
    expect(readdirSync(real)).toEqual([]);
    expect(readdirSync(set).includes("inside")).toBe(false);
  });

  it("a set without a writer-checkpoint dataset gives a hold without a generation", async () => {
    const { set, catalog } = await restored(["scheduler-saved-patches", "scheduler-questions"]);
    const target = join(tempDir(), "state");
    expect(lay(set, catalog, target)).toMatchObject({ outcome: "held", datasets: 2 });
    expect(readHold({ recoveryHold: join(target, "recovery-hold.json") })).toMatchObject({ generation: null, checkpoint_at: null, positions: [] });
  });

  it("writes the hold first: an interruption after it leaves a held target", async () => {
    const { set, catalog } = await restored();
    const target = join(tempDir(), "state");
    let seen = false, after = false;
    const fs = hooked((name, args) => {
      if (after) throw new Error("interrupted");
      if (name === "createExclusive" && String(args[0]).endsWith("recovery-hold.json")) seen = true;
      if (name === "close" && seen) after = true;
    });
    expect(() => lay(set, catalog, target, fs)).toThrow("interrupted");
    expect(isHeld({ recoveryHold: join(target, "recovery-hold.json") })).toBe(true);
    expect(files(target)).toEqual(["recovery-hold.json"]);
  });

  it("counts datasets of other roots as skipped", async () => {
    const { set, catalog } = await restored();
    const c = JSON.parse(JSON.stringify(catalog));
    c.datasets.find((d: { id: string }) => d.id === "scheduler-saved-patches").match[0].root = "other-root";
    const target = join(tempDir(), "state");
    expect(lay(set, c, target)).toMatchObject({ outcome: "held", skipped_datasets: 1, datasets: IDS.length - 1 });
    expect(existsSync(join(target, "patches"))).toBe(false);
  });

  it("a tampered staged file gives invalid and leaves the hold and what was written", async () => {
    const { set, catalog } = await restored();
    const patch = join(set, "data/scheduler-saved-patches/0/issue-1.patch");
    writeFileSync(patch, readFileSync(patch, "utf8").replace("saved", "sXved"));
    const target = join(tempDir(), "state");
    const res = lay(set, catalog, target);
    expect(res).toMatchObject({ outcome: "invalid", code: "digest" });
    expect(JSON.stringify(res)).not.toContain(target);
    expect(isHeld({ recoveryHold: join(target, "recovery-hold.json") })).toBe(true);
    expect(existsSync(join(target, "patches/issue-1.patch"))).toBe(false);
  });
});
