import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import type { Config } from "../config.ts";
import { statePaths, type StatePaths } from "../state/paths.ts";

const exec = promisify(execFile);

/** Spec 550 AC-2: what the chain code can be handed: a repository, its clone, its worktrees directory, its records and its token file. */
export interface Lane {
  name: "public" | "private";
  repo: string;
  repoDir: string;
  worktrees: string;
  records: StatePaths;
  tokenFile: string;
}

export function lanes(cfg: Pick<Config, "repo" | "private_lane">, paths: StatePaths, repoDir: string): { public: Lane; private?: Lane } {
  const pub: Lane = { name: "public", repo: cfg.repo, repoDir, worktrees: paths.worktrees, records: paths, tokenFile: paths.token };
  if (!cfg.private_lane) return { public: pub };
  return {
    public: pub,
    private: { name: "private", repo: cfg.private_lane.repo, repoDir: paths.privateLaneClone, worktrees: paths.privateLaneWorktrees, records: statePaths(paths.privateLaneRecords), tokenFile: paths.privateLaneToken },
  };
}

export const originUrl = (repo: string): string => `https://github.com/${repo}.git`;

const git = (cwd: string, ...args: string[]) => exec("git", args, { cwd, encoding: "utf8" });

/**
 * Spec 550 AC-2: creates the private clone when it is missing, `origin` the private repository and `public` the scheduler's own clone.
 * An existing clone whose `origin` is any other URL is an error and nothing is changed.
 */
export async function ensureLaneClone(lane: Lane, publicRepoDir: string): Promise<void> {
  if (existsSync(lane.repoDir)) {
    let url = "";
    try {
      url = (await git(lane.repoDir, "remote", "get-url", "origin")).stdout.trim();
    } catch {
      throw new Error(`${lane.repoDir} exists but has no origin remote`);
    }
    if (url !== originUrl(lane.repo)) throw new Error(`${lane.repoDir} has origin ${url}, not ${originUrl(lane.repo)}`);
    await git(lane.repoDir, "remote", "set-url", "public", publicRepoDir).catch(() => git(lane.repoDir, "remote", "add", "public", publicRepoDir));
    return;
  }
  await mkdir(dirname(lane.repoDir), { recursive: true });
  await mkdir(lane.repoDir, { recursive: true });
  await git(lane.repoDir, "init", "-q", "-b", "main");
  await git(lane.repoDir, "remote", "add", "origin", originUrl(lane.repo));
  await git(lane.repoDir, "remote", "add", "public", publicRepoDir);
}
