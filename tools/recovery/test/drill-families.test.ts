// Spec 465 AC-17, AC-20: the engine, hardware and repository fixtures, captured, stored, drilled full and sample after
// the removals of AC-2, on both backends. Everything is built under the temporary directory and holds nothing real.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { stringify } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { loadRegister } from "../../hardware-check/src/order-register.ts";
import { runRegisterDrill } from "../../hardware-check/src/register-drill.ts";
import { oneAttempt } from "../../hardware-check/test/fixtures/registers.ts";
import { realCaptureFs } from "../src/capture-fs.ts";
import { exportCheck, gitCheck, jsonlCheck, referenceCheck, sqliteCheck } from "../src/drill-checks.ts";
import type { Check } from "../src/drill.ts";
import { exportHosting } from "../src/hosting-export.ts";
import { GIT_ENV, GIT_PREFIX } from "../src/git-run.ts";
import { restoreGitArchive } from "../src/git-restore.ts";
import { exportMethod } from "../src/method-export.ts";
import { gitBundle } from "../src/method-git-bundle.ts";
import { catalogOf, captureAt, drill, onBothBackends, protect, removeMachine, worldOn } from "./drill-helpers.ts";
import { fakeClock, fakeHosting, response } from "./fake-hosting.ts";
import { recordingGit } from "./git-runner.ts";
import { cleanTemp, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const T = 180_000;
const AT = "2026-03-02T10:00:00Z";
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

function tree(dir: string, out: Record<string, string> = {}, rel = ""): Record<string, string> {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) tree(p, out, `${rel}${n}/`); else out[`${rel}${n}`] = sha(readFileSync(p));
  }
  return out;
}

onBothBackends("spec 465 AC-17 engine family", (make) => {
  it("file-copy, jsonl-prefix and sqlite-online datasets restore verified in a full and a sample drill", async () => {
    const b = make();
    const w = worldOn(b.repo);
    mkdirSync(join(w.src, "files"), { recursive: true });
    mkdirSync(join(w.src, "log"), { recursive: true });
    mkdirSync(join(w.src, "db"), { recursive: true });
    writeFileSync(join(w.src, "files", "a.txt"), "plain file\n".repeat(20));
    writeFileSync(join(w.src, "log", "events.jsonl"), Array.from({ length: 50 }, (_, i) => JSON.stringify({ seq: i, text: `event ${i}` })).join("\n") + "\n");
    const db = new DatabaseSync(join(w.src, "db", "x.sqlite"));
    db.exec("CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(id INTEGER PRIMARY KEY, p INTEGER REFERENCES parent(id)); INSERT INTO parent VALUES (1),(2); INSERT INTO child VALUES (1,1),(2,2); PRAGMA user_version=3;");
    db.close();
    const cat = catalogOf([protect("alpha-files"), protect("alpha-log", "jsonl-prefix"), protect("alpha-db", "sqlite-online")]);
    const before = tree(w.src);
    captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }, { dataset: "alpha-log", sources: [join(w.src, "log")], snapshot: "jsonl-prefix" }, { dataset: "alpha-db", sources: [join(w.src, "db")], snapshot: "sqlite-online" }], AT);
    expect(tree(w.src)).toEqual(before);
    removeMachine(w);
    const checks = [sqliteCheck(), jsonlCheck({ "alpha-log": "seq" })];
    const full = await drill(b.again(), cat, checks);
    expect(full.outcome).toBe("verified");
    expect(full.datasets.map((d) => [d.id, d.state])).toEqual([["alpha-files", "digest-verified"], ["alpha-log", "restore-verified"], ["alpha-db", "restore-verified"]]);
    expect(full.integrity).toBe("ok");
    const sample = await drill(b.again(), cat, checks, { kind: "sample", sample: { count: 1, seed: "seed-a" } });
    expect(sample.outcome).toBe("verified");
    // seed-a selects alpha-db (SHA-256 of "seed-a\nalpha-db" is the least of the three).
    expect(sample.datasets.map((d) => [d.id, d.state])).toEqual([["alpha-files", "digest-verified"], ["alpha-log", "digest-verified"], ["alpha-db", "restore-verified"]]);
  }, T);
});

const REG = "hardware-private-register";
const ATTACH = { "try-1/selected-bom.csv": "bom,1\n", "try-1/report.csv": "report,2\n" };
function register(): string {
  const dir = join(tempDir(), "reg");
  mkdirSync(join(dir, "try-1"), { recursive: true });
  const value = { ...oneAttempt(), exports: Object.entries(ATTACH).map(([file, text], i) => ({ id: `exp-${i}`, attempt: "try-1", kind: i === 0 ? "selected_bom" : "final_engineering_report", file, sha256: sha(text), observed: "2026-12-22" })) };
  writeFileSync(join(dir, "register.yaml"), stringify(value));
  for (const [f, t] of Object.entries(ATTACH)) writeFileSync(join(dir, f), t);
  return dir;
}
/** A reader bound over the register's own loader: the digests its `exports` list names. */
const readRegister = (_fs: unknown, dir: string): Array<{ sha256: string }> | null => {
  const r = loadRegister(join(dir, "0"));
  if (!r.ok) return null;
  const list = (r.value as { exports?: Array<{ sha256: string }> }).exports ?? [];
  return list.map((e) => ({ sha256: e.sha256 }));
};
function registerDrill(source: string): Check {
  return {
    name: "register-drill", applies: (d) => d.id === REG,
    run(ctx) {
      const out: string[] = [];
      runRegisterDrill(["--register", source, "--restored", join(ctx.set, "data", REG, "0")], { out: (t) => out.push(t), err: () => {}, now: () => new Date("2026-12-24T12:00:00Z") });
      return out.join("").includes("result: restore matches") ? { status: "passed", codes: [] } : { status: "failed", codes: ["register-differs"] };
    },
  };
}

onBothBackends("spec 465 AC-17 hardware family", (make) => {
  it("a synthetic register restores and its attachments are all there; a capture lacking one gives reference-missing", async () => {
    const b = make();
    const w = worldOn(b.repo);
    const reg = register();
    const cat = catalogOf([protect(REG)]);
    const before = tree(reg);
    captureAt(w, [{ dataset: REG, sources: [reg] }], AT);
    expect(tree(reg)).toEqual(before);
    removeMachine(w);
    const checks = [referenceCheck({ dataset: REG, read: readRegister }), registerDrill(reg)];
    const ok = await drill(b.again(), cat, checks);
    expect(ok.outcome).toBe("verified");
    expect(ok.datasets[0]).toMatchObject({ state: "restore-verified", checks: [{ name: "references", status: "passed" }, { name: "register-drill", status: "passed" }] });
    const s = await drill(b.again(), cat, checks, { kind: "sample", sample: { count: 1, seed: "x" } });
    expect(s.datasets[0]!.state).toBe("restore-verified");

    const w2 = worldOn(make().repo);
    captureAt(w2, [{ dataset: REG, sources: [reg], excludes: [join(reg, "try-1", "report.csv")] }], AT);
    const bad = await drill(w2.repo, cat, [referenceCheck({ dataset: REG, read: readRegister })]);
    expect(bad.outcome).toBe("verified");
    expect(bad.datasets[0]).toMatchObject({ state: "check-failed", checks: [{ status: "failed", codes: ["reference-missing"] }] });
    expect(bad.gaps).toEqual([{ code: "reference-missing", count: 1 }]);
  }, T);
});

const PATH = process.env.PATH!;
const gitEnv = { ...GIT_ENV, PATH, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...a: string[]): string => { const r = spawnSync("git", [...GIT_PREFIX, ...a], { cwd, env: gitEnv, encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
const REMOTE = /^(fetch|push|pull|clone|ls-remote|remote)$/;

onBothBackends("spec 465 AC-17 repository family", (make) => {
  it("a temporary Git repository and a fake hosting export restore, with the refs of the source at their objects", async () => {
    const b = make();
    const w = worldOn(b.repo);
    const src = tempDir();
    git(src, "init", "-b", "main");
    writeFileSync(join(src, "a"), "1\n");
    git(src, "add", "a");
    git(src, "commit", "-m", "one");
    git(src, "branch", "other");
    const recorder = recordingGit();
    const f = fakeHosting((p) => p === "/repos/o/r" ? response({ id: 1, default_branch: "main", has_discussions: false }) : p.endsWith("/protection") ? response({}, 403) : response([]));
    const c = fakeClock();
    const dest = join(tempDir(), "e");
    await exportHosting({ fs: realCaptureFs, transport: f.transport, ...c }, { owner: "o", name: "r", dataset: "github-hosting-metadata", dest, limits: { max_pages: 2, max_requests: 60, attempts: 2, max_wait_s: 10 }, accept_denied: ["branch-protection"], marks: [] });
    const methods = { ...w.deps.methods, "git-bundle": gitBundle({ runner: recorder.runner, path: PATH, allow: ["refs/heads/main", "refs/heads/other"] }), export: exportMethod({ "github-hosting-metadata": { dir: dest, now: c.now, max_age_s: 3600 } }) };
    const cat = catalogOf([protect("git-repository", "git-bundle"), protect("github-hosting-metadata", "export")]);
    const sourceRefs = git(src, "for-each-ref", "--format=%(objectname) %(refname)");
    const beforeSrc = tree(src);
    const beforeDest = tree(dest);
    captureAt(w, [{ dataset: "git-repository", sources: [src], snapshot: "git-bundle" }, { dataset: "github-hosting-metadata", sources: [], snapshot: "export" }], AT, methods);
    expect(tree(src)).toEqual(beforeSrc);
    expect(tree(dest)).toEqual(beforeDest);
    removeMachine(w);
    let compared = "";
    const refs: Check = {
      name: "git-refs", applies: (d) => d.snapshot === "git-bundle",
      run(ctx) {
        const r = restoreGitArchive({ fs: ctx.fs, runner: recorder.runner, path: PATH }, { dir: join(ctx.set, "data", "git-repository"), target: ctx.scratch });
        compared = r.refs.map((x) => `${x.object} ${x.name}`).join("\n");
        return { status: r.status === "verified" ? "passed" : "failed", codes: r.status === "verified" ? [] : ["refs-differ"] };
      },
    };
    const checks = [gitCheck({ runner: recorder.runner, path: PATH }), exportCheck(), refs];
    const full = await drill(b.again(), cat, checks);
    expect(full.outcome).toBe("verified");
    expect(full.datasets.map((d) => [d.id, d.state])).toEqual([["git-repository", "restore-verified"], ["github-hosting-metadata", "restore-verified"]]);
    expect(compared).toBe(sourceRefs);
    const sample = await drill(b.again(), cat, checks, { kind: "sample", sample: { count: 2, seed: "s" } });
    expect(sample.outcome).toBe("verified");
    expect(sample.datasets.map((d) => [d.id, d.state])).toEqual([["git-repository", "restore-verified"], ["github-hosting-metadata", "restore-verified"]]);
    // AC-20: no command of the recording runner contacts a remote.
    expect(recorder.calls.length).toBeGreaterThan(3);
    for (const call of recorder.calls) {
      expect(REMOTE.test(call.args[GIT_PREFIX.length]!)).toBe(false);
      expect(call.args.some((a) => a.includes("://"))).toBe(false);
    }
  }, T);
});
