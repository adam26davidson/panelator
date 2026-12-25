import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { holdExit, isHeld, readHold } from "../src/recovery/hold.ts";
import { statePaths } from "../src/state/paths.ts";
import { routes, setup } from "./helpers/loop-harness.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "panelator-test-hold-"));
const GOOD = { format: "panelator-recovery-hold", version: 1, since: "2026-12-25T10:00:00Z", point: "p1", generation: "g1", checkpoint_at: "2026-12-25T09:00:00Z", positions: [{ path: "questions/log.jsonl", bytes: 12 }] };

function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { out[relative(root, p) + "/"] = ""; walk(p); }
      else out[relative(root, p)] = `${statSync(p).size}:${readFileSync(p).toString("hex")}`;
    }
  };
  walk(root);
  return out;
}

describe("spec 457 AC-9: the hold", () => {
  it("isHeld: absent is false; any entry holds", () => {
    const root = tmp();
    const paths = statePaths(root);
    expect(isHeld(paths)).toBe(false);
    writeFileSync(paths.recoveryHold, "");
    expect(isHeld(paths)).toBe(true);
    writeFileSync(paths.recoveryHold, "{not json");
    expect(isHeld(paths)).toBe(true);
    const r2 = tmp(), p2 = statePaths(r2);
    symlinkSync(join(r2, "nowhere"), p2.recoveryHold);
    expect(isHeld(p2)).toBe(true);
    const r3 = tmp(), p3 = statePaths(r3);
    mkdirSync(p3.recoveryHold);
    expect(isHeld(p3)).toBe(true);
  });

  it("isHeld throws on an error other than absence, and holdExit counts it as a hold", () => {
    const file = join(tmp(), "afile");
    writeFileSync(file, "x");
    const paths = statePaths(file);
    expect(() => isHeld(paths)).toThrow();
    expect(holdExit(paths)).not.toBeNull();
  });

  it("holdExit: null without a hold, else a code other than 0 and 75 and a line naming the file", () => {
    const root = tmp();
    const paths = statePaths(root);
    expect(holdExit(paths)).toBeNull();
    writeFileSync(paths.recoveryHold, JSON.stringify(GOOD));
    const x = holdExit(paths)!;
    expect(x.code).not.toBe(0);
    expect(x.code).not.toBe(75);
    expect(x.line).toContain(paths.recoveryHold);
    expect(x.line).toContain("operator removes");
    expect(x.line).not.toContain("\n");
  });

  it("readHold: a valid document, the no-checkpoint form, and refused forms", () => {
    const root = tmp();
    const paths = statePaths(root);
    expect(readHold(paths)).toBeNull();
    writeFileSync(paths.recoveryHold, JSON.stringify(GOOD));
    expect(readHold(paths)).toEqual(GOOD);
    writeFileSync(paths.recoveryHold, JSON.stringify({ ...GOOD, generation: null, checkpoint_at: null, positions: [] }));
    expect(readHold(paths)?.generation).toBeNull();
    for (const bad of ["", "[]", "{", JSON.stringify({ ...GOOD, version: 2 }), JSON.stringify({ ...GOOD, extra: 1 }), JSON.stringify({ ...GOOD, positions: [{ path: "a" }] }), JSON.stringify({ ...GOOD, generation: null })]) {
      writeFileSync(paths.recoveryHold, bad);
      expect(readHold(paths)).toBeNull();
    }
  });

  it("Scheduler.tick() under a hold does nothing and writes nothing", async () => {
    const h = await setup(routes([]));
    writeFileSync(h.paths.recoveryHold, JSON.stringify(GOOD));
    h.allowErrors(/recovery hold/);
    const calls: string[] = [];
    const d = h.deps as unknown as Record<string, unknown>;
    for (const k of ["notifier", "fetchOrigin", "fastForward", "probeHost", "probeHarness", "unitActive", "stopUnit", "scanChildren"]) {
      const v = d[k];
      if (typeof v === "function") d[k] = async (...a: unknown[]) => { calls.push(k); return (v as (...x: unknown[]) => unknown)(...a); };
    }
    h.deps.notifier = { notify: async () => { calls.push("notify"); } };
    const before = snapshot(h.paths.root);
    const info = await h.s.tick();
    expect(info.errors).toEqual(["recovery hold"]);
    expect(calls).toEqual([]);
    expect(h.gh.calls).toEqual([]);
    expect(h.notifications).toEqual([]);
    expect(h.started).toEqual([]);
    expect(snapshot(h.paths.root)).toEqual(before);
  });

  it("only paths.ts and hold.ts hold the identifier; the entry script calls holdExit first", () => {
    const base = join(import.meta.dirname, "..");
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(p); } };
    walk(join(base, "src")); walk(join(base, "bin"));
    const holders = files.filter((f) => readFileSync(f, "utf8").includes("recoveryHold")).map((f) => relative(base, f)).sort();
    expect(holders).toEqual(["src/recovery/hold.ts", "src/state/paths.ts"]);
    const bin = readFileSync(join(base, "bin", "scheduler.ts"), "utf8");
    const at = bin.indexOf("holdExit(");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(bin.indexOf("ensureStateDirs(paths)"));
    expect(at).toBeLessThan(bin.indexOf("waitForStateSpace("));
  });
});
