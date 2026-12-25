// The work an archive does not hold, counted and never named (spec 458 AC-7). Reads a source through a caller-given git call.
import { byteOrder, type GitRef, type NotArchived } from "./git-refs.ts";

export interface WorkInput {
  /** Runs one source-side git command; `cwd` defaults to the repository directory. Throws when git cannot run. */
  git: (args: string[], cwd?: string) => { status: number | null; stdout: string };
  bare: boolean;
  /** The directory that holds the work tree of a checkout. */
  workCwd: string;
  refs: GitRef[];
  archived: Set<string>;
  head: string | null;
  not_archived: NotArchived;
}
export type WorkCode = "uncommitted-changes" | "untracked-files" | "unpushed-archived" | "unpushed-not-archived" | "stashes-not-archived" | "detached-head-unreferenced" | "linked-worktrees-not-inspected" | "refs-not-archived";

const count = (s: string): number => { const n = Number(s.trim()); return Number.isInteger(n) && n >= 0 ? n : 0; };

export function workReport(i: WorkInput): { doc: Record<string, unknown>; codes: WorkCode[] } {
  const ok = (args: string[], cwd?: string): string | null => { const r = i.git(args, cwd); return r.status === 0 ? r.stdout : null; };
  const detached = i.head === null;
  let unreferenced = 0;
  if (detached) unreferenced = count(ok(["rev-list", "--count", "HEAD", "--not", "--glob=refs/*"]) ?? "0");
  let uncommitted: { staged: number; unstaged: number; conflicted: number } | null = null;
  let untracked: number | null = null;
  if (!i.bare) {
    uncommitted = { staged: 0, unstaged: 0, conflicted: 0 }; untracked = 0;
    const out = ok(["status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames"], i.workCwd) ?? "";
    for (const t of out.split("\0")) {
      if (t.startsWith("1 ") || t.startsWith("2 ")) { if (t[2] !== ".") uncommitted.staged++; if (t[3] !== ".") uncommitted.unstaged++; } else if (t.startsWith("u ")) uncommitted.conflicted++;
      else if (t.startsWith("? ")) untracked++;
    }
  }
  const branches: Array<{ ref: string; archived: boolean; upstream: string; unpushed: number }> = [];
  const lines = (ok(["for-each-ref", "--format=%(refname)%09%(upstream)%09%(upstream:track)", "refs/heads"]) ?? "").split("\n").filter((l) => l !== "");
  for (const l of lines.map((x) => x.split("\t")).sort((a, b) => byteOrder(a[0]!, b[0]!))) {
    const upstream = l[1] === "" ? "none" : (l[2] ?? "").includes("gone") ? "gone" : "tracked";
    branches.push({ ref: l[0]!, archived: i.archived.has(l[0]!), upstream, unpushed: count(ok(["rev-list", "--count", l[0]!, "--not", "--remotes"]) ?? "0") });
  }
  const stashes = i.refs.some((r) => r.name === "refs/stash") ? count(ok(["rev-list", "--walk-reflogs", "--count", "refs/stash"]) ?? "0") : 0;
  const wt = (ok(["worktree", "list", "--porcelain"]) ?? "").split("\n").filter((l) => l.startsWith("worktree ")).length;
  const linked = Math.max(0, wt - 1);
  const na = i.not_archived;
  const codes: WorkCode[] = [];
  if (uncommitted && uncommitted.staged + uncommitted.unstaged + uncommitted.conflicted > 0) codes.push("uncommitted-changes");
  if (untracked) codes.push("untracked-files");
  if (branches.some((b) => b.archived && b.unpushed > 0)) codes.push("unpushed-archived");
  if (branches.some((b) => !b.archived && b.unpushed > 0)) codes.push("unpushed-not-archived");
  if (stashes > 0) codes.push("stashes-not-archived");
  if (detached && unreferenced > 0) codes.push("detached-head-unreferenced");
  if (linked > 0) codes.push("linked-worktrees-not-inspected");
  if (na.heads + na.tags + na.remotes + na.stash + na.notes + na.other > 0) codes.push("refs-not-archived");
  codes.sort(byteOrder);
  return { codes, doc: { format: "panelator-recovery-git-work", version: 1, bare: i.bare, head: { ref: i.head, detached, unreferenced }, uncommitted, untracked, branches, stashes, linked_worktrees: linked, not_archived: na, codes } };
}
