// Spec 456 AC-9: the mirror of a real repository, with the pinned engine, needs only the writer's two actions.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { keyClass } from "../src/s3-mirror.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { describeRestic, reportRestic } from "./restic-bin.ts";
import { rig } from "./restic-rig.ts";
import { buildLocal, classes, digests, fetchAt, listDir, mirrorBoth, mirrorStep, newSim, HOUR, storeSet, type Local } from "./s3-scenario.ts";
import { resolved } from "./s3-support.ts";
import { world } from "./capture-helpers.ts";

afterEach(cleanTemp);
const T = 240_000;

reportRestic();
describeRestic("spec 456 AC-9: the mirror of a real repository", (bin) => {
  it("needs only s3:ListBucket and s3:PutObject, and each operation adds or changes the expected keys", () => {
    const root = tempDir();
    const r = rig(bin, { root });
    const w = world({ repository: r.repo });
    const sim = newSim({ w } as unknown as Local, resolved("versioned"));
    const added = (before: Map<string, string>): string[] => [...digests(r.location).keys()].filter((k) => !before.has(k));
    const unchanged = (before: Map<string, string>): boolean => { const now = digests(r.location); return [...before].every(([k, v]) => now.get(k) === v) && now.size === before.size; };
    const local = { w, location: r.location } as unknown as Local;
    const mirror = () => { const s = mirrorStep(local, sim, listDir(r.location)); expect(s.denied).toBe(0); expect(s.plan!.outcome).toBe("ok"); return s; };

    let before = digests(r.location);
    expect(r.repo.init().outcome).toBe("ok");
    expect(new Set(added(before).map(keyClass))).toEqual(new Set(["config", "key"]));
    mirror();

    for (const content of ["first synthetic set", "second synthetic set"]) {
      before = digests(r.location);
      w.clock.ms += HOUR;
      storeSet(w, `${content} ${randomBytes(100).toString("hex")}`, r.repo);
      const kinds = new Set(added(before).map(keyClass));
      expect([...kinds].every((k) => ["data", "index", "snapshot"].includes(k)), [...kinds].join()).toBe(true);
      expect(kinds.has("snapshot")).toBe(true);
      expect(before.size).toBeLessThan(digests(r.location).size);
      const now = digests(r.location);
      for (const [k, v] of before) expect(now.get(k), `${k} changed or gone`).toBe(v);
      mirror();
      for (const [name, op] of [["points", () => r.repo.points()], ["verify", () => r.repo.verify({ readData: true })], ["clearStaleLocks", () => r.repo.clearStaleLocks()]] as const) {
        const b = digests(r.location);
        expect(op().outcome, name).toBe("ok");
        expect(unchanged(b), name).toBe(true);
      }
      const p = r.repo.points();
      const b = digests(r.location);
      const out = join(tempDir(), "out");
      expect(r.repo.restore(p.outcome === "ok" ? p.points.at(-1)!.id : "", out).outcome).toBe("ok");
      expect(unchanged(b), "restore").toBe(true);
      expect(mirror().plan!.uploads).toEqual([]);
    }
    const writer = sim.log.filter((l) => l.role === "writer");
    expect(writer.length).toBeGreaterThan(0);
    expect(writer.every((l) => l.outcome === "ok")).toBe(true);
    expect([...new Set(writer.map((l) => l.action))].sort()).toEqual(["s3:ListBucket", "s3:PutObject"]);
    expect(classes(sim).includes("lock")).toBe(false);
  }, T);

  it("lock handling: a killed store leaves a lock that is skipped and never uploaded, and clearStaleLocks needs no remote action", () => {
    const root = tempDir();
    const normal = rig(bin, { root });
    const dying = rig(bin, { root, location: normal.location, key: normal.key, wrapper: true });
    const w = world({ repository: normal.repo });
    const local = { w, location: normal.location } as unknown as Local;
    const sim = newSim(local, resolved("versioned"));
    expect(normal.repo.init().outcome).toBe("ok");
    storeSet(w, "completed store", normal.repo);
    mirrorStep(local, sim, listDir(normal.location));
    const set = join(root, "big");
    mkdirSync(set);
    writeFileSync(join(set, "big.bin"), randomBytes(2 << 20));
    expect(dying.repo.store(set, { run: "run-dead", checkpoint: "2026-03-02T00:00:00Z" }).outcome).toBe("no-exit");
    const entries = listDir(normal.location);
    expect(entries.some((e) => keyClass(e.key) === "lock")).toBe(true);
    const step = mirrorStep(local, sim, entries);
    expect(step.plan!.skipped_locks).toBeGreaterThanOrEqual(1);
    expect(step.plan!.outcome).toBe("ok");
    expect(step.plan!.uploads.some((u) => keyClass(u.key) === "lock")).toBe(false);
    expect(step.denied).toBe(0);
    expect(classes(sim).includes("lock")).toBe(false);
    expect(normal.repo.clearStaleLocks().outcome).toBe("ok");
    w.clock.ms += HOUR;
    storeSet(w, "store after the unlock", normal.repo);
    const next = mirrorStep(local, sim, listDir(normal.location));
    expect(next.plan).toMatchObject({ outcome: "ok", skipped_locks: 0 });
    expect(sim.log.filter((l) => l.role === "writer" && l.outcome !== "ok")).toEqual([]);
  }, T);

  it("a leftover temporary file is counted, skipped, never uploaded, and needs no remote action", () => {
    const root = tempDir();
    const normal = rig(bin, { root });
    const dying = rig(bin, { root, location: normal.location, key: normal.key, wrapper: true });
    const w = world({ repository: normal.repo });
    const local = { w, location: normal.location, bin, root, key: normal.key, t1: w.clock.ms } as unknown as Local;
    const sim = newSim(local, resolved("versioned"));
    expect(normal.repo.init().outcome).toBe("ok");
    storeSet(w, "completed store", normal.repo);
    const set = join(root, "big");
    mkdirSync(set);
    writeFileSync(join(set, "big.bin"), randomBytes(2 << 20));
    expect(dying.repo.store(set, { run: "run-dead", checkpoint: "2026-03-02T00:00:00Z" }).outcome).toBe("no-exit");
    // Where the kill did not land during a file write, place the file the engine's backend would have left.
    if (!listDir(normal.location).some((e) => keyClass(e.key) === "temporary")) {
      const h = "ab".repeat(32);
      mkdirSync(join(normal.location, "data", "ab"), { recursive: true });
      writeFileSync(join(normal.location, "data", "ab", `${h}-tmp-123456`), "half a file");
    }
    const entries = listDir(normal.location);
    const temps = entries.filter((e) => keyClass(e.key) === "temporary").length;
    expect(temps).toBeGreaterThanOrEqual(1);
    const step = mirrorStep(local, sim, entries);
    expect(step.plan).toMatchObject({ outcome: "ok", skipped_temporary: temps });
    expect(step.plan!.uploads.some((u) => keyClass(u.key) === "temporary")).toBe(false);
    expect(classes(sim).includes("temporary")).toBe(false);
    expect(normal.repo.clearStaleLocks().outcome).toBe("ok");
    w.clock.ms += HOUR;
    storeSet(w, "store after the leftover", normal.repo);
    const after = listDir(normal.location);
    expect(after.some((e) => keyClass(e.key) === "temporary")).toBe(true); // the engine has no operation that removes it
    const next = mirrorStep(local, sim, after);
    expect(next.plan).toMatchObject({ outcome: "ok", skipped_temporary: temps });
    expect(classes(sim).includes("temporary")).toBe(false);
    local.w.clock.ms += HOUR;
    const f = fetchAt(local, sim, w.clock.ms);
    expect(f.denied).toBe(0);
    expect(f.repo.verify({ readData: true }).outcome).toBe("ok");
    expect(sim.log.filter((l) => l.role === "writer" && l.outcome !== "ok")).toEqual([]);
  }, T);

  it("failed runs: every prefix of the second mirror, in plan order, is a repository that verifies, and the next plan uploads the rest", () => {
    const local = buildLocal(bin);
    const total = (() => { const s = newSim(local, resolved("versioned")); mirrorBoth(local, s); return s.log.filter((l) => l.action === "s3:PutObject").length; })();
    const secondLen = (() => { const s = newSim(local, resolved("versioned")); local.w.clock.ms = local.t1; mirrorStep(local, s, local.listA); local.w.clock.ms = local.t2; return mirrorStep(local, s, local.listB).plan!.uploads.length; })();
    expect(secondLen).toBeGreaterThan(2);
    expect(total).toBeGreaterThan(secondLen);
    for (let n = 0; n <= secondLen; n++) {
      const sim = newSim(local, resolved("versioned"));
      local.w.clock.ms = local.t1;
      expect(mirrorStep(local, sim, local.listA).denied).toBe(0);
      local.w.clock.ms = local.t2;
      const part = mirrorStep(local, sim, local.listB, n);
      expect(part.denied).toBe(0);
      expect(part.put).toBe(n);
      const f = fetchAt(local, sim, local.t2);
      expect(f.denied, `n=${n}`).toBe(0);
      expect(f.repo.verify({ readData: true }).outcome, `n=${n}`).toBe("ok");
      const pts = f.repo.points();
      const ids = pts.outcome === "ok" ? pts.points.map((x) => x.id) : [];
      expect(ids, `n=${n}`).toEqual(n === secondLen ? [local.pointA, local.pointB] : [local.pointA]);
      const rest = mirrorStep(local, sim, local.listB);
      expect(rest.plan!.uploads, `n=${n}`).toHaveLength(secondLen - n);
      expect(rest.denied).toBe(0);
    }
  }, 600_000);
});
