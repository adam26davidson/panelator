import { describe, expect, it } from "vitest";
import { splitDesign } from "../src/gates/split-design.ts";

const planned = (slug: string, extra = ""): string => `- planned: ${slug}\n  title: T ${slug}\n  brief: B ${slug}\n${extra}`;
const design = (...bullets: string[]): string => `# D\n\nParent: docs/x.md\n\n## Children\n\n${bullets.join("")}`;
const run = (files: string[], head: Record<string, string>, base: Record<string, string>, readme = "") =>
  splitDesign(files, (p) => head[p] ?? null, (p) => base[p] ?? null, readme);

const A = "docs/designs/a.md";
const B = "docs/designs/b.md";

describe("splitDesign (spec 463 AC-1, AC-5)", () => {
  it("1: no design in the diff gives null", () => {
    expect(run(["specs/1/README.md"], { "specs/1/README.md": "x" }, {})).toBeNull();
  });
  it("2: an added design with two planned entries is the result", () => {
    expect(run([A], { [A]: design(planned("p"), planned("q")) }, {})).toBe(A);
  });
  it("3: only an after: line changed gives null", () => {
    const base = design(planned("p"), planned("q"), planned("r"));
    const head = design(planned("p", "  after: q\n"), planned("q"), planned("r"));
    expect(run([A], { [A]: head }, { [A]: base })).toBeNull();
  });
  const five = design(...["a1", "a2", "a3", "a4", "a5"].map((s) => planned(s)));
  const baseB = design(planned("old"), planned("keep"));
  const headB = design(planned("n1"), planned("n2"), planned("keep"));
  it("4: one entry replaced by two new slugs, after an unchanged design", () => {
    const head = { [A]: five, [B]: headB };
    const base = { [A]: five, [B]: baseB };
    expect(run([A, B], head, base)).toBe(B);
    expect(run([B, A], head, base)).toBe(B);
  });
  it("5: one new slug keeping the replaced one gives null", () => {
    expect(run([B], { [B]: design(planned("old"), planned("n2"), planned("keep")) }, { [B]: baseB })).toBeNull();
  });
  it("6: file entries are new by path", () => {
    const base = design("- `specs/001-a/spec.md`\n");
    const head = design("- `specs/001-a/spec.md`\n", "- `specs/002-b/spec.md`\n", "- `specs/003-c/spec.md`\n");
    expect(run([A], { [A]: head }, { [A]: base })).toBe(A);
  });
  const two = { [A]: design(planned("p"), planned("q")), [B]: design(planned("r"), planned("s")) };
  it("7: a README naming the second candidate selects it, in either order", () => {
    const readme = `See [d](../../${B}).`;
    expect(run([A, B], two, {}, readme)).toBe(B);
    expect(run([B, A], two, {}, readme)).toBe(B);
  });
  it("8: neither or both named gives the first in path order, in either order", () => {
    for (const readme of ["nothing", `${A} and ${B}`]) {
      expect(run([A, B], two, {}, readme)).toBe(A);
      expect(run([B, A], two, {}, readme)).toBe(A);
    }
  });
});
