// Spec 458: a capability boundary, not a process implementation. No production runner exists.
export interface GitRequest { args: string[]; cwd: string; env: Record<string, string>; stdout_path: string | null }
export interface GitResult { started: boolean; status: number | null; stdout: string; stderr: string }
export type GitRunner = (request: GitRequest) => GitResult;
export const GIT_ENV: Readonly<Record<string, string>> = Object.freeze({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_ALLOW_PROTOCOL: "file", LC_ALL: "C" });
export const GIT_PREFIX: readonly string[] = Object.freeze(["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "credential.helper="]);
export const SOURCE_COMMANDS: readonly string[] = Object.freeze(["version", "rev-parse", "for-each-ref", "symbolic-ref", "config", "count-objects", "bundle", "status", "rev-list", "worktree", "ls-tree", "show"]);
export const RESTORE_COMMANDS: readonly string[] = Object.freeze(["version", "init", "bundle", "update-ref", "fsck", "for-each-ref"]);
export interface GitCall { args: string[]; cwd: string; path: string; stdout_path?: string | null }
/** The sole dispatch point. Callers cannot inject environment variables or git global options. */
export function runGit(runner: GitRunner, side: "source" | "restore", request: GitCall): GitResult {
  const [command, sub] = request.args;
  if (!(side === "source" ? SOURCE_COMMANDS : RESTORE_COMMANDS).includes(command ?? "") || request.args.some((a) => a.includes("://") || a.includes("\0")) || (command === "config" && !["--get", "--get-all", "--get-regexp"].includes(sub ?? "")) || (command === "worktree" && sub !== "list")) throw new Error("git-command-refused");
  return runner({ args: [...GIT_PREFIX, ...request.args], cwd: request.cwd, env: { ...GIT_ENV, PATH: request.path }, stdout_path: request.stdout_path ?? null });
}
