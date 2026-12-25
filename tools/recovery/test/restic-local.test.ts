// Spec 449 AC-5: Restic validated against a local repository, through the adapter alone.
import { randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { DummyKeyStore, DummyRunner, generateDummyKey } from "./dummy-keys.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { describeRestic, reportRestic } from "./restic-bin.ts";
import type { Repository } from "../src/repository.ts";
import { resticRepository } from "../src/restic-repository.ts";

afterEach(cleanTemp);
const T = 120_000;
const BINDING = { command: "restic", env: "RESTIC_PASSWORD" };

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p, out); else out.push(p); }
  return out;
}

interface Rig { repo: Repository; key: string; store: DummyKeyStore; root: string; location: string }
export function rig(bin: string, over: { root?: string; location?: string; key?: string } = {}): Rig {
  const root = over.root ?? tempDir();
  const cmds = join(root, `bin-${Math.random().toString(36).slice(2)}`);
  mkdirSync(cmds, { recursive: true });
  symlinkSync(bin, join(cmds, "restic"));
  const store = new DummyKeyStore(join(root, `keys-${Math.random().toString(36).slice(2)}`));
  const key = over.key ?? generateDummyKey();
  store.set(key);
  const location = over.location ?? join(root, "repo");
  const repo = resticRepository(new DummyRunner({ store, binding: BINDING, name: "restic-repo", commandDir: cmds }), location);
  return { repo, key, store, root, location };
}
const CP = "2026-02-03T04:05:06Z";

reportRestic();
describeRestic("spec 449 AC-5: restic on a local repository", (bin) => {
  it("encrypts contents, names and manifest", () => {
    const r = rig(bin);
    const m = ["NAMEMARK" + randomBytes(6).toString("hex"), "BODYMARK" + randomBytes(6).toString("hex"), "DSMARK" + randomBytes(6).toString("hex"), "RUNMARK" + randomBytes(6).toString("hex")];
    const set = join(r.root, "set");
    mkdirSync(join(set, "data", m[2]!), { recursive: true });
    writeFileSync(join(set, "data", m[2]!, `${m[0]}.txt`), `${m[1]} `.repeat(500));
    writeFileSync(join(set, "manifest.json"), JSON.stringify({ run: m[3], dataset: m[2] }));
    expect(r.repo.init().outcome).toBe("ok");
    const s = r.repo.store(set, { run: `run-${m[3]}`.slice(0, 40), checkpoint: CP });
    expect(s.outcome).toBe("ok");
    const files = walk(r.location);
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const b = readFileSync(f);
      for (const x of [...m, r.key]) expect(b.includes(Buffer.from(x)), `${f} holds a marker`).toBe(false);
    }
  }, T);

  it("deduplicates", () => {
    const r = rig(bin);
    const set = join(r.root, "set");
    mkdirSync(set);
    writeFileSync(join(set, "big.bin"), randomBytes(3 << 20));
    writeFileSync(join(set, "small.bin"), randomBytes(2000));
    r.repo.init();
    expect(r.repo.store(set, { run: "run-1", checkpoint: CP }).outcome).toBe("ok");
    cpSync(join(set, "big.bin"), join(set, "big-copy.bin"));
    const s = r.repo.store(set, { run: "run-2", checkpoint: "2026-02-03T05:05:06Z" });
    if (s.outcome !== "ok") throw new Error(s.outcome);
    expect(s.bytes_processed).toBeGreaterThan(6 << 20);
    expect(s.bytes_added).toBeLessThanOrEqual(s.bytes_processed / 10);
    const p = r.repo.points();
    expect(p.outcome === "ok" && p.points.map((x) => x.run)).toEqual(["run-1", "run-2"]);
  }, T);

  it("checks integrity", () => {
    const r = rig(bin);
    const set = join(r.root, "set");
    mkdirSync(set);
    writeFileSync(join(set, "f"), randomBytes(50_000));
    r.repo.init();
    r.repo.store(set, { run: "run-1", checkpoint: CP });
    expect(r.repo.verify({ readData: true }).outcome).toBe("ok");
    const f = walk(join(r.location, "data")).sort()[0]!;
    const b = readFileSync(f);
    b[Math.floor(b.length / 2)] ^= 0xff;
    chmodSync(f, 0o600);
    writeFileSync(f, b);
    expect(r.repo.verify({ readData: true }).outcome).toBe("failed");
  }, T);

  it("restores portably from a copied repository with a fresh command directory and a key store given only the key", () => {
    const r = rig(bin);
    const set = join(r.root, "set");
    mkdirSync(join(set, "d"), { recursive: true });
    writeFileSync(join(set, "a"), randomBytes(1000));
    writeFileSync(join(set, "d", "b"), randomBytes(5000));
    r.repo.init();
    const s = r.repo.store(set, { run: "run-1", checkpoint: CP });
    if (s.outcome !== "ok") throw new Error(s.outcome);
    const other = tempDir();
    const loc2 = join(other, "moved");
    cpSync(r.location, loc2, { recursive: true });
    rmSync(r.location, { recursive: true });
    const r2 = rig(bin, { root: other, location: loc2, key: r.key });
    const out = join(other, "out");
    mkdirSync(out);
    expect(r2.repo.restore(s.point, out).outcome).toBe("ok");
    for (const f of ["a", "d/b"]) expect(readFileSync(join(out, f)).equals(readFileSync(join(set, f)))).toBe(true);
    expect(walk(out).length).toBe(2);
  }, T);

  it("gives wrong-key for another key and key-unavailable for none", () => {
    const r = rig(bin);
    const set = join(r.root, "set");
    mkdirSync(set);
    writeFileSync(join(set, "a"), "x");
    r.repo.init();
    const s = r.repo.store(set, { run: "run-1", checkpoint: CP });
    if (s.outcome !== "ok") throw new Error(s.outcome);
    const wrong = rig(bin, { root: r.root, location: r.location });
    const out = join(r.root, "out");
    mkdirSync(out);
    expect(wrong.repo.restore(s.point, out).outcome).toBe("wrong-key");
    expect(readdirSync(out)).toEqual([]);
    const lost = rig(bin, { root: r.root, location: r.location, key: r.key });
    lost.store.clear();
    const out2 = join(r.root, "out2");
    mkdirSync(out2);
    expect(lost.repo.restore(s.point, out2).outcome).toBe("key-unavailable");
    expect(existsSync(join(out2, "a"))).toBe(false);
    expect(readdirSync(out2)).toEqual([]);
  }, T);
});
