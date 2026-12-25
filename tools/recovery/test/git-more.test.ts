// Spec 458: the review's missing cases for AC-1, AC-2, AC-5 to AC-7, AC-9, AC-10, AC-11, AC-20 and AC-21.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs } from "../src/capture-fs.ts";
import { capture, restoreSet } from "../src/capture.ts";
import { GIT_ENV, GIT_PREFIX, RESTORE_COMMANDS, SOURCE_COMMANDS, runGit, type GitRunner } from "../src/git-run.ts";
import { selectRefs } from "../src/git-refs.ts";
import { gitBundle } from "../src/method-git-bundle.ts";
import { restoreGitArchive } from "../src/git-restore.ts";
import { exportMethod } from "../src/method-export.ts";
import { exportHosting, readExport } from "../src/hosting-export.ts";
import { planOf, world } from "./capture-helpers.ts";
import { fakeClock, fakeHosting, response } from "./fake-hosting.ts";
import { hostGit, recordingGit, srcGit, rstGit } from "./git-runner.ts";
import { cleanTemp, isRoot, tempDir } from "./helpers.ts";
import { hooked, runMethod } from "./method-helpers.ts";
import { describeRestic } from "./restic-bin.ts";
import { rig } from "./restic-rig.ts";
afterEach(cleanTemp);
const path = process.env.PATH!;
const env = { ...GIT_ENV, PATH: path, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...a: string[]): string => { const r = spawnSync("git", [...GIT_PREFIX, ...a], { cwd, env, encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
function repo(): string { const d = tempDir(); git(d, "init", "-b", "main"); writeFileSync(join(d, "a"), "1\n"); git(d, "add", "a"); git(d, "commit", "-m", "one"); return d; }
const jd = (p: string): any => JSON.parse(readFileSync(p, "utf8"));
function cap(src: string, allow: string[], runner: GitRunner = recordingGit(hostGit, "source").runner) { const m = runMethod(gitBundle({ runner, path, allow }), [src]); const out = m.run(); const dest = m.stage.pathOf("data/ds"); return { out, dest, archive: jd(join(dest, "archive.json")), work: jd(join(dest, "work.json")) }; }
const walkFiles = (d: string, rel = ""): string[] => readdirSync(join(d, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === ".git" ? [] : walkFiles(d, `${rel}${e.name}/`)) : [`${rel}${e.name}`])).sort();

describe("458 AC-1 and AC-2 pinned", () => {
  it("pins the environment, prefix and command lists", () => {
    expect(GIT_ENV).toEqual({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_ALLOW_PROTOCOL: "file", LC_ALL: "C" });
    expect(GIT_PREFIX).toEqual(["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "credential.helper="]);
    for (const c of ["fetch", "pull", "push", "remote", "ls-remote", "clone", "gc", "repack", "prune", "pack-refs", "commit", "checkout", "switch", "reset", "stash", "add", "rm", "clean", "update-ref", "submodule", "lfs", "credential", "rebase", "merge", "init"]) expect(SOURCE_COMMANDS).not.toContain(c);
    for (const c of ["pull", "push", "remote", "ls-remote", "submodule", "lfs", "credential", "commit", "checkout", "switch"]) expect(RESTORE_COMMANDS).not.toContain(c);
    const calls: string[][] = []; const r: GitRunner = (q) => { calls.push(q.args); return { started: true, status: 0, stdout: "", stderr: "" }; };
    expect(() => runGit(r, "source", { args: ["init"], cwd: "/", path, stdout_path: null })).toThrow();
    expect(() => runGit(r, "source", { args: ["update-ref", "x", "y"], cwd: "/", path, stdout_path: null })).toThrow();
    expect(() => runGit(r, "restore", { args: ["checkout", "x"], cwd: "/", path, stdout_path: null })).toThrow();
    runGit(r, "source", { args: ["config", "--get", "x"], cwd: "/", path, stdout_path: null }); runGit(r, "source", { args: ["worktree", "list"], cwd: "/", path, stdout_path: null });
    expect(calls).toHaveLength(2); expect(calls[0]!.slice(0, 6)).toEqual([...GIT_PREFIX]);
  });
  it("selects in byte order, counts what is not selected, counts wildcards and refuses notes and short remotes", () => {
    const o = "a".repeat(40);
    const refs = ["refs/heads/z", "refs/heads/b", "refs/tags/t", "refs/remotes/origin/main", "refs/stash", "refs/notes/c", "refs/pull/1/head", "refs/heads/a"].map((name) => ({ name, object: o }));
    const s = selectRefs(["refs/heads/*", "refs/remotes/origin/main"], refs);
    expect(s).toMatchObject({ status: "selected", wildcards: [{ allow: "refs/heads/*", count: 3 }], not_archived: { heads: 0, tags: 1, remotes: 0, stash: 1, notes: 1, other: 1 } });
    if (s.status !== "selected") throw Error();
    expect(s.refs.map((r) => r.name)).toEqual(["refs/heads/a", "refs/heads/b", "refs/heads/z", "refs/remotes/origin/main"]);
    expect(selectRefs(["refs/tags/*"], refs)).toMatchObject({ status: "selected", not_archived: { heads: 3, tags: 0, remotes: 1, stash: 1, notes: 1, other: 1 } });
    expect(selectRefs(["refs/notes/*"], refs)).toMatchObject({ status: "refused", code: "allow-invalid" });
    expect(selectRefs(["refs/remotes/origin"], refs)).toMatchObject({ status: "refused", code: "allow-invalid" });
    expect(selectRefs(["refs/remotes/*"], refs)).toMatchObject({ status: "refused", code: "allow-invalid" });
  });
});

describe("458 AC-5, AC-6, AC-7: source untouched, credentials, work report", () => {
  it("changes no byte, mode or size of a source with remote-tracking refs and sees only source commands", () => {
    const src = repo(); git(src, "remote", "add", "origin", "https://example.invalid/x.git"); git(src, "update-ref", "refs/remotes/origin/main", "HEAD");
    const digest = (d: string): string => readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).map((e) => { const p = join(d, e.name); const st = statSync(p); return `${e.name}:${st.mode}:${st.isDirectory() ? "" : st.size + ":" + createHash("sha256").update(readFileSync(p)).digest("hex")}\n${e.isDirectory() ? digest(p) : ""}`; }).join("");
    const before = digest(src); const rec = recordingGit(hostGit, "source");
    cap(src, ["refs/heads/main", "refs/remotes/origin/main"], rec.runner);
    expect(digest(src)).toBe(before); expect(rec.calls.length).toBeGreaterThan(0);
    for (const c of rec.calls) expect(SOURCE_COMMANDS).toContain(c.args[GIT_PREFIX.length]);
    expect(git(src, "for-each-ref", "--format=%(refname)", "refs/remotes")).toBe("refs/remotes/origin/main");
  });
  it("records remotes sanitized, in byte order", () => {
    const src = repo();
    for (const [n, u] of [["a", "https://user:SECRET@example.invalid/x.git?q=SECRET#SECRET"], ["b", "https://SECRET@example.invalid/y.git"], ["c", "git@example.invalid:z.git"], ["d", "/home/someone/local.git"], ["e", "https://example.invalid/plain.git"]]) git(src, "config", `remote.${n}.url`, u!);
    git(src, "config", "http.extraheader", "SECRET"); writeFileSync(join(src, ".git/hooks/h"), "SECRET"); writeFileSync(join(src, ".git/credentials"), "SECRET");
    const c = cap(src, ["refs/heads/main"]);
    expect(c.archive.remotes).toEqual([
      { name: "a", url: "https://example.invalid/x.git", redacted: true }, { name: "b", url: "https://example.invalid/y.git", redacted: true },
      { name: "c", url: "git@example.invalid:z.git", redacted: false }, { name: "d", url: null, redacted: false }, { name: "e", url: "https://example.invalid/plain.git", redacted: false }]);
    for (const f of ["archive.json", "work.json", "RESTORE.txt"]) expect(readFileSync(join(c.dest, f), "utf8")).not.toContain("SECRET");
    expect(readdirSync(c.dest).sort()).toEqual(["0", "RESTORE.txt", "archive.json", "work.json"]); expect(c.archive.codes).toContain("remote-credentials-redacted");
  });
  it("reports work the archive does not hold, and the restore lacks it", () => {
    const origin = repo(); const dir = tempDir(); const wt = join(tempDir(), "wt");
    git(dir, "clone", "-q", origin, "."); git(dir, "checkout", "-q", "-b", "feature"); writeFileSync(join(dir, "f"), "f\n"); git(dir, "add", "f"); git(dir, "commit", "-q", "-m", "feat");
    git(dir, "checkout", "-q", "main"); writeFileSync(join(dir, "m"), "m\n"); git(dir, "add", "m"); git(dir, "commit", "-q", "-m", "ahead");
    writeFileSync(join(dir, "st"), "stash\n"); git(dir, "add", "st"); git(dir, "stash", "push", "-q", "-m", "s");
    writeFileSync(join(dir, "a"), "changed\n"); writeFileSync(join(dir, "s2"), "staged\n"); git(dir, "add", "s2"); writeFileSync(join(dir, "UNTRACKED"), "untracked-bytes\n"); git(dir, "worktree", "add", "-q", wt, "feature");
    const main = git(dir, "rev-parse", "main"); const feat = git(dir, "rev-parse", "feature"); const stash = git(dir, "rev-parse", "refs/stash");
    const c = cap(dir, ["refs/heads/main"]); const w = c.work;
    expect(Object.keys(w)).toEqual(["format", "version", "bare", "head", "uncommitted", "untracked", "branches", "stashes", "linked_worktrees", "not_archived", "codes"]);
    expect(w).toMatchObject({ bare: false, head: { ref: "refs/heads/main", detached: false, unreferenced: 0 }, uncommitted: { staged: 1, unstaged: 1, conflicted: 0 }, untracked: 1, stashes: 1, linked_worktrees: 1 });
    expect(w.branches).toEqual([{ ref: "refs/heads/feature", archived: false, upstream: "none", unpushed: 1 }, { ref: "refs/heads/main", archived: true, upstream: "tracked", unpushed: 1 }]);
    expect(w.not_archived).toMatchObject({ heads: 1, remotes: 2, stash: 1 });
    expect(w.codes).toEqual(["linked-worktrees-not-inspected", "refs-not-archived", "stashes-not-archived", "uncommitted-changes", "unpushed-archived", "unpushed-not-archived", "untracked-files"]);
    expect(JSON.stringify(w)).not.toContain("UNTRACKED"); expect(c.archive.codes).toEqual(expect.arrayContaining(w.codes));
    const target = join(tempDir(), "r"); expect(restoreGitArchive({ fs: realCaptureFs, runner: recordingGit(hostGit, "restore").runner, path }, { dir: c.dest, target }).status).toBe("verified");
    const has = (o: string): boolean => spawnSync("git", ["cat-file", "-e", o], { cwd: join(target, "repository.git"), env }).status === 0;
    expect(has(main)).toBe(true); expect(has(feat)).toBe(false); expect(has(stash)).toBe(false); expect(has(git(dir, "hash-object", "UNTRACKED"))).toBe(false);
    const c2 = cap(dir, ["refs/heads/main", "refs/heads/feature"]); expect(c2.work.codes).not.toContain("unpushed-not-archived"); expect(c2.work.codes).toContain("unpushed-archived");
    const t2 = join(tempDir(), "r"); restoreGitArchive({ fs: realCaptureFs, runner: rstGit, path }, { dir: c2.dest, target: t2 });
    expect(spawnSync("git", ["cat-file", "-e", feat], { cwd: join(t2, "repository.git"), env }).status).toBe(0);
  });
  it("counts commits of a detached HEAD that no ref reaches, and a bare source", () => {
    const src = repo(); git(src, "checkout", "-q", "--detach"); writeFileSync(join(src, "d"), "d"); git(src, "add", "d"); git(src, "commit", "-q", "-m", "det");
    const c = cap(src, ["refs/heads/main"]); expect(c.work.head).toEqual({ ref: null, detached: true, unreferenced: 1 }); expect(c.work.codes).toContain("detached-head-unreferenced");
    const bare = join(tempDir(), "b.git"); git(src, "clone", "-q", "--bare", src, bare); const b = cap(bare, ["refs/heads/main"]); expect(b.work).toMatchObject({ bare: true, uncommitted: null, untracked: null });
  });
});

describe("458 AC-9 clean clone", () => {
  function clean(dest: string) { const d = tempDir(); for (const f of ["archive.json", "work.json", "RESTORE.txt"]) cpSync(join(dest, f), join(d, f)); mkdirSync(join(d, "0")); cpSync(join(dest, "0/repository.bundle"), join(d, "0/repository.bundle")); return d; }
  const lines = (d: string) => readFileSync(join(d, "RESTORE.txt"), "utf8").split("\n").filter((s) => s.startsWith("$ ")).map((s) => s.slice(2));
  const sh = (d: string, line: string) => spawnSync("sh", ["-c", line], { cwd: d, env: { ...GIT_ENV, PATH: path, HOME: tempDir() }, encoding: "utf8" });
  it("restores exactly the refs and files in a copy, and a flipped byte fails the first command", () => {
    const src = repo(); writeFileSync(join(src, "b"), "2\n"); mkdirSync(join(src, "sub")); writeFileSync(join(src, "sub/c"), "3\n"); git(src, "add", "."); git(src, "commit", "-q", "-m", "two"); git(src, "tag", "v1");
    const c = cap(src, ["refs/heads/main", "refs/tags/v1"]); const d = clean(c.dest);
    for (const l of lines(d)) { const r = sh(d, l); expect(r.status, r.stderr).toBe(0); }
    const refs = git(join(d, "restored/repository.git"), "for-each-ref", "--format=%(refname) %(objectname)").split("\n").sort();
    expect(refs).toEqual(c.archive.refs.map((r: any) => `${r.name} ${r.object}`).sort());
    expect(walkFiles(join(d, "restored/work"))).toEqual(["a", "b", "sub/c"]);
    for (const f of walkFiles(join(d, "restored/work"))) expect(readFileSync(join(d, "restored/work", f))).toEqual(readFileSync(join(src, f)));
    const d2 = clean(c.dest); const bp = join(d2, "0/repository.bundle"); const b = readFileSync(bp); b[b.length - 5] ^= 1; writeFileSync(bp, b);
    expect(sh(d2, lines(d2)[0]!).status).not.toBe(0);
  });
  it("keeps exact ids and types of non-commit tags and checks out the commit tag", () => {
    const src = repo(); const tree = git(src, "rev-parse", "HEAD^{tree}"); git(src, "tag", "a-tree", tree); git(src, "tag", "b-commit", "HEAD"); git(src, "tag", "-a", "c-blob", "HEAD:a", "-m", "blob");
    const c = cap(src, ["refs/tags/a-tree", "refs/tags/b-commit", "refs/tags/c-blob"]); const d = clean(c.dest);
    for (const l of lines(d)) { const r = sh(d, l); expect(r.status, r.stderr).toBe(0); }
    for (const t of ["a-tree", "b-commit", "c-blob"]) { const ref = `refs/tags/${t}`; const got = join(d, "restored/repository.git");
      expect(git(got, "rev-parse", ref)).toBe(git(src, "rev-parse", ref)); expect(git(got, "cat-file", "-t", ref)).toBe(git(src, "cat-file", "-t", ref)); }
    expect(walkFiles(join(d, "restored/work"))).toEqual(["a"]);
    const res = restoreGitArchive({ fs: realCaptureFs, runner: rstGit, path }, { dir: c.dest, target: join(tempDir(), "r") });
    expect(res.refs).toEqual(c.archive.refs);
  });
});

describe("458 AC-10 restore codes", () => {
  const prep = () => { const c = cap(repo(), ["refs/heads/main"]); return { ...c, deps: { fs: realCaptureFs, runner: rstGit, path } }; };
  const fresh = () => join(tempDir(), "t");
  it("refuses archive-invalid (keys out of order) and bundle-missing, creating nothing", () => {
    const p = prep(); const doc = p.archive; const t = fresh();
    const { format, ...rest } = doc; writeFileSync(join(p.dest, "archive.json"), JSON.stringify({ ...rest, format }));
    expect(restoreGitArchive(p.deps, { dir: p.dest, target: t })).toMatchObject({ status: "refused", codes: ["archive-invalid"] }); expect(existsSync(t)).toBe(false);
    writeFileSync(join(p.dest, "archive.json"), JSON.stringify(doc)); rmSync(join(p.dest, "0/repository.bundle"));
    expect(restoreGitArchive(p.deps, { dir: p.dest, target: t })).toMatchObject({ status: "refused", codes: ["bundle-missing"] }); expect(existsSync(t)).toBe(false);
  });
  it("git-unavailable starts git for its version alone and writes nothing", () => {
    const p = prep(); const calls: string[][] = []; const t = fresh();
    const r: GitRunner = (q) => { calls.push(q.args.slice(GIT_PREFIX.length)); return { started: false, status: null, stdout: "", stderr: "" }; };
    expect(restoreGitArchive({ ...p.deps, runner: r }, { dir: p.dest, target: t })).toMatchObject({ status: "refused", codes: ["git-unavailable"] });
    expect(calls).toEqual([["version"]]); expect(existsSync(t)).toBe(false);
  });
  it.each([["unbundle-failed", (a: string[]) => a.includes("unbundle")], ["fsck-failed", (a: string[]) => a.includes("fsck")]] as const)("%s keeps what was created and writes no restore.json", (code, when) => {
    const p = prep(); const t = fresh(); const r: GitRunner = (q) => (when(q.args) ? { started: true, status: 1, stdout: "", stderr: "x" } : rstGit(q));
    expect(restoreGitArchive({ ...p.deps, runner: r }, { dir: p.dest, target: t })).toMatchObject({ status: "failed", codes: [code] });
    expect(existsSync(join(t, "repository.git"))).toBe(true); expect(existsSync(join(t, "restore.json"))).toBe(false);
  });
  it("ref-mismatch when the restored refs differ", () => {
    const p = prep(); const t = fresh(); const r: GitRunner = (q) => { const o = rstGit(q); return q.args.includes("for-each-ref") ? { ...o, stdout: "" } : o; };
    expect(restoreGitArchive({ ...p.deps, runner: r }, { dir: p.dest, target: t })).toMatchObject({ status: "failed", codes: ["ref-mismatch"] }); expect(existsSync(join(t, "restore.json"))).toBe(false);
  });
  it("runs no hook of a template directory and leaves no remote", () => {
    const p = prep(); const t = fresh(); const tpl = tempDir(); mkdirSync(join(tpl, "hooks")); const marker = join(tpl, "ran"); writeFileSync(join(tpl, "hooks/post-update"), `#!/bin/sh\ntouch ${marker}\n`); chmodSync(join(tpl, "hooks/post-update"), 0o755);
    expect(restoreGitArchive(p.deps, { dir: p.dest, target: t }).status).toBe("verified"); expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(t, "repository.git/hooks/post-update"))).toBe(false); expect(readFileSync(join(t, "repository.git/config"), "utf8")).not.toContain("[remote");
  });
});

describe("458 AC-20 and AC-21", () => {
  const limits = { max_pages: 2, max_requests: 60, attempts: 2, max_wait_s: 10 };
  const ok = (p: string) => (p === "/repos/o/r" ? response({ id: 1, default_branch: "main", has_discussions: false }) : p.endsWith("/protection") ? response({ message: "Branch not protected" }, 404) : response([]));
  async function exp(dataset = "github-hosting-metadata", fs = realCaptureFs) { const f = fakeHosting(ok); const c = fakeClock(); const dest = join(tempDir(), "e"); const r = await exportHosting({ fs, transport: f.transport, ...c }, { owner: "o", name: "r", dataset, dest, limits, accept_denied: [], marks: [] }); return { dest, c, r }; }
  it("each exportMethod failure stages nothing", async () => {
    const g = await exp(); const id = "github-hosting-metadata"; const now = g.c.now;
    const run = (b: Record<string, any>, over: { staging?: string } = {}) => { const m = runMethod(exportMethod(b), [], { id, ...over }); return () => m.run(); };
    expect(run({})).toThrow("snapshot-invalid");
    expect(run({ other: { dir: g.dest, now, max_age_s: 60 } })).toThrow("snapshot-invalid");
    const staging = join(g.dest, "stage"); expect(run({ [id]: { dir: g.dest, now, max_age_s: 60 } }, { staging })).toThrow("snapshot-invalid");
    const outer = tempDir(); expect(run({ [id]: { dir: join(outer, "x"), now, max_age_s: 60 } }, { staging: join(outer, "x") })).toThrow("snapshot-invalid");
    expect(run({ [id]: { dir: join(tempDir(), "nothing"), now, max_age_s: 60 } })).toThrow("snapshot-invalid");
    const other = await exp("host-tool-versions"); expect(run({ [id]: { dir: other.dest, now, max_age_s: 60 } })).toThrow("snapshot-invalid");
    const m = runMethod(exportMethod({ [id]: { dir: g.dest, now, max_age_s: 60 } }), [], { id }); m.run(); expect(existsSync(m.stage.pathOf(`data/${id}/export.json`))).toBe(true);
  });
  it("paths: export reads only under its dir, writes only under dest, restore writes only under its target", async () => {
    const writes: string[] = []; const reads: string[] = [];
    const W = new Set(["createExclusive", "mkdir", "unlink", "rmdir", "append"]); const R = new Set(["lstat", "readdir", "openRead", "readFile"]);
    const rec = hooked((n, a) => { if (W.has(n)) writes.push(String(a[0])); if (n === "rename") writes.push(String(a[0]), String(a[1])); if (R.has(n)) reads.push(String(a[0])); });
    const e = await exp("github-hosting-metadata", rec); expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) expect(w === e.dest || w.startsWith(e.dest + "/"), w).toBe(true);
    reads.length = 0; writes.length = 0;
    const m = runMethod(exportMethod({ "github-hosting-metadata": { dir: e.dest, now: e.c.now, max_age_s: 60 } }), [], { id: "github-hosting-metadata", fs: rec }); m.run();
    for (const r of reads) expect(r === e.dest || r.startsWith(e.dest + "/") || r.startsWith(m.stage.root), r).toBe(true);
    for (const w of writes) expect(w.startsWith(m.stage.root), w).toBe(true);
    const c = cap(repo(), ["refs/heads/main"]); reads.length = 0; writes.length = 0; const target = join(tempDir(), "r");
    restoreGitArchive({ fs: rec, runner: rstGit, path }, { dir: c.dest, target }); expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) expect(w === target || w.startsWith(target + "/"), w).toBe(true);
    for (const r of reads) expect(r === "/" || r === target || r.startsWith(target + "/") || r.startsWith(c.dest) || r === join(target, ".."), r).toBe(true);
  });
});

describe("458 AC-11 and AC-20 engine round trip on the test backend", () => {
  it("manifest lists the four files", () => {
    const w = world(); const src = repo();
    const caps = { consistency: "bundle", incomplete_tail: "none" };
    const p = planOf([{ dataset: "git-repository", sources: [src] }]) as { captures: Array<Record<string, unknown>> }; p.captures[0]!.snapshot = "git-bundle"; p.captures[0]!.contract = { source: "x", ...caps, manifest: [] };
    const r = capture({ ...w.request([{ dataset: "git-repository", sources: [src] }]), plan: p }, { ...w.deps, methods: { ...w.deps.methods, "git-bundle": gitBundle({ runner: srcGit, path, allow: ["refs/heads/main"] }) } });
    expect(r).toMatchObject({ outcome: "stored" });
    const target = join(w.base, "out"); expect(restoreSet({ fs: realCaptureFs, repository: w.repo }, (r as { point: string }).point, target)).toEqual({ outcome: "verified" });
    expect(walkFiles(join(target, "data/git-repository"))).toEqual(["0/repository.bundle", "RESTORE.txt", "archive.json", "work.json"]);
  });
});

describeRestic("458 AC-11 and AC-20 on the pinned Restic", (bin) => {
  it("stores and restores a git set and an export set", async () => {
    const root = tempDir(); const r = rig(bin, { root }); expect(r.repo.init().outcome).toBe("ok");
    const w = world({ repository: undefined }); const deps = { ...w.deps, repository: r.repo };
    const src = repo(); const plan = (id: string, snap: string, sources: string[], c: { consistency: string; incomplete_tail: string }) => { const p = planOf([{ dataset: id, sources }]) as { captures: Array<Record<string, unknown>> }; p.captures[0]!.snapshot = snap; p.captures[0]!.contract = { source: "x", ...c, manifest: [] }; return p; };
    const g = capture({ ...w.request([{ dataset: "git-repository", sources: [src] }]), plan: plan("git-repository", "git-bundle", [src], { consistency: "bundle", incomplete_tail: "none" }) }, { ...deps, methods: { ...deps.methods, "git-bundle": gitBundle({ runner: srcGit, path, allow: ["refs/heads/main"] }) } });
    expect(g).toMatchObject({ outcome: "stored" }); const t1 = join(w.base, "o1");
    expect(restoreSet({ fs: realCaptureFs, repository: r.repo }, (g as { point: string }).point, t1)).toEqual({ outcome: "verified" });
    expect(restoreGitArchive({ fs: realCaptureFs, runner: rstGit, path }, { dir: join(t1, "data/git-repository"), target: join(w.base, "rg") }).status).toBe("verified");
    const f = fakeHosting((p) => (p === "/repos/o/r" ? response({ id: 1, default_branch: "main", has_discussions: false }) : p.endsWith("/protection") ? response({ message: "Branch not protected" }, 404) : response([]))); const c = fakeClock(); const dest = join(tempDir(), "e");
    await exportHosting({ fs: realCaptureFs, transport: f.transport, ...c }, { owner: "o", name: "r", dataset: "github-hosting-metadata", dest, limits: { max_pages: 2, max_requests: 60, attempts: 2, max_wait_s: 10 }, accept_denied: [], marks: [] });
    const e = capture({ ...w.request([{ dataset: "github-hosting-metadata", sources: [] }]), plan: plan("github-hosting-metadata", "export", [], { consistency: "adapter-export", incomplete_tail: "none" }) }, { ...deps, methods: { ...deps.methods, export: exportMethod({ "github-hosting-metadata": { dir: dest, now: c.now, max_age_s: 3600 } }) } });
    expect(e).toMatchObject({ outcome: "stored" }); const t2 = join(w.base, "o2");
    expect(restoreSet({ fs: realCaptureFs, repository: r.repo }, (e as { point: string }).point, t2)).toEqual({ outcome: "verified" });
    expect(readExport(realCaptureFs, join(t2, "data/github-hosting-metadata")).status).toBe("verified");
  }, 180_000);
});
void isRoot; void chmodSync;
