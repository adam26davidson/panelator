import { describe, expect, it } from "vitest";
import { childJudge } from "../src/children/done.ts";
import { checkDesignTree } from "../src/gates/design-tree.ts";
import { parseChildEntries, type ChildEntry } from "../src/spec/parse.ts";
import type { IssueData } from "../src/types.ts";
import { SPLIT_BOT, SPLIT_D, SPLIT_S, splitDesigns, splitIssues } from "./helpers/split-tree.ts";

const entry = (designs: Map<string, string>, design: string, key: string): ChildEntry =>
  parseChildEntries(designs.get(design)!)!.find((e) => e.slug === key || e.path === key)!;

const planned = (slug: string, extra = "") => `- planned: ${slug}\n  title: T ${slug}\n  brief: B ${slug}.\n${extra}`;
const closed = (n: number): IssueData => ({ number: n, title: "", author: SPLIT_BOT, body: "", labels: [], labelEvents: [], createdAt: "", state: "closed" });

describe("childJudge (spec 209 AC-1)", () => {
  const designs = splitDesigns();

  it("the fixture is a valid design tree", () => expect(checkDesignTree(designs)).toEqual([]));

  it("judges a design file child by its sub-design's children, not by its own closed issue", () => {
    const judge = (x: "open" | "done" | "abandoned", y: "open" | "done" | "abandoned") =>
      childJudge(designs, splitIssues(x, y), SPLIT_BOT).entryDone(SPLIT_D, entry(designs, SPLIT_D, SPLIT_S));
    expect(judge("open", "done")).toEqual({ done: false, unknown: [] });
    expect(judge("done", "abandoned")).toEqual({ done: false, unknown: [] });
    expect(judge("done", "done")).toEqual({ done: true, unknown: [] });
    expect(childJudge(designs, splitIssues("done", "done"), SPLIT_BOT).designDone(SPLIT_S)).toEqual({ done: true, unknown: [] });
  });

  it("links the planned bullet the split left in place to the sub-design by its issue number", () => {
    const a = entry(designs, SPLIT_D, "a");
    for (const [x, y, done] of [["open", "done", false], ["done", "abandoned", false], ["done", "done", true]] as const) {
      const j = childJudge(designs, splitIssues(x, y), SPLIT_BOT);
      expect(j.entryDone(SPLIT_D, a).done).toBe(done);
      expect(j.entryDone(SPLIT_D, entry(designs, SPLIT_D, SPLIT_S)).done).toBe(done);
    }
  });

  it("judges a nested design: S is not done while T's children are not all done", () => {
    const nested = new Map(designs);
    nested.set(SPLIT_S, designs.get(SPLIT_S)! + "- `docs/designs/t.md`\n");
    nested.set("docs/designs/t.md", `Parent: ${SPLIT_S}\n## Children\n${planned("p", "  issue: #20\n")}${planned("q", "  issue: #21\n")}`);
    const base = splitIssues("done", "done");
    expect(childJudge(nested, [...base, closed(20)], SPLIT_BOT).designDone(SPLIT_S).done).toBe(false);
    expect(childJudge(nested, [...base, closed(20), { ...closed(21), state: "open" }], SPLIT_BOT).designDone(SPLIT_S).done).toBe(false);
    expect(childJudge(nested, [...base, closed(20), closed(21)], SPLIT_BOT).designDone(SPLIT_S).done).toBe(true);
  });

  it("counts a spec file child with no issue as done and lists its path in unknown, through nesting", () => {
    const withSpec = new Map(designs);
    withSpec.set(SPLIT_S, designs.get(SPLIT_S)! + "- `specs/300-z/spec.md`\n");
    const j = childJudge(withSpec, splitIssues("done", "done"), SPLIT_BOT);
    expect(j.entryDone(SPLIT_D, entry(withSpec, SPLIT_D, SPLIT_S))).toEqual({ done: true, unknown: ["specs/300-z/spec.md"] });
    expect(j.entryDone(SPLIT_D, entry(withSpec, SPLIT_D, "a"))).toEqual({ done: true, unknown: ["specs/300-z/spec.md"] });
  });

  it("judges a spec file child by its bullet's issue", () => {
    const d = new Map([[SPLIT_D, `Parent: docs/charter.md\n## Children\n- \`specs/301-w/spec.md\` (issue #30)\n`]]);
    const e = entry(d, SPLIT_D, "specs/301-w/spec.md");
    expect(childJudge(d, [closed(30)], SPLIT_BOT).entryDone(SPLIT_D, e)).toEqual({ done: true, unknown: [] });
    expect(childJudge(d, [{ ...closed(30), labels: ["abandoned"] }], SPLIT_BOT).entryDone(SPLIT_D, e).done).toBe(false);
    expect(childJudge(d, [], SPLIT_BOT).entryDone(SPLIT_D, e).done).toBe(false);
  });

  it("a planned child with no issue, or a dead one, is not done", () => {
    const d = new Map([[SPLIT_D, `Parent: docs/charter.md\n## Children\n${planned("m")}${planned("n", "  issue: #40\n")}`]]);
    const j = childJudge(d, [{ ...closed(40), labels: ["abandoned"] }], SPLIT_BOT);
    expect(j.entryDone(SPLIT_D, entry(d, SPLIT_D, "m")).done).toBe(false);
    expect(j.entryDone(SPLIT_D, entry(d, SPLIT_D, "n")).done).toBe(false);
  });

  it("ends a cycle as not done", () => {
    const d = new Map([
      ["docs/designs/c1.md", "Parent: x\n## Children\n- `docs/designs/c2.md`\n- `specs/1-a/spec.md`\n"],
      ["docs/designs/c2.md", "Parent: x\n## Children\n- `docs/designs/c1.md`\n- `specs/2-b/spec.md`\n"],
    ]);
    const j = childJudge(d, [], SPLIT_BOT);
    expect(j.designDone("docs/designs/c1.md").done).toBe(false);
    expect(j.designDone("docs/designs/c2.md").done).toBe(false);
  });

  it("a design with no entries, or absent, is not done", () => {
    const d = new Map([["docs/designs/e.md", "Parent: x\n## Children\n"]]);
    const j = childJudge(d, [], SPLIT_BOT);
    expect(j.designDone("docs/designs/e.md")).toEqual({ done: false, unknown: [] });
    expect(j.designDone("docs/designs/missing.md").done).toBe(false);
  });
});
