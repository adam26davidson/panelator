import { execFileSync } from "node:child_process";
import type { FirmwareConfig } from "../config.ts";
import { recordChecks } from "../events/ci.ts";
import type { GitHubClient } from "../github/client.ts";
import type { StatePaths } from "../state/paths.ts";
import { boardHeld, readBoard } from "./board.ts";
import { workflowRunId } from "../standing/events.ts";
import { failedTestNames, failedTests, failureCause, failureLines, latestRun, parseHil, readHilReads, takeResult } from "./hil.ts";
import { isFirmwarePr } from "./paths.ts";

/** What stops a firmware PR's chain from verifying at all (AC-3, AC-5). */
export type FirmwareBlock =
  | { block: "workflow"; path: string; files: string[]; main_sha: string }
  | { block: "board"; status: string; bricked: boolean; main_sha: string };

/** Spec 293 AC-3: the head lacks the workflow only because the branch was cut before main gained it; a rebase gives it the file. */
export type FirmwareBehind = { behind: "workflow"; path: string; main_sha: string };

/** The workflow run to re-run, and the check run whose `hil-read` entry records that GitHub accepted it. */
export type HilRerun = { run_id: number; check_run_id: number };

export type HilVerdict =
  | { hil: "pass" }
  /** `rerun`: set while a result needs a re-run that GitHub has not accepted (spec 361 AC-2). */
  | { hil: "pending"; rerun?: HilRerun; cause?: "rig" | "stale" | "judged"; /** Spec 424 AC-4: why a judged invalid result cannot be re-run (no producing run in its `details_url`). */ rerunError?: string }
  | { hil: "failed"; id: number; log: string; /** Spec 453 AC-2: the leading lines of `log` that say what failed. */ lead: string; /** Spec 405 AC-4: names of the failed tests. */ tests: string | null; /** Spec 424 AC-1: the same names as a list. */ testNames?: string[] };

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
  /** Spec 405 AC-1: the chain's `hilJudged`, the check run it last counted as failed. */
  judged?: number | null;
  /** Spec 424 AC-4: the issue track also re-runs a judged result whose output does not parse. */
  track?: "issue" | "spec" | "design";
  /** Spec 473 AC-8: the start of a stacked head's own patch (B); the spec 293 test reads it where it reads the merge base. */
  patchStart?: string | null;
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
    const base = i.patchStart ?? mergeBase(i.worktree, main, sha);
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
  if (!done || !read) return { hil: "pending" };
  // Spec 361 AC-2: the re-run is asked for at every verify until GitHub accepted it, whoever read the result first.
  const rerun = (run_id: number, cause: "rig" | "stale" | "judged"): HilVerdict => (read.rerun_at === null ? { hil: "pending", rerun: { run_id, check_run_id: done.id }, cause } : { hil: "pending" });
  // Spec 295 AC-4 and spec 070 AC-6: with the board not held, a bricked or absent result says nothing of it now.
  if (read.parsed.ok && (outcome === "bricked" || outcome === "absent")) return rerun(read.parsed.result.run_id, "stale");
  if (done.conclusion === "success" && outcome === "pass") return { hil: "pass" };
  // Spec 405 AC-1, AC-2: a valid result the chain already acted on is not counted again; its workflow run is re-run once.
  if (read.parsed.ok && done.id === i.judged) return rerun(read.parsed.result.run_id, "judged");
  // Spec 424 AC-4: on the issue track an invalid result the chain already acted on is re-run from its check's `details_url`, never from its output.
  if (!read.parsed.ok && i.track === "issue" && done.id === i.judged) {
    const run_id = workflowRunId(done.details_url ?? null);
    if (run_id === null) return { hil: "pending", rerunError: `the invalid result of check run ${done.id} names no workflow run (no details_url)` };
    return rerun(run_id, "judged");
  }
  if (outcome === "rig" && read.parsed.ok) {
    // Spec 276 AC-8: the rig's link spoiled the run. It is re-run up to the bound of such results on the head; past it the check counts as failed.
    const bound = i.rigReruns ?? 3;
    const spoiled = (await readHilReads(i.paths)).filter((e) => e.sha === sha && e.outcome === "rig").length;
    if (spoiled <= bound) return rerun(read.parsed.result.run_id, "rig");
    const first = `the rig's link was degraded in ${spoiled} runs of this head; the failures below are not known to be the diff's`;
    const cause = failureCause(read.parsed);
    return { hil: "failed", id: done.id, lead: cause ? `${first}\n${cause}` : first, log: `${first}\n${failureLines(read.parsed)}`, tests: failedTests(read.parsed), testNames: failedTestNames(read.parsed) };
  }
  return { hil: "failed", id: done.id, lead: failureCause(read.parsed), log: failureLines(read.parsed), tests: failedTests(read.parsed), testNames: failedTestNames(read.parsed) };
}

/**
 * AC-6: the workflow run to re-run after a board block, when the last HIL check on the head saw no board. The board is
 * back, so that result says nothing of it now: it is marked read without being applied to the board (it may have
 * completed while the chain was blocked, read by nobody), and verify waits for the re-run's result.
 */
export async function hilRunToRepeat(i: Pick<GateInput, "paths" | "gh" | "now" | "issue" | "pr">, check: string): Promise<HilRerun | null> {
  const sha = i.pr.head_sha;
  const run = latestRun(await i.gh.checkRunsNamed(sha, check));
  if (run?.status !== "completed") return null;
  const parsed = parseHil(run.output_text);
  if (!parsed.ok || (parsed.result.outcome !== "bricked" && parsed.result.outcome !== "absent")) return null;
  await takeResult(i.paths, i.now(), run, { sha, pr: i.pr.number, issue: i.issue }, { apply: false });
  return { run_id: parsed.result.run_id, check_run_id: run.id };
}
