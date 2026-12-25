import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs } from "../src/capture-fs.ts";
import { GIT_ENV, GIT_PREFIX, SOURCE_COMMANDS, runGit } from "../src/git-run.ts";
import { selectRefs } from "../src/git-refs.ts";
import { gitBundle } from "../src/method-git-bundle.ts";
import { restoreGitArchive } from "../src/git-restore.ts";
import { cleanTemp, tempDir, isRoot } from "./helpers.ts";
import { runMethod } from "./method-helpers.ts";
import { hostGit, recordingGit, srcGit } from "./git-runner.ts";
afterEach(cleanTemp);
const path = process.env.PATH!;
function git(cwd: string, ...args: string[]) { const r = spawnSync("git", [...GIT_PREFIX, ...args], { cwd, env: { ...GIT_ENV, PATH: path, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" }, encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); }
export function fixture() { const dir = tempDir(); git(dir, "init", "-b", "main"); writeFileSync(join(dir, "a"), "first\n"); git(dir, "add", "a"); git(dir, "commit", "-m", "one"); return dir; }
function capture(dir: string, allow = ["refs/heads/main"]) { const rec = recordingGit(); const m = runMethod(gitBundle({ runner: rec.runner, path, allow }), [dir]); const out = m.run(); const dest = m.stage.pathOf("data/ds"); return { ...m, out, dest, archive: JSON.parse(readFileSync(join(dest, "archive.json"), "utf8")), rec }; }
function textRestore(dest: string) { const home = tempDir(); for (const line of readFileSync(join(dest, "RESTORE.txt"), "utf8").split("\n").filter((s) => s.startsWith("$ "))) { const r = spawnSync("sh", ["-c", line.slice(2)], { cwd: dest, env: { ...GIT_ENV, PATH: path, HOME: home }, encoding: "utf8" }); expect(r.status, r.stderr).toBe(0); } }
describe("458 Git boundary and explicit refs", () => {
  it("refuses unsafe commands, URL args, config writes and worktree mutations before dispatch", () => {
    let n = 0; const runner = () => { n++; return { started: true, status: 0, stdout: "", stderr: "" }; };
    for (const args of [["push"], ["config", "x", "y"], ["worktree", "add", "x"], ["rev-parse", "https://bad"]]) expect(() => runGit(runner, "source", { args, cwd: "/", path, stdout_path: null })).toThrow();
    expect(n).toBe(0); expect(SOURCE_COMMANDS).not.toContain("fetch");
    expect(Object.keys(GIT_ENV).join(" ")).not.toMatch(/TOKEN|PASSWORD|ASKPASS|PROXY|SSH|CREDENTIAL/);
    const r = spawnSync("git", ["ls-remote", "https://example.invalid/x"], { env: { ...GIT_ENV, PATH: path }, encoding: "utf8" }); expect(r.stderr).toContain("transport 'https' not allowed");
  });
  it("distinguishes empty, invalid, duplicate, unmatched and zero wildcard selections", () => {
    for (const [a, code] of [[[], "allow-empty"], [["refs/*"], "allow-invalid"], [["refs/stash"], "allow-invalid"], [["HEAD"], "allow-invalid"], [["refs/heads/a", "refs/heads/a"], "allow-duplicate"], [["refs/heads/a"], "allow-unmatched"]] as const) expect(selectRefs([...a], [])).toMatchObject({ status: "refused", code });
    expect(selectRefs(["refs/tags/*"], [])).toMatchObject({ status: "selected", refs: [], wildcards: [{ allow: "refs/tags/*", count: 0 }] });
    expect(() => runMethod(gitBundle({ runner: srcGit, path, allow: ["refs/tags/*"] }), [fixture()]).run()).toThrow("snapshot-invalid");
  });
});
describe("458 Git capture and offline restore", () => {
  it("stages exactly four files, complete refs, deterministic instructions and clean clones", () => {
    const dir = fixture(); const c = capture(dir); expect(c.out.files).toHaveLength(4);
    expect(Object.keys(c.archive)).toEqual(["format", "version", "git_version", "object_format", "bundle", "allow", "refs", "head", "remotes", "unsupported", "found", "codes"]);
    expect(readFileSync(join(c.dest, "RESTORE.txt"), "utf8")).toBe(readFileSync(join(capture(dir).dest, "RESTORE.txt"), "utf8"));
    textRestore(c.dest); expect(readFileSync(join(c.dest, "restored/work/a"), "utf8")).toBe("first\n");
    const target = join(tempDir(), "restore"); const rec = recordingGit(); expect(restoreGitArchive({ fs: realCaptureFs, runner: rec.runner, path }, { dir: c.dest, target })).toMatchObject({ status: "verified", refs: c.archive.refs });
    expect(existsSync(join(target, "restore.json"))).toBe(true); expect(existsSync(join(target, "work"))).toBe(false);
  });
  it.each([false, true])("preserves noncommit tags, nested annotations=%s and chooses the first commit-capable ref", (annotated) => {
    const dir = fixture(); const tree = git(dir, "rev-parse", "HEAD^{tree}");
    if (annotated) { git(dir, "tag", "-a", "inner", tree, "-m", "tree"); git(dir, "tag", "-a", "a-tree", "inner", "-m", "nested"); git(dir, "tag", "-a", "b-commit", "HEAD", "-m", "commit"); }
    else { git(dir, "tag", "a-tree", tree); git(dir, "tag", "b-commit", "HEAD"); }
    const listing = (d: string, names: string[]): string => git(d, "for-each-ref", "--format=%(refname) %(objectname) %(objecttype)", ...names);
    const c = capture(dir, ["refs/tags/a-tree", "refs/tags/b-commit"]); textRestore(c.dest); expect(readFileSync(join(c.dest, "restored/work/a"), "utf8")).toBe("first\n");
    const t1 = join(tempDir(), "r"); const r1 = restoreGitArchive({ fs: realCaptureFs, runner: recordingGit(hostGit, "restore").runner, path }, { dir: c.dest, target: t1 });
    expect(r1.status).toBe("verified"); expect(r1.refs).toEqual(c.archive.refs);
    expect(listing(join(t1, "repository.git"), [])).toBe(listing(dir, ["refs/tags/a-tree", "refs/tags/b-commit"]));
    expect(listing(join(c.dest, "restored/repository.git"), [])).toBe(listing(dir, ["refs/tags/a-tree", "refs/tags/b-commit"]));
    git(dir, "tag", "a-blob", "HEAD:a"); git(dir, "tag", "-a", "z-blob", "HEAD:a", "-m", "blob");
    const names = ["refs/tags/a-tree", "refs/tags/a-blob", "refs/tags/z-blob"];
    const bare = capture(dir, names); textRestore(bare.dest); expect(existsSync(join(bare.dest, "restored/work"))).toBe(false);
    const t2 = join(tempDir(), "r"); const r2 = restoreGitArchive({ fs: realCaptureFs, runner: recordingGit(hostGit, "restore").runner, path }, { dir: bare.dest, target: t2 });
    expect(r2.status).toBe("verified"); expect(r2.refs).toEqual(bare.archive.refs); expect(r2.refs).toHaveLength(3);
    const want = listing(dir, names); expect(want).toContain("blob"); expect(want).toContain("tag");
    expect(listing(join(t2, "repository.git"), [])).toBe(want); expect(listing(join(bare.dest, "restored/repository.git"), [])).toBe(want);
    expect(existsSync(join(t2, "work"))).toBe(false);
  });
  it("redacts credentials, reports work separately and leaves every source byte unchanged", () => {
    const dir = fixture(); git(dir, "config", "remote.origin.url", "https://user:SECRET@example.invalid/x?SECRET#SECRET"); git(dir, "config", "http.extraheader", "SECRET"); writeFileSync(join(dir, ".git/hooks/canary"), "SECRET"); writeFileSync(join(dir, ".git/credentials"), "SECRET");
    writeFileSync(join(dir, "a"), "changed"); writeFileSync(join(dir, "untracked"), "SECRET");
    const digest = (d: string): string => readdirSync(d, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)).map((e) => e.isDirectory() ? e.name + digest(join(d,e.name)) : e.name + readFileSync(join(d,e.name)).toString("hex")).join("");
    const before = digest(dir); const c = capture(dir); expect(digest(dir)).toBe(before);
    for (const f of ["archive.json", "work.json", "RESTORE.txt"]) expect(readFileSync(join(c.dest, f), "utf8")).not.toContain("SECRET");
    expect(c.archive.codes).toContain("remote-credentials-redacted"); expect(JSON.parse(readFileSync(join(c.dest,"work.json"),"utf8"))).toMatchObject({ untracked: 1, uncommitted: { unstaged: 1 } });
    if (!isRoot()) { const lock = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p=join(d,e.name); if(e.isDirectory()) lock(p); else chmodSync(p,0o444); } chmodSync(d,0o555); }; lock(dir); expect(capture(dir).out.files).toHaveLength(4); }
  });
  it("rejects partial, shallow, missing, malformed sources, missing git and bad restore paths", () => {
    const dir = fixture(); git(dir,"config","extensions.partialClone","origin"); expect(() => capture(dir)).toThrow("snapshot-invalid");
    git(dir,"config","--unset","extensions.partialClone"); writeFileSync(join(dir,".git/shallow"),git(dir,"rev-parse","HEAD")+"\n"); expect(() => capture(dir)).toThrow("snapshot-invalid");
    const unavailable = () => ({ started: false, status: null, stdout: "", stderr: "" });
    expect(() => runMethod(gitBundle({ runner: unavailable, path, allow:["refs/heads/main"] }),[fixture()]).run()).toThrow("snapshot-invalid");
    const c=capture(fixture()); expect(restoreGitArchive({fs:realCaptureFs,runner:unavailable,path},{dir:c.dest,target:join(tempDir(),"r")})).toMatchObject({status:"refused",codes:["git-unavailable"]});
    expect(restoreGitArchive({fs:realCaptureFs,runner:recordingGit().runner,path},{dir:c.dest,target:"relative"}).codes).toContain("path-invalid");
    const b=join(c.dest,"0/repository.bundle"); const bytes=readFileSync(b); bytes[bytes.length-1]^=1; writeFileSync(b,bytes);
    expect(restoreGitArchive({fs:realCaptureFs,runner:recordingGit().runner,path},{dir:c.dest,target:join(tempDir(),"r")}).codes).toContain("bundle-digest-mismatch");
  });
});
