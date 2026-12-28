import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, realpath, rm, writeFile, type FileHandle } from "node:fs/promises";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { pipeline } from "node:stream/promises";

const exec = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<{ stdout: string; stderr: string }> {
  return exec("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

async function gitBytes(cwd: string, ...args: string[]): Promise<Buffer> {
  return (await exec("git", args, { cwd, encoding: "buffer", maxBuffer: 64 * 1024 * 1024 })).stdout;
}

/** Split NUL-terminated git output (`-z`) into records. */
function nulRecords(out: string): string[] {
  return out.split("\0").filter(Boolean);
}

async function gitPath(cwd: string, name: string): Promise<string> {
  const p = (await git(cwd, "rev-parse", "--git-path", name)).stdout.trim();
  return isAbsolute(p) ? p : join(cwd, p);
}

/** Spec 523: removes the branch's upstream (remote and merge settings); a branch with none is no error. */
async function clearUpstream(cwd: string, branch: string): Promise<void> {
  for (const key of ["remote", "merge"]) {
    try {
      await git(cwd, "config", "--unset-all", `branch.${branch}.${key}`);
    } catch (e) {
      // exit 5: the key is not set
      if ((e as { code?: number }).code !== 5) throw e;
    }
  }
}

export async function ensureWorktree(repo: string, worktreesDir: string, issue: number, base = "origin/main"): Promise<{ path: string; branch: string; created: boolean }> {
  const branch = `issue-${issue}`;
  const path = join(worktreesDir, branch);
  if (existsSync(join(path, ".git"))) return { path, branch, created: false };
  await mkdir(worktreesDir, { recursive: true });
  await git(repo, "worktree", "add", "--no-track", "-B", branch, path, base);
  await clearUpstream(path, branch);
  return { path, branch, created: true };
}

export interface GitIdentity {
  name: string;
  email: string;
}

/** Spec 201 AC-1: the files whose `## Children` appends the rebase may resolve. */
export function isDesignPath(path: string): boolean {
  return path === "docs/delivery-system-design.md" || path === "docs/product-spec.md" || /^docs\/designs\/[^/]+\.md$/.test(path);
}

/** Spec 201 AC-1: whole Children bullets: at least one line, the first a `- ` bullet, the rest bullets or indented, none blank. */
function wholeBullets(lines: string[]): boolean {
  if (lines.length === 0 || !lines[0].startsWith("- ")) return false;
  return lines.every((l) => l.trim() !== "" && (l.startsWith("- ") || l.startsWith(" ")));
}

/**
 * Spec 201 AC-1, AC-3: the text of a file git left with diff3 conflict markers, with every hunk replaced by main's side then
 * the branch's, or null when a hunk is not two sets of Children bullets added at the same point (an empty base part, under a
 * `## Children` heading). `main` names main's side: `ours` (`<<<<<<<`) in a rebase, `theirs` (`>>>>>>>`) in a merge.
 */
export function resolveChildrenAppends(text: string, main: "ours" | "theirs"): string | null {
  const lines = text.split("\n");
  const out: string[] = [];
  let heading: string | null = null;
  let hunks = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!isMarker(line, "<")) {
      if (isMarker(line, "|") || isMarker(line, "=") || isMarker(line, ">")) return null;
      if (line.startsWith("## ")) heading = line.replace(/\r$/, "");
      out.push(line);
      continue;
    }
    const ours: string[] = [];
    const base: string[] = [];
    const theirs: string[] = [];
    let part: string[] | null = ours;
    let j = i + 1;
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (isMarker(l, "<")) return null;
      if (isMarker(l, "|")) { if (part !== ours) return null; part = base; continue; }
      if (isMarker(l, "=")) { if (part !== base) return null; part = theirs; continue; }
      if (isMarker(l, ">")) { if (part !== theirs) return null; part = null; break; }
      part.push(l);
    }
    if (part !== null) return null; // an unterminated hunk, or one without a diff3 base part
    if (base.length > 0 || heading !== "## Children" || !wholeBullets(ours) || !wholeBullets(theirs)) return null;
    out.push(...(main === "ours" ? [...ours, ...theirs] : [...theirs, ...ours]));
    hunks++;
    i = j;
  }
  return hunks > 0 ? out.join("\n") : null;
}

function isMarker(line: string, c: "<" | "|" | "=" | ">"): boolean {
  const m = c.repeat(7);
  if (c === "=") return line === m || line === `${m}\r`;
  return line === m || line.startsWith(`${m} `) || line === `${m}\r`;
}

/** Spec 201: git run so conflicts carry diff3 markers and English messages, with the bot as committer and no editor. */
function mergeArgs(identity?: GitIdentity): string[] {
  const ident = identity ? ["-c", `user.name=${identity.name}`, "-c", `user.email=${identity.email}`] : [];
  return ["-c", "merge.conflictStyle=diff3", ...ident];
}

async function gitMerging(cwd: string, identity: GitIdentity | undefined, ...args: string[]): Promise<{ stdout: string; stderr: string }> {
  return exec("git", [...mergeArgs(identity), ...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_EDITOR: "true", LC_ALL: "C", LANGUAGE: "C" } });
}

/**
 * Spec 201 AC-1: resolve every conflicted path of the current stop when each is a content conflict in a design file holding
 * only Children appends; the resolved paths are written and staged. Returns null, touching nothing, when any path is not.
 */
async function resolveStop(worktree: string, output: string, main: "ours" | "theirs"): Promise<string[] | null> {
  // Every conflict git reported must be a content conflict: rename, add/add, modify/delete and the rest go to fix.
  const reported = output.split("\n").filter((l) => l.startsWith("CONFLICT"));
  const contentIn = new Set<string>();
  for (const l of reported) {
    const m = /^CONFLICT \(content\): Merge conflict in (.+)$/.exec(l.trimEnd());
    if (!m) return null;
    contentIn.add(m[1]);
  }
  const stages = new Map<string, Set<string>>();
  for (const rec of nulRecords((await git(worktree, "ls-files", "-u", "-z")).stdout)) {
    const tab = rec.indexOf("\t");
    const path = rec.slice(tab + 1);
    const stage = rec.slice(0, tab).split(" ")[2];
    if (!stages.has(path)) stages.set(path, new Set());
    stages.get(path)!.add(stage);
  }
  if (stages.size === 0) return null;
  const resolved = new Map<string, string>();
  for (const [path, s] of stages) {
    if (!isDesignPath(path) || !contentIn.has(path) || s.size !== 3 || !s.has("1") || !s.has("2") || !s.has("3")) return null;
    const text = resolveChildrenAppends(await readFile(join(worktree, path), "utf8"), main);
    if (text === null) return null;
    resolved.set(path, text);
  }
  for (const [path, text] of resolved) await writeFile(join(worktree, path), text);
  await git(worktree, "add", "--", ...resolved.keys());
  return [...resolved.keys()];
}

type RebaseResult = { ok: true; moved: boolean; resolved?: string[] } | { ok: false; conflict: string };

function errOutput(e: unknown): string {
  const err = e as { stdout?: string; stderr?: string };
  return `${err.stdout ?? ""}\n${err.stderr ?? ""}`.trim();
}

function withResolved(moved: boolean, resolved: Set<string>): RebaseResult {
  return resolved.size ? { ok: true, moved, resolved: [...resolved].sort() } : { ok: true, moved };
}

/**
 * Rebase the worktree onto `base`. Rewritten commits keep their author; the committer is `identity`
 * when given, so the service never depends on the ambient git config (a CI runner has none).
 * Spec 024: a head that already contains `base` is left alone (a rebase would linearise past a merge of main and raise
 * the conflicts it resolved again), and so is a branch holding a merge: only a real conflict with `base` is reported.
 * Spec 201: a conflict made only of Children bullets both sides added at the same point of a design is resolved (main's
 * bullets first) and the rebase goes on; for a branch holding a merge, `base` is merged in. Any other conflict is reported.
 */
export async function rebaseOntoMain(worktree: string, base = "origin/main", identity?: GitIdentity): Promise<RebaseResult> {
  if (await isAncestor(worktree, base, "HEAD")) return { ok: true, moved: false };
  if (Number((await git(worktree, "rev-list", "--merges", "--count", `${base}..HEAD`)).stdout.trim()) > 0) {
    const conflict = await mergeConflict(worktree, base);
    if (conflict === null) return { ok: true, moved: false };
    return (await mergeChildren(worktree, base, identity)) ?? { ok: false, conflict };
  }
  const before = (await git(worktree, "rev-parse", "HEAD")).stdout.trim();
  const resolved = new Set<string>();
  const outputs: string[] = [];
  let first = true;
  for (;;) {
    try {
      if (first) await gitMerging(worktree, identity, "rebase", base);
      else await gitMerging(worktree, identity, "rebase", "--continue");
      break;
    } catch (e) {
      const output = errOutput(e);
      const midRebase = existsSync(await gitPath(worktree, "rebase-merge")) || existsSync(await gitPath(worktree, "rebase-apply"));
      // AC-16 covers a conflicting rebase only; anything else (dirty tree, bad upstream) is a real error.
      if (!output.includes("CONFLICT") && !midRebase) {
        if (first) throw e;
        throw new Error(`rebase --continue failed outside a rebase: ${output}`);
      }
      outputs.push(output);
      first = false;
      const paths = midRebase && output.includes("CONFLICT") ? await resolveStop(worktree, output, "ours") : null;
      if (paths === null) {
        await git(worktree, "rebase", "--abort"); // a failed abort throws: never return mid-rebase
        return { ok: false, conflict: outputs.join("\n") };
      }
      for (const p of paths) resolved.add(p);
    }
  }
  const after = (await git(worktree, "rev-parse", "HEAD")).stdout.trim();
  return withResolved(before !== after, resolved);
}

/** Spec 403: merge the pinned main into the bound head, never rebase or fast-forward.
 * On any unresolved conflict abort back to the original head, pushing nothing.
 */
export async function mergeMain(worktree: string, main: string, identity: GitIdentity): Promise<RebaseResult> {
  const run = (...args: string[]) => exec("git", [...mergeArgs(identity), ...args], {
    cwd: worktree, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_EDITOR: "true", LC_ALL: "C", LANGUAGE: "C",
      GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email,
      GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email },
  });
  try {
    await run("merge", "--no-ff", "--no-edit", main);
    return { ok: true, moved: true };
  } catch (e) {
    const output = errOutput(e);
    if (!existsSync(await gitPath(worktree, "MERGE_HEAD"))) throw e;
    try {
      const paths = await resolveStop(worktree, output, "theirs");
      if (paths !== null) {
        await run("commit", "--no-edit");
        return withResolved(true, new Set(paths));
      }
    } catch (resolutionError) {
      await git(worktree, "merge", "--abort");
      throw resolutionError;
    }
    await git(worktree, "merge", "--abort");
    return { ok: false, conflict: output };
  }
}

/**
 * Spec 486 AC-2: merges `other` into the checked-out head with a real merge commit (parents: the head, then `other`).
 * Any conflict, a Children append included, aborts back to the head: no resolution is made.
 */
export async function mergeNoResolve(worktree: string, other: string, identity: GitIdentity): Promise<RebaseResult> {
  try {
    await gitMerging(worktree, identity, "merge", "--no-ff", "--no-edit", other);
    return { ok: true, moved: true };
  } catch (e) {
    const output = errOutput(e);
    if (!existsSync(await gitPath(worktree, "MERGE_HEAD"))) throw e;
    await git(worktree, "merge", "--abort");
    return { ok: false, conflict: output };
  }
}

/**
 * Spec 201 AC-3: merges `base` into a branch holding a merge when every conflict is a Children append, and commits it with
 * git's default message; otherwise aborts the merge, leaving the tree as it was, and returns null.
 */
async function mergeChildren(worktree: string, base: string, identity?: GitIdentity): Promise<RebaseResult | null> {
  try {
    await gitMerging(worktree, identity, "merge", "--no-edit", base);
    return { ok: true, moved: true }; // merge-tree said it conflicts; a clean merge here is still a moved head
  } catch (e) {
    const output = errOutput(e);
    if (!existsSync(await gitPath(worktree, "MERGE_HEAD"))) throw e;
    const paths = await resolveStop(worktree, output, "theirs");
    if (paths === null) {
      await git(worktree, "merge", "--abort");
      return null;
    }
    await gitMerging(worktree, identity, "commit", "--no-edit");
    return withResolved(true, new Set(paths));
  }
}

/** What merging `base` into HEAD would conflict on, or null when it merges cleanly. Touches neither the tree nor a ref. */
async function mergeConflict(worktree: string, base: string): Promise<string | null> {
  try {
    await git(worktree, "merge-tree", "--write-tree", "--name-only", base, "HEAD");
    return null;
  } catch (e) {
    const err = e as { code?: number; stdout?: string };
    // Exit 1 is a conflict; anything else (a bad ref, a git too old for --write-tree) is a real error.
    if (err.code !== 1) throw e;
    return (err.stdout ?? "").trim();
  }
}

/** `stackBase`: spec 473, the commit a stacked head's own patch starts from, read as two trees; null reads from the merge base with `base`. */
export async function diffFilesAgainstBase(worktree: string, base = "origin/main", stackBase: string | null = null): Promise<string[]> {
  const range = stackBase === null ? [`${base}...HEAD`] : [stackBase, "HEAD"];
  const committed = nulRecords((await git(worktree, "diff", "--name-only", "-z", ...range)).stdout);
  const status = nulRecords((await git(worktree, "status", "--porcelain", "-z", "--untracked-files=all")).stdout);
  const dirty: string[] = [];
  for (let i = 0; i < status.length; i++) {
    const rec = status[i];
    dirty.push(rec.slice(3));
    // A rename or copy record is followed by a second record holding the old path.
    if (rec[0] === "R" || rec[0] === "C") i++;
  }
  return [...new Set([...committed, ...dirty])].sort();
}

type PatchSource = "uncommitted" | { base: string; head?: string };

async function withPatch<T>(worktree: string, source: PatchSource, run: (args: string[]) => Promise<T>): Promise<T> {
  if (source !== "uncommitted") return run(["format-patch", "--stdout", `${source.base}..${source.head ?? "HEAD"}`]);
  const untracked = nulRecords((await git(worktree, "ls-files", "-z", "--others", "--exclude-standard")).stdout);
  if (untracked.length) await git(worktree, "add", "--intent-to-add", "--", ...untracked);
  try {
    return await run(["-c", "core.quotePath=false", "diff", "--binary", "HEAD"]);
  } finally {
    if (untracked.length) await git(worktree, "reset", "-q", "--", ...untracked);
  }
}

/** Spec 005: the commits reachable from `head` and not from `base`, as a mailbox applied with `git am --keep-cr` (plain `git am` drops the CR of CRLF lines), as the bytes git wrote; empty when there are none. */
export async function commitsPatch(worktree: string, base: string, head = "HEAD"): Promise<Buffer> {
  return withPatch(worktree, { base, head }, args => gitBytes(worktree, ...args));
}

export async function uncommittedPatch(worktree: string): Promise<Buffer> {
  return withPatch(worktree, "uncommitted", args => gitBytes(worktree, ...args));
}

/** Recovery needs the entire patch on disk, even when it exceeds the 64 MiB limit on in-memory diffs. */
export async function writeRecoveryPatch(worktree: string, source: PatchSource, file: FileHandle): Promise<void> {
  await withPatch(worktree, source, async args => {
    const child = spawn("git", args, { cwd: worktree, stdio: ["ignore", "pipe", "pipe"] });
    // Install the lifecycle listener before copying: an error must still reap the child, and a failed
    // write must retain its errno instead of becoming git's generic "unable to write" exit.
    const closed = once(child, "close");
    let diagnostic = "";
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => {
      diagnostic = (diagnostic + chunk).slice(-4096);
    });
    const copied = pipeline(child.stdout!, async chunks => { await file.writeFile(chunks); }).catch((e) => {
      child.kill();
      throw e;
    });
    const [output, exit] = await Promise.allSettled([copied, closed]);
    if (exit.status === "rejected") throw exit.reason;
    if (output.status === "rejected") throw output.reason;
    const [code, signal] = exit.value;
    if (code !== 0) throw new Error(`git ${source === "uncommitted" ? "diff" : "format-patch"} exited with ${signal ?? code}: ${diagnostic.trim()}`);
  });
}

/** Drops every uncommitted change (staged, unstaged and untracked); HEAD is untouched. Save a patch first. */
export async function discardUncommitted(worktree: string): Promise<void> {
  // reset --hard, not checkout -- .: checkout restores from the index and would leave staged changes behind
  await git(worktree, "reset", "-q", "--hard");
  await git(worktree, "clean", "-fd");
}

/**
 * Puts the worktree on `branch`, created or reset to `base`; used to start a spec branch or re-enter an issue branch.
 * A branch it puts in place has no upstream, whether new or reset (spec 523): `--no-track` stops git setting one, and an
 * upstream the branch already had is removed, so main is never its upstream.
 */
export async function checkoutBranch(worktree: string, branch: string, base: string): Promise<void> {
  await git(worktree, "checkout", "-q", "--no-track", "-B", branch, base);
  await clearUpstream(worktree, branch);
}

/** D4: forced, because `spec-N` holds commits that were never merged (closed PRs, abandonment). A missing branch is ignored. */
export async function deleteLocalBranch(worktree: string, branch: string): Promise<void> {
  try {
    await git(worktree, "branch", "-D", branch);
  } catch (e) {
    const err = e as { stderr?: string };
    if (!/not found/.test(err.stderr ?? "")) throw e;
  }
}

/** C1: points the issue branch at base before a stage with no PR (plan, first implement). Save a patch first. */
export async function resetToBase(worktree: string, base = "origin/main"): Promise<void> {
  await git(worktree, "reset", "-q", "--hard", base);
}

async function canonical(p: string): Promise<string> {
  return realpath(p).catch(() => resolve(p));
}

async function isAncestor(cwd: string, ancestor: string, descendant: string): Promise<boolean> {
  try {
    await git(cwd, "merge-base", "--is-ancestor", ancestor, descendant);
    return true;
  } catch {
    return false;
  }
}

/**
 * R1: put the worktree on the branch's remote head when GitHub is ahead of it, so every diff the
 * scheduler judges (sensitivity, scope) is of the commit the PR actually holds. Local commits that
 * are not on the remote yet are kept when they build on it; when the two have diverged the remote
 * wins and the old local head is reported (it stays in the reflog). A branch with no remote
 * counterpart yet is left alone.
 * Spec 355: who deals with the kept commits (`keptOn`): the conflict check before a fix pushes them,
 * `rebase_push` saves and drops them, and otherwise the stage's own push carries them.
 */
export async function syncToRemote(worktree: string, remoteBranch: string): Promise<{ moved: boolean; dropped: string | null }> {
  const head = (await git(worktree, "rev-parse", "HEAD")).stdout.trim();
  let remote: string;
  try {
    remote = (await git(worktree, "rev-parse", "--verify", "--quiet", `${remoteBranch}^{commit}`)).stdout.trim();
  } catch {
    return { moved: false, dropped: null };
  }
  if (remote === head || (await isAncestor(worktree, remote, head))) return { moved: false, dropped: null };
  const fastForward = await isAncestor(worktree, head, remote);
  await git(worktree, "reset", "-q", "--hard", remote);
  return { moved: true, dropped: fastForward ? null : head };
}

/**
 * Spec 355: the remote head when HEAD is a strict descendant of it (the worktree holds commits the branch on origin does
 * not); null when the two are level, the remote is ahead, they have diverged, or the branch has no remote counterpart.
 * Moves nothing.
 */
export async function keptOn(worktree: string, remoteBranch: string): Promise<string | null> {
  const head = (await git(worktree, "rev-parse", "HEAD")).stdout.trim();
  let remote: string;
  try {
    remote = (await git(worktree, "rev-parse", "--verify", "--quiet", `${remoteBranch}^{commit}`)).stdout.trim();
  } catch {
    return null;
  }
  return remote !== head && (await isAncestor(worktree, remote, head)) ? remote : null;
}

/**
 * Spec 015 AC-3: whether `dropped` carries nothing of its own beyond `remote`: every commit reachable from it and from
 * neither `remote` nor `base` is, change for change (`git patch-id`), one of the remote's commits not on `base`. True for
 * the remote head rebased onto base, which the driver's rebase makes before review and fix; a merge commit is never one.
 */
export async function onlyRebased(worktree: string, dropped: string, remote: string, base = "origin/main"): Promise<boolean> {
  const own = (await git(worktree, "rev-list", "--right-only", "--cherry-pick", `${remote}...${dropped}`, `^${base}`)).stdout.trim();
  return own === "";
}

export async function removeWorktree(repo: string, path: string): Promise<void> {
  try {
    await git(repo, "worktree", "remove", "--force", path);
  } catch (e) {
    // Only ever delete a registered linked worktree: never the main worktree (first entry) or an arbitrary directory.
    const entries = nulRecords((await git(repo, "worktree", "list", "--porcelain", "-z")).stdout)
      .filter((r) => r.startsWith("worktree "))
      .map((r) => r.slice("worktree ".length));
    const target = await canonical(path);
    const linked = await Promise.all(entries.slice(1).map(canonical));
    if (!linked.includes(target)) throw e;
    await rm(path, { recursive: true, force: true });
    await git(repo, "worktree", "prune");
  }
}

/** Spec 064: the paths `git worktree list` names, the main worktree first. */
export async function listWorktrees(repo: string): Promise<string[]> {
  return nulRecords((await git(repo, "worktree", "list", "--porcelain", "-z")).stdout)
    .filter((r) => r.startsWith("worktree "))
    .map((r) => r.slice("worktree ".length));
}

export async function pruneWorktrees(repo: string): Promise<void> {
  await git(repo, "worktree", "prune");
}

/** Spec 064: the ref a worktree's own commits are measured against: its branch on the remote, else `origin/main`. */
export async function remoteBase(worktree: string): Promise<string> {
  const branch = (await git(worktree, "rev-parse", "--abbrev-ref", "HEAD")).stdout.trim();
  if (branch && branch !== "HEAD") {
    try {
      await git(worktree, "rev-parse", "--verify", "--quiet", `origin/${branch}`);
      return `origin/${branch}`;
    } catch {
      // no counterpart on the remote
    }
  }
  return "origin/main";
}
