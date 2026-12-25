import { parseChildEntries } from "../spec/parse.ts";
import type { IssueData } from "../types.ts";
import type { ChildrenDeps, ChildrenResult } from "./scan.ts";
import { resolveChildIssue } from "./markers.ts";

const SUB_DESIGN = /^docs\/designs\/[^/]+\.md$/;

/**
 * Spec 209 AC-1 and spec 454 AC-1: issue number -> the sub-designs whose file bullet (in any design of `designs`)
 * records it, the sub-designs of a split (in the order found).
 */
export function splitLinks(designs: Map<string, string>): Map<number, string[]> {
  const byIssue = new Map<number, string[]>();
  for (const text of designs.values()) {
    for (const e of parseChildEntries(text) ?? []) {
      if (e.kind !== "file" || e.issue === undefined || !SUB_DESIGN.test(e.path ?? "")) continue;
      const list = byIssue.get(e.issue) ?? [];
      if (!list.includes(e.path!)) list.push(e.path!);
      byIssue.set(e.issue, list);
    }
  }
  return byIssue;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Member {
  issue: IssueData;
  design: string;
}

/** The members of a split: its sub-designs' children in bullet order; returns the sub-designs visited too. */
function expand(d: ChildrenDeps, issues: IssueData[], subs: string[]): { members: Member[]; visited: Set<string> } {
  const members: Member[] = [];
  const visited = new Set<string>();
  const walk = (path: string) => {
    if (visited.has(path)) return;
    visited.add(path);
    const text = d.designs.get(path);
    for (const e of (text !== undefined ? parseChildEntries(text) : null) ?? []) {
      if (e.kind === "file" && SUB_DESIGN.test(e.path ?? "")) {
        walk(e.path!);
      } else if (e.kind === "file") {
        const issue = e.issue === undefined ? undefined : issues.find((i) => i.number === e.issue);
        if (issue) members.push({ issue, design: path });
      } else if (e.kind === "planned" && !e.error && e.slug) {
        const r = resolveChildIssue(e, path, issues, d.botLogin);
        if (r.number !== null && !r.dead && r.issue) members.push({ issue: r.issue, design: path });
      }
    }
  };
  for (const s of [...subs].sort()) walk(s);
  return { members, visited };
}

/**
 * Spec 454 AC-1 to AC-3: the children of a closed, ranked, split issue hold its place one at a time.
 * Adds a configured ranking label to the first open, unblocked child; never removes a label.
 */
export async function rankChildren(d: ChildrenDeps, issues: IssueData[], filedNow: Set<number>, result: ChildrenResult): Promise<void> {
  if (!d.ranking?.length) return;
  const links = splitLinks(d.designs);
  for (const { agent, label, maxOpen } of d.ranking) {
    if (!(maxOpen > 0)) continue;
    const splits = issues
      .filter((i) => i.state === "closed" && i.labels.includes(label) && !i.labels.includes("abandoned") && links.has(i.number))
      .sort((a, b) => a.number - b.number)
      .map((i) => ({ issue: i, ...expand(d, issues, links.get(i.number)!) }));
    const families = splits.filter((s) => !splits.some((o) => o !== s && links.get(s.issue.number)!.some((p) => o.visited.has(p))));
    for (const fam of families) {
      const { members } = fam;
      if (members.some((m) => m.issue.state === "open" && m.issue.labels.includes(label))) continue;
      const cand = members.find((m) => m.issue.state === "open" && !m.issue.labels.includes("blocked") && !m.issue.labels.includes("abandoned"));
      if (!cand) continue;
      const carriers = issues.filter((i) => i.state === "open" && i.labels.includes(label) && !i.labels.includes("abandoned")).length;
      if (carriers >= maxOpen) continue;
      const n = cand.issue.number;
      const key = `${n}:${label}`;
      if (d.rankRemoved?.has(key)) continue;
      try {
        if (!filedNow.has(n)) {
          const events = await d.gh.labelEvents(n);
          if (events.some((e) => e.action === "unlabeled" && e.label === label)) {
            d.log({ kind: "child-rank-skipped", agent, label, issue: n, parent: fam.issue.number, reason: "label removed" });
            d.rankRemoved?.add(key);
            continue;
          }
        }
        await d.gh.addLabels(n, [label]);
      } catch (e) {
        result.errors.push(`${cand.design}: rank: ${message(e)}`);
        continue;
      }
      cand.issue.labels = [...cand.issue.labels, label];
      d.log({ kind: "child-ranked", agent, label, issue: n, parent: fam.issue.number, design: cand.design });
    }
  }
}
