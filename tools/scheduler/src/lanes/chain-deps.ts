import type { Octokit } from "octokit";
import type { DriverDeps } from "../chain/driver.ts";
import { GitHubClient } from "../github/client.ts";
import { mkdir } from "node:fs/promises";
import { statePaths, type StatePaths } from "../state/paths.ts";
import type { Lane } from "./lane.ts";

/**
 * Spec 558 AC-3: the keys of the private lane's own records. Every other key (the quota book, the parameters, the
 * findings queue and triage, the advisory ledger, the notifier's and the channel's state, the host, the recovery hold)
 * stays the public lane's: those stores are shared (ADR 0051). `worktrees` is set to the lane's worktrees directory
 * itself, never to the records root's, so that no worktree lies under the records root.
 */
export const LANE_RECORD_KEYS = [
  "claims", "runs", "usage", "patches", "paused", "blocked", "escalations", "questionsLog",
  "events", "eventsIndex", "eventsBackfilled", "mainChecks", "log",
] as const satisfies readonly (keyof StatePaths)[];

/** Spec 558 AC-3: the public paths with the private lane's records and worktrees in place of the public ones. */
export function lanePaths(publicPaths: StatePaths, lane: Pick<Lane, "records" | "worktrees">): StatePaths {
  const out: StatePaths = { ...publicPaths };
  for (const k of LANE_RECORD_KEYS) (out as unknown as Record<string, string>)[k] = lane.records[k];
  out.worktrees = lane.worktrees;
  return out;
}

/** Spec 558 AC-5: the line a private stage's prompt carries in place of the rig evidence. */
export const NO_HARDWARE_LINE = "No hardware run exists in the private lane: leave on-rig checks unverified.";

export interface LaneDriverExtras {
  /** The scheduler's own installation client; the lane's `GitHubClient` is bound to the private repository with it. */
  octokit: Octokit;
  /** Fetches the lane's clone from `origin` with the lane's credential environment. */
  fetchOrigin: () => Promise<void>;
  /** Spec 558 AC-5: the public commit lane.json records as last pushed to the private main. */
  pushedSha: () => Promise<string | null>;
  /** Test seam: the client the lane's chain uses; built from `octokit` when absent. */
  gh?: GitHubClient;
}

/**
 * Spec 558 AC-3: the driver's deps for a lane. The public lane's deps are returned unchanged. For the private lane:
 * `cfg.repo` is the private repository, `repoDir` its clone, `gh` a client bound to it, `fetchOrigin` the lane's,
 * `tokenFile` the lane's token, and `paths` the lane's records (see `lanePaths`).
 */
export function laneDriverDeps(deps: DriverDeps, lane: Lane, extras?: LaneDriverExtras): DriverDeps {
  if (lane.name === "public") return deps;
  if (!extras) throw new Error("the private lane's driver deps need the installation client and the lane's fetch");
  const gh = extras.gh ?? new GitHubClient(extras.octokit, lane.repo);
  return {
    ...deps,
    repoDir: lane.repoDir,
    gh,
    fetchOrigin: extras.fetchOrigin,
    tokenFile: lane.tokenFile,
    paths: lanePaths(deps.paths, lane),
    lane: "private",
    // Spec 558 AC-10: the coordinator reads the public repository's numbers with the public lane's own client.
    publicNumbers: { repoDir: deps.repoDir, paths: deps.paths, gh: deps.gh },
    privateNumbers: undefined,
    // Spec 558 AC-5: no HIL run is requested or waited for in the private lane; main's checks are the public head's.
    cfg: { ...deps.cfg, repo: lane.repo, firmware: undefined },
    rigEvidence: async () => NO_HARDWARE_LINE,
    publicMainChecks: { sha: extras.pushedSha, gh: deps.gh },
  };
}

/** Spec 558 AC-3: the records root of the private lane, for listing its claims, paused and blocked records. */
export const laneRecordsOf = (publicPaths: StatePaths): StatePaths => lanePaths(publicPaths, { records: statePaths(publicPaths.privateLaneRecords), worktrees: publicPaths.privateLaneWorktrees });

/** Spec 558 AC-3: makes the directories of the lane's own records and its worktrees directory. */
export async function ensureLaneDirs(records: StatePaths): Promise<void> {
  for (const k of LANE_RECORD_KEYS) {
    const v = records[k];
    await mkdir(k === "questionsLog" || k === "eventsIndex" || k === "eventsBackfilled" || k === "mainChecks" ? v.slice(0, v.lastIndexOf("/")) : v, { recursive: true });
  }
  await mkdir(records.worktrees, { recursive: true });
}

/**
 * Spec 558 AC-10: the private lane's number sources for a public chain's reservation: the lane's clone, its records
 * and a client bound to the private repository. A clone that has no `origin/main` yet (the lane never pushed) holds
 * no file; any other failure to read it propagates, so a public reservation never skips the private lane's numbers silently.
 */
export function privateNumberSource(publicPaths: StatePaths, gh: Pick<GitHubClient, "openPullRequestsAddedFiles">, git: (cwd: string, args: string[]) => Promise<string>): import("../chain/numbers.ts").LaneNumberSource {
  const repoDir = publicPaths.privateLaneClone;
  return {
    repoDir,
    paths: laneRecordsOf(publicPaths),
    gh,
    mainFiles: async () => {
      const has = await git(repoDir, ["rev-parse", "--verify", "--quiet", "origin/main"]).then(() => true, () => false);
      if (!has) return [];
      return (await git(repoDir, ["ls-tree", "-r", "--name-only", "origin/main", "--", "specs", "docs/decisions"])).split("\n").filter(Boolean);
    },
  };
}
