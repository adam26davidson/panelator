import { TOP_DESIGNS } from "../gates/design-tree.ts";
import { parseChildEntries, type ChildEntry } from "../spec/parse.ts";
import type { IssueData } from "../types.ts";
import { isDone, resolveChildIssue } from "./markers.ts";

/** A judgement of done: `unknown` lists the spec file children met on the way with no `issue #<n>` (counted done). */
export interface Judgement {
  done: boolean;
  unknown: string[];
}

export interface ChildJudge {
  /** A design is done when its `## Children` lists at least one entry and every entry is done. */
  designDone(path: string): Judgement;
  /** One child entry of `design`, judged through any sub-design its work moved into. */
  entryDone(design: string, entry: ChildEntry): Judgement;
}

const isDesignPath = (path: string) => (path.startsWith("docs/designs/") && path.endsWith(".md")) || TOP_DESIGNS.includes(path);
const SUB_DESIGN = /^docs\/designs\/[^/]+\.md$/;

const merge = (parts: Judgement[]): Judgement => ({
  done: parts.every((p) => p.done),
  unknown: [...new Set(parts.flatMap((p) => p.unknown))],
});

/**
 * Spec 209 AC-1: the one judgement of done the children scan and the design-tree report share.
 * A child whose work split into a sub-design is done only when every child of that sub-design is done, recursively.
 * `designs` maps repo-relative paths to text (`loadDesignTree`); `issues` is one listing.
 */
export function childJudge(designs: Map<string, string>, issues: IssueData[], botLogin: string): ChildJudge {
  // Issue number -> the sub-designs whose file bullet (anywhere in `designs`) records it: the sub-design of a split.
  const byIssue = new Map<number, string[]>();
  for (const text of designs.values()) {
    for (const e of parseChildEntries(text) ?? []) {
      if (e.kind !== "file" || e.issue === undefined || !SUB_DESIGN.test(e.path ?? "")) continue;
      const list = byIssue.get(e.issue) ?? [];
      if (!list.includes(e.path!)) list.push(e.path!);
      byIssue.set(e.issue, list);
    }
  }

  const memo = new Map<string, Judgement>();
  const judging = new Set<string>();

  const designDone = (path: string): Judgement => {
    const known = memo.get(path);
    if (known) return known;
    // A cycle (ruled out on main by the design-tree check): not done, and the judgement ends here.
    if (judging.has(path)) return { done: false, unknown: [] };
    const text = designs.get(path);
    const entries = text !== undefined && isDesignPath(path) ? parseChildEntries(text) ?? [] : [];
    if (!entries.length) {
      const j = { done: false, unknown: [] };
      memo.set(path, j);
      return j;
    }
    judging.add(path);
    const j = merge(entries.map((e) => entryDone(path, e)));
    judging.delete(path);
    memo.set(path, j);
    return j;
  };

  /** An issue-judged child: its issue closed-done, and every sub-design recording that issue done. */
  const byNumber = (n: number, issue: IssueData | null): Judgement => {
    if (!issue || !isDone(issue)) return { done: false, unknown: [] };
    return merge([{ done: true, unknown: [] }, ...(byIssue.get(n) ?? []).map(designDone)]);
  };

  const entryDone = (design: string, entry: ChildEntry): Judgement => {
    if (entry.kind === "file") {
      const path = entry.path ?? "";
      // The work lives in the design's children; the issue its bullet records was closed by the split (spec 031 AC-9).
      if (SUB_DESIGN.test(path)) return designDone(path);
      if (entry.issue === undefined) return { done: true, unknown: [path] };
      return byNumber(entry.issue, issues.find((i) => i.number === entry.issue) ?? null);
    }
    const r = resolveChildIssue(entry, design, issues, botLogin);
    if (r.number === null || r.dead) return { done: false, unknown: [] };
    return byNumber(r.number, r.issue);
  };

  return { designDone, entryDone };
}
