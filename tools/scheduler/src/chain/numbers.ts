import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GitHubClient } from "../github/client.ts";
import type { Claim } from "../state/claims.ts";
import type { StatePaths } from "../state/paths.ts";
import type { PausedRecord } from "../state/paused.ts";
import type { BlockedRecord } from "../state/blocked.ts";
import { stackedPatchFiles, stackedPatchOf } from "./own-patch.ts";

const execFileP = promisify(execFile);

export type NumberKind = "spec" | "adr";
export interface NumberedPath { kind: NumberKind; number: number; path: string }
/** A number in use: `holder` is the path on main, `PR #<n>` or `issue #<n>'s reservation`. */
export interface Holder { kind: NumberKind; number: number; holder: string }

const SPEC = /^specs\/(\d{3})-[^/]+\/(?:spec|README)\.md$/;
const ADR = /^docs\/decisions\/(\d{4})-[^/]+\.md$/;

/** Spec 065: the numbered paths among a file list: a spec is `specs/NNN-<slug>/` (by its spec.md or README.md), an ADR `docs/decisions/NNNN-<slug>.md`; README.md and the like are not numbered. */
export function numberedPaths(files: string[]): NumberedPath[] {
  const out: NumberedPath[] = [];
  for (const f of files) {
    const s = SPEC.exec(f);
    if (s) out.push({ kind: "spec", number: Number(s[1]), path: f.slice(0, f.lastIndexOf("/")) });
    const a = ADR.exec(f);
    if (a) out.push({ kind: "adr", number: Number(a[1]), path: f });
  }
  return out;
}

/**
 * The next free number of a kind. A spec takes one more than the largest spec holder, not the smallest gap: a split
 * spec's directory keeps its number, and a spec number also lives in an issue's `Spec:` line. An ADR takes the smallest
 * positive number no ADR holder holds (spec 133): an ADR is never split, so a freed reservation is reused.
 */
export function nextFree(holders: Holder[], kind: NumberKind): number {
  const held = new Set(holders.filter((h) => h.kind === kind).map((h) => h.number));
  if (kind === "spec") return Math.max(0, ...held) + 1;
  let n = 1;
  while (held.has(n)) n++;
  return n;
}

export const fmtSpec = (n: number): string => String(n).padStart(3, "0");
export const fmtAdr = (n: number): string => String(n).padStart(4, "0");

/** The numbers the added files take that another holder already has. */
export function collisions(added: string[], holders: Holder[]): { kind: NumberKind; number: number; holder: string }[] {
  const out: { kind: NumberKind; number: number; holder: string }[] = [];
  for (const p of numberedPaths(added)) {
    const h = holders.find((x) => x.kind === p.kind && x.number === p.number);
    if (h) out.push({ kind: p.kind, number: p.number, holder: h.holder });
  }
  return out;
}

/** Spec 558 AC-10: one repository's sources of held numbers: its clone, its records and a client bound to it. */
export interface LaneNumberSource {
  repoDir: string;
  paths: StatePaths;
  gh: Pick<GitHubClient, "openPullRequestsAddedFiles">;
  /** Test seam: the files on origin/main under specs/ and docs/decisions/. */
  mainFiles?: () => Promise<string[]>;
}

export interface NumberDeps {
  repoDir: string;
  paths: StatePaths;
  gh: Pick<GitHubClient, "openPullRequestsAddedFiles">;
  /** Spec 297 AC-3: the logins whose open pull requests hold a number (the App and the maintainer). */
  authors: string[];
  /** Test seam: the files on origin/main under specs/ and docs/decisions/. */
  mainFiles?: () => Promise<string[]>;
  listClaims: (p: StatePaths) => Promise<Claim[]>;
  /** Spec 251 AC-1: a paused or blocked chain keeps its reservation. */
  listPaused: (p: StatePaths) => Promise<PausedRecord[]>;
  listBlocked: (p: StatePaths) => Promise<BlockedRecord[]>;
  /** Spec 558 AC-10: the private lane's sources, when the lane is configured; its holders are described as PRIVATE_HOLDER. */
  privateLane?: LaneNumberSource;
}

/** Spec 558 AC-10: how a holder of the private lane is described, with no path, title or number. */
export const PRIVATE_HOLDER = "the private lane";

/** Spec 558 AC-10: the claim a reservation is for, by lane and issue; a bare number is a public claim. */
export type HolderExcept = number | { issue: number; lane: "public" | "private" };

async function mainListing(repoDir: string): Promise<string[]> {
  const { stdout } = await execFileP("git", ["ls-tree", "-r", "--name-only", "origin/main", "--", "specs", "docs/decisions"], { cwd: repoDir, maxBuffer: 16 * 1024 * 1024 });
  return stdout.split("\n").filter(Boolean);
}

async function laneHolders(deps: NumberDeps, src: LaneNumberSource, name: (h: string) => string, exceptIssue: number | null, exceptPrs: number[]): Promise<Holder[]> {
  const out: Holder[] = [];
  for (const p of numberedPaths(await (src.mainFiles ?? (() => mainListing(src.repoDir)))())) out.push({ kind: p.kind, number: p.number, holder: name(p.path) });
  const claims = await deps.listClaims(src.paths);
  for (const pr of await src.gh.openPullRequestsAddedFiles(deps.authors)) {
    if (exceptPrs.includes(pr.number)) continue;
    // Spec 473 AC-7: a pull request some claim binds as stacked holds only its own patch's added files.
    const own = stackedPatchOf(claims, pr.number);
    const added = own ? await stackedPatchFiles(src.repoDir, own.base, own.head, true) : pr.added;
    for (const p of numberedPaths(added)) out.push({ kind: p.kind, number: p.number, holder: name(`PR #${pr.number}`) });
  }
  const held = [
    ...claims,
    ...(await deps.listPaused(src.paths)),
    ...(await deps.listBlocked(src.paths)),
  ];
  for (const c of held) {
    if (c.issue === exceptIssue) continue;
    const r = c.state.reserved;
    if (r.spec !== null) out.push({ kind: "spec", number: r.spec, holder: name(`issue #${c.issue}'s reservation`) });
    if (r.adr !== null) out.push({ kind: "adr", number: r.adr, holder: name(`issue #${c.issue}'s reservation`) });
  }
  return out;
}

/**
 * Every number held by origin/main, by an open pull request the App or the maintainer opened (spec 297 AC-3; its added files; those of `exceptPrs` are the run's own),
 * and by the reservation of every claim, paused record and blocked record other than `except`. Spec 558 AC-10: the same
 * for the private lane when it is configured, its holders described as `the private lane`; `except` and `exceptPrs`
 * apply only within the lane of the claim the reservation is for.
 */
export async function holders(deps: NumberDeps, except: HolderExcept, exceptPrs: number[] = []): Promise<Holder[]> {
  const lane = typeof except === "number" ? "public" : except.lane;
  const issue = typeof except === "number" ? except : except.issue;
  const out = await laneHolders(deps, deps, (h) => h, lane === "public" ? issue : null, lane === "public" ? exceptPrs : []);
  if (deps.privateLane) out.push(...(await laneHolders(deps, deps.privateLane, () => PRIVATE_HOLDER, lane === "private" ? issue : null, lane === "private" ? exceptPrs : [])));
  else if (lane === "private") throw new Error("a private reservation needs the private lane's number sources");
  return out;
}

let tail: Promise<unknown> = Promise.resolve();
/** Chains run as concurrent tasks: reservation steps (read every claim, write one) run one at a time within the process. */
export function reserveSerially<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.catch(() => {});
  return run;
}
