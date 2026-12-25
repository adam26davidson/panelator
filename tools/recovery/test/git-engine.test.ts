// Spec 458 AC-3, AC-4, AC-10, AC-11, AC-20, AC-21: the two methods through the engine, and their failure paths.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs } from "../src/capture-fs.ts";
import { capture, restoreSet } from "../src/capture.ts";
import { GIT_ENV, GIT_PREFIX, type GitRunner } from "../src/git-run.ts";
import { restoreGitArchive } from "../src/git-restore.ts";
import { gitBundle } from "../src/method-git-bundle.ts";
import { exportMethod } from "../src/method-export.ts";
import { exportHosting, readExport } from "../src/hosting-export.ts";
import { planOf, world } from "./capture-helpers.ts";
import { fakeClock, fakeHosting, response } from "./fake-hosting.ts";
import { hostGit, recordingGit, srcGit, rstGit } from "./git-runner.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { runMethod } from "./method-helpers.ts";
afterEach(cleanTemp);
const path = process.env.PATH!;
const env = { ...GIT_ENV, PATH: path, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...a: string[]): string => { const r = spawnSync("git", [...GIT_PREFIX, ...a], { cwd, env, encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
function repo(): string { const d = tempDir(); git(d, "init", "-b", "main"); writeFileSync(join(d, "a"), "1\n"); git(d, "add", "a"); git(d, "commit", "-m", "one"); return d; }
const policy = parse(readFileSync(join(import.meta.dirname, "../policy.yaml"), "utf8")) as { methods?: Record<string, Record<string, unknown>>; snapshot_methods?: Record<string, Record<string, unknown>> };
const contractOf = (name: string): Record<string, unknown> => ((policy as unknown as { snapshots: Record<string, Record<string, unknown>> }).snapshots)[name] as Record<string, unknown>;
function plan(id: string, snapshot: string, sources: string[], contract: { consistency: string; incomplete_tail: string }): Record<string, unknown> {
  const p = planOf([{ dataset: id, sources }]) as { captures: Array<Record<string, unknown>> };
  p.captures[0]!.snapshot = snapshot; p.captures[0]!.contract = { source: "x", ...contract, manifest: [] };
  return p;
}

describe("458 contracts and the engine", () => {
  it("both methods keep the policy contracts", () => {
    const g = gitBundle({ runner: srcGit, path, allow: ["refs/heads/main"] });
    expect(g).toMatchObject({ consistency: contractOf("git-bundle")["consistency"], incomplete_tail: contractOf("git-bundle")["incomplete_tail"] });
    const e = exportMethod({});
    expect(e).toMatchObject({ consistency: contractOf("export")["consistency"], incomplete_tail: contractOf("export")["incomplete_tail"] });
    expect(() => gitBundle({ runner: srcGit, path, allow: [] })).toThrow();
    expect(() => exportMethod({ x: { dir: "/a/../b", now: () => 0, max_age_s: 1 } })).toThrow();
    expect(() => exportMethod({ x: { dir: "/a", now: () => 0, max_age_s: 0 } })).toThrow();
  });
  it("stores a git set, restores it and the archive restores; a failing source stores nothing", () => {
    const w = world(); const src = repo();
    const methods = { ...w.deps.methods, "git-bundle": gitBundle({ runner: recordingGit().runner, path, allow: ["refs/heads/main"] }) };
    const caps = { consistency: "bundle", incomplete_tail: "none" };
    const r = capture({ ...w.request([{ dataset: "git-repository", sources: [src] }]), plan: plan("git-repository", "git-bundle", [src], caps) }, { ...w.deps, methods });
    expect(r).toMatchObject({ outcome: "stored", files: 4 });
    const target = join(w.base, "out");
    expect(restoreSet({ fs: realCaptureFs, repository: w.repo }, (r as { point: string }).point, target)).toEqual({ outcome: "verified" });
    const res = restoreGitArchive({ fs: realCaptureFs, runner: recordingGit().runner, path }, { dir: join(target, "data/git-repository"), target: join(w.base, "restored") });
    expect(res.status).toBe("verified");
    const bad = capture({ ...w.request([{ dataset: "git-repository", sources: [join(w.base, "missing")] }]), plan: plan("git-repository", "git-bundle", [join(w.base, "missing")], caps) }, { ...w.deps, methods });
    expect(bad).toMatchObject({ outcome: "failed", point: null });
    const zero = capture({ ...w.request([{ dataset: "git-repository", sources: [src] }]), plan: plan("git-repository", "git-bundle", [src], caps) }, { ...w.deps, methods: { ...methods, "git-bundle": gitBundle({ runner: srcGit, path, allow: ["refs/tags/*"] }) } });
    expect(zero).toMatchObject({ outcome: "failed", point: null });
  });
  it("stores a whole export and never a partial one", async () => {
    const w = world();
    const mk = async (handler: Parameters<typeof fakeHosting>[0]) => { const f = fakeHosting(handler); const c = fakeClock(); const dest = join(tempDir(), "e"); await exportHosting({ fs: realCaptureFs, transport: f.transport, ...c }, { owner: "o", name: "r", dataset: "github-hosting-metadata", dest, limits: { max_pages: 2, max_requests: 60, attempts: 2, max_wait_s: 10 }, accept_denied: ["branch-protection"], marks: [] }); return { dest, c }; };
    const ok = (p: string) => p === "/repos/o/r" ? response({ id: 1, default_branch: "main", has_discussions: false }) : p.endsWith("/protection") ? response({}, 403) : response([]);
    const good = await mk(ok);
    const caps = { consistency: "adapter-export", incomplete_tail: "none" };
    const run = (dir: string, now: () => number) => capture({ ...w.request([{ dataset: "github-hosting-metadata", sources: [] }]), plan: plan("github-hosting-metadata", "export", [], caps) }, { ...w.deps, methods: { ...w.deps.methods, export: exportMethod({ "github-hosting-metadata": { dir, now, max_age_s: 3600 } }) } });
    const r = run(good.dest, good.c.now);
    expect(r).toMatchObject({ outcome: "stored" });
    const target = join(w.base, "o2");
    expect(restoreSet({ fs: realCaptureFs, repository: w.repo }, (r as { point: string }).point, target)).toEqual({ outcome: "verified" });
    expect(readExport(realCaptureFs, join(target, "data/github-hosting-metadata")).status).toBe("verified");
    const partial = await mk((p, q) => p.endsWith("/labels") ? response({ x: 1 }) : ok(p));
    expect(run(partial.dest, partial.c.now)).toMatchObject({ outcome: "failed", point: null });
    expect(run(good.dest, () => good.c.now() + 7200_000)).toMatchObject({ outcome: "failed" });
    expect(run(good.dest, () => good.c.now() - 5000_000)).toMatchObject({ outcome: "failed" });
  });
});

describe("458 git method failures", () => {
  const allow = ["refs/heads/main"];
  it("through the engine, an AC-4 failure (moving ref, shallow source) stores nothing and a good set still stores", () => {
    const w = world(); const caps = { consistency: "bundle", incomplete_tail: "none" };
    const run = (src: string, runner: GitRunner) => capture({ ...w.request([{ dataset: "git-repository", sources: [src] }]), plan: plan("git-repository", "git-bundle", [src], caps) }, { ...w.deps, methods: { ...w.deps.methods, "git-bundle": gitBundle({ runner, path, allow }) } });
    const moving = repo();
    const mover: GitRunner = (r) => { const out = srcGit(r); if (r.args.includes("for-each-ref") && r.args.some((a) => a.startsWith("--format=%(objectname)"))) git(moving, "commit", "--allow-empty", "-m", `m${Math.random()}`); return out; };
    expect(run(moving, mover)).toMatchObject({ outcome: "failed", point: null });
    const shallow = repo(); writeFileSync(join(shallow, ".git/shallow"), git(shallow, "rev-parse", "HEAD") + "\n");
    expect(run(shallow, srcGit)).toMatchObject({ outcome: "failed", point: null });
    expect(run(repo(), srcGit)).toMatchObject({ outcome: "stored", files: 4 });
  });
  it("retries a moved ref once and gives up when it moves every time", () => {
    const src = repo(); let moves = 0;
    const mover = (every: boolean): GitRunner => (r) => { const out = srcGit(r); if (r.args.includes("for-each-ref") && r.args.some((a) => a.startsWith("--format=%(objectname)")) && (every || moves++ === 0)) { git(src, "commit", "--allow-empty", "-m", `m${Math.random()}`); } return out; };
    const m = runMethod(gitBundle({ runner: mover(false), path, allow }), [src]); const out = m.run(); expect(out.files).toHaveLength(4);
    const doc = JSON.parse(readFileSync(join(m.stage.pathOf("data/ds"), "archive.json"), "utf8"));
    expect(doc.refs[0].object).toBe(git(src, "rev-parse", "refs/heads/main"));
    const m2 = runMethod(gitBundle({ runner: mover(true), path, allow }), [src]);
    expect(() => m2.run()).toThrow("source-changed"); expect(existsSync(m2.stage.pathOf("data/ds"))).toBe(false);
  });
  it("fails with scratch-limit when the reservation does not fit and snapshot-invalid when git undersizes it", () => {
    const src = repo();
    expect(() => runMethod(gitBundle({ runner: srcGit, path, allow }), [src], { limits: { max_scratch_bytes: 10 } }).run()).toThrow("scratch-limit");
    const small: GitRunner = (r) => r.args.includes("count-objects") ? { started: true, status: 0, stdout: "size: 0\nsize-pack: 0\n", stderr: "" } : srcGit(r);
    expect(() => runMethod(gitBundle({ runner: small, path, allow }), [src]).run()).toThrow("snapshot-invalid");
  });
  it("refuses a bundle with a prerequisite and reports found submodules and lfs attributes", () => {
    const src = repo();
    writeFileSync(join(src, ".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs\n"); git(src, "add", ".gitattributes");
    git(src, "update-index", "--add", "--cacheinfo", "160000,1111111111111111111111111111111111111111,sub"); git(src, "commit", "-m", "two");
    const m = runMethod(gitBundle({ runner: srcGit, path, allow }), [src]); m.run();
    const doc = JSON.parse(readFileSync(join(m.stage.pathOf("data/ds"), "archive.json"), "utf8"));
    expect(doc.found).toEqual({ submodules: 1, lfs_attributes: 1 }); expect(doc.codes).toEqual(expect.arrayContaining(["submodules-not-archived", "lfs-objects-not-archived"]));
    const withPrereq: GitRunner = (r) => r.args.includes("bundle") && r.stdout_path ? (() => { const o = spawnSync("git", [...r.args.slice(0, -1), "HEAD~1..HEAD"].map((a) => (a === "refs/heads/main" ? "HEAD~1..HEAD" : a)), { cwd: r.cwd, env: r.env, stdio: ["ignore", require_fd(r.stdout_path), "pipe"] }); return { started: true, status: o.status, stdout: "", stderr: "" }; })() : srcGit(r);
    expect(() => runMethod(gitBundle({ runner: withPrereq, path, allow }), [src]).run()).toThrow("snapshot-invalid");
  });
  it("restore refuses a prerequisite bundle and a non-empty target and fails on a corrupt pack", () => {
    const src = repo(); writeFileSync(join(src, "b"), "2\n"); git(src, "add", "b"); git(src, "commit", "-m", "two");
    const m = runMethod(gitBundle({ runner: srcGit, path, allow }), [src]); m.run(); const dest = m.stage.pathOf("data/ds");
    const deps = { fs: realCaptureFs, runner: rstGit, path };
    const occupied = tempDir(); writeFileSync(join(occupied, "x"), "x");
    expect(restoreGitArchive(deps, { dir: dest, target: occupied })).toMatchObject({ status: "refused", codes: ["target-not-empty"] });
    expect(restoreGitArchive(deps, { dir: dest, target: join(dest, "inside") }).codes).toContain("path-overlap");
    expect(restoreGitArchive(deps, { dir: dest, target: "/a/../b" }).codes).toContain("path-invalid");
    const rng = join(tempDir(), "p.bundle"); const bytes = spawnSync("git", ["bundle", "create", "-", "HEAD~1..HEAD"], { cwd: src, env, maxBuffer: 1 << 24 }).stdout; writeFileSync(rng, bytes);
    const doc = JSON.parse(readFileSync(join(dest, "archive.json"), "utf8")); const { createHash } = require_crypto();
    const d2 = tempDir(); mkdirSync(join(d2, "0")); writeFileSync(join(d2, "0/repository.bundle"), bytes);
    writeFileSync(join(d2, "archive.json"), JSON.stringify({ ...doc, bundle: { ...doc.bundle, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } }));
    expect(restoreGitArchive(deps, { dir: d2, target: join(tempDir(), "t") }).codes).toContain("bundle-incomplete");
    const orig = readFileSync(join(dest, "0/repository.bundle")); const bad = Buffer.from(orig); bad[bad.length - 30] ^= 0xff;
    const d3 = tempDir(); mkdirSync(join(d3, "0")); writeFileSync(join(d3, "0/repository.bundle"), bad);
    writeFileSync(join(d3, "archive.json"), JSON.stringify({ ...doc, bundle: { ...doc.bundle, bytes: bad.length, sha256: createHash("sha256").update(bad).digest("hex") } }));
    const t3 = join(tempDir(), "t"); const res = restoreGitArchive(deps, { dir: d3, target: t3 });
    expect(res.status).toBe("failed"); expect(res.codes[0]).toMatch(/unbundle-failed|fsck-failed/); expect(existsSync(join(t3, "restore.json"))).toBe(false);
  });
});
import { openSync } from "node:fs";
import { createRequire } from "node:module";
const rq = createRequire(import.meta.url);
function require_fd(p: string): number { return openSync(p, "w"); }
function require_crypto(): typeof import("node:crypto") { return rq("node:crypto"); }
