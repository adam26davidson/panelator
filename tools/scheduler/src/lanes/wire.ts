import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { promisify } from "node:util";
import type { Config } from "../config.ts";
import type { AppClient } from "../github/auth.ts";
import type { Notifier } from "../notify/types.ts";
import { stageEnv } from "../runner/credentials.ts";
import type { StatePaths } from "../state/paths.ts";
import { laneApi } from "./api.ts";
import { ensureLaneClone, lanes } from "./lane.ts";
import type { LaneCtx } from "./private.ts";

const exec = promisify(execFile);

export interface LaneWiring {
  cfg: Pick<Config, "repo" | "private_lane">;
  paths: StatePaths;
  app: AppClient;
  notifier: Notifier;
  /** The scheduler's own clone, where `origin/main` is the public head. */
  repoDir: string;
  binDir: string;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
}

/** Spec 550: the private lane's context, or undefined (after removing a stale lane token, creating no directory) when no `private_lane` is set. */
export async function buildLaneCtx(w: LaneWiring): Promise<LaneCtx | undefined> {
  const pl = w.cfg.private_lane;
  if (!pl) {
    await rm(w.paths.privateLaneToken, { force: true });
    return undefined;
  }
  const lane = lanes(w.cfg as Required<Pick<Config, "repo" | "private_lane">>, w.paths, w.repoDir)[1]!;
  const publicGit = async (...args: string[]) => (await exec("git", ["-C", w.repoDir, ...args])).stdout.trim();
  const ctx: LaneCtx = {
    cfg: pl, paths: w.paths, api: laneApi(w.app.octokit, pl.repo), app: w.app, notifier: w.notifier, now: w.now, log: w.log,
    // Only the head the tick's fetch just read counts: a failed fetch leaves no trusted public head.
    publicHead: async () => (ctx.freshHead === false ? null : publicGit("rev-parse", "origin/main").catch(() => null)),
    isAncestor: async (a, c) => publicGit("merge-base", "--is-ancestor", a, c).then(() => true, () => false),
    prepare: async () => {
      await ensureLaneClone(lane, w.repoDir);
      const dest = (await exec("git", ["-C", lane.repoDir, "remote", "get-url", "--push", "origin"])).stdout.trim();
      if (dest !== `https://github.com/${pl.repo}.git`) throw new Error(`the private clone pushes to ${dest}`);
    },
    git: async (args) => {
      const env = { ...stageEnv(w.binDir, w.paths.root, undefined, undefined, null, w.paths.privateLaneToken), HOME: process.env.HOME ?? "", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
      return (await exec("git", args, { cwd: lane.repoDir, env })).stdout.trim();
    },
  };
  return ctx;
}
