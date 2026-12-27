import { readFile } from "node:fs/promises";
import { ABANDONED_LABEL, CLAIM_LABEL, initialChainState } from "../chain/machine.ts";
import { appendPrivateChainRow, readAdvisoryLedger, type AdvisoryRow, type AdvisorySeverity } from "../filer/advisory-ledger.ts";
import { createIssueRecorded } from "../events/filed.ts";
import type { GitHubClient } from "../github/client.ts";
import { neutraliseMarkers } from "../github/markers.ts";
import { readClaim, listClaims, writeClaim, type Claim } from "../state/claims.ts";
import { readLedger, writeLedger } from "../state/ledger.ts";
import { listPaused } from "../state/paused.ts";
import type { StatePaths } from "../state/paths.ts";
import type { IssueData } from "../types.ts";
import { ensureLaneDirs } from "./chain-deps.ts";
import { laneReady, pushMain, type LaneCtx } from "./private.ts";

/** Spec 558 AC-1: the marker of a private fix's issue in the private repository. */
export const privateMarker = (id: string): string => `<!-- panelator-security-private:${id} -->`;
export const PRIVATE_LABELS = ["class:bug", "validated"];
/** The spec problem a new private claim starts with, so that its chain begins at the spec stage. */
export const PRIVATE_SPEC_PROBLEM = "a private fix has no spec yet: write one spec";
const SEVERITY_ORDER: AdvisorySeverity[] = ["critical", "high", "medium", "low"];

export interface IntakeCtx {
  /** The lane's context: `pushMain` and `laneReady` (spec 550). Its `paths` are the public lane's (the ledger, the triage). */
  lane: LaneCtx;
  /** The private lane's records (`lanePaths`): its claims and ledgers. */
  records: StatePaths;
  /** A client bound to the private repository. */
  gh: Pick<GitHubClient, "listIssues" | "createIssue" | "addLabels" | "ensureLabels" | "setIssueBody">;
  /** The App's login: only an issue it opened is adopted by its marker. */
  botLogin: string;
  /** Makes the claim's worktree under the lane's worktrees directory, in the lane's clone. */
  ensureWorktree: (issue: number) => Promise<{ path: string }>;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
  /** Test seams; `laneReady` and `pushMain` of spec 550 when absent. */
  ready?: () => Promise<boolean>;
  push?: () => Promise<{ pushed: boolean; reason?: string }>;
}

const isAbandoned = (r: AdvisoryRow): boolean => typeof r.reason === "string" && r.reason.startsWith("abandoned:");

/** AC-1: the takeable `waiting` rows, most severe first and then oldest first. */
export function takeable(rows: AdvisoryRow[]): AdvisoryRow[] {
  return rows
    .filter((r) => r.state === "waiting" && !isAbandoned(r))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.created_at.localeCompare(b.created_at));
}

interface TriageFinding { what?: unknown; where?: unknown; evidence?: unknown; noticed_how?: unknown; suspected_cause?: unknown }

async function findingOf(paths: StatePaths, ref: string | null): Promise<TriageFinding | null> {
  if (!ref) return null;
  let text = "";
  try {
    text = await readFile(paths.findingsTriage, "utf8");
  } catch {
    return null;
  }
  let found: TriageFinding | null = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as { ref?: unknown; finding?: unknown };
      if (e.ref === ref && e.finding && typeof e.finding === "object") found = e.finding as TriageFinding;
    } catch {
      /* a torn line */
    }
  }
  return found;
}

/** Quotes model-written text so no line of it reads as a routing line (`Spec:`, `Track:`) of the issue body. */
const quote = (v: unknown): string => neutraliseMarkers(String(v ?? "")).split("\n").map((l) => `> ${l}`).join("\n");

/** AC-1: the private issue's body; every marker but the issue's own is neutralised. */
export async function privateIssueBody(paths: StatePaths, row: AdvisoryRow): Promise<string> {
  const f = await findingOf(paths, row.ref);
  const finding = f
    ? ["what", "where", "evidence", "noticed_how", "suspected_cause"].map((k) => `- ${k}:\n${quote((f as Record<string, unknown>)[k] ?? "none recorded")}`).join("\n")
    : "none recorded";
  return [
    `This is a private fix of the advisory ${row.id}. The text below is confidential until the fix lands.`,
    "",
    `- Advisory: ${row.id}`,
    `- Title:\n${quote(row.title)}`,
    `- Severity: ${row.severity}`,
    `- Affected paths:\n${quote(row.paths.join("\n") || "none recorded")}`,
    "",
    "Finding:",
    finding,
    "",
    "Proposed fix:",
    quote(row.proposed_fix ?? "none recorded"),
    "",
    privateMarker(row.id),
  ].join("\n");
}

/** AC-14: the `Spec:` line of an issue body removed, so that a retried fix writes its spec again. */
export const withoutSpecLine = (body: string): string => body.split("\n").filter((l) => !/^Spec:\s/.test(l)).join("\n");

async function claimPrivate(ctx: IntakeCtx, issue: number, row: AdvisoryRow, retry: boolean): Promise<void> {
  if (!(await readClaim(ctx.records, issue))) {
    const wt = await ctx.ensureWorktree(issue);
    let ledger = await readLedger(ctx.records, issue);
    // AC-14: a retry starts without the carried prMerged, so the spec is written again under a fresh reservation.
    if (retry && ledger?.prMerged) {
      ledger = { ...ledger, prMerged: false };
      await writeLedger(ctx.records, issue, ledger);
    }
    const state = { ...initialChainState(issue, PRIVATE_SPEC_PROBLEM, ledger), privateLane: true, advisoryId: row.id, prMerged: false, reserved: { spec: null, adr: null } };
    const now = ctx.now().toISOString();
    const c: Claim = { issue, state, worktree: wt.path, started_at: now, last_activity_at: now, run_id: null };
    await writeClaim(ctx.records, c);
  }
  await ctx.gh.addLabels(issue, [CLAIM_LABEL]);
  await appendPrivateChainRow(ctx.lane.paths, row.id, { state: "private", private_issue: issue }, ["waiting"], ctx.now(), ctx.log);
}

/**
 * Spec 558 AC-1, AC-14: takes one advisory into the private lane. With the lane ready and no fix holding it, a retry
 * (an abandoned row whose private issue is open without the `abandoned` label) is taken first, else the most severe and
 * oldest takeable `waiting` row. Pushes the public head to the private main, files (or adopts) the private issue, writes
 * its claim, adds the claim label and appends the row `private`. At most one issue a tick.
 */
export async function privateIntake(ctx: IntakeCtx): Promise<{ taken: string | null }> {
  if (!(await (ctx.ready ?? (() => laneReady(ctx.lane)))())) return { taken: null };
  const rows = await readAdvisoryLedger(ctx.lane.paths);
  await ensureLaneDirs(ctx.records);
  if (rows.some((r) => r.state === "private" || r.state === "landing")) return { taken: null };
  const claims = await listClaims(ctx.records);
  const open = await ctx.gh.listIssues({ state: "open", labelEvents: false });
  const byNumber = new Map<number, IssueData>(open.map((i) => [i.number, i]));
  // An interrupted intake (a claim written, its row not yet): finish it, and file nothing else.
  for (const c of claims) {
    const row = rows.find((r) => r.id === c.state.advisoryId && r.state === "waiting");
    if (row) {
      await claimPrivate(ctx, c.issue, row, false);
      return { taken: row.id };
    }
  }
  if (claims.length > 0) return { taken: null };
  const retry = rows.find((r) => r.state === "waiting" && isAbandoned(r) && typeof r.private_issue === "number" && byNumber.has(r.private_issue) && !byNumber.get(r.private_issue)!.labels.includes(ABANDONED_LABEL));
  const row = retry ?? takeable(rows)[0];
  if (!row) return { taken: null };
  const pushed = await (ctx.push ?? (() => pushMain(ctx.lane)))();
  if (!pushed.pushed) {
    ctx.log({ kind: "private-intake-push-refused", advisory: row.id, reason: pushed.reason ?? null });
    return { taken: null };
  }
  if (retry && retry.private_issue !== undefined) {
    const issue = byNumber.get(retry.private_issue)!;
    const body = withoutSpecLine(issue.body);
    if (body !== issue.body) await ctx.gh.setIssueBody(issue.number, body);
    await claimPrivate(ctx, issue.number, row, true);
    ctx.log({ kind: "private-intake", advisory: row.id, issue: issue.number, retry: true });
    return { taken: row.id };
  }
  const marker = privateMarker(row.id);
  let number = open.find((i) => i.author === ctx.botLogin && i.body.includes(marker))?.number;
  if (number === undefined) {
    await ctx.gh.ensureLabels(PRIVATE_LABELS);
    // Spec 026 AC-2: recorded beside it, in the lane's event store (AC-11: nothing of a private fix in the public one).
    number = await createIssueRecorded(ctx.gh, ctx.records, { title: `Security fix: ${neutraliseMarkers(row.title)}`, body: await privateIssueBody(ctx.lane.paths, row), labels: PRIVATE_LABELS, by: ctx.botLogin, class: "class:bug", marker });
  }
  await claimPrivate(ctx, number, row, false);
  ctx.log({ kind: "private-intake", advisory: row.id, issue: number });
  return { taken: row.id };
}

/**
 * Spec 558 AC-13: what the daily notice says of a `private` row: the private claim's stage, whether it waits for an answer,
 * and whether its implementation is approved and waits for the landing. Read from the lane's records.
 */
export async function privateStatusOf(records: StatePaths, row: AdvisoryRow): Promise<{ stage?: string; paused?: boolean; approved?: boolean } | undefined> {
  if (row.private_issue === undefined) return undefined;
  const c = await readClaim(records, row.private_issue).catch(() => null);
  if (c) return { stage: c.state.stage, ...(c.state.stage === "paused" ? { paused: true } : {}), ...(c.state.awaiting_landing ? { approved: true } : {}) };
  const p = (await listPaused(records).catch(() => [])).find((r) => r.issue === row.private_issue);
  if (p) return { stage: p.state.askingStage ?? p.state.stage, paused: true };
  return undefined;
}
