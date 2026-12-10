import { join } from "node:path";
import { childMarker } from "../../src/children/markers.ts";
import { loadDesignTree } from "../../src/gates/design-tree.ts";
import type { IssueData } from "../../src/types.ts";

/**
 * Spec 209: a design `D` whose file child `docs/designs/s.md` (issue #10, closed by the split) lists
 * planned children `x` (#11) and `y` (#12); `D` keeps the split's planned bullet `a` (marker issue #10)
 * and a planned sibling `b` with `after: docs/designs/s.md`.
 */
export const SPLIT_ROOT = join(import.meta.dirname, "..", "fixtures", "children", "split");
export const SPLIT_D = "docs/delivery-system-design.md";
export const SPLIT_S = "docs/designs/s.md";
export const SPLIT_BOT = "panelator-pipeline[bot]";

export const splitDesigns = () => loadDesignTree(SPLIT_ROOT);

const issue = (n: number, o: Partial<IssueData> = {}): IssueData => ({
  number: n, title: "", author: SPLIT_BOT, body: "", labels: [], labelEvents: [], createdAt: "", state: "open", ...o,
});

type State = "open" | "done" | "abandoned";
const as = (s: State): Partial<IssueData> =>
  s === "open" ? { state: "open" } : s === "done" ? { state: "closed" } : { state: "closed", labels: ["abandoned"] };

/** #10 closed-done (the split issue, `a`'s marker issue), with `x` (#11) and `y` (#12) in the given states. */
export const splitIssues = (x: State, y: State): IssueData[] => [
  issue(10, { state: "closed", body: childMarker(SPLIT_D, "a") }),
  issue(11, as(x)),
  issue(12, as(y)),
];
