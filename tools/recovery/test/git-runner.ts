// The only GitRunner implementation: tests start host git with exactly the supplied request.
import { spawnSync } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import type { GitRunner, GitRequest } from "../src/git-run.ts";
import { GIT_ENV, GIT_PREFIX, SOURCE_COMMANDS, RESTORE_COMMANDS } from "../src/git-run.ts";
import { expect } from "vitest";
export const hostGit: GitRunner = (r) => {
  const fd = r.stdout_path === null ? null : openSync(r.stdout_path, "w");
  try {
    const p = spawnSync("git", r.args, { cwd: r.cwd, env: r.env, encoding: "utf8", stdio: ["ignore", fd ?? "pipe", "pipe"], maxBuffer: 16 << 20 });
    return { started: p.error === undefined, status: p.status, stdout: typeof p.stdout === "string" ? p.stdout : "", stderr: p.stderr ?? "" };
  } finally { if (fd !== null) closeSync(fd); }
};
export function recordingGit(inner: GitRunner = hostGit, side?: "source" | "restore") {
  const calls: GitRequest[] = [];
  const runner: GitRunner = (r) => {
    expect(r.args.slice(0, GIT_PREFIX.length)).toEqual(GIT_PREFIX);
    expect(r.env).toEqual({ ...GIT_ENV, PATH: process.env.PATH! });
    expect(side === "source" ? SOURCE_COMMANDS : side === "restore" ? RESTORE_COMMANDS : [...SOURCE_COMMANDS, ...RESTORE_COMMANDS]).toContain(r.args[GIT_PREFIX.length]);
    expect(r.args.some((a) => a.includes("://"))).toBe(false);
    calls.push(r); return inner(r);
  };
  return { calls, runner };
}
/** Runners for tests that need no call log: still checked on every request, per AC-1. */
export const srcGit: GitRunner = recordingGit(hostGit, "source").runner;
export const rstGit: GitRunner = recordingGit(hostGit, "restore").runner;
