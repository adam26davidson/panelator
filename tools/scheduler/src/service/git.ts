import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const git = (cwd: string, ...args: string[]) => exec("git", args, { cwd, encoding: "utf8" });

async function gitFetchMain(repoDir: string): Promise<void> {
  await git(repoDir, "fetch", "-q", "origin", "main");
}

/** The last queued fetch of each repository. */
const lastFetch = new Map<string, Promise<void>>();

/**
 * Fetches of one repository run one at a time, so they never fail each other on git's lock of
 * `refs/remotes/origin/main` (spec 163). Each call runs its own fetch rather than sharing one in
 * flight, which may have started before what the caller needs to see. `run` is for tests.
 */
export function fetchOrigin(repoDir: string, run: (repoDir: string) => Promise<void> = gitFetchMain): Promise<void> {
  const go = () => run(repoDir);
  const next = (lastFetch.get(repoDir) ?? Promise.resolve()).then(go, go);
  lastFetch.set(repoDir, next);
  const forget = () => {
    if (lastFetch.get(repoDir) === next) lastFetch.delete(repoDir);
  };
  void next.then(forget, forget);
  return next;
}

export interface FastForward {
  moved: boolean;
  changedPaths: string[];
  /** HEAD before and after a move (spec 345 AC-6); absent when nothing moved. */
  before?: string;
  after?: string;
  /** Every commit the move made reachable, newest first, with the paths it changed against its first parent. */
  commits?: { sha: string; changedPaths: string[] }[];
}

/** Without rename detection, so that a file moved out of a watched directory is still listed there. */
const PATHS = ["--no-renames", "--name-only"];
const lines = (s: string) => s.split("\n").filter(Boolean);

/** `--ff-only` so the service never merges or rebases its own checkout (S16). */
export async function fastForwardMain(repoDir: string): Promise<FastForward> {
  const before = (await git(repoDir, "rev-parse", "HEAD")).stdout.trim();
  await git(repoDir, "merge", "-q", "--ff-only", "origin/main");
  const after = (await git(repoDir, "rev-parse", "HEAD")).stdout.trim();
  if (before === after) return { moved: false, changedPaths: [] };
  const changedPaths = lines((await git(repoDir, "-c", "core.quotePath=false", "diff", ...PATHS, before, after)).stdout);
  const log = (await git(repoDir, "-c", "core.quotePath=false", "log", ...PATHS, "--diff-merges=first-parent", "--format=%x00%H", `${before}..${after}`)).stdout;
  const commits = log.split("\0").filter(Boolean).map((block) => {
    const [sha, ...paths] = lines(block);
    return { sha: sha!, changedPaths: paths };
  });
  return { moved: true, changedPaths, before, after, commits };
}

/**
 * AC-17: the scheduler's own code, and agents/ (stages, profiles, config) which it reads at start (I6). Spec 345 AC-1:
 * the scheduler's tests and their fixtures are never loaded, so they alone queue no restart.
 */
export function schedulerChanged(paths: string[]): boolean {
  return paths.some((p) => p.startsWith("agents/") || (p.startsWith("tools/scheduler/") && !p.startsWith("tools/scheduler/test/")));
}
