import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { diffFilesAgainstBase } from "../runner/worktree.ts";
import type { ChainState, Stack } from "./types.ts";

const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> => (await exec("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).stdout;

/**
 * Spec 473 AC-2: the commit a stacked claim's own patch starts from, or null when the claim is not stacked. The record
 * counts only for the bound pull request and head; anything else leaves the state as it is and reads as on `main`.
 */
export function stackedBase(state: Pick<ChainState, "pr" | "stack"> | null | undefined): string | null {
  const s = state?.stack;
  const pr = state?.pr;
  if (!s || typeof s !== "object" || !pr) return null;
  return s.pr === pr.number && s.head === pr.head_sha ? s.base : null;
}

export const isStacked = (state: Pick<ChainState, "pr" | "stack"> | null | undefined): boolean => stackedBase(state) !== null;

/**
 * Spec 473 AC-3: where a reading of the pull request's changes starts, as the range arguments of `git diff`: for a stacked
 * claim `B X` (two trees), otherwise `<main>...X` (from the merge base), as before. `x` is the head the reading reads.
 */
export function ownRange(state: Pick<ChainState, "pr" | "stack"> | null | undefined, x = "HEAD", main = "origin/main"): string[] {
  const base = stackedBase(state);
  return base !== null ? [base, x] : [`${main}...${x}`];
}

const records = (out: string): string[] => out.split("\0").filter(Boolean);

/** The worktree's changed paths: the own patch's committed paths plus the uncommitted ones, sorted. */
export async function ownChangedFiles(worktree: string, state: Pick<ChainState, "pr" | "stack"> | null | undefined, main = "origin/main"): Promise<string[]> {
  return diffFilesAgainstBase(worktree, main, stackedBase(state));
}

/** The files the own patch adds, as the branch's added files are read today. */
export async function ownAddedFiles(worktree: string, state: Pick<ChainState, "pr" | "stack"> | null | undefined): Promise<string[]> {
  return (await git(worktree, "-c", "core.quotePath=false", "diff", "--diff-filter=A", "--name-only", ...ownRange(state))).split("\n").filter(Boolean);
}

/** The added lines of the own patch, as `git diff --unified=0` prints them; `range` replaces the range for a run's own commits. */
export async function ownDiffUnified0(worktree: string, state: Pick<ChainState, "pr" | "stack"> | null | undefined, range?: string[]): Promise<string> {
  return git(worktree, "-c", "core.quotePath=false", "diff", "--unified=0", "--no-color", ...(range ?? ownRange(state)));
}

/** The review input: the own patch's name-and-status list and whole diff against `head`. */
export async function ownNameStatus(worktree: string, state: Pick<ChainState, "pr" | "stack"> | null | undefined, head: string, main: string): Promise<string> {
  return git(worktree, "diff", "--name-status", ...ownRange(state, head, main));
}
export async function ownDiff(worktree: string, state: Pick<ChainState, "pr" | "stack"> | null | undefined, head: string, main: string): Promise<string> {
  return git(worktree, "diff", ...ownRange(state, head, main));
}

/** The paths the own patch changes at `head` (committed only), as the re-review record lists them. */
export async function ownPathsAt(run: (...args: string[]) => Promise<string>, state: Pick<ChainState, "pr" | "stack"> | null | undefined, head: string): Promise<string[]> {
  return records(await run("diff", "--name-only", "-z", ...ownRange(state, head)));
}

/** The text of `path` at the start of the own patch (B for a stacked claim); null when it is absent there. */
export function ownBaseText(cwd: string, state: Pick<ChainState, "pr" | "stack"> | null | undefined, path: string, show: (cwd: string, ref: string) => string | null): string | null {
  const base = stackedBase(state);
  return base === null ? null : show(cwd, `${base}:${path}`) ?? "";
}

/** Spec 473 AC-7: the paths a stacked pull request changes, read from git as B against H. */
export async function stackedPatchFiles(cwd: string, base: string, head: string, addedOnly = false): Promise<string[]> {
  const args = addedOnly ? ["--diff-filter=A", "--name-only"] : ["--name-only"];
  return (await git(cwd, "-c", "core.quotePath=false", "diff", ...args, base, head)).split("\n").filter(Boolean);
}

/** The bound base and head of the open pull request `pr` that some claim holds as stacked, or null. */
export function stackedPatchOf(claims: { state: ChainState }[], pr: number): { base: string; head: string } | null {
  for (const c of claims) {
    const base = c.state.pr?.number === pr ? stackedBase(c.state) : null;
    if (base !== null) return { base, head: c.state.stack!.head };
  }
  return null;
}

/**
 * Spec 479 AC-3: the pull requests of the train ahead of a stacked claim, nearest first, and whether the walk ended on a claim it
 * could not read. It only reads: no claim is visited twice, and nothing here assigns or removes a `stack` record.
 */
export async function trainAhead(s: Stack, readClaimOf: (issue: number) => Promise<{ state: ChainState } | null>): Promise<{ prs: number[]; unread: boolean }> {
  const prs = [s.base_pr];
  const seen = new Set<number>();
  let at = s;
  for (;;) {
    if (seen.has(at.base_issue)) return { prs, unread: true };
    seen.add(at.base_issue);
    const c = await readClaimOf(at.base_issue);
    const pr = c?.state.pr;
    if (!c || !pr || pr.number !== at.base_pr || pr.head_sha !== at.base) return { prs, unread: true };
    if (stackedBase(c.state) === null) return { prs, unread: false };
    at = c.state.stack!;
    prs.push(at.base_pr);
  }
}

/** Spec 482 AC-1: `stackKept` counts only while the claim is stacked and it names the stack's pull request and `before`. */
export function stackKeptCounts(state: Pick<ChainState, "pr" | "stack" | "stackKept"> | null | undefined): boolean {
  const k = state?.stackKept;
  const s = state?.stack;
  return !!k && !!s && stackedBase(state) !== null && k.pr === s.pr && k.head === s.before;
}

/** Spec 482 AC-1, AC-8: the state was stacked on the head it binds. */
export function wasStackedOnHead(state: Pick<ChainState, "pr" | "stackedOnce"> | null | undefined): boolean {
  const o = state?.stackedOnce;
  const pr = state?.pr;
  return !!o && !!pr && o.pr === pr.number && o.head === pr.head_sha;
}
