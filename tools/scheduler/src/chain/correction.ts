import { specPresentGate } from "../gates/spec-present.ts";
import { SPEC_PATH_PATTERN, specPathFromIssueBody, withoutCorrectionTrack } from "../spec/link.ts";
import type { ChainState } from "./types.ts";

/** Spec 200: the correction track (ADR 0025). The checks and issue-body writes the driver makes for it. */

type ReadMain = (path: string) => string | null;
const SPEC_PATH = new RegExp(`^${SPEC_PATH_PATTERN}$`);

/** The two lines that put an issue on the correction track (AC-3, AC-4). */
export function correctionLines(specPath: string): string {
  return `Spec: ${specPath}\nTrack: correction`;
}

/** AC-3 items 3 and 4, AC-4: why `specPath` cannot be the corrected spec on main, or null when it can. */
export function correctionTargetReason(specPath: string, readMain: ReadMain): string | null {
  const text = SPEC_PATH.test(specPath) ? readMain(specPath) : null;
  if (text === null) return `no spec at ${specPath} on main`;
  const gate = specPresentGate({ number: 0, title: "", author: "", body: `Spec: ${specPath}`, labels: [], labelEvents: [], createdAt: "" }, text, readMain);
  return gate.ok ? null : gate.reason;
}

/** AC-3: the checks on a spec stage's `correction` verdict, in order; the failed run's reason, or null when every check passes. */
export async function correctionCheck(
  state: Pick<ChainState, "specMode" | "correctionRefused">, issueBody: string, specPath: string, readMain: ReadMain, openSpecPrs: () => Promise<number[]>,
): Promise<string | null> {
  if (state.specMode !== "write" || specPathFromIssueBody(issueBody) !== null) return "result: correction outside write mode on an issue without a Spec: line";
  if (state.correctionRefused) return "result: correction refused by the plan stage";
  const bad = correctionTargetReason(specPath, readMain);
  if (bad) return `result: ${bad}`;
  if ((await openSpecPrs()).length > 0) return "result: correction with an open spec PR";
  return null;
}

export interface TrackDeps {
  setIssueBody: (issue: number, body: string) => Promise<void>;
  log: (rec: Record<string, unknown>) => void;
}

/** AC-3: the issue takes the correction track; the caller deletes `spec-<issue>` on origin. */
export async function enterCorrectionTrack(d: TrackDeps, state: ChainState, issueBody: string, specPath: string): Promise<void> {
  await d.setIssueBody(state.issue, `${issueBody}\n\n${correctionLines(specPath)}`);
  state.reserved = { spec: null, adr: null };
  d.log({ kind: "track", issue: state.issue, track: "correction", by: "spec" });
}

/** AC-6: the plan stage refused the correction track; the issue goes back to the spec-first track. */
export async function leaveCorrectionTrack(d: TrackDeps, issue: number, issueBody: string, reason: string): Promise<void> {
  await d.setIssueBody(issue, withoutCorrectionTrack(issueBody));
  d.log({ kind: "track", issue, track: "spec-first", by: "plan", reason });
}
