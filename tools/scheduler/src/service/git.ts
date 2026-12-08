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

/** `--ff-only` so the service never merges or rebases its own checkout (S16). */
export async function fastForwardMain(repoDir: string): Promise<{ moved: boolean; changedPaths: string[] }> {
  const before = (await git(repoDir, "rev-parse", "HEAD")).stdout.trim();
  await git(repoDir, "merge", "-q", "--ff-only", "origin/main");
  const after = (await git(repoDir, "rev-parse", "HEAD")).stdout.trim();
  if (before === after) return { moved: false, changedPaths: [] };
  const changedPaths = (await git(repoDir, "diff", "--name-only", before, after)).stdout.split("\n").filter(Boolean);
  return { moved: true, changedPaths };
}

/** AC-17: the scheduler's own code, and agents/ (stages, profiles, config) which it reads at start (I6). */
export function schedulerChanged(paths: string[]): boolean {
  return paths.some((p) => p.startsWith("tools/scheduler/") || p.startsWith("agents/"));
}
