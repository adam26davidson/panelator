import { execFileSync } from "node:child_process";
import type { FirmwareConfig } from "../config.ts";
import { recordChecks } from "../events/ci.ts";
import type { GitHubClient } from "../github/client.ts";
import type { StatePaths } from "../state/paths.ts";
import { boardHeld, readBoard } from "./board.ts";
import { failureLines, latestRun, parseHil, readHilReads, takeResult } from "./hil.ts";
import { isFirmwarePr } from "./paths.ts";

/** What stops a firmware PR's chain from verifying at all (AC-3, AC-5). */
export type FirmwareBlock =
  | { block: "workflow"; path: string; files: string[]; main_sha: string }
  | { block: "board"; status: string; bricked: boolean; main_sha: string };

/** Spec 293 AC-3: the head lacks the workflow only because the branch was cut before main gained it; a rebase gives it the file. */
export type FirmwareBehind = { behind: "workflow"; path: string; main_sha: string };

export type HilVerdict =
  | { hil: "pass" }
  /** `rerun`: the workflow run to re-run, set once for a result the rig's link spoiled (spec 276 AC-8). */
  | { hil: "pending"; rerun?: number; cause?: "rig" | "stale" }
  | { hil: "failed"; id: number; log: string };

export interface GateInput {
  cfg: FirmwareConfig;
  paths: StatePaths;
  gh: Pick<GitHubClient, "checkRunsNamed">;
  now: () => Date;
  worktree: string;
  issue: number;
  pr: { number: number; head_sha: string };
  files: string[];
  mainSha: () => Promise<string>;
  /** Spec 276 AC-8: `bounds.rig_reruns`; 3 when left out. */
  rigReruns?: number;
}

function headHas(worktree: string, sha: string, path: string): boolean {
  try {
    execFileSync("git", ["cat-file", "-e", `${sha}:${path}`], { cwd: worktree, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** The merge base of two commits, or null when git prints none or fails. */
function mergeBase(worktree: string, a: string, b: string): string | null {
  try {
    return execFileSync("git", ["merge-base", a, b], { cwd: worktree, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

/** Spec 070 AC-2, AC-3, AC-5 and spec 293: the board gate of one verify; null for a PR that is not a firmware PR. */
export async function boardGate(i: GateInput): Promise<FirmwareBlock | FirmwareBehind | HilVerdict | null> {
  if (!isFirmwarePr(i.files, i.cfg.paths)) return null;
  const sha = i.pr.head_sha;
  const path = `.github/workflows/${i.cfg.hil_workflow}`;
  if (!headHas(i.worktree, sha, path)) {
    // Spec 293 AC-1: main's head is read once; every test and the recorded main_sha use that commit.
    const main = await i.mainSha();
    const block: FirmwareBlock = { block: "workflow", path, files: i.files.filter((f) => isFirmwarePr([f], i.cfg.paths)).slice(0, 10), main_sha: main };
    if (!headHas(i.worktree, main, path)) return block;
    // AC-3, AC-4: behind only when the PR's own commits did not remove the file (the merge base lacks it).
    const base = mergeBase(i.worktree, main, sha);
    if (base === null || headHas(i.worktree, base, path)) return block;
    return { behind: "workflow", path, main_sha: main };
  }
  const run = latestRun(await i.gh.checkRunsNamed(sha, i.cfg.hil_check));
  const done = run?.status === "completed" ? run : null;
  let read: Awaited<ReturnType<typeof takeResult>> | null = null;
  if (done) {
    const name = i.cfg.hil_check;
    await recordChecks(i.paths, i.now(), { sha, pr: i.pr.number }, { status: "green", runs: [{ name, id: done.id, status: done.status, conclusion: done.conclusion, details_url: null }], failed: [] });
    read = await takeResult(i.paths, i.now(), done, { sha, pr: i.pr.number, issue: i.issue });
  }
  const outcome = read?.parsed.ok ? read.parsed.result.outcome : null;
  const board = await readBoard(i.paths);
  // Spec 295 AC-5: a brick counts against the PR only when applying its result turned a working board.
  const turned = !!read && !read.seen && outcome === "bricked" && read.applied?.did === "changed" && read.applied.to === "bricked" && (read.applied.from === "ok" || read.applied.from === "unknown");
  if (boardHeld(board)) return { block: "board", status: board.status, bricked: turned, main_sha: await i.mainSha() };
  // Spec 295 AC-4: a bricked or absent result too old to change the board says nothing of it now: re-run it, once.
  if (read && !read.seen && read.applied?.stale && read.parsed.ok && (outcome === "bricked" || outcome === "absent")) return { hil: "pending", rerun: read.parsed.result.run_id, cause: "stale" };
  // A brick or absence already acted on, with the board back since: the re-run of AC-6 has yet to report.
  if (!done || !read || (read.seen && (outcome === "bricked" || outcome === "absent"))) return { hil: "pending" };
  if (done.conclusion === "success" && outcome === "pass") return { hil: "pass" };
  if (outcome === "rig" && read.parsed.ok) {
    // Spec 276 AC-8: the rig's link spoiled the run. It is re-run, once per result, up to the bound; past it the check counts as failed.
    const bound = i.rigReruns ?? 3;
    const spoiled = (await readHilReads(i.paths)).filter((e) => e.sha === sha && e.outcome === "rig").length;
    if (spoiled <= bound) return read.seen ? { hil: "pending" } : { hil: "pending", rerun: read.parsed.result.run_id, cause: "rig" };
    return { hil: "failed", id: done.id, log: `the rig's link was degraded in ${spoiled} runs of this head; the failures below are not known to be the diff's\n${failureLines(read.parsed)}` };
  }
  return { hil: "failed", id: done.id, log: failureLines(read.parsed) };
}

/**
 * AC-6: the workflow run to re-run after a board block, when the last HIL check on the head saw no board. The board is
 * back, so that result says nothing of it now: it is marked read without being applied to the board (it may have
 * completed while the chain was blocked, read by nobody), and verify waits for the re-run's result.
 */
export async function hilRunToRepeat(i: Pick<GateInput, "paths" | "gh" | "now" | "issue" | "pr">, check: string): Promise<number | null> {
  const sha = i.pr.head_sha;
  const run = latestRun(await i.gh.checkRunsNamed(sha, check));
  if (run?.status !== "completed") return null;
  const parsed = parseHil(run.output_text);
  if (!parsed.ok || (parsed.result.outcome !== "bricked" && parsed.result.outcome !== "absent")) return null;
  await takeResult(i.paths, i.now(), run, { sha, pr: i.pr.number, issue: i.issue }, { apply: false });
  return parsed.result.run_id;
}
