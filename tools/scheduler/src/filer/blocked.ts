import { isDone } from "../children/markers.ts";
import type { ChildrenGh } from "../children/scan.ts";
import type { IssueComment } from "../github/types.ts";
import type { IssueData } from "../types.ts";

export { isDone };

export const BLOCKED_LABEL = "blocked";
/** On the comment saying the filer's issue waits for no issue; nothing lifts it by code (spec 066 AC-4). */
export const BLOCKED_UNTIL_MARKER = "<!-- panelator-blocked-until -->";

const ascending = (nums: number[]) => [...new Set(nums)].sort((a, b) => a - b);
/** On the comment saying which issues the filed issue waits for (spec 066 AC-3). */
export const blockedByMarker = (nums: number[]) => `<!-- panelator-blocked-by:${ascending(nums).join(",")} -->`;
/** On the comment saying the scan removed the block (spec 066 AC-7). */
export const unblockedByMarker = (nums: number[]) => `<!-- panelator-unblocked-by:${ascending(nums).join(",")} -->`;

/** The numbers of the first blocked-by marker in a comment body, or null. */
export function parseBlockedBy(body: string): number[] | null {
  const m = /<!-- panelator-blocked-by:(\d+(?:,\d+)*) -->/.exec(body);
  return m ? m[1]!.split(",").map(Number) : null;
}
export const hasUnblockedByMarker = (body: string) => /<!-- panelator-unblocked-by:/.test(body);
export const hasBlockedUntilMarker = (body: string) => body.includes(BLOCKED_UNTIL_MARKER);


const list = (nums: number[]) => ascending(nums).map((n) => `#${n}`).join(", ");

export const blockedByComment = (nums: number[], notes = "") =>
  `Blocked until ${list(nums)} are done${notes ? ` (${notes})` : ""}.\n\n${blockedByMarker(nums)}`;
export const blockedUntilComment = (text: string) =>
  `Blocked until ${text}. Nothing lifts this label by itself: remove it by hand when the condition holds.\n\n${BLOCKED_UNTIL_MARKER}`;
const UNBUILT_SENTENCE =
  " The work of an issue closed without being built does not exist: this issue's spec must not assume it.";
/** `kept` is what was waited for and is done; `all` is the marker's numbers, for the marker (spec 218 AC-4). */
export const unblockedComment = (all: number[], kept: number[] = all, notes = "", unbuilt = false) =>
  `${kept.length === 0 ? `Unblocked: nothing is left to wait for (${notes}).` : `Unblocked: ${list(kept)} are done${notes ? ` (${notes})` : ""}.`}${unbuilt ? UNBUILT_SENTENCE : ""}\n\n${unblockedByMarker(all)}`;

/** Spec 218 AC-1: the rewrites on record, abandoned issue to its replacement. */
export function supersessions(rows: ReadonlyArray<{ ref: string; outcome: string; issue?: number; failed?: boolean }>): Map<number, number> {
  const map = new Map<number, number>();
  for (const r of rows) {
    const m = /^issue:(\d+)$/.exec(r.ref);
    if (!m || r.outcome !== "rewrite" || r.failed === true || typeof r.issue !== "number") continue;
    const n = Number(m[1]);
    if (r.issue !== n) map.set(n, r.issue);
  }
  return map;
}

/** Follow the map from n to the number with no entry; on a cycle, the last number before one would repeat. */
export function resolveSuperseded(n: number, map: ReadonlyMap<number, number>): number {
  const seen = new Set<number>([n]);
  let cur = n;
  for (;;) {
    const next = map.get(cur);
    if (next === undefined || seen.has(next)) return cur;
    seen.add(next);
    cur = next;
  }
}

/** Spec 545 AC-4: the issues whose latest settled triage row is a retry that waits. */
export function retryWaits(rows: ReadonlyArray<{ ref: string; outcome: string; failed?: boolean; blocked_by?: number[] }>): Set<number> {
  const latest = new Map<number, boolean>();
  for (const r of rows) {
    const m = /^issue:(\d+)$/.exec(r.ref);
    if (!m || r.failed === true) continue;
    latest.set(Number(m[1]), r.outcome === "retry" && (r.blocked_by?.length ?? 0) > 0);
  }
  return new Set([...latest].filter(([, v]) => v).map(([n]) => n));
}

/** Closed and labelled `abandoned`: closed by the filer's own re-triage (or a person), never built (spec 218). */
export const isUnbuilt = (i: IssueData) => i.state === "closed" && i.labels.includes("abandoned");

/**
 * The numbers of the latest blocked-by marker comment by the bot, or null when there is none or a later bot
 * comment lifted it. A comment by any other account never counts.
 */
export function latestBlockedBy(comments: IssueComment[], botLogin: string): number[] | null {
  let latest: number[] | null = null;
  for (const c of comments) {
    if (c.author !== botLogin) continue;
    const nums = parseBlockedBy(c.body);
    if (nums) latest = nums;
    else if (hasUnblockedByMarker(c.body)) latest = null;
  }
  return latest;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Spec 066 AC-7, amended by spec 218 AC-4: lift, re-point or shrink the filer's blocked-by blocks. */
export async function liftFilerBlocks(d: {
  gh: Pick<ChildrenGh, "comment" | "listComments" | "removeLabel">;
  issues: IssueData[];
  botLogin: string;
  superseded?: ReadonlyMap<number, number>;
  /** Spec 545 AC-4: issues a retry waits for; judged whatever their author or body. */
  retried?: ReadonlySet<number>;
  log: (rec: Record<string, unknown>) => void;
}): Promise<{ unblocked: number[]; errors: string[] }> {
  const out = { unblocked: [] as number[], errors: [] as string[] };
  const superseded = d.superseded ?? new Map<number, number>();
  for (const issue of d.issues) {
    const retried = d.retried?.has(issue.number) ?? false;
    if (issue.state !== "open" || !issue.labels.includes(BLOCKED_LABEL) || (!retried && issue.author !== d.botLogin)) continue;
    // A planned child's block is spec 031 AC-6's, not this pass's, unless a retry put it there.
    if (!retried && issue.body.includes("<!-- panelator-child:")) continue;
    try {
      const nums = latestBlockedBy(await d.gh.listComments(issue.number), d.botLogin);
      if (!nums) continue;
      const moved: Array<[number, number]> = [];
      for (const n of ascending(nums)) {
        const t = resolveSuperseded(n, superseded);
        if (t !== n) moved.push([n, t]);
      }
      const next = ascending(nums.map((n) => resolveSuperseded(n, superseded)));
      const unbuilt: number[] = [];
      let waiting = false;
      for (const n of next) {
        const dep = d.issues.find((i) => i.number === n);
        if (!dep) d.log({ kind: "filer-blocked-by-unknown", issue: issue.number, blocked_by: n });
        else if (isDone(dep)) continue;
        else if (isUnbuilt(dep)) unbuilt.push(n);
        else waiting = true;
      }
      if (waiting && moved.length === 0 && unbuilt.length === 0) continue;
      const kept = next.filter((n) => !unbuilt.includes(n));
      const notes = [
        ...moved.map(([n, t]) => `#${n} was superseded by #${t}`),
        ...unbuilt.map((n) => `#${n} was closed without being built`),
      ].join("; ");
      if (waiting) await d.gh.comment(issue.number, blockedByComment(kept, notes));
      else {
        await d.gh.removeLabel(issue.number, BLOCKED_LABEL);
        issue.labels = issue.labels.filter((l) => l !== BLOCKED_LABEL);
        await d.gh.comment(issue.number, unblockedComment(next, kept, notes, unbuilt.length > 0));
        out.unblocked.push(issue.number);
        d.log({ kind: "filer-unblocked", issue: issue.number, blocked_by: next, ...(unbuilt.length ? { unbuilt } : {}) });
      }
      for (const [from, to] of moved) d.log({ kind: "filer-block-repointed", issue: issue.number, from, to });
      for (const n of unbuilt) d.log({ kind: "filer-blocked-by-unbuilt", issue: issue.number, blocked_by: n });
    } catch (e) {
      out.errors.push(`#${issue.number}: unblock: ${message(e)}`);
    }
  }
  return out;
}
