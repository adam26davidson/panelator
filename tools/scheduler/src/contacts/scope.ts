import type { AppClient } from "../github/auth.ts";

/** Spec 281 AC-1: what the check found, so two failures can be told apart; two scopes are the same when their `found` values are equal. */
export interface ScopeFound { installations: number[]; repository_selection: string | null; repositories: string[] | null }
export type ScopeResult = { status: "ok" } | { status: "failed"; reason: string; found?: ScopeFound };

/** Spec 099 AC-11 (ADR 0014): the installation reaches the configured repository and no other. Spec 281 AC-1: a failure says what it found; no state file is read. */
export async function checkInstallationScope(ctx: { app: Pick<AppClient, "appInstallations" | "installationRepositories">; installationId: number; repo: string; /** Spec 550 AC-5: `[repo]`, or `[repo, private_lane.repo]`; defaults to `[repo]`. */ expected?: string[] }): Promise<ScopeResult> {
  const expected = new Set(ctx.expected ?? [ctx.repo]);
  const installations = await ctx.app.appInstallations();
  const problems: string[] = [];
  const mine = installations.find((i) => i.id === ctx.installationId);
  const others = installations.filter((i) => i.id !== ctx.installationId);
  if (!mine) problems.push(`installation ${ctx.installationId} is not among the App's installations`);
  if (others.length) problems.push(`the App has other installations: ${others.map((i) => i.id).join(", ")}`);
  let repos: string[] | null = null;
  if (mine) repos = [...(await ctx.app.installationRepositories())].sort();
  const extra = repos ? repos.filter((r) => !expected.has(r)) : [];
  if (mine && mine.repository_selection !== "selected") problems.push(`repository_selection is ${mine.repository_selection} (all repositories)${extra.length ? `: also ${extra.join(", ")}` : ""}`);
  if (mine && mine.repository_selection === "selected" && repos) {
    if (extra.length) problems.push(`the installation also reaches ${extra.join(", ")}`);
    if (!repos.includes(ctx.repo)) problems.push(`the installation does not list ${ctx.repo}`);
  }
  if (!problems.length) return { status: "ok" };
  return { status: "failed", reason: problems.join("; "), found: { installations: installations.map((i) => i.id).sort((a, b) => a - b), repository_selection: mine ? mine.repository_selection : null, repositories: repos } };
}

/** The remedy for a wider scope: the installation reaches the expected repositories and no other (spec 550 AC-5). */
export const scopeFix = (expected: readonly string[]): string => `open the App's installation settings and set Only select repositories to ${expected.join(" and ")}`;
export const SCOPE_FIX = scopeFix(["adam26davidson/panelator"]);

/** The expected repositories of a configuration: the public one, and the private lane's when it is set. */
export const expectedRepos = (cfg: { repo: string; private_lane?: { repo: string } }): string[] => (cfg.private_lane ? [cfg.repo, cfg.private_lane.repo] : [cfg.repo]);
