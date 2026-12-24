import { readFile, writeFile } from "node:fs/promises";
import type { ClosedPullRequest, PullRequestInfo } from "../github/types.ts";
import { listClaims } from "../state/claims.ts";
import { recordMergeEvent } from "../state/merges.ts";
import type { StatePaths } from "../state/paths.ts";
import { openIndex } from "./index.ts";

export interface MergeWatchDeps {
  paths: StatePaths;
  gh: { closedPullRequests(base: string): Promise<ClosedPullRequest[]>; pullRequest(n: number): Promise<PullRequestInfo> };
  /** `origin/main`'s head. */
  head: () => string;
  now: () => Date;
  /** The login the App merges as. */
  botLogin: string;
  /** The issue's class and work class, as the chain's merge step computes them. Rejects with GitHub's `status` on a failed read (spec 422 AC-3). */
  classify: (issue: number) => Promise<{ cls: "feature" | "debt" | "none"; work: "system" | "product" }>;
  emitEvent?: (event: string, payload: Record<string, unknown>) => Promise<void> | void;
  log: (rec: Record<string, unknown>) => void;
}

interface Watch { since: string; head: string }

const BRANCH = /^(?:issue|spec|design)-(\d+)$/;
const BODY = /\b(?:Refs|Closes|Fixes|Resolves)\s+#(\d+)/i;

/** Spec 253 AC-5: the issue a merged PR belongs to, from its head branch, then its body; null when it names none. */
export function issueOfPr(headRef: string, body: string): number | null {
  const b = BRANCH.exec(headRef);
  if (b) return Number(b[1]);
  const m = BODY.exec(body);
  return m ? Number(m[1]) : null;
}

/**
 * Spec 253 AC-5: on a new `main` head, records a `merge` event (`pr_type: "outside"`) for every PR merged by an account
 * other than the App that the store does not hold and no held claim's chain will record. Never throws. When the lookup
 * of the issue a PR names answers 404 or 410, the merge is recorded with no issue and `merge-watch-issue-missing` is
 * logged (spec 422 AC-1); any other failed call leaves `merge-watch.json` as it was, so the next tick tries again.
 */
export async function watchMerges(d: MergeWatchDeps): Promise<number> {
  try {
    const head = d.head();
    let watch: Watch | null = null;
    try { watch = JSON.parse(await readFile(d.paths.mergeWatch, "utf8")) as Watch; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    if (!watch) { await writeFile(d.paths.mergeWatch, JSON.stringify({ since: d.now().toISOString(), head })); return 0; }
    if (watch.head === head) return 0;
    const list = await d.gh.closedPullRequests("main");
    const db = openIndex(d.paths, { readOnly: true });
    let known: Set<number>;
    try { known = new Set((db.prepare("SELECT json_extract(payload, '$.pr') AS pr FROM events WHERE kind = 'merge'").all() as { pr: number | null }[]).map((r) => r.pr).filter((n): n is number => typeof n === "number")); } finally { db.close(); }
    const held = new Set((await listClaims(d.paths)).flatMap((c) => [`issue-${c.issue}`, `spec-${c.issue}`, `design-${c.issue}`]));
    const since = Date.parse(watch.since);
    let recorded = 0;
    for (const pr of list) {
      if (!pr.merged_at || Date.parse(pr.merged_at) < since || known.has(pr.number) || held.has(pr.head_ref)) continue;
      const info = await d.gh.pullRequest(pr.number);
      if (info.merged_by === d.botLogin) continue;
      const named = issueOfPr(pr.head_ref, pr.body);
      let issue = named;
      let cls: "feature" | "debt" | "none" = "none";
      let work: "system" | "product" = "system";
      if (named !== null) {
        try {
          ({ cls, work } = await d.classify(named));
        } catch (e) {
          const status = (e as { status?: unknown } | null)?.status;
          if (status !== 404 && status !== 410) throw e;
          d.log({ kind: "merge-watch-issue-missing", pr: pr.number, issue: named, status });
          issue = null;
        }
      }
      await recordMergeEvent(d.paths, { issue, pr: pr.number, cls, work, pr_type: "outside", merged_by: info.merged_by, at: pr.merged_at });
      known.add(pr.number);
      recorded++;
      await Promise.resolve(d.emitEvent?.("merge", { issue, pr: pr.number, sha: info.head_sha })).catch((e: Error) => d.log({ kind: "merge-watch-emit-failed", pr: pr.number, error: e.message }));
    }
    await writeFile(d.paths.mergeWatch, JSON.stringify({ since: watch.since, head }));
    return recorded;
  } catch (e) {
    d.log({ kind: "merge-watch-failed", error: e instanceof Error ? e.message : String(e) });
    return 0;
  }
}
