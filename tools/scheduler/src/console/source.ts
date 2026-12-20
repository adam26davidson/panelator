import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

/** Spec 324: what `console deploy` deploys, and the record it leaves of it in the state directory. */
export interface ConsoleSource { commit: string; console_tree: string }
export interface DeployRecord extends ConsoleSource { deployed_at: string }

const exec = promisify(execFile);
const git = async (cwd: string, args: string[]) => (await exec("git", args, { cwd, encoding: "utf8" })).stdout.trim();

/** AC-1: the `HEAD` of the checkout at `dir` and its console tree; null when git fails or console/ has any change. */
export async function consoleSource(dir: string): Promise<ConsoleSource | null> {
  try {
    const commit = await git(dir, ["rev-parse", "HEAD"]);
    const console_tree = await git(dir, ["rev-parse", "HEAD:console"]);
    // The flag overrides a `status.showUntrackedFiles=no` configuration: an untracked file is a change.
    const changes = await git(dir, ["status", "--porcelain", "--untracked-files=normal", "--", "console"]);
    return changes ? null : { commit, console_tree };
  } catch {
    return null;
  }
}

const HASH = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

/** AC-2: the deploy record; null when there is none or it cannot be read as one. */
export async function readDeployRecord(path: string): Promise<DeployRecord | null> {
  try {
    const { commit, console_tree, deployed_at } = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    if (typeof commit !== "string" || !HASH.test(commit) || typeof console_tree !== "string" || !HASH.test(console_tree) || typeof deployed_at !== "string") return null;
    return { commit, console_tree, deployed_at };
  } catch {
    return null;
  }
}
