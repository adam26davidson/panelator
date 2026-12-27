import { join } from "node:path";

/**
 * Cargo settings every stage run gets, so a worktree's Rust build output stays small: each worktree builds into its own
 * `target/` (a shared one would let one branch's build pass as fresh in another, Cargo judging workspace crates by mtime),
 * and with four slots several can build at once. No incremental cache, and debug info as line tables only, which keeps
 * file and line in backtraces. A value the scheduler's own environment sets is kept.
 */
export const CARGO_STAGE_ENV: Readonly<Record<string, string>> = {
  CARGO_INCREMENTAL: "0",
  CARGO_PROFILE_DEV_DEBUG: "line-tables-only",
};

export function cargoEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return Object.fromEntries(Object.entries(CARGO_STAGE_ENV).filter(([k]) => env[k] === undefined));
}

/** Environment every stage gets so gh and git authenticate as the App without seeing the token (spec section 12). */
export function stageEnv(binDir: string, stateDir: string, identity?: { name: string; email: string }, run?: { actor: string; runId: string }, shimDir?: string | null, tokenFile?: string): Record<string, string> {
  const env: Record<string, string> = {
    PATH: `${shimDir ? shimDir + ":" : ""}${binDir}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    PANELATOR_STATE_DIR: stateDir,
    // Spec 550 AC-4: the one token file this run reads; a private-lane run is never pointed at the public token.
    PANELATOR_TOKEN_FILE: tokenFile ?? join(stateDir, "token.json"),
    // an empty credential.helper first clears every helper collected from system/global
    // config (URL-scoped ones included), so the App helper is the only one git asks
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
    GIT_CONFIG_KEY_1: "credential.helper",
    GIT_CONFIG_VALUE_1: join(binDir, "git-credential-panelator.ts"),
    // No SSH route to a remote and no ambient token from the scheduler's own environment;
    // the gh shim re-exports GH_TOKEN from the token file, so gh still authenticates as the App.
    GIT_SSH_COMMAND: "/bin/false",
    SSH_AUTH_SOCK: "",
    GH_TOKEN: "",
    GITHUB_TOKEN: "",
    ...cargoEnv(),
  };
  if (identity) {
    env.GIT_AUTHOR_NAME = identity.name;
    env.GIT_AUTHOR_EMAIL = identity.email;
    env.GIT_COMMITTER_NAME = identity.name;
    env.GIT_COMMITTER_EMAIL = identity.email;
  }
  if (run) {
    env.PANELATOR_ACTOR = run.actor;
    env.PANELATOR_RUN_ID = run.runId;
  }
  return env;
}
