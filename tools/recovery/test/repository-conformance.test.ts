// Spec 449 AC-17 (and the Restic halves of AC-14 and AC-16): one list of cases run against the reference repository and
// against the Restic adapter, so that the capture does not know the tool.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs } from "../src/capture-fs.ts";
import { capture, restoreSet, type CaptureResult } from "../src/capture.ts";
import { parseRunLog } from "../src/schedule.ts";
import type { Repository } from "../src/repository.ts";
import { world } from "./capture-helpers.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { referenceRepository } from "./reference-repository.ts";
import { describeRestic, reportRestic } from "./restic-bin.ts";
import { rig } from "./restic-rig.ts";

afterEach(cleanTemp);
const T = 180_000;

interface Backend { repo: Repository; location: string; /** A repository over the same location whose next store ends `no-exit` leaving no point. */ dying: Repository; fresh(): Repository }

function referenceBackend(): Backend {
  const location = join(tempDir(), "repo");
  const ref = referenceRepository(location);
  const dying: Repository = { ...ref, store: (d, t) => { ref.failNext.push("no-exit"); return ref.store(d, t); } };
  return { repo: ref, location, dying, fresh: () => referenceRepository(join(tempDir(), "never")) };
}
function resticBackend(bin: string): Backend {
  const root = tempDir();
  const normal = rig(bin, { root });
  const wrapped = rig(bin, { root, location: normal.location, key: normal.key, wrapper: true });
  return { repo: normal.repo, location: normal.location, dying: wrapped.repo, fresh: () => rig(bin).repo };
}

function set(root: string, name: string, files: Record<string, Buffer | string>): string {
  const d = join(root, name);
  for (const [f, body] of Object.entries(files)) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), body); }
  return d;
}
const tree = (d: string, rel = ""): string[] => readdirSync(join(d, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(d, `${rel}${e.name}/`) : [`${rel}${e.name}`])).sort();

function conformance(make: () => Backend): void {
  it("initializes, reports a version, stores, lists in checkpoint order, verifies and restores every byte", () => {
    const b = make();
    const root = tempDir();
    expect(b.repo.version().outcome).toBe("ok");
    expect(b.repo.init().outcome).toBe("ok");
    const files = { "a.bin": randomBytes(3000), "d/b.txt": "hello" };
    const s1 = b.repo.store(set(root, "s1", files), { run: "run-late", checkpoint: "2026-03-02T00:00:00Z" });
    const s2 = b.repo.store(set(root, "s2", { x: "other" }), { run: "run-early", checkpoint: "2026-03-01T00:00:00Z" });
    expect(s1.outcome).toBe("ok");
    expect(s2.outcome).toBe("ok");
    const p = b.repo.points();
    if (p.outcome !== "ok") throw new Error(p.outcome);
    expect(p.points.map((x) => [x.run, x.checkpoint])).toEqual([["run-early", "2026-03-01T00:00:00Z"], ["run-late", "2026-03-02T00:00:00Z"]]);
    expect(p.foreign).toBe(0);
    expect(b.repo.verify({ readData: false }).outcome).toBe("ok");
    expect(b.repo.verify({ readData: true }).outcome).toBe("ok");
    const out = join(root, "out");
    mkdirSync(out);
    expect(b.repo.restore(s1.outcome === "ok" ? s1.point : "", out).outcome).toBe("ok");
    expect(tree(out)).toEqual(["a.bin", "d/b.txt"]);
    expect(readFileSync(join(out, "a.bin")).equals(files["a.bin"] as Buffer)).toBe(true);
    expect(readFileSync(join(out, "d/b.txt"), "utf8")).toBe("hello");
  }, T);
  it("answers no-repository for a location never initialized", () => {
    const b = make();
    const f = b.fresh();
    expect(f.points().outcome).toBe("no-repository");
  }, T);
  it("leaves no point after a store that ends no-exit", () => {
    const b = make();
    const root = tempDir();
    b.repo.init();
    const big = set(root, "s", { "big.bin": randomBytes(2 << 20) });
    expect(b.dying.store(big, { run: "run-dead", checkpoint: "2026-03-01T00:00:00Z" }).outcome).toBe("no-exit");
    const p = b.repo.points();
    expect(p.outcome === "ok" && p.points).toEqual([]);
  }, T);
}

describe("spec 449 AC-17: the reference repository", () => conformance(referenceBackend));
reportRestic();
describeRestic("spec 449 AC-17: the Restic adapter", (bin) => {
  conformance(() => resticBackend(bin));

  it("AC-14: after a kill mid-write, points are readable, verify is locked, and after unlock a new store restores whole", () => {
    const b = resticBackend(bin);
    const root = tempDir();
    expect(b.repo.init().outcome).toBe("ok");
    const first = set(root, "s1", { "keep.bin": randomBytes(10_000) });
    expect(b.repo.store(first, { run: "run-ok", checkpoint: "2026-03-01T00:00:00Z" }).outcome).toBe("ok");
    const big = set(root, "s2", { "big.bin": randomBytes(2 << 20) });
    expect(b.dying.store(big, { run: "run-dead", checkpoint: "2026-03-02T00:00:00Z" }).outcome).toBe("no-exit");
    const p = b.repo.points();
    expect(p.outcome === "ok" && p.points.map((x) => x.run)).toEqual(["run-ok"]);
    expect(b.repo.verify({ readData: false }).outcome).toBe("locked");
    expect(b.repo.clearStaleLocks().outcome).toBe("ok");
    expect(b.repo.verify({ readData: true }).outcome).toBe("ok");
    const s = b.repo.store(big, { run: "run-new", checkpoint: "2026-03-03T00:00:00Z" });
    if (s.outcome !== "ok") throw new Error(s.outcome);
    const out = join(root, "out");
    mkdirSync(out);
    expect(b.repo.restore(s.point, out).outcome).toBe("ok");
    expect(readFileSync(join(out, "big.bin")).equals(readFileSync(join(big, "big.bin")))).toBe(true);
  }, T);

  it("AC-14 and AC-16: a capture whose store ends no-exit once and then ok, restored and verified, for the three methods", () => {
    const b = resticBackend(bin);
    const w = world({ repository: undefined });
    mkdirSync(join(w.src, "f")); mkdirSync(join(w.src, "j")); mkdirSync(join(w.src, "d"));
    writeFileSync(join(w.src, "f", "a.txt"), "plain");
    writeFileSync(join(w.src, "j", "a.jsonl"), '{"a":1}\n{"half');
    const db = new DatabaseSync(join(w.src, "d", "x.db"));
    db.exec("CREATE TABLE t (v); INSERT INTO t VALUES (1),(2)");
    db.close();
    expect(b.repo.init().outcome).toBe("ok");
    let first = true;
    const repository: Repository = { ...b.repo, kind: b.repo.kind, location: b.location, store: (d, t) => { if (first) { first = false; return b.dying.store(d, t); } return b.repo.store(d, t); } };
    const caps = [
      { dataset: "f", sources: [join(w.src, "f")] },
      { dataset: "j", sources: [join(w.src, "j")], snapshot: "jsonl-prefix" },
      { dataset: "d", sources: [join(w.src, "d")], snapshot: "sqlite-online" },
    ];
    const r: CaptureResult = capture(w.request(caps), { ...w.deps, repository });
    if (r.outcome !== "stored") throw new Error(`${r.outcome} ${JSON.stringify((r as { reasons?: unknown }).reasons)}`);
    expect(parseRunLog(readFileSync(join(w.state, "runs.jsonl"), "utf8")).lines.map((l) => l.outcome)).toEqual(["stored"]);
    const target = join(w.base, "restored");
    expect(restoreSet({ fs: realCaptureFs, repository: b.repo }, r.point!, target)).toEqual({ outcome: "verified" });
    expect(existsSync(join(target, "manifest.json"))).toBe(true);
    expect(readdirSync(w.staging)).toEqual([]);
  }, T);
});
