import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { promisify } from "node:util";
import type { PrivateLaneConfig } from "../config.ts";
import type { AppClient } from "../github/auth.ts";
import type { Notifier } from "../notify/types.ts";
import { stageEnv } from "../runner/credentials.ts";
import type { StatePaths } from "../state/paths.ts";
import { readToken } from "../state/token.ts";
import { octokitLaneApi } from "./api.ts";
import { laneReady, laneTick, runGit, type LaneCtx } from "./core.ts";
import { ensureLaneClone, lanes } from "./lane.ts";

const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd, encoding: "utf8" })).stdout.trim();

/** A token file is rewritten when it is missing or has less than this left (the tick's margin of spec 001 I3). */
export const LANE_TOKEN_MARGIN_MS = 5 * 60_000;

/** The lane's context over the scheduler's own client and clone (spec 550). */
export function createLaneCtx(d: {
  cfg: { repo: string; private_lane: PrivateLaneConfig };
  paths: StatePaths;
  app: Pick<AppClient, "octokit" | "installationToken" | "refreshLaneToken" | "removeLaneToken">;
  notifier: Notifier;
  publicRepoDir: string;
  binDir: string;
  now?: () => Date;
  log: (rec: Record<string, unknown>) => void;
}): LaneCtx {
  const lane = lanes(d.cfg, d.paths, d.publicRepoDir).private!;
  const now = d.now ?? (() => new Date());
  return {
    cfg: d.cfg.private_lane,
    lane,
    paths: d.paths,
    api: octokitLaneApi(d.app.octokit, lane.repo),
    mint: () => d.app.installationToken(lane.repo),
    async writeToken() {
      const t = await readToken({ ...d.paths, token: d.paths.privateLaneToken }).catch(() => null);
      if (t && Date.parse(t.expires_at) - now().getTime() > LANE_TOKEN_MARGIN_MS) return;
      await d.app.refreshLaneToken(d.paths, lane.repo);
    },
    removeToken: () => d.app.removeLaneToken(d.paths),
    notifier: d.notifier,
    now,
    log: d.log,
    local: {
      publicHead: () => git(d.publicRepoDir, "rev-parse", "origin/main").catch(() => null),
      containsHead: async (commit) => {
        const head = await git(d.publicRepoDir, "rev-parse", "origin/main");
        return exec("git", ["merge-base", "--is-ancestor", head, commit], { cwd: d.publicRepoDir }).then(() => true, () => false);
      },
    },
    git: runGit,
    gitEnv: () => stageEnv(d.binDir, d.paths.root, undefined, undefined, null, d.paths.privateLaneToken),
  };
}

/** What the scheduler holds of the lane: the tick step, and the start-up check. */
export function startLane(d: Parameters<typeof createLaneCtx>[0]): { ctx: LaneCtx; tick: () => Promise<void>; ready: () => boolean } {
  const ctx = createLaneCtx(d);
  let first = true;
  let ready = false;
  return {
    ctx,
    ready: () => ready,
    async tick() {
      const force = first;
      first = false;
      if (force) await ensureLaneClone(ctx.lane, d.publicRepoDir).catch((e) => d.log({ kind: "private-lane-clone-failed", error: (e as Error).message }));
      try {
        await laneTick(ctx, { force });
      } finally {
        ready = await laneReady(ctx).catch(() => false);
      }
    },
  };
}

/** With no `private_lane`, a token file left by an earlier setting is deleted; no directory is created. */
export async function removeStaleLaneToken(paths: StatePaths): Promise<void> {
  await rm(paths.privateLaneToken, { force: true });
}
