// Spec 465 AC-18: stored sets that cannot be used (unsafe path, incompatible manifest, catalog, policy, schema and tool version).
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { MANIFEST_FORMAT, manifestText, type Manifest } from "../src/manifest.ts";
import { sqliteCheck } from "../src/drill-checks.ts";
import { readRestoredDatabase } from "../src/method-sqlite-online.ts";
import { runDrill, type Check } from "../src/drill.ts";
import { realCaptureFs } from "../src/capture-fs.ts";
import type { Repository } from "../src/repository.ts";
import { catalogOf, captureAt, drill, onBothBackends, protect, recorder, request, wrap, worldOn, type Backend, POLICY, stepClock, NOW } from "./drill-helpers.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { hooked } from "./method-helpers.ts";
import type { World } from "./capture-helpers.ts";

afterEach(cleanTemp);
const T = 180_000;
const CAT = catalogOf([protect("alpha-files")]);
const AT = ["2026-03-02T08:00:00Z", "2026-03-02T09:00:00Z", "2026-03-02T10:00:00Z"];
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
function put(w: World, n: number): void {
  const d = join(w.src, "files");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "a.txt"), `content ${n}\n`.repeat(40));
}
function two(b: Backend): World {
  const w = worldOn(b.repo);
  put(w, 1); captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }], AT[1]!);
  put(w, 2); captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }], AT[2]!);
  return w;
}

function handSet(over: { path?: string; version?: number; catalog?: number } = {}): string {
  const set = join(tempDir(), "set");
  mkdirSync(join(set, "data", "alpha-files", "0"), { recursive: true });
  writeFileSync(join(set, "data", "alpha-files", "0", "a.txt"), "a");
  const m: Manifest = {
    format: MANIFEST_FORMAT, version: 1, run: "run-hand", checkpoint: AT[2]!, plan: { policy_version: POLICY.version, catalog_version: over.catalog ?? 1, generated_at: AT[2]! },
    repository: { kind: "x", version: "1" },
    datasets: [{ id: "alpha-files", snapshot: "file-copy", privacy: "internal", priority: "standard", counts: { files: 1, bytes: 1 }, schema: null, files: [{ path: over.path ?? "data/alpha-files/0/a.txt", bytes: 1, sha256: sha("a") }], incomplete_tails: [], skipped: { links: 0, others: 0 } }],
    complete: true,
  };
  writeFileSync(join(set, "manifest.json"), over.version === undefined ? manifestText(m) : manifestText({ ...m, version: over.version as 1 }));
  return set;
}

onBothBackends("spec 465 AC-18: stored sets that cannot be used", (make) => {
  const seen = recorder("noop");
  const stored = async (set: string, b: Backend, over: Parameters<typeof drill>[3] = {}, catalog = CAT) => {
    expect(b.repo.init().outcome).toBe("ok");
    expect(b.repo.store(set, { run: "run-hand", checkpoint: AT[2]! }).outcome).toBe("ok");
    return drill(b.again(), catalog, [seen], { max_fallback: 0, ...over });
  };
  it("an unsafe path and an incompatible manifest", async () => {
    const a = await stored(handSet({ path: "../x" }), make());
    expect(a.outcome).toBe("failed");
    expect(a.attempts[0]!.codes).toHaveProperty("unsafe-path");
    expect(a.gaps.map((g) => g.code)).toContain("unsafe-path");
    expect(seen.ran).toEqual([]);
    const b = await stored(handSet({ version: 2 }), make());
    expect(b.outcome).toBe("failed");
    expect(b.attempts[0]!.codes).toHaveProperty("manifest-invalid");
    expect(seen.ran).toEqual([]);
  }, T);
  it("an incompatible catalog or policy", async () => {
    const be = make();
    const set = handSet();
    const c = await stored(set, be, {}, { ...CAT, version: 2 } as never);
    expect(c.attempts[0]!.codes).toEqual({ "catalog-mismatch": 1 });
    expect(seen.ran).toEqual([]);
    const p = await drill(be.again(), CAT, [], { max_fallback: 0, policy: { ...POLICY, version: 2 } as never });
    expect(p.attempts[0]!.codes).toEqual({ "policy-mismatch": 1 });
    expect(p.gaps).toEqual([{ code: "policy-mismatch", count: 1 }]);
    const ok = await drill(be.again(), CAT, [], { max_fallback: 0 });
    expect(ok.outcome).toBe("verified");
  }, T);
  it("an incompatible SQLite schema: check-failed with schema-mismatch", async () => {
    const set = join(tempDir(), "set");
    const dir = join(set, "data", "alpha-db", "0");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "x.sqlite"));
    db.exec("CREATE TABLE t(a); INSERT INTO t VALUES (1); PRAGMA user_version=2;");
    db.close();
    const info = readRestoredDatabase(join(dir, "x.sqlite"))!;
    const bytes = readFileSync(join(dir, "x.sqlite"));
    const rel = "data/alpha-db/0/x.sqlite";
    const m: Manifest = {
      format: MANIFEST_FORMAT, version: 1, run: "run-db", checkpoint: AT[2]!, plan: { policy_version: POLICY.version, catalog_version: 1, generated_at: AT[2]! }, repository: { kind: "x", version: "1" },
      datasets: [{ id: "alpha-db", snapshot: "sqlite-online", privacy: "internal", priority: "standard", counts: { files: 1, bytes: bytes.length }, files: [{ path: rel, bytes: bytes.length, sha256: sha(bytes) }], incomplete_tails: [], skipped: { links: 0, others: 0 },
        schema: [{ path: rel, user_version: info.user_version - 1, schema_sha256: info.schema_sha256, tables: info.tables }] }],
      complete: true,
    };
    writeFileSync(join(set, "manifest.json"), manifestText(m));
    const b = make();
    expect(b.repo.init().outcome).toBe("ok");
    expect(b.repo.store(set, { run: "run-db", checkpoint: AT[2]! }).outcome).toBe("ok");
    const r = await drill(b.again(), catalogOf([protect("alpha-db", "sqlite-online")]), [sqliteCheck()]);
    expect(r.outcome).toBe("verified");
    expect(r.datasets[0]).toMatchObject({ state: "check-failed", checks: [{ name: "sqlite", status: "failed", codes: ["schema-mismatch"] }] });
    expect(r.gaps).toEqual([{ code: "schema-mismatch", count: 1 }]);
  }, T);
  it("an incompatible tool version ends as failed with that word", async () => {
    const b = make();
    two(b);
    const repo = wrap(b.again(), { verify: () => ({ outcome: "incompatible-version" }), restore: () => ({ outcome: "incompatible-version" }) });
    const seenTool = recorder("noop");
    const r = await drill(repo, CAT, [seenTool]);
    expect(r.outcome).toBe("failed");
    expect(seenTool.ran).toEqual([]);
    expect(r.integrity).toBe("incompatible-version");
    expect(r.gaps.map((g) => g.code)).toContain("incompatible-version");
    expect(r.attempts.every((a) => a.outcome === "incompatible-version")).toBe(true);
  }, T);
  it("an unsafe work directory is refused, with the repository untouched", async () => {
    const b = make();
    two(b);
    const t = tempDir();
    symlinkSync(t, join(t, "l"));
    writeFileSync(join(t, "occupied"), "x");
    const repo = wrap(b.again(), {});
    for (const work of [join(t, "l"), t, join(b.repo.location, "w")]) {
      const r = await runDrill({ fs: realCaptureFs, repository: repo, now: stepClock(NOW, 1).now, checks: [] }, request(CAT, { work }));
      expect(r).toEqual({ outcome: "refused", codes: ["work-invalid"] });
    }
    expect(repo.calls).toEqual([]);
    expect(readdirSync(t).sort()).toEqual(["l", "occupied"]);
    void statSync;
  }, T);
});
