import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import type { Config } from "../config.ts";
import { statePaths, type StatePaths } from "../state/paths.ts";

const exec = promisify(execFile);

/** Spec 550 AC-2: what the chain code is handed to run against one repository. */
export interface Lane {
  name: "public" | "private";
  repo: string;
  repoDir: string;
  worktrees: string;
  records: StatePaths;
  tokenFile: string;
}

export type LaneState = "ready" | "missing" | "public" | "issues-off" | "unreachable" | "actions-off" | "minutes";

export function lanes(cfg: Pick<Config, "repo" | "private_lane">, paths: StatePaths, repoDir: string): Lane[] {
  const out: Lane[] = [{ name: "public", repo: cfg.repo, repoDir, worktrees: paths.worktrees, records: paths, tokenFile: paths.token }];
  if (cfg.private_lane) {
    out.push({ name: "private", repo: cfg.private_lane.repo, repoDir: paths.privateLaneClone, worktrees: paths.privateLaneWorktrees, records: statePaths(paths.privateLaneRecords), tokenFile: paths.privateLaneToken });
  }
  return out;
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await exec("git", args, { cwd })).stdout.trim();
}

/** Spec 550 AC-2: the private clone with `origin` the private repository and `public` the scheduler's own clone. */
export async function ensureLaneClone(lane: Lane, publicRepoDir: string): Promise<void> {
  const url = `https://github.com/${lane.repo}.git`;
  let exists = true;
  try {
    await git(lane.repoDir, "rev-parse", "--git-dir");
  } catch {
    exists = false;
  }
  if (exists) {
    let origin = "";
    try {
      origin = await git(lane.repoDir, "remote", "get-url", "origin");
    } catch {
      /* no origin */
    }
    if (origin !== url) throw new Error(`private lane clone ${lane.repoDir} has origin ${origin || "(none)"}, not ${url}`);
    return;
  }
  await mkdir(lane.repoDir, { recursive: true });
  await git(lane.repoDir, "init", "-q");
  await git(lane.repoDir, "remote", "add", "origin", url);
  await git(lane.repoDir, "remote", "add", "public", publicRepoDir);
}
