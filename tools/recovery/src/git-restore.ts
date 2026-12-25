// Restore of an archive into an empty target (spec 458 AC-10). Reads and writes through the given CaptureFs; runs git only through the given runner.
import { dirname, join } from "node:path";
import type { CaptureFs } from "./capture-fs.ts";
import { runGit, type GitRunner } from "./git-run.ts";
import { parseArchive, readBundle } from "./git-bundle-format.ts";

export interface RestoreDeps { fs: CaptureFs; runner: GitRunner; path: string }
export interface RestoreRequest { dir: string; target: string }
export type RestoreResult = { status: "refused" | "failed" | "verified"; codes: string[]; refs: Array<{ name: string; object: string }> };

const absSafe = (p: string): boolean => p.startsWith("/") && p.split("/").slice(1).every((s) => s !== "." && s !== ".." );
const inside = (a: string, b: string): boolean => a === b || a.startsWith(b.endsWith("/") ? b : `${b}/`);
const exists = (fs: CaptureFs, p: string): ReturnType<CaptureFs["lstat"]> | null => { try { return fs.lstat(p); } catch (e) { if ((e as { code?: string }).code === "ENOENT") return null; throw e; } };

export function restoreGitArchive(deps: RestoreDeps, request: RestoreRequest): RestoreResult {
  const { fs } = deps; const { dir, target } = request;
  const codes: string[] = [];
  const git = (args: string[], cwd: string, out: string | null = null) => runGit(deps.runner, "restore", { args, cwd, path: deps.path, stdout_path: out });
  const pathsOk = absSafe(dir) && absSafe(target);
  if (!pathsOk) codes.push("path-invalid");
  if (pathsOk && (inside(dir, target) || inside(target, dir))) codes.push("path-overlap");
  if (pathsOk) {
    const t = exists(fs, target);
    if (t !== null) { if (t.kind !== "dir" || fs.readdir(target).length > 0) codes.push("target-not-empty"); }
    else { const p = exists(fs, dirname(target)); if (p === null || p.kind !== "dir") codes.push("path-invalid"); }
  }
  const v = git(["version"], pathsOk && exists(fs, "/") ? "/" : "/");
  if (!v.started || v.status !== 0) codes.push("git-unavailable");
  let doc = null as ReturnType<typeof parseArchive>;
  let bundle: ReturnType<typeof readBundle> = null;
  if (pathsOk) {
    try { doc = parseArchive(Buffer.from(fs.readFile(join(dir, "archive.json"))).toString("utf8")); } catch { doc = null; }
    if (doc === null) codes.push("archive-invalid");
    else {
      const bp = join(dir, doc.bundle.path);
      const st = exists(fs, bp);
      if (st === null || st.kind !== "file") codes.push("bundle-missing");
      else {
        try { bundle = readBundle(fs, bp); } catch { codes.push("bundle-missing"); }
        if (bundle !== null && (bundle.bytes !== doc.bundle.bytes || bundle.sha256 !== doc.bundle.sha256)) codes.push("bundle-digest-mismatch");
        else if (bundle === null && !codes.includes("bundle-missing")) codes.push("bundle-incomplete");
        else if (bundle !== null && (bundle.header.prerequisites.length > 0 || JSON.stringify([...bundle.header.heads].sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)))) !== JSON.stringify(doc.refs))) codes.push("bundle-incomplete");
      }
    }
  }
  const empty: RestoreResult["refs"] = [];
  if (codes.length > 0 || doc === null || bundle === null) return { status: "refused", codes, refs: empty };

  const fail = (code: string): RestoreResult => ({ status: "failed", codes: [code], refs: empty });
  if (exists(fs, target) === null) fs.mkdir(target);
  const repo = join(target, "repository.git");
  const initArgs = ["init", "--bare", "--quiet", "--template=", `--object-format=${bundle.header.object_format}`];
  if (doc.head.archived && doc.head.ref !== null && /^refs\/heads\/[A-Za-z0-9._\/-]+$/.test(doc.head.ref)) initArgs.push(`--initial-branch=${doc.head.ref.slice("refs/heads/".length)}`);
  initArgs.push("repository.git");
  const i = git(initArgs, target);
  if (!i.started || i.status !== 0) return fail("unbundle-failed");
  const u = git(["bundle", "unbundle", join(dir, doc.bundle.path)], repo);
  if (!u.started || u.status !== 0) return fail("unbundle-failed");
  for (const r of doc.refs) {
    const x = git(["update-ref", r.name, r.object], repo);
    if (!x.started || x.status !== 0) return fail("unbundle-failed");
  }
  const f = git(["fsck", "--full"], repo);
  if (!f.started || f.status !== 0) return fail("fsck-failed");
  const l = git(["for-each-ref", "--format=%(objectname) %(refname)"], repo);
  const got = l.stdout.split("\n").filter((x) => x !== "");
  const want = doc.refs.map((r) => `${r.object} ${r.name}`);
  if (!l.started || l.status !== 0 || got.length !== want.length || got.some((g, k) => g !== want[k])) return fail("ref-mismatch");
  const body = Buffer.from(JSON.stringify({ format: "panelator-recovery-git-restore", version: 1, bundle_sha256: bundle.sha256, refs: doc.refs, git_version: doc.git_version }, null, 2) + "\n");
  const fd = fs.createExclusive(join(target, "restore.json"));
  try { fs.write(fd, body, body.length); } finally { fs.close(fd); }
  return { status: "verified", codes: [], refs: doc.refs };
}
